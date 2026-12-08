// Signed client for Binance USDⓈ-M Futures — the testnet by default.
//
// Safety: TESTNET ONLY. The base URL must be one of the exact testnet hosts in
// TESTNET_BASES; anything else (mainnet, a typo, a look-alike host, a URL with
// credentials or a path) makes the constructor throw, so the bot refuses to
// start. There is no override. Keys only ever come from the environment; they
// are never logged.
import { createHmac } from 'node:crypto'

export const TESTNET = 'https://demo-fapi.binance.com'
/** The only base URLs the client will ever sign requests for (Binance Futures testnet / Demo). */
export const TESTNET_BASES: readonly string[] = Object.freeze(['https://demo-fapi.binance.com', 'https://testnet.binancefuture.com'])

/** The base URL, trailing slashes removed, if it is an allowed testnet base; otherwise throws. */
export function assertTestnetBase(base: unknown): string {
  const b = typeof base === 'string' ? base.trim().replace(/\/+$/, '') : ''
  if (!TESTNET_BASES.includes(b))
    throw new Error(`Refusing to start: ${JSON.stringify(base)} is not a Binance Futures testnet base URL (allowed: ${TESTNET_BASES.join(', ')})`)
  return b
}

export function sign(query: string, secret: string): string {
  return createHmac('sha256', secret).update(query).digest('hex')
}

export class BinanceError extends Error {
  code: number
  status: number
  constructor(status: number, code: number, msg: string) {
    super(`Binance ${status} ${code}: ${msg}`)
    this.code = code
    this.status = status
  }
}

/**
 * Binance's request-weight budget is 2400 per minute per IP (USDⓈ-M). Above
 * softWeight used (X-MBX-USED-WEIGHT-1M), reads that can wait (deferrable) are
 * held until the next minute. A 429 / -1003 backs off for Retry-After, else
 * exponentially with jitter up to maxBackoffMs; a 418 is an IP ban for
 * Retry-After, and the client sends nothing at all until it is over.
 */
export const RATE_LIMIT = { softWeight: 2000, maxBackoffMs: 60_000, getAttempts: 3 }

/** Too many requests (HTTP 429, -1003) or an IP ban (HTTP 418); retryAfterMs: how long the client holds off. */
export class RateLimitError extends BinanceError {
  retryAfterMs: number
  constructor(status: number, code: number, msg: string, retryAfterMs: number) {
    super(status, code, msg)
    this.name = 'RateLimitError'
    this.retryAfterMs = retryAfterMs
  }
}

/** Reads that can wait for the next weight minute: the account mirror's (account.ts) and the exchange listing. Positions, stops and fills never wait. */
/** Params of the account-mirror read: deferrable, unlike balanceUsdt's read of the same endpoint (risk checks must not wait). */
const MIRROR = new WeakSet<Params>()
function deferrable(method: string, path: string, p: Params): boolean {
  return method === 'GET' && (MIRROR.has(p) || path === '/fapi/v1/exchangeInfo' || (path === '/fapi/v1/openOrders' && p.symbol === undefined))
}

/**
 * Setup rejections that mean "already so" or "cannot change right now while
 * orders or a position are open" — the current setting stays and the bot goes on:
 * -4046 no need to change margin type, -4059 no need to change position side,
 * -4047 / -4048 margin type cannot change with open orders / a position,
 * -4067 position side cannot change with open orders (the testnet also answers
 * it to margin-type changes), -4068 position side cannot change with a position.
 */
export const SETUP_NON_FATAL: readonly number[] = Object.freeze([-4046, -4059, -4047, -4048, -4067, -4068])

function tolerate(e: unknown, what: string): void {
  if (!(e instanceof BinanceError) || !SETUP_NON_FATAL.includes(e.code)) throw e
  if (e.code !== -4046 && e.code !== -4059) console.warn(`[futures] ${what} (${e.message})`)
}

type Params = Record<string, string | number | boolean | undefined>

export interface SymbolRules {
  tickSize: number
  stepSize: number
  minQty: number
  minNotional: number
  pricePrecision: number
  quantityPrecision: number
}

export interface Position {
  symbol: string
  amt: number // signed: > 0 long, < 0 short
  entry: number
  mark: number
  unrealized: number
}

export interface Fill {
  id: number
  orderId: number
  time: number
  side: 'BUY' | 'SELL'
  price: number
  qty: number
  realizedPnl: number
  commission: number
  commissionAsset: string
}

/** A working algo (conditional) order, as /fapi/v1/openAlgoOrders lists it. */
export interface AlgoOrder {
  algoId: number
  clientAlgoId?: string
  orderType?: string
  side?: 'BUY' | 'SELL'
  triggerPrice?: string
  closePosition?: boolean | string
  /** A sized leg's base quantity and reduce-only flag (the trend trail's replacement stops). */
  quantity?: string
  reduceOnly?: boolean | string
  algoStatus?: string
}

interface ExchangeInfo {
  symbols: Array<{ symbol: string; status?: string; pricePrecision: number; quantityPrecision: number; filters: Array<Record<string, string>> }>
}

export class Futures {
  readonly base: string
  private key: string
  private secret: string
  private offset = 0
  private sleep: (ms: number) => Promise<void>
  private clock: () => number
  private random: () => number

  /** o: a clock, sleep and random source for the rate limiter (tests); default the real ones. */
  constructor(key: string, secret: string, base = TESTNET, o: { sleep?: (ms: number) => Promise<void>; now?: () => number; random?: () => number } = {}) {
    this.base = assertTestnetBase(base)
    this.key = key
    this.secret = secret
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.clock = o.now ?? Date.now
    this.random = o.random ?? Math.random
  }

  /** Always true: the constructor refuses any base URL that is not an allowed testnet. */
  get isTestnet(): boolean {
    return TESTNET_BASES.includes(this.base)
  }

  /**
   * Align with the exchange clock, so signed requests are not rejected
   * (-1021). On a slow or jittery link one sample can be off by half its
   * round trip, so take several and trust the fastest.
   */
  async syncTime(samples = 5): Promise<void> {
    let best = Infinity
    for (let i = 0; i < samples; i++) {
      const t0 = Date.now()
      const r = (await this.request('GET', '/fapi/v1/time', {}, false)) as { serverTime: number }
      const t1 = Date.now()
      if (t1 - t0 < best) {
        best = t1 - t0
        this.offset = r.serverTime - Math.round((t0 + t1) / 2)
      }
    }
    this.lastSync = Date.now()
  }

  private lastSync = 0

  // ---- rate limits, shared by every request of this client ----
  /** No request goes out before this (a 429 back-off or a 418 ban). */
  private holdUntil = 0
  /** The hold is an IP ban: requests fail at once instead of waiting it out. */
  private banned = false
  /** 429s in a row, for the exponential back-off. */
  private strikes = 0
  /** Last X-MBX-USED-WEIGHT-1M seen, and the exchange minute it belongs to. */
  usedWeight = 0
  private weightMinute = -1

  /**
   * Before a request: wait out a short 429 back-off; fail at once during an IP
   * ban or a long hold (the caller's next tick tries again); hold a deferrable
   * read until the next minute when the weight budget is nearly used up.
   */
  private async respectLimits(method: string, path: string, p: Params): Promise<void> {
    let left = this.holdUntil - this.clock()
    if (left <= 0) this.banned = false
    else if (this.banned || left > RATE_LIMIT.maxBackoffMs)
      throw new RateLimitError(this.banned ? 418 : 429, -1003, `${method} ${path} not sent: ${this.banned ? 'IP banned' : 'rate limited'} by the exchange for ${Math.ceil(left / 1000)}s more`, left)
    else await this.sleep(left)
    const t = this.clock() + this.offset
    if (deferrable(method, path, p) && this.usedWeight >= RATE_LIMIT.softWeight && Math.floor(t / 60_000) === this.weightMinute) {
      left = 60_000 - (t % 60_000) + 500
      await this.sleep(left)
    }
  }

  /** A 429 / 418 / -1003 answer: set the shared hold and return its length. Logged once per streak / ban. */
  private limited(r: Response, method: string, path: string): number {
    const ban = r.status === 418
    const ra = Number(r.headers.get('retry-after'))
    this.strikes++
    const backoff = Math.min(RATE_LIMIT.maxBackoffMs, 1000 * 2 ** (this.strikes - 1)) * (0.5 + 0.5 * this.random())
    const wait = ra > 0 ? ra * 1000 : ban ? RATE_LIMIT.maxBackoffMs : backoff
    this.holdUntil = Math.max(this.holdUntil, this.clock() + wait)
    if (ban && !this.banned) console.warn(`[futures] IP banned by the exchange (418, ${method} ${path}): every request paused for ${Math.ceil(wait / 1000)}s`)
    else if (!ban && this.strikes === 1) console.warn(`[futures] rate limited (${r.status}, ${method} ${path}): backing off ${Math.ceil(wait / 1000)}s`)
    if (ban) this.banned = true
    return wait
  }

  private noteWeight(r: Response): void {
    const w = Number(r.headers.get('x-mbx-used-weight-1m') ?? NaN)
    if (!Number.isFinite(w)) return
    this.usedWeight = w
    this.weightMinute = Math.floor((this.clock() + this.offset) / 60_000)
  }

  /**
   * One request. Reads (GET) retry network failures and 429s a few times,
   * after the back-off. Writes (POST / DELETE: orders, cancels, settings) are
   * sent once and never repeated: a timed-out order may still have filled, and
   * on a 429 / 418 it was refused. The caller does not resend either; the next
   * tick's reconciliation reads what the exchange holds instead — an unrecorded
   * position is closed, a lost or missing stop is found (and adopted) or placed
   * by the stop check (trader.ts ensureStop), stale orders are cleared before
   * an entry. Error messages carry the method, path and Binance's reason, never
   * the query string (signature) or the key.
   */
  async request(method: string, path: string, p: Params = {}, signed = true, retried = false): Promise<unknown> {
    // Drift builds up over hours; re-measure every 10 minutes.
    if (signed && Date.now() - this.lastSync > 600_000) await this.syncTime().catch(() => {})
    const write = method !== 'GET'
    for (let attempt = 1; ; attempt++) {
      await this.respectLimits(method, path, p)
      const qs = new URLSearchParams()
      for (const [k, v] of Object.entries(p)) if (v !== undefined) qs.set(k, String(v))
      if (signed) {
        // Binance rejects a timestamp more than 1s ahead of its clock, but
        // accepts one up to recvWindow behind. So stamp a second behind the
        // best estimate and allow a wide window for slow links.
        qs.set('recvWindow', '10000')
        qs.set('timestamp', String(Date.now() + this.offset - 1000))
        qs.set('signature', sign(qs.toString(), this.secret))
      }
      // Defence in depth: never sign or send anything to a host off the allowlist.
      const url = assertTestnetBase(this.base) + path + (qs.size ? '?' + qs.toString() : '')
      const send = () =>
        fetch(url, {
          method,
          headers: signed ? { 'X-MBX-APIKEY': this.key } : {},
          signal: AbortSignal.timeout(20_000),
        })
      let r: Response
      if (!write) {
        // Reads are safe to repeat: retry network failures a few times.
        let tries = 0
        for (;;) {
          try {
            r = await send()
            break
          } catch (e) {
            if (++tries >= 3) throw e
            await this.sleep(1500 * tries)
          }
        }
      } else {
        // Never repeat a write blindly: a timed-out order may still have filled.
        // The trader reconciles positions it has no record of on the next tick.
        r = await send()
      }
      this.noteWeight(r)
      const text = await r.text()
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        body = text
      }
      const e = body as { code?: number; msg?: string }
      if (r.status === 429 || r.status === 418 || e?.code === -1003) {
        const wait = this.limited(r, method, path)
        if (!write && r.status !== 418 && wait <= RATE_LIMIT.maxBackoffMs && attempt < RATE_LIMIT.getAttempts) continue
        throw new RateLimitError(r.status, e?.code ?? -1003, `${method} ${path}: ${e?.msg ?? 'too many requests'} (held off ${Math.ceil(wait / 1000)}s${write ? ', not resent' : ''})`, wait)
      }
      this.strikes = 0
      if (!r.ok) {
        if (e?.code === -1021 && signed && !retried) {
          // Clock out of step: re-measure and send once more with a fresh stamp.
          await this.syncTime().catch(() => {})
          return this.request(method, path, p, signed, true)
        }
        throw new BinanceError(r.status, e?.code ?? 0, e?.msg ?? String(text).slice(0, 200))
      }
      return body
    }
  }

  /** exchangeInfo, kept for 10 minutes: every market's setup reads it, and it is large. */
  private infoAt = 0
  private infoP: Promise<ExchangeInfo> | null = null
  private exchangeInfo(): Promise<ExchangeInfo> {
    if (!this.infoP || Date.now() - this.infoAt > 10 * 60_000) {
      this.infoAt = Date.now()
      this.infoP = (this.request('GET', '/fapi/v1/exchangeInfo', {}, false) as Promise<ExchangeInfo>).catch((e) => {
        this.infoP = null
        throw e
      })
    }
    return this.infoP
  }

  /** Symbols this venue lists and currently trades (status TRADING). */
  async tradingSymbols(): Promise<Set<string>> {
    const info = await this.exchangeInfo()
    return new Set(info.symbols.filter((x) => x.status === undefined || x.status === 'TRADING').map((x) => x.symbol))
  }

  async rules(symbol: string): Promise<SymbolRules> {
    const info = await this.exchangeInfo()
    const s = info.symbols.find((x) => x.symbol === symbol)
    if (!s) throw new Error(symbol + ' is not listed on ' + this.base)
    const f = (type: string) => s.filters.find((x) => x.filterType === type) || {}
    return {
      tickSize: Number(f('PRICE_FILTER').tickSize),
      stepSize: Number(f('MARKET_LOT_SIZE').stepSize || f('LOT_SIZE').stepSize),
      minQty: Number(f('MARKET_LOT_SIZE').minQty || f('LOT_SIZE').minQty),
      minNotional: Number(f('MIN_NOTIONAL').notional || 5),
      pricePrecision: s.pricePrecision,
      quantityPrecision: s.quantityPrecision,
    }
  }

  /**
   * USDT equity: wallet balance + the unrealized P&L of every USDT position,
   * cross and isolated; null when it cannot be read reliably — never a false 0
   * (see usdtEquity). Feeds sizing, the daily loss limit and the drawdown kill
   * switch.
   */
  async balanceUsdt(): Promise<number | null> {
    return usdtEquity(await this.request('GET', '/fapi/v2/account'))
  }

  async position(symbol: string): Promise<Position> {
    const rows = (await this.request('GET', '/fapi/v2/positionRisk', { symbol })) as Array<Record<string, string>>
    const p = rows.find((x) => x.symbol === symbol && (x.positionSide || 'BOTH') === 'BOTH') || rows[0] || {}
    return toPosition(symbol, p)
  }

  /**
   * Every symbol's one-way position in one request: /fapi/v2/positionRisk
   * without a symbol costs the same weight (5) as with one. Shared by all
   * traders through a PositionBook.
   */
  async positions(): Promise<Position[]> {
    const rows = (await this.request('GET', '/fapi/v2/positionRisk')) as unknown
    if (!Array.isArray(rows)) throw new Error('positionRisk: unexpected response')
    return (rows as Array<Record<string, string>>).filter((x) => x?.symbol && (x.positionSide || 'BOTH') === 'BOTH').map((x) => toPosition(x.symbol, x))
  }

  /**
   * One-way mode, isolated margin and the leverage, for one symbol. Reads the
   * current settings first and only changes what differs, so a symbol that is
   * already set up never hits the "cannot change while orders/positions are
   * open" rejections. A change the exchange refuses for that reason, or calls
   * unnecessary, is not fatal (SETUP_NON_FATAL): the current setting is kept.
   */
  async setup(symbol: string, leverage: number): Promise<void> {
    await this.ensureOneWay()
    let cur: Record<string, string> | undefined
    try {
      const rows = (await this.request('GET', '/fapi/v2/positionRisk', { symbol })) as unknown
      if (Array.isArray(rows)) cur = rows.find((x) => x?.symbol === symbol && (x.positionSide || 'BOTH') === 'BOTH') ?? rows[0]
    } catch {
      cur = undefined // unknown: fall back to setting both
    }
    if (String(cur?.marginType ?? '').toLowerCase() !== 'isolated')
      await this.request('POST', '/fapi/v1/marginType', { symbol, marginType: 'ISOLATED' }).catch((e) => tolerate(e, `${symbol}: margin type left unchanged`))
    if (!(Number(cur?.leverage) === leverage)) await this.request('POST', '/fapi/v1/leverage', { symbol, leverage })
  }

  private oneWayChecked = false

  /** The bot trades one-way (positionSide BOTH). Account-wide, so checked once per process. */
  async ensureOneWay(): Promise<void> {
    if (this.oneWayChecked) return
    const r = (await this.request('GET', '/fapi/v1/positionSide/dual').catch(() => null)) as { dualSidePosition?: boolean | string } | null
    if (r && (r.dualSidePosition === true || r.dualSidePosition === 'true'))
      await this.request('POST', '/fapi/v1/positionSide/dual', { dualSidePosition: 'false' }).catch((e) => tolerate(e, 'position mode left at hedge'))
    // Only a successful read counts: an unreadable mode is checked again next time.
    if (r) this.oneWayChecked = true
  }

  async marketOrder(symbol: string, side: 'BUY' | 'SELL', quantity: string, reduceOnly = false, clientId?: string) {
    return (await this.request('POST', '/fapi/v1/order', {
      symbol,
      side,
      type: 'MARKET',
      quantity,
      reduceOnly: reduceOnly ? 'true' : undefined,
      newClientOrderId: clientId,
      newOrderRespType: 'RESULT',
    })) as { orderId: number; avgPrice: string; executedQty: string; status: string; updateTime: number }
  }

  /**
   * Exchange-side stop or target (Algo Order API): closes the whole position,
   * or, with `quantity`, a reduce-only order of that size. Binance allows one
   * closePosition stop per direction (-4130 on a second), so a replacement
   * stop placed before the old one is cancelled must be sized.
   */
  async bracketLeg(symbol: string, side: 'BUY' | 'SELL', type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string, clientAlgoId: string, quantity?: string) {
    return (await this.request('POST', '/fapi/v1/algoOrder', {
      algoType: 'CONDITIONAL',
      symbol,
      side,
      type,
      triggerPrice,
      ...(quantity ? { quantity, reduceOnly: 'true' } : { closePosition: 'true' }),
      workingType: 'MARK_PRICE',
      priceProtect: 'true',
      clientAlgoId,
    })) as { algoId: number; algoStatus: string }
  }

  /**
   * Take-profit as a resting post-only (GTX) reduce-only limit: it can only
   * fill as maker. Binance expires it instead if it would cross on arrival,
   * i.e. price is already through the target.
   */
  async takeProfitLimit(symbol: string, side: 'BUY' | 'SELL', quantity: string, price: string, clientId: string) {
    return (await this.request('POST', '/fapi/v1/order', {
      symbol,
      side,
      type: 'LIMIT',
      timeInForce: 'GTX',
      reduceOnly: 'true',
      quantity,
      price,
      newClientOrderId: clientId,
      newOrderRespType: 'RESULT',
    })) as { orderId: number; status: string }
  }

  /**
   * Cancel every open regular order of the symbol. Throws on failure: each
   * caller decides whether passing over it is safe (and logs it) or not.
   */
  async cancelAllOrders(symbol: string): Promise<void> {
    await this.request('DELETE', '/fapi/v1/allOpenOrders', { symbol })
  }

  /** Cancel every open algo order (stop) of the symbol. Throws on failure, like cancelAllOrders. */
  async cancelAllAlgo(symbol: string): Promise<void> {
    await this.request('DELETE', '/fapi/v1/algoOpenOrders', { symbol })
  }

  /** Cancel one algo order (a stop being replaced by a trailed one). Throws on failure, so the caller can log it. */
  async cancelAlgo(symbol: string, algoId: number): Promise<void> {
    await this.request('DELETE', '/fapi/v1/algoOrder', { symbol, algoId })
  }

  /** Whole account, as the Binance panel shows it (balances and positions). */
  async account(): Promise<unknown> {
    const p: Params = {}
    MIRROR.add(p)
    return this.request('GET', '/fapi/v2/account', p)
  }

  /**
   * Every open regular order (limits, take-profits): all symbols, or one
   * symbol's. One symbol's answer must be a list (the pre-entry check reads
   * "none" from it), else it throws.
   */
  async openOrders(symbol?: string): Promise<unknown> {
    const r = await this.request('GET', '/fapi/v1/openOrders', symbol ? { symbol } : {})
    if (symbol && !Array.isArray(r)) throw new Error('openOrders: unexpected response')
    return r
  }

  /**
   * This symbol's working algo orders (stops). An answer that is not a list
   * throws rather than reading as "none": the stop check (trader.ts) would
   * otherwise place a new stop on every tick.
   */
  async openAlgo(symbol: string): Promise<AlgoOrder[]> {
    const r = (await this.request('GET', '/fapi/v1/openAlgoOrders', { symbol })) as unknown
    const list = Array.isArray(r) ? r : (r as { orders?: unknown })?.orders
    if (!Array.isArray(list)) throw new Error('openAlgoOrders: unexpected response')
    return list as AlgoOrder[]
  }

  /** Funding paid (negative) or received (positive) on `symbol` in [startTime, endTime], USDT. */
  async funding(symbol: string, startTime: number, endTime: number): Promise<number> {
    const rows = (await this.request('GET', '/fapi/v1/income', { symbol, incomeType: 'FUNDING_FEE', startTime, endTime, limit: 1000 })) as Array<{ income: string; asset: string }>
    return rows.filter((x) => x.asset === 'USDT').reduce((a, x) => a + Number(x.income), 0)
  }

  /**
   * This symbol's fills from startTime. Binance answers at most 7 days per
   * request (from startTime when no endTime is sent): a longer span is read in
   * 7-day windows by the caller (trader.ts fillsBetween).
   */
  async fills(symbol: string, startTime: number, endTime?: number): Promise<Fill[]> {
    const rows = (await this.request('GET', '/fapi/v1/userTrades', { symbol, startTime, endTime, limit: 1000 })) as Array<Record<string, string | number | boolean>>
    return rows.map((x) => ({
      id: Number(x.id),
      orderId: Number(x.orderId),
      time: Number(x.time),
      side: x.side as 'BUY' | 'SELL',
      price: Number(x.price),
      qty: Number(x.qty),
      realizedPnl: Number(x.realizedPnl),
      commission: Number(x.commission),
      commissionAsset: String(x.commissionAsset),
    }))
  }
}

function toPosition(symbol: string, p: Record<string, string>): Position {
  return {
    symbol,
    amt: Number(p.positionAmt || 0),
    entry: Number(p.entryPrice || 0),
    mark: Number(p.markPrice || 0),
    unrealized: Number(p.unRealizedProfit || 0),
  }
}

const finite = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

/** A USDT-margined contract: perpetual (BTCUSDT) or dated (BTCUSDT_250328). */
const USDT_SYMBOL = /USDT(_\d+)?$/

/**
 * USDT equity from one /fapi/v2/account response, or null when any part is
 * missing, non-finite or inconsistent.
 *
 * Why this endpoint: /fapi/v2/balance only carries `crossUnPnl`, the P&L of
 * CROSS positions, and every bot position is ISOLATED, so its open losses never
 * showed. /fapi/v2/account's per-asset USDT row has `walletBalance` (which
 * already holds the isolated margin: no double count) and `unrealizedProfit`
 * (every USDT position, cross and isolated), in the same snapshot as its
 * `positions`. The per-asset row is used, not totalWalletBalance /
 * totalUnrealizedProfit, which in multi-assets mode are USD sums over every
 * asset. The open positions' own unrealizedProfit is the cross-check: each must
 * be readable and together they must match the asset's figure (within 0.5
 * USDT + 0.01% of the wallet), otherwise the P&L is not trusted. Null makes
 * risk.ts checkLimits pause new entries for the tick; open positions are still
 * managed.
 */
export function usdtEquity(raw: unknown): number | null {
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!a || !Array.isArray(a.assets) || !Array.isArray(a.positions)) return null
  const u = (a.assets as Array<Record<string, unknown>>).find((x) => x?.asset === 'USDT')
  const wallet = finite(u?.walletBalance)
  const upnl = finite(u?.unrealizedProfit)
  if (wallet == null || upnl == null) return null
  let sum = 0
  for (const p of a.positions as Array<Record<string, unknown>>) {
    if (!p || typeof p !== 'object') return null
    if (!USDT_SYMBOL.test(String(p.symbol ?? ''))) continue
    const amt = finite(p.positionAmt)
    if (amt == null) return null
    if (amt === 0) continue
    const pnl = finite(p.unrealizedProfit ?? p.unRealizedProfit)
    if (pnl == null) return null
    sum += pnl
  }
  if (Math.abs(sum - upnl) > 0.5 + 1e-4 * Math.abs(wallet)) return null
  const v = wallet + upnl
  return Number.isFinite(v) ? v : null
}

/**
 * The positions of every market, read with ONE request and shared by all
 * traders in a tick, instead of one positionRisk request per market.
 *
 * Safety: the book is cleared at the start of every tick (bot.ts), so a read
 * never crosses ticks, and within a tick it is refreshed once it is older than
 * maxAgeMs. Traders use it only for their first read of the tick, before they
 * act; every read after one of their own orders asks the exchange for that
 * market alone. A market missing from the read, or a failed read, gives null:
 * the trader then reads its own market as before — never an assumed "flat".
 */
export class PositionBook {
  /** Requests sent (for tests and the run log). */
  reads = 0
  private readAll: () => Promise<Position[]>
  private maxAgeMs: number
  private clock: () => number
  private at = -Infinity
  private p: Promise<Map<string, Position>> | null = null

  constructor(readAll: () => Promise<Position[]>, o: { maxAgeMs?: number; now?: () => number } = {}) {
    this.readAll = readAll
    this.maxAgeMs = o.maxAgeMs ?? 5_000
    this.clock = o.now ?? Date.now
  }

  /** Drop what is held: the next get() reads again. */
  clear(): void {
    this.p = null
  }

  async get(symbol: string): Promise<Position | null> {
    const now = this.clock()
    if (!this.p || now - this.at > this.maxAgeMs) {
      this.at = now
      this.reads++
      this.p = this.readAll().then((rows) => new Map(rows.map((r) => [r.symbol, r])))
    }
    try {
      return (await this.p).get(symbol) ?? null
    } catch {
      return null
    }
  }
}

/** Round down to the exchange step, formatted to its precision. */
export function roundStep(v: number, step: number, precision: number): string {
  const n = Math.floor(v / step + 1e-9) * step
  return n.toFixed(Math.max(0, precision))
}

/** Round to the nearest tick, formatted to its precision. */
export function roundTick(v: number, tick: number, precision: number): string {
  return (Math.round(v / tick) * tick).toFixed(Math.max(0, precision))
}
