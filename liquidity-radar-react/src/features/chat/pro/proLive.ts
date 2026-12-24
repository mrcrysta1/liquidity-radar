// Fills Radar AI's Pro Desk facts from the Pro Desk's own fetchers.
//
// Nothing is fetched or computed twice: funding, open interest, the
// liquidation map, Deribit options, the RSI scan, the Hyperliquid whale sweep
// and the macro gauges all come from features/pro/* through dynamic import(),
// so the chat chunk stays small and the Pro Desk modules load only when a
// question needs them. Answers are cached a minute per question: the model
// path (llm.ts) and the built-in analyst (chat.ts) ask for the same facts in
// a row when the model is down, and a follow-up should not re-spend Binance
// weight. Every source fails on its own; a failure is not cached.
import { isInstrument } from '../../../constants/instruments'
import { state } from '../../../services/store'
import { baseOf } from '../../../utils/coins'
import { proIntent, type ProIntent } from './proIntents'
import { formatPro, proContextText } from './proFormat'
import type {
  BriefingFacts,
  FundingFacts,
  LiqFacts,
  OiFacts,
  OptionsFacts,
  OverheatFacts,
  ProAnswer,
  ProFacts,
  RsiFacts,
  WhaleCoinFact,
  WhaleFacts,
} from './proFormat'

export const PRO_FACTS_TTL = 60_000
/** The liquidation map's range in the chat answer (the panel offers 5/10/20). */
const LIQ_RANGE_PCT = 10
const LIQ_BUCKETS = 80
/** How long a briefing waits for the whale sweep (30 sequential calls) before answering without it. */
const WHALE_WAIT_MS = 6_000

const cache = new Map<string, { at: number; p: Promise<ProFacts> }>()

const val = <T>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)

/** The chart's coin as the default for "funding?" with no coin named; BTC for gold, FX or stocks. */
export function defaultCoin(): string {
  const sym = String(state.symbol || '')
  if (!sym || isInstrument(sym)) return 'BTC'
  return baseOf(sym)
}

// ---- one loader per question --------------------------------------------------

async function loadFunding(coin: string): Promise<FundingFacts> {
  const [api, m] = await Promise.all([import('../../pro/derivatives/api'), import('../../pro/derivatives/derivMath')])
  const rows = await api.fetchFundings()
  const row = rows.find((r) => r.coin === coin)
  if (!row) throw new Error(coin + ' is not listed on the Binance, Bybit or Hyperliquid perpetual feeds')
  const arb = m.fundingArb(row)
  return {
    kind: 'funding',
    coin,
    venues: m.VENUES.filter((v) => row.venues[v]).map((v) => ({ venue: m.VENUE_LABEL[v], ...row.venues[v]! })),
    arb: arb ? { spreadApr: arb.spreadApr, longVenue: m.VENUE_LABEL[arb.longVenue], shortVenue: m.VENUE_LABEL[arb.shortVenue] } : null,
    extreme: Object.values(row.venues).some((v) => v && m.isExtreme(v.rate8h)),
    at: Date.now(),
  }
}

async function loadOi(coin: string): Promise<OiFacts> {
  const [api, m] = await Promise.all([import('../../pro/derivatives/api'), import('../../pro/derivatives/derivMath')])
  const [oi, hist] = await Promise.allSettled([api.fetchOi(coin), api.fetchOiHist(coin)])
  const venues = val(oi)
  const h = val(hist)
  if (!venues && !h) throw new Error('no venue answered for ' + coin)
  const priceChgPct = h ? m.pctChange(h.map((p) => p.price)) : null
  const oiChgPct = h ? m.pctChange(h.map((p) => p.oiUsd)) : null
  return {
    kind: 'oi',
    coin,
    venues: venues ?? { binance: Number.NaN, bybit: Number.NaN, hyperliquid: Number.NaN },
    priceChgPct,
    oiChgPct,
    hours: h ? h.length - 1 : 0,
    regime: m.oiRegime(priceChgPct, oiChgPct).text,
    at: Date.now(),
  }
}

async function loadLiq(coin: string): Promise<LiqFacts> {
  const [api, m] = await Promise.all([import('../../pro/liqmap/api'), import('../../pro/liqmap/mapMath')])
  const data = await api.fetchMapData(coin, '15m')
  const levels = m.buildLevels({ ...data, tiers: m.DEFAULT_TIERS })
  const view = m.bucketize(levels, data.price, LIQ_RANGE_PCT, LIQ_BUCKETS, m.DEFAULT_TIERS.map((t) => t.lev))
  return {
    kind: 'liq',
    coin,
    price: view.price,
    rangePct: LIQ_RANGE_PCT,
    totalLong: view.totalLong,
    totalShort: view.totalShort,
    above: view.above,
    below: view.below,
    split: data.split,
    at: Date.now(),
  }
}

async function loadOptions(coin: string): Promise<OptionsFacts> {
  const currency = coin === 'ETH' ? 'ETH' : 'BTC'
  const [d, m, snap] = await Promise.all([import('../../pro/options/deribit'), import('../../pro/options/optionsMath'), import('../../home/proSnapshotMath')])
  const s = await d.fetchOptionsSnapshot(currency)
  const live = s.rows.filter((r) => r.expiryMs > s.fetchedAt)
  const expiries = m.listExpiries(live, s.fetchedAt)
  const weekly = snap.nearestWeekly(expiries)
  // The expiry holding the most open interest (usually the quarterly) is the one the market is positioned around.
  const oiBy = new Map<string, number>()
  for (const r of live) oiBy.set(r.expiryCode, (oiBy.get(r.expiryCode) ?? 0) + r.oi)
  const biggest = expiries.slice().sort((a, b) => (oiBy.get(b.code) ?? 0) - (oiBy.get(a.code) ?? 0))[0]
  const picked = [weekly, biggest].filter((e, i, arr): e is NonNullable<typeof e> => e != null && arr.indexOf(e) === i)
  const facts = picked.flatMap((e) => {
    const rows = live.filter((r) => r.expiryCode === e.code)
    const mp = m.maxPain(m.oiByStrike(rows))
    if (!mp) return []
    const fwd = m.forwardOf(rows) ?? s.spot
    return [{ code: e.code, days: (e.expiryMs - s.fetchedAt) / 86_400_000, maxPain: mp.strike, pcOi: m.putCallRatios(rows).oiRatio, atmIv: m.atmIv(rows, fwd), oi: oiBy.get(e.code) ?? 0 }]
  })
  if (!facts.length) throw new Error('no option expiry with open interest')
  return { kind: 'options', currency, askedCoin: coin !== currency ? coin : null, spot: s.spot, expiries: facts, totalPcOi: m.putCallRatios(live).oiRatio, at: s.fetchedAt }
}

async function loadOverheat(): Promise<OverheatFacts> {
  const [data, m, dApi] = await Promise.all([
    import('../../pro/macro/macroData'),
    import('../../pro/macro/macroMath'),
    import('../../pro/derivatives/api'),
  ])
  const [closes, global, prem, fund] = await Promise.allSettled([data.loadBtcCloses(), data.loadGlobal(), data.loadPremium(), dApi.fetchFundings()])
  const c = val(closes)
  const g = val(global)
  const p = val(prem)
  const last = p && p.length ? p[p.length - 1].pct : null
  const mayer = c ? m.mayerMultiple(c) : null
  const w200 = c ? m.week200Multiple(c) : null
  const pi = c ? m.piCycle(c) : null
  const btc = val(fund)?.find((r) => r.coin === 'BTC')
  const bin = btc?.venues.BinPerp ?? btc?.venues.HlPerp ?? btc?.venues.BybitPerp
  if (!c && !g && last == null && !bin) throw new Error('no macro source answered')
  return {
    kind: 'overheat',
    mayer: mayer ? { multiple: mayer.multiple, label: m.mayerZone(mayer.multiple).label } : null,
    pi: pi ? { distPct: pi.distPct, label: m.piZone(pi.distPct).label } : null,
    week200: w200 ? { multiple: w200.multiple, label: m.week200Zone(w200.multiple).label } : null,
    premium: last != null ? { pct: last, label: m.premiumRead(last).label } : null,
    btcDom: g?.btcDom ?? null,
    mcapChg24: g?.chg24 ?? null,
    btcFunding8h: bin ? bin.rate8h : null,
    at: Date.now(),
  }
}

async function loadRsi(q: ProIntent): Promise<RsiFacts> {
  const [scan, m] = await Promise.all([import('../../pro/heatmaps/rsiScan'), import('../../pro/heatmaps/rsiMath')])
  const tf = q.tf ?? '4h'
  const { rows } = await scan.loadUniverse()
  const res = await Promise.allSettled(rows.map((r) => scan.loadTf(r.symbol, tf)))
  const got = res.map((r, i) => ({ sym: rows[i].symbol, rsi: val(r)?.rsi ?? Number.NaN })).filter((x) => Number.isFinite(x.rsi))
  if (!got.length) throw new Error('no klines answered')
  return {
    kind: 'rsi',
    tf,
    scanned: got.length,
    failed: rows.length - got.length,
    oversold: got.filter((x) => m.rsiZone(x.rsi) === 'os').sort((a, b) => a.rsi - b.rsi),
    overbought: got.filter((x) => m.rsiZone(x.rsi) === 'ob').sort((a, b) => b.rsi - a.rsi),
    zone: q.zone ?? 'both',
    at: Date.now(),
  }
}

async function sweepTop(): Promise<import('../../pro/whales/api').Sweep> {
  const api = await import('../../pro/whales/api')
  const lb = await api.fetchLeaderboard()
  return api.fetchSweep(lb.rows.slice(0, api.SWEEP_WALLETS).map((r) => r.address))
}

/** Whale rows are keyed by Hyperliquid's name (kPEPE), the user says PEPE. */
async function hlName(coin: string): Promise<string> {
  const { venueSymbols } = await import('../../pro/derivatives/symbols')
  return venueSymbols(coin).hl.sym
}

async function loadWhales(coin: string | null): Promise<WhaleFacts> {
  const [sweep, name] = await Promise.all([sweepTop(), coin ? hlName(coin) : Promise.resolve(null)])
  const rows: WhaleCoinFact[] = sweep.byCoin
    .filter((c) => !name || c.coin === name)
    .map((c) => ({ coin: coin && c.coin === name ? coin : c.coin, long: c.long, short: c.short, bias: c.bias, whales: c.whales }))
  const nearLiq = sweep.nearLiq
    .filter((p) => !name || p.coin === name)
    .map((p) => ({ coin: coin && p.coin === name ? coin : p.coin, side: p.side, notional: p.notional, liq: p.liq ?? Number.NaN, distPct: p.dist * 100 }))
  return { kind: 'whales', coin, wallets: sweep.wallets, asked: sweep.asked, rows, nearLiq, at: sweep.at }
}

const within = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise((res, rej) => {
    const h = setTimeout(() => rej(new Error('timeout')), ms)
    p.then((v) => (clearTimeout(h), res(v)), (e) => (clearTimeout(h), rej(e)))
  })

async function loadRsiFor(coin: string): Promise<{ rsi: number; divs: string[] }> {
  const [scan, { venueSymbols }] = await Promise.all([import('../../pro/heatmaps/rsiScan'), import('../../pro/derivatives/symbols')])
  const r = await scan.loadTf(venueSymbols(coin).binance.sym, '4h')
  const names = { bull: 'bullish', bear: 'bearish', hbull: 'hidden bullish', hbear: 'hidden bearish' } as const
  return { rsi: r.rsi, divs: r.divs.filter((d) => d.type === 'bull' || d.type === 'bear').slice(0, 2).map((d) => `${names[d.type]} (${d.strength}, ${d.barsAgo} bars ago)`) }
}

async function loadBriefing(coin: string): Promise<BriefingFacts> {
  const isOpt = coin === 'BTC' || coin === 'ETH'
  const [f, o, l, opt, r, w] = await Promise.allSettled([
    facts({ kind: 'funding', coin }),
    facts({ kind: 'oi', coin }),
    facts({ kind: 'liq', coin }),
    isOpt ? facts({ kind: 'maxpain', coin }) : Promise.reject(new Error('n/a')),
    loadRsiFor(coin),
    // The sweep keeps running after the timeout and is cached, so a second ask has it.
    within(facts({ kind: 'whales', coin }), WHALE_WAIT_MS),
  ])
  const failed: string[] = []
  const pick = <T extends ProFacts>(res: PromiseSettledResult<ProFacts>, kind: T['kind'], name: string): T | null => {
    const v = val(res)
    if (v && v.kind === kind) return v as T
    failed.push(name)
    return null
  }
  const funding = pick<FundingFacts>(f, 'funding', 'funding')
  const oi = pick<OiFacts>(o, 'oi', 'open interest')
  const liq = pick<LiqFacts>(l, 'liq', 'liquidation map')
  const options = isOpt ? pick<OptionsFacts>(opt, 'options', 'options') : null
  const rsi4h = val(r)
  if (!rsi4h) failed.push('RSI')
  const wf = val(w) as WhaleFacts | null
  const whales: BriefingFacts['whales'] = wf ? (wf.rows[0] ?? 'none') : null
  if (!wf) failed.push(w.status === 'rejected' && /timeout/.test(String(w.reason?.message)) ? 'whales (sweep still running — ask again in a moment)' : 'whales')
  if (!funding && !oi && !liq && !options && !rsi4h && !wf) throw new Error('no Pro Desk source answered for ' + coin)
  return { kind: 'briefing', coin, funding, oi, liq, options, rsi4h, whales, failed, at: Date.now() }
}

// ---- entry points ---------------------------------------------------------------

function load(q: ProIntent): Promise<ProFacts> {
  switch (q.kind) {
    case 'funding':
      return loadFunding(q.coin ?? 'BTC')
    case 'oi':
      return loadOi(q.coin ?? 'BTC')
    case 'liq':
      return loadLiq(q.coin ?? 'BTC')
    case 'maxpain':
      return loadOptions(q.coin ?? 'BTC')
    case 'overheat':
      return loadOverheat()
    case 'rsi':
      return loadRsi(q)
    case 'whales':
      return loadWhales(q.coin)
    case 'briefing':
      return loadBriefing(q.coin ?? 'BTC')
  }
}

const keyOf = (q: ProIntent): string => [q.kind, q.coin ?? '', q.tf ?? '', q.zone ?? ''].join('|')

/** The facts for one question, cached PRO_FACTS_TTL; a failure is not cached. */
export function facts(q: ProIntent): Promise<ProFacts> {
  const key = keyOf(q)
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < PRO_FACTS_TTL) return hit.p
  const p = load(q)
  cache.set(key, { at: Date.now(), p })
  p.catch(() => {
    if (cache.get(key)?.p === p) cache.delete(key)
  })
  return p
}

/**
 * How long a chat answer waits for each question. The whale sweep can take
 * a while (a 40 MB leaderboard when the app's proxy route is missing, then
 * 30 sequential wallet reads); the RSI scan is 40 Binance calls through the
 * rate limiter. Past the budget the chat says so, but the load keeps going
 * and stays cached, so asking again a little later gets the answer.
 */
export const ANSWER_BUDGET_MS: Record<ProIntent['kind'], number> = {
  funding: 20_000,
  oi: 20_000,
  liq: 25_000,
  maxpain: 25_000,
  overheat: 25_000,
  rsi: 40_000,
  whales: 45_000,
  briefing: 45_000,
}

/**
 * The written answer for one question. The budget counts from when the load
 * started, not from this call: the model path and the built-in analyst ask
 * in a row when the model is down, and must not each wait the full budget.
 */
export async function answer(q: ProIntent): Promise<ProAnswer> {
  const p = facts(q)
  const started = cache.get(keyOf(q))?.at ?? Date.now()
  const left = ANSWER_BUDGET_MS[q.kind] - (Date.now() - started)
  try {
    if (left <= 0) throw new Error('timeout')
    return formatPro(await within(p, left))
  } catch (e) {
    if (e instanceof Error && e.message === 'timeout') {
      throw new Error('still loading — it keeps loading in the background, ask again in a moment', { cause: e })
    }
    throw e
  }
}

/**
 * The LIVE PRO DESK DATA block for the model when `question` is a Pro Desk
 * question; '' otherwise, and '' when every source failed (the model then
 * says it has no data rather than guessing).
 */
export async function proContext(question: string): Promise<string> {
  const q = proIntent(question, defaultCoin())
  if (!q) return ''
  try {
    return proContextText(await answer(q))
  } catch {
    return ''
  }
}
