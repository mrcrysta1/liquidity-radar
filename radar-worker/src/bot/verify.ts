// Binance Futures TESTNET verification of the bot's safety paths, against the
// real exchange (src/testnet-verify.ts runs it; .github/workflows/
// testnet-verify.yml starts it by hand). Practice money only.
//
// Phases:
//   preflight  read-only. Not one write reaches Binance or the database: the
//              exchange is wrapped so any write throws (guard below).
//   orders     needs the approval phrase. One minimum-size BTCUSDT long, then
//              the bot's own stop code (SymbolTrader.ensureStop, unchanged) is
//              driven through: stop placement, repair of a cancelled stop, a
//              duplicate stop, a tighter replacement, a refused replacement
//              (the refusal is simulated here; everything else is the real
//              exchange), and an emergency close. Equity is checked flat and
//              with the position open. Always ends with clean-up.
//   cleanup    needs the approval phrase. Closes a BTCUSDT position and cancels
//              its orders, only when the bot has no trade recorded there.
//
// Isolation: the test trade is never written to the bot's journal; the trader
// under test keeps its records in memory. The live bot is told to leave the
// market alone with the self-test lock (bot_state 'selftest:BTCUSDT', the same
// one src/selftest.ts uses; trader.ts honours it). Rate limits: only the
// used-weight header is observed; no request is sent to provoke a 429 or 418.
import { BinanceError, RATE_LIMIT, assertTestnetBase, roundStep, roundTick, usdtEquity } from './futures.ts'
import type { AlgoOrder, Position, SymbolRules } from './futures.ts'
import { DEFAULT_TRADER, SymbolTrader } from './trader.ts'
import type { Exchange } from './trader.ts'
import type { BotStore, OpenTrade } from './store.ts'

export const SYMBOL = 'BTCUSDT'
export const APPROVAL_PHRASE = 'I APPROVE TESTNET ORDERS ON BTCUSDT'
export const PHASES = ['preflight', 'orders', 'cleanup'] as const
export type Phase = (typeof PHASES)[number]
/** Lock lifetime: longer than the orders phase can take (the workflow times out at 15 min). */
export const LOCK_MS = 20 * 60_000
/** Equity checks agree within this (USDT), as usdtEquity's own consistency check. */
export const equityTol = (wallet: number) => 0.5 + 1e-4 * Math.abs(wallet)

/** Methods that change something on the exchange. */
const WRITES = new Set(['marketOrder', 'bracketLeg', 'takeProfitLimit', 'cancelAllOrders', 'cancelAllAlgo', 'cancelAlgo', 'setup', 'ensureOneWay'])

/** What the verification needs from the exchange client (Futures has all of it). */
export interface VerifyExchange extends Exchange {
  isTestnet: boolean
  usedWeight: number
  syncTime(): Promise<void>
  account(): Promise<unknown>
  request(method: string, path: string, p?: Record<string, unknown>, signed?: boolean): Promise<unknown>
}

/** The slice of the bot's store the verification touches: the lock, and reads. */
export type VerifyStore = Pick<BotStore, 'getState' | 'setState' | 'openTrade'>

export type Status = 'PASS' | 'FAIL' | 'INFO'
export interface Check {
  name: string
  status: Status
  detail: string
}

export interface VerifyResult {
  phase: Phase
  checks: Check[]
  passed: boolean
  /** Write calls sent to the exchange (0 in preflight, always). */
  writes: number
  maxWeight: number
}

/** Which phase may run with this approval text; throws with the reason otherwise. */
export function authorize(phase: string, approval: string | undefined): Phase {
  if (!(PHASES as readonly string[]).includes(phase)) throw new Error(`unknown phase "${phase}" (preflight, orders, cleanup)`)
  if (phase !== 'preflight' && String(approval ?? '').trim() !== APPROVAL_PHRASE)
    throw new Error(`phase "${phase}" places or cancels orders: it needs the approval input set to exactly "${APPROVAL_PHRASE}"`)
  return phase as Phase
}

/**
 * The exchange with a write switch: while writes are off, every write method,
 * and any non-GET request, throws before anything is sent. Calls made inside
 * the client (bracketLeg → request) go through the guard too.
 */
export function guarded<T extends VerifyExchange>(ex: T): { ex: T; allow(on: boolean): void; writes(): number } {
  let on = false
  let n = 0
  // Inside a write method its own request() calls are part of that one write.
  let depth = 0
  const proxy = new Proxy(ex, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver)
      if (typeof v !== 'function') return v
      if (prop === 'request')
        return async (method: string, ...rest: unknown[]) => {
          if (method !== 'GET') {
            if (!on) throw new Error(`blocked: ${method} request in a read-only phase`)
            if (depth === 0) n++
          }
          return await (v as (...a: unknown[]) => unknown).call(receiver, method, ...rest)
        }
      if (WRITES.has(String(prop)))
        return async (...a: unknown[]) => {
          if (!on) throw new Error(`blocked: ${String(prop)} in a read-only phase`)
          n++
          depth++
          try {
            return await (v as (...a: unknown[]) => unknown).apply(receiver, a)
          } finally {
            depth--
          }
        }
      return v.bind(receiver)
    },
  })
  return { ex: proxy, allow: (x) => (on = x), writes: () => n }
}

/** Equity cross-checks on one /fapi/v2/account answer (+ /fapi/v2/balance for the cross-only view). */
export function equityChecks(account: unknown, balance: unknown): Check[] {
  const out: Check[] = []
  const eq = usdtEquity(account)
  const a = (account ?? {}) as { assets?: Array<Record<string, unknown>>; positions?: Array<Record<string, unknown>> }
  const usdt = a.assets?.find((x) => x?.asset === 'USDT')
  const wallet = Number(usdt?.walletBalance)
  out.push({ name: 'equity: readable and self-consistent (usdtEquity)', status: eq == null ? 'FAIL' : 'PASS', detail: eq == null ? 'null: entries would pause ("USDT balance unavailable")' : `${eq.toFixed(4)} USDT` })
  if (eq == null) return out
  const tol = equityTol(wallet)
  const margin = Number(usdt?.marginBalance)
  out.push(
    Number.isFinite(margin)
      ? { name: 'equity: equals the USDT marginBalance Binance reports', status: Math.abs(eq - margin) <= tol ? 'PASS' : 'FAIL', detail: `bot ${eq.toFixed(4)} vs Binance ${margin.toFixed(4)} (tolerance ${tol.toFixed(4)})` }
      : { name: 'equity: equals the USDT marginBalance Binance reports', status: 'INFO', detail: 'marginBalance not in the answer' },
  )
  const open = (a.positions ?? []).filter((p) => Number(p?.positionAmt) !== 0 && /USDT(_\d+)?$/.test(String(p?.symbol ?? '')))
  const isolatedUpnl = open.filter((p) => p.isolated === true || p.isolated === 'true').reduce((s, p) => s + Number(p.unrealizedProfit ?? p.unRealizedProfit ?? 0), 0)
  const row = Array.isArray(balance) ? (balance as Array<Record<string, unknown>>).find((x) => x?.asset === 'USDT') : undefined
  if (row) {
    const crossView = Number(row.balance) + Number(row.crossUnPnl)
    out.push({
      name: 'equity: /fapi/v2/balance + isolated P&L agrees',
      status: Number.isFinite(crossView) && Math.abs(crossView + isolatedUpnl - eq) <= tol ? 'PASS' : 'FAIL',
      detail: `balance+crossUnPnl ${crossView.toFixed(4)} + isolated ${isolatedUpnl.toFixed(4)} vs ${eq.toFixed(4)}`,
    })
  }
  out.push({ name: 'equity: open USDT positions in the snapshot', status: 'INFO', detail: `${open.length} open (${open.filter((p) => p.isolated === true || p.isolated === 'true').length} isolated)` })
  return out
}

/** Minimum BTCUSDT size with headroom over the minimum notional (as src/selftest.ts). */
export function minQty(rules: SymbolRules, price: number): string {
  return roundStep(Math.max(rules.minQty, (Math.max(rules.minNotional, 5) * 1.3) / price) + rules.stepSize, rules.stepSize, rules.quantityPrecision)
}

/** The trader's stop paths are private; the verification calls them as the bot does. */
interface TraderProbe {
  rules: SymbolRules
  ex: Exchange
  ensureStop(open: OpenTrade, pos: Position): Promise<boolean>
}

/** In-memory records for the trader under test: nothing reaches the bot's journal. */
export class MemStore {
  events: Array<{ level: string; msg: string }> = []
  state = new Map<string, unknown>()
  async event(level: string, _symbol: string | null, msg: string) {
    this.events.push({ level, msg })
  }
  async setLegs() {}
  async setState(k: string, v: unknown) {
    this.state.set(k, v)
  }
  async getState<T>(k: string, f: T): Promise<T> {
    return (this.state.has(k) ? this.state.get(k) : f) as T
  }
  since(n: number) {
    return this.events.slice(n)
  }
}

export interface VerifyOptions {
  phase: Phase
  store: VerifyStore
  log?: (line: string) => void
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export async function runVerify(rawEx: VerifyExchange, o: VerifyOptions): Promise<VerifyResult> {
  const log = o.log ?? ((s: string) => console.log(s))
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = o.now ?? Date.now
  const checks: Check[] = []
  const g = guarded(rawEx)
  const ex = g.ex
  let maxWeight = 0
  const weight = () => (maxWeight = Math.max(maxWeight, Number(rawEx.usedWeight) || 0))
  const add = (c: Check) => {
    checks.push(c)
    weight()
    log(`${c.status.padEnd(4)} ${c.name}${c.detail ? ' — ' + c.detail : ''}`)
  }
  const pass = (name: string, ok: boolean, detail = '') => add({ name, status: ok ? 'PASS' : 'FAIL', detail })
  const info = (name: string, detail: string) => add({ name, status: 'INFO', detail })
  const algos = () => ex.openAlgo(SYMBOL)
  const orders = async () => {
    const r = await ex.openOrders(SYMBOL)
    return Array.isArray(r) ? r : []
  }
  const stopsTxt = (l: AlgoOrder[]) => (l.length ? l.map((a) => `${a.algoId} ${a.side ?? '?'} @ ${a.triggerPrice}`).join(', ') : 'none')

  let locked = false
  try {
    await body()
  } catch (e) {
    add({ name: 'verification ran without errors', status: 'FAIL', detail: (e as Error).message })
  }
  // Whatever happened above: an orders run always ends flat, with its orders cancelled.
  if (locked) await cleanup().catch((e) => add({ name: 'clean-up', status: 'FAIL', detail: (e as Error).message + ' — check the Binance panel and close manually' }))
  if (locked) await o.store.setState('selftest:' + SYMBOL, 0).catch(() => {})
  weight()
  return { phase: o.phase, checks, passed: checks.length > 0 && checks.every((c) => c.status !== 'FAIL'), writes: g.writes(), maxWeight }

  async function body(): Promise<void> {
    // ---------------- preflight (read-only: writes are off) ----------------
    assertTestnetBase(rawEx.base)
    pass('venue is a Binance Futures testnet', rawEx.isTestnet === true, rawEx.base)
    await ex.syncTime()
    const rules = await ex.rules(SYMBOL)
    pass(`${SYMBOL} rules readable`, rules.tickSize > 0 && rules.stepSize > 0, `tick ${rules.tickSize}, step ${rules.stepSize}, min qty ${rules.minQty}, min notional ${rules.minNotional}`)
    const dual = (await ex.request('GET', '/fapi/v1/positionSide/dual')) as { dualSidePosition?: boolean | string }
    pass('one-way position mode', !(dual?.dualSidePosition === true || dual?.dualSidePosition === 'true'), `dualSidePosition ${String(dual?.dualSidePosition)}`)
    // The cleanup phase is there to fix these: there they are reported, not judged.
    const state = (name: string, ok: boolean, detail: string) => (o.phase === 'cleanup' ? info(name, (ok ? 'yes' : 'no') + ' — ' + detail) : pass(name, ok, detail))
    const pos0 = await ex.position(SYMBOL)
    state(`${SYMBOL} is flat`, pos0.amt === 0, `position ${pos0.amt}, mark ${pos0.mark}`)
    const o0 = await orders()
    const a0 = await algos()
    state(`${SYMBOL} has no open orders`, o0.length === 0, `${o0.length} open`)
    state(`${SYMBOL} has no open stops`, a0.length === 0, stopsTxt(a0))
    const botTrade = await o.store.openTrade(SYMBOL)
    pass(`the bot has no open ${SYMBOL} trade`, !botTrade, botTrade ? `trade #${botTrade.id} is open — not touching it` : 'none recorded')
    const lock = await o.store.getState<number>('selftest:' + SYMBOL, 0)
    const busy = lock > now()
    pass('no self-test is running', !busy, busy ? `lock held until ${new Date(lock).toISOString()}` : 'no lock')
    const control = await o.store.getState<{ enabled?: boolean }>('control', { enabled: true })
    const hb = await o.store.getState<{ t?: number } | null>('heartbeat', null)
    info('live bot', `entries ${control?.enabled === false ? 'paused' : 'enabled'}; last heartbeat ${hb?.t ? Math.round((now() - hb.t) / 1000) + ' s ago' : 'none'} (it leaves ${SYMBOL} alone while the lock is held)`)
    const acc0 = await ex.account()
    for (const c of equityChecks(acc0, await ex.request('GET', '/fapi/v2/balance'))) add(c)
    const eqFn = await ex.balanceUsdt()
    pass('equity: the bot\'s own read (balanceUsdt) works', eqFn != null, eqFn == null ? 'null' : eqFn.toFixed(4) + ' USDT')
    const qty = minQty(rules, pos0.mark)
    const notional = Number(qty) * pos0.mark
    const avail = Number((acc0 as { availableBalance?: unknown })?.availableBalance)
    state('enough testnet margin for one minimum order', Number.isFinite(avail) && avail > notional, `qty ${qty} ≈ ${notional.toFixed(2)} USDT notional; available ${Number.isFinite(avail) ? avail.toFixed(2) : '?'} USDT`)
    weight()
    pass('rate limit: used weight readable and far below the soft limit', maxWeight > 0 && maxWeight < RATE_LIMIT.softWeight, `x-mbx-used-weight-1m ${maxWeight} (soft limit ${RATE_LIMIT.softWeight}, Binance 2400)`)
    pass('preflight sent no writes', g.writes() === 0, `${g.writes()} writes`)

    const preflightOk = checks.every((c) => c.status !== 'FAIL')
    if (o.phase === 'preflight') return
    if (!preflightOk) {
      info(o.phase + ' phase', 'not started: preflight failed (nothing was sent)')
      return
    }
    if (o.phase === 'cleanup') {
      await o.store.setState('selftest:' + SYMBOL, now() + LOCK_MS)
      locked = true
      return // clean-up runs below, as after every orders run
    }

    // ---------------- orders (approved) ----------------
    g.allow(true)
    await o.store.setState('selftest:' + SYMBOL, now() + LOCK_MS)
    locked = true
    const eqFlat = eqFn as number
    const entry = await ex.marketOrder(SYMBOL, 'BUY', qty, false, `rb-vt-in-${now()}`)
    pass('minimum-size long filled', Number(entry.executedQty) > 0, `${entry.executedQty} ${SYMBOL} @ ${entry.avgPrice}`)
    await sleep(1500)

    // Equity with an open position.
    const accOpen = await ex.account()
    for (const c of equityChecks(accOpen, await ex.request('GET', '/fapi/v2/balance'))) add({ ...c, name: c.name + ' (position open)' })
    const eqOpen = usdtEquity(accOpen)
    const pRow = ((accOpen as { positions?: Array<Record<string, unknown>> }).positions ?? []).find((p) => p.symbol === SYMBOL)
    const upnl = Number(pRow?.unrealizedProfit ?? pRow?.unRealizedProfit ?? 0)
    const fee = (await ex.fills(SYMBOL, now() - 120_000)).filter((f) => f.orderId === Number(entry.orderId)).reduce((s, f) => s + f.commission, 0)
    if (eqOpen != null) {
      const moved = eqOpen - eqFlat
      // Other (the bot's) positions move meanwhile too: reported, judged with a wider band.
      pass('equity: change after the entry ≈ its unrealized P&L − fee', Math.abs(moved - (upnl - fee)) <= equityTol(eqFlat) + 1, `moved ${moved.toFixed(4)}, unrealized ${upnl.toFixed(4)}, fee ${fee.toFixed(4)}`)
    }

    // The bot's stop code, unchanged, with records kept in memory.
    const mem = new MemStore()
    const trader = new SymbolTrader(ex, mem as unknown as BotStore, SYMBOL, { ...DEFAULT_TRADER, interval: '4h', manageOnly: true })
    const probe = trader as unknown as TraderProbe
    probe.rules = rules
    const fill = Number(entry.avgPrice) || pos0.mark
    const at = (k: number) => Number(roundTick(fill * k, rules.tickSize, rules.pricePrecision))
    const trade: OpenTrade = {
      id: 900_000_000 + (now() % 100_000_000),
      symbol: SYMBOL,
      side: 1,
      openedAt: now(),
      barTime: now(),
      entry: fill,
      qty: Number(entry.executedQty) || Number(qty),
      sl: at(0.98),
      tp: null,
      riskUsd: 0,
      tpOrderId: null,
      slAlgoId: null,
      entryOrderId: Number(entry.orderId) || null,
      mode: 'trend',
      initialSl: at(0.98),
      trailHigh: null,
      trailBar: null,
      strategy: 'verify',
    }
    const tick = async () => {
      const n = mem.events.length
      const ok = await probe.ensureStop(trade, await ex.position(SYMBOL))
      await sleep(1000)
      return { ok, ev: mem.since(n), stops: await algos(), pos: await ex.position(SYMBOL) }
    }

    // 1. Stop never placed → placed.
    let t = await tick()
    pass('stop: missing stop placed by ensureStop', t.ok && t.stops.length === 1 && Math.abs(Number(t.stops[0].triggerPrice) - trade.sl) < rules.tickSize, `${stopsTxt(t.stops)}; ${t.ev.map((e) => e.msg).join(' | ')}`)

    // 2. Stop cancelled behind the bot's back → repaired.
    await ex.cancelAlgo(SYMBOL, Number(t.stops[0].algoId))
    await sleep(1000)
    t = await tick()
    pass('stop repair: a cancelled stop is re-placed', t.ok && t.stops.length === 1 && t.ev.some((e) => /missing/.test(e.msg) && /re-placed/.test(e.msg)), `${stopsTxt(t.stops)}; ${t.ev.map((e) => e.msg).join(' | ')}`)

    // 3. A second closePosition stop on the same side.
    let dupAllowed = false
    try {
      await ex.bracketLeg(SYMBOL, 'SELL', 'STOP_MARKET', String(at(0.97)), `rb-vt-dup-${now()}`)
      dupAllowed = true
    } catch (e) {
      info('duplicate stops: Binance refuses a second closePosition stop on one side', (e as Error).message)
    }
    if (dupAllowed) {
      await sleep(1000)
      const before = await algos()
      info('duplicate stops: Binance accepts a second closePosition stop on one side', stopsTxt(before))
      t = await tick()
      pass('duplicate stops: the extra stop is cancelled, the stored one kept', t.stops.length === 1 && Number(t.stops[0].algoId) === trade.slAlgoId && t.ev.some((e) => /extra stop/.test(e.msg) && /cancelled/.test(e.msg)), `${stopsTxt(t.stops)}; ${t.ev.map((e) => e.msg).join(' | ')}`)
    }

    // 4. Tighter stop (a trail step): new placed before the old is cancelled — or,
    //    if Binance refuses a second stop, the looser one is kept.
    trade.sl = at(0.985)
    t = await tick()
    const tightened = t.stops.length === 1 && Math.abs(Number(t.stops[0].triggerPrice) - trade.sl) < rules.tickSize
    const keptLooser = t.ok && t.pos.amt !== 0 && t.stops.length >= 1 && t.ev.some((e) => /keeping stop/.test(e.msg))
    pass('replacement stop: tighter stop in place, old one gone (or looser kept when refused)', tightened || keptLooser, `${stopsTxt(t.stops)}; ${t.ev.map((e) => e.msg).join(' | ')}`)
    if (!tightened && keptLooser) info('trailing stops on this venue', 'Binance refused the replacement while a stop was working: trailing stops cannot move up on this venue as built (place-then-cancel)')

    // 5. Refused replacement (refusal simulated; the kept stop is real).
    const real = probe.ex
    probe.ex = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop === 'bracketLeg') return async () => Promise.reject(new BinanceError(400, -2021, 'simulated refusal (verification harness)'))
        const v = Reflect.get(target, prop, receiver)
        return typeof v === 'function' ? v.bind(receiver) : v
      },
    })
    trade.sl = at(0.988)
    const n5 = mem.events.length
    const ok5 = await probe.ensureStop(trade, await ex.position(SYMBOL))
    probe.ex = real
    await sleep(1000)
    const s5 = await algos()
    const p5 = await ex.position(SYMBOL)
    pass('refused replacement: position stays open on the working stop (not closed)', ok5 && p5.amt !== 0 && s5.length >= 1 && mem.since(n5).some((e) => /keeping stop/.test(e.msg)), `${stopsTxt(s5)}; ${mem.since(n5).map((e) => e.msg).join(' | ')}`)

    // 6. Emergency close: the stored stop is already through the mark.
    const mark = (await ex.position(SYMBOL)).mark
    trade.sl = Number(roundTick(mark * 1.01, rules.tickSize, rules.pricePrecision))
    t = await tick()
    await sleep(1000)
    const left = await orders()
    const stopsLeft = await algos()
    const flat = (await ex.position(SYMBOL)).amt === 0
    pass('emergency close: position closed at market, error event raised', !t.ok && flat && t.ev.some((e) => e.level === 'error' && /closing the position at market/.test(e.msg)), t.ev.map((e) => e.msg).join(' | '))
    pass('emergency close: no stops or orders left behind', stopsLeft.length === 0 && left.length === 0, `${stopsLeft.length} stops, ${left.length} orders`)
  }

  /** Close BTCUSDT and cancel its orders; then verify flat and empty. Only for an approved phase holding the lock. */
  async function cleanup() {
    g.allow(true)
    const rules = await ex.rules(SYMBOL)
    const pos = await ex.position(SYMBOL)
    if (pos.amt !== 0) await ex.marketOrder(SYMBOL, pos.amt > 0 ? 'SELL' : 'BUY', roundStep(Math.abs(pos.amt), rules.stepSize, rules.quantityPrecision), true, `rb-vt-out-${now()}`)
    await ex.cancelAllOrders(SYMBOL)
    await ex.cancelAllAlgo(SYMBOL)
    await sleep(2000)
    const after = await ex.position(SYMBOL)
    const o1 = await orders()
    const a1 = await algos()
    pass('clean-up: account flat on ' + SYMBOL, after.amt === 0, `position ${after.amt}`)
    pass('clean-up: no open orders or stops on ' + SYMBOL, o1.length === 0 && a1.length === 0, `${o1.length} orders, ${a1.length} stops`)
    g.allow(false)
  }
}
