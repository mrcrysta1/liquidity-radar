// Order-flow recorder: samples the order-flow features Binance keeps no
// history of, a few times per 4h bar per market, and writes one narrow row per
// market per bar to orderflow_bars (sql/015_orderflow_bars.sql). Data
// collection only: nothing trades on it. BOT_RECORD_ORDERFLOW=1 turns it on.
//
// Per market, BAR_SAMPLES times per bar (staggered 5 s apart across markets,
// the last one ~30 s before the close):
//   spot  /api/v3/depth (limit 1000, 5000 once 1000 does not reach ±2 %;
//         weight 50 / 250) and /api/v3/aggTrades (latest 1000, weight 4) on
//         the region-free data host — works on GitHub's US runners
//   perp  /fapi/v1/depth (limit 1000, weight 20), /fapi/v1/premiumIndex,
//         /fapi/v1/openInterest and /futures/data/globalLongShortAccountRatio
//         on fapi.binance.com — HTTP 451 from US hosts: after a 451/403 the
//         perp part is skipped for an hour and stays null
// and one all-market !forceOrder@arr socket for liquidations (also blocked in
// the US: liq_cover 0 → nulls).
//
// It never blocks or throws into the trading path: tick() only schedules,
// samples run one at a time in the background, errors are logged.
import type { Db } from '../db.ts'
import { SPOT_REST } from '../binance.ts'
import { FUTURES_ONLY } from './data.ts'

export const BAR_SAMPLES = 8
export const SPOT_BANDS = [0.005, 0.01, 0.02] as const
/** The perp REST book stops at 1000 levels (BTC: ~±0.27 %), so its bands are narrower. */
export const FUT_BANDS = [0.001, 0.0025] as const
export const FAPI = 'https://fapi.binance.com'
export const LIQ_URL = 'wss://fstream.binance.com/market/ws/!forceOrder@arr'

/**
 * A trade at or above this notional (USD) is a whale trade. Fixed per market
 * on purpose: changing it would break the series. Tiers by liquidity.
 */
export function whaleUsd(symbol: string): number {
  if (symbol === 'BTCUSDT' || symbol === 'ETHUSDT') return 100_000
  if (['SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT'].includes(symbol)) return 50_000
  return 20_000
}

type Level = [string | number, string | number]

export interface Bands {
  mid: number
  spreadBp: number
  /** USD resting within each band, per side; null when the book did not reach the band edge. */
  bid: Array<number | null>
  ask: Array<number | null>
}

/**
 * USD resting on each side within ±band of mid. A band counts only when the
 * returned book reaches its edge (or the book came back shorter than the limit
 * asked for, i.e. it is the whole book).
 */
export function bookBands(bids: Level[], asks: Level[], bands: readonly number[], limit: number): Bands | null {
  if (!bids?.length || !asks?.length) return null
  const bb = Number(bids[0][0])
  const ba = Number(asks[0][0])
  if (!(bb > 0) || !(ba > bb)) return null
  const mid = (bb + ba) / 2
  const side = (lv: Level[], dir: 1 | -1) => {
    const deepest = Number(lv[lv.length - 1][0])
    const whole = lv.length < limit
    return bands.map((b) => {
      const edge = mid * (1 - dir * b)
      const reached = whole || (dir === 1 ? deepest <= edge : deepest >= edge)
      if (!reached) return null
      let usd = 0
      for (const [p, q] of lv) {
        const px = Number(p)
        if (dir === 1 ? px < edge : px > edge) break
        usd += px * Number(q)
      }
      return usd
    })
  }
  return { mid, spreadBp: ((ba - bb) / mid) * 1e4, bid: side(bids, 1), ask: side(asks, -1) }
}

export interface AggTrade {
  a: number
  p: string | number
  q: string | number
  T: number
  /** Buyer is the maker: the taker sold. */
  m: boolean
}

export interface TradeSplit {
  usd: number
  spanS: number
  whBuy: number
  whSell: number
  whN: number
  lastId: number
}

/** Trades after afterId only (samples overlap on quiet markets), split into whale buys and sells. */
export function tradeSplit(trades: AggTrade[], afterId: number | null, whale: number): TradeSplit | null {
  const fresh = (trades ?? []).filter((t) => afterId == null || t.a > afterId)
  if (!trades?.length) return null
  const out: TradeSplit = { usd: 0, spanS: 0, whBuy: 0, whSell: 0, whN: 0, lastId: Math.max(afterId ?? -1, ...trades.map((t) => t.a)) }
  if (!fresh.length) return out
  for (const t of fresh) {
    const usd = Number(t.p) * Number(t.q)
    out.usd += usd
    if (usd >= whale) {
      out.whN++
      if (t.m) out.whSell += usd
      else out.whBuy += usd
    }
  }
  out.spanS = (Math.max(...fresh.map((t) => t.T)) - Math.min(...fresh.map((t) => t.T))) / 1000
  return out
}

/** A forced order off !forceOrder@arr: symbol, time, USD, and whether a long was liquidated (a SELL order). */
export function parseLiq(msg: unknown): { s: string; T: number; usd: number; long: boolean } | null {
  const o = (msg as { o?: Record<string, unknown> } | null)?.o
  if (!o || typeof o.s !== 'string') return null
  const px = Number(o.ap) > 0 ? Number(o.ap) : Number(o.p)
  const q = Number(o.z) > 0 ? Number(o.z) : Number(o.q)
  const usd = px * q
  if (!(usd > 0)) return null
  return { s: o.s, T: Number(o.T) || Date.now(), usd, long: o.S === 'SELL' }
}

/** Running sum and count; avg() is null with no samples. */
class Avg {
  sum = 0
  n = 0
  add(v: number | null | undefined): void {
    if (v != null && Number.isFinite(v)) {
      this.sum += v
      this.n++
    }
  }
  avg(): number | null {
    return this.n ? this.sum / this.n : null
  }
}

class Acc {
  nSpot = 0
  nFut = 0
  sb = [new Avg(), new Avg(), new Avg(), new Avg(), new Avg(), new Avg()] // bid05 ask05 bid1 ask1 bid2 ask2
  sbSpread = new Avg()
  sbImb1Last: number | null = null
  tr: TradeSplit | null = null
  fb = [new Avg(), new Avg(), new Avg(), new Avg()] // bid01 ask01 bid025 ask025
  fbSpread = new Avg()
  oiUsd: number | null = null
  premium = new Avg()
  ls = new Avg()
  liqLong = 0
  liqShort = 0
  liqN = 0
}

export const COLUMNS = [
  'symbol', 'bar_open', 'n_spot', 'n_fut',
  'sb_bid05', 'sb_ask05', 'sb_bid1', 'sb_ask1', 'sb_bid2', 'sb_ask2', 'sb_spread_bp', 'sb_imb1_last',
  'tr_usd', 'tr_span_s', 'wh_buy_usd', 'wh_sell_usd', 'wh_n',
  'fb_bid01', 'fb_ask01', 'fb_bid025', 'fb_ask025', 'fb_spread_bp', 'oi_usd', 'premium_bp', 'ls_ratio',
  'liq_long_usd', 'liq_short_usd', 'liq_n', 'liq_cover',
] as const
export type Row = Record<(typeof COLUMNS)[number], string | number | null>

const r4 = (v: number | null) => (v == null ? null : Math.round(v * 1e4) / 1e4)

function toRow(symbol: string, barOpen: number, a: Acc, liqCover: number): Row {
  const liqOn = liqCover > 0
  return {
    symbol,
    bar_open: new Date(barOpen).toISOString(),
    n_spot: a.nSpot,
    n_fut: a.nFut,
    sb_bid05: a.sb[0].avg(),
    sb_ask05: a.sb[1].avg(),
    sb_bid1: a.sb[2].avg(),
    sb_ask1: a.sb[3].avg(),
    sb_bid2: a.sb[4].avg(),
    sb_ask2: a.sb[5].avg(),
    sb_spread_bp: r4(a.sbSpread.avg()),
    sb_imb1_last: r4(a.sbImb1Last),
    tr_usd: a.tr ? a.tr.usd : null,
    tr_span_s: a.tr ? a.tr.spanS : null,
    wh_buy_usd: a.tr ? a.tr.whBuy : null,
    wh_sell_usd: a.tr ? a.tr.whSell : null,
    wh_n: a.tr ? a.tr.whN : null,
    fb_bid01: a.fb[0].avg(),
    fb_ask01: a.fb[1].avg(),
    fb_bid025: a.fb[2].avg(),
    fb_ask025: a.fb[3].avg(),
    fb_spread_bp: r4(a.fbSpread.avg()),
    oi_usd: a.oiUsd,
    premium_bp: r4(a.premium.avg()),
    ls_ratio: r4(a.ls.avg()),
    liq_long_usd: liqOn ? a.liqLong : null,
    liq_short_usd: liqOn ? a.liqShort : null,
    liq_n: liqOn ? a.liqN : null,
    liq_cover: liqOn ? r4(liqCover) : null,
  }
}

/** One multi-row insert; a row already there for (symbol, bar_open) is kept. */
export async function saveRows(db: Pick<Db, 'query'>, rows: Row[]): Promise<void> {
  if (!rows.length) return
  const vals: unknown[] = []
  const tuples = rows.map((r) => '(' + COLUMNS.map((c) => (vals.push(r[c]), '$' + vals.length)).join(', ') + ')')
  await db.query(`insert into orderflow_bars (${COLUMNS.join(', ')}) values ${tuples.join(', ')} on conflict (symbol, bar_open) do nothing`, vals)
}

interface WsLike {
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
  close(): void
}
type WsCtor = new (url: string) => WsLike

export interface RecorderOptions {
  stepMs?: number
  samples?: number
  staggerMs?: number
  fetch?: typeof fetch
  spotHosts?: string[]
  fapi?: string
  /** null: no liquidation stream. Default: the global WebSocket (Node 22+). */
  WebSocket?: WsCtor | null
  liqUrl?: string
  write: (rows: Row[]) => Promise<void>
  log?: (msg: string) => void
  now?: () => number
}

interface Job {
  symbol: string
  bar: number
}

export class OrderflowRecorder {
  readonly symbols: string[]
  private o: Required<Omit<RecorderOptions, 'WebSocket'>> & { WebSocket: WsCtor | null }
  private bars = new Map<number, Map<string, Acc>>()
  private lastDue = new Map<string, number>()
  private queue: Job[] = []
  private running: Promise<void> | null = null
  private spotLimit = new Map<string, number>()
  private lastAggId = new Map<string, number>()
  private spotPauseUntil = 0
  private futBlockedUntil = 0
  private futBlockedLogged = false
  private ws: WsLike | null = null
  private wsRetry = 0
  private wsTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  /** Liquidation stream up-time, [start, end | null]. */
  private up: Array<[number, number | null]> = []
  private writing: Promise<void>[] = []
  /** Requests made (tests and logs). */
  requests = 0

  constructor(symbols: string[], opts: RecorderOptions) {
    this.symbols = [...symbols]
    this.o = {
      stepMs: 14_400_000,
      samples: BAR_SAMPLES,
      staggerMs: 5_000,
      fetch: (...a) => fetch(...a),
      spotHosts: SPOT_REST,
      fapi: FAPI,
      liqUrl: LIQ_URL,
      log: (m) => console.warn(new Date().toISOString(), 'orderflow:', m),
      now: () => Date.now(),
      ...opts,
      WebSocket: opts.WebSocket === undefined ? ((globalThis as { WebSocket?: WsCtor }).WebSocket ?? null) : opts.WebSocket,
    }
  }

  /** The due time of sample k of the bar opening at barOpen for market i. Every due time lies inside its bar. */
  dueAt(barOpen: number, k: number, i: number): number {
    const { stepMs, samples, staggerMs } = this.o
    const lead = this.symbols.length * staggerMs + 30_000
    return barOpen + ((k + 1) * stepMs) / samples - lead + i * staggerMs
  }

  /**
   * Called from the bot's tick; returns at once. Queues the samples that are
   * due, starts the background worker, writes the bars that have closed.
   */
  tick(now = this.o.now()): void {
    try {
      if (!this.stopped && this.o.WebSocket && !this.ws && !this.wsTimer) this.connect()
      const { stepMs, samples } = this.o
      const slot = stepMs / samples
      this.symbols.forEach((symbol, i) => {
        // The latest due time <= now: this bar's, or the previous bar's last.
        let bar = Math.floor(now / stepMs) * stepMs
        let k = Math.floor((now - this.dueAt(bar, 0, i)) / slot)
        if (k < 0) {
          bar -= stepMs
          k = samples - 1
        }
        k = Math.min(k, samples - 1)
        const due = this.dueAt(bar, k, i)
        const prev = this.lastDue.get(symbol)
        if (prev != null && due <= prev) return
        this.lastDue.set(symbol, due)
        // Started late (or a long tick): a stale slot, or one in a bar already over, is skipped.
        if (now - due > slot / 2 || now >= bar + stepMs) return
        this.queue.push({ symbol, bar })
      })
      if (this.queue.length && !this.running) {
        this.running = this.drain().finally(() => {
          this.running = null
        })
      }
      this.flush(now)
    } catch (e) {
      this.o.log('tick: ' + (e as Error).message)
    }
  }

  /** Resolves when the queued samples and writes are done (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running || this.writing.length) {
      await this.running
      await Promise.all(this.writing)
    }
  }

  stop(): void {
    this.stopped = true
    if (this.wsTimer) clearTimeout(this.wsTimer)
    this.wsTimer = null
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      try {
        ws.close()
      } catch {
        /* ignore */
      }
    }
    this.markDown(this.o.now())
  }

  private acc(bar: number, symbol: string): Acc {
    let m = this.bars.get(bar)
    if (!m) this.bars.set(bar, (m = new Map()))
    let a = m.get(symbol)
    if (!a) m.set(symbol, (a = new Acc()))
    return a
  }

  private async drain(): Promise<void> {
    while (this.queue.length) {
      const job = this.queue.shift()!
      // Taken after the bar closed: it would describe the next bar. Skipped.
      if (this.o.now() >= job.bar + this.o.stepMs) continue
      try {
        await this.sample(job)
      } catch (e) {
        this.o.log(`${job.symbol}: ${(e as Error).message}`)
      }
    }
  }

  private async get(url: string): Promise<unknown> {
    this.requests++
    const r = await this.o.fetch(url, { signal: AbortSignal.timeout(10_000) })
    if (!r.ok) {
      const err = new Error(`${url.replace(/\?.*/, '')} → HTTP ${r.status}`) as Error & { status?: number; retryAfter?: number }
      err.status = r.status
      err.retryAfter = Number(r.headers?.get?.('retry-after')) || 0
      throw err
    }
    return r.json()
  }

  private async spot(path: string): Promise<unknown> {
    let err: unknown
    for (const h of this.o.spotHosts) {
      try {
        return await this.get(h + path)
      } catch (e) {
        err = e
        const s = (e as { status?: number }).status
        // Rate limited: stop spot sampling for a while so the bot's own kline requests are never squeezed.
        if (s === 429 || s === 418) {
          this.spotPauseUntil = this.o.now() + Math.max(60, (e as { retryAfter?: number }).retryAfter || 0) * 1000
          break
        }
      }
    }
    throw err
  }

  private async sample({ symbol, bar }: Job): Promise<void> {
    const a = this.acc(bar, symbol)
    const now = this.o.now()
    // Perpetual-only markets (gold) have no spot book.
    if (now >= this.spotPauseUntil && !FUTURES_ONLY.has(symbol)) await this.sampleSpot(symbol, a)
    if (now >= this.futBlockedUntil) await this.sampleFut(symbol, a)
  }

  private async sampleSpot(symbol: string, a: Acc): Promise<void> {
    const limit = this.spotLimit.get(symbol) ?? 1000
    let ok = false
    try {
      const d = (await this.spot(`/api/v3/depth?symbol=${symbol}&limit=${limit}`)) as { bids: Level[]; asks: Level[] }
      const b = bookBands(d.bids, d.asks, SPOT_BANDS, limit)
      if (b) {
        ok = true
        b.bid.forEach((v, j) => a.sb[2 * j].add(v))
        b.ask.forEach((v, j) => a.sb[2 * j + 1].add(v))
        a.sbSpread.add(b.spreadBp)
        const [bid1, ask1] = [b.bid[1], b.ask[1]]
        if (bid1 != null && ask1 != null && bid1 + ask1 > 0) a.sbImb1Last = (bid1 - ask1) / (bid1 + ask1)
        // ±2 % not reached: a deeper book from the next sample on.
        if (limit < 5000 && (b.bid[2] == null || b.ask[2] == null)) this.spotLimit.set(symbol, 5000)
      }
    } catch (e) {
      this.o.log(`${symbol} spot depth: ${(e as Error).message}`)
    }
    try {
      const t = (await this.spot(`/api/v3/aggTrades?symbol=${symbol}&limit=1000`)) as AggTrade[]
      const s = tradeSplit(Array.isArray(t) ? t : [], this.lastAggId.get(symbol) ?? null, whaleUsd(symbol))
      if (s) {
        ok = true
        this.lastAggId.set(symbol, s.lastId)
        const p = a.tr
        a.tr = p ? { usd: p.usd + s.usd, spanS: p.spanS + s.spanS, whBuy: p.whBuy + s.whBuy, whSell: p.whSell + s.whSell, whN: p.whN + s.whN, lastId: s.lastId } : s
      }
    } catch (e) {
      this.o.log(`${symbol} spot trades: ${(e as Error).message}`)
    }
    if (ok) a.nSpot++
  }

  private async sampleFut(symbol: string, a: Acc): Promise<void> {
    const base = this.o.fapi
    const q = `symbol=${symbol}`
    const settled = await Promise.allSettled([
      this.get(`${base}/fapi/v1/depth?${q}&limit=1000`),
      this.get(`${base}/fapi/v1/premiumIndex?${q}`),
      this.get(`${base}/fapi/v1/openInterest?${q}`),
      this.get(`${base}/futures/data/globalLongShortAccountRatio?${q}&period=5m&limit=1`),
    ])
    const blocked = settled.find((s) => s.status === 'rejected' && [451, 403].includes((s.reason as { status?: number }).status ?? 0))
    if (blocked) {
      // Geo-blocked (GitHub's US runners): skip the perp part for an hour, log once.
      this.futBlockedUntil = this.o.now() + 3_600_000
      if (!this.futBlockedLogged) this.o.log(`perp data unavailable (${((blocked as PromiseRejectedResult).reason as Error).message}) — perp columns stay null; retried hourly`)
      this.futBlockedLogged = true
      return
    }
    if (this.futBlockedLogged) this.o.log('perp data reachable again')
    this.futBlockedLogged = false
    const val = <T>(i: number): T | null => (settled[i].status === 'fulfilled' ? ((settled[i] as PromiseFulfilledResult<unknown>).value as T) : null)
    let ok = false
    const d = val<{ bids: Level[]; asks: Level[] }>(0)
    const b = d ? bookBands(d.bids, d.asks, FUT_BANDS, 1000) : null
    if (b) {
      ok = true
      b.bid.forEach((v, j) => a.fb[2 * j].add(v))
      b.ask.forEach((v, j) => a.fb[2 * j + 1].add(v))
      a.fbSpread.add(b.spreadBp)
    }
    const pi = val<{ markPrice?: string; indexPrice?: string }>(1)
    const mark = Number(pi?.markPrice)
    const index = Number(pi?.indexPrice)
    if (mark > 0 && index > 0) {
      ok = true
      a.premium.add(((mark - index) / index) * 1e4)
    }
    const oi = Number(val<{ openInterest?: string }>(2)?.openInterest)
    if (oi > 0 && mark > 0) {
      ok = true
      a.oiUsd = oi * mark
    }
    const ls = Number(val<Array<{ longShortRatio?: string }>>(3)?.[0]?.longShortRatio)
    if (ls > 0) {
      ok = true
      a.ls.add(ls)
    }
    if (ok) a.nFut++
  }

  private connect(): void {
    const Ws = this.o.WebSocket!
    let ws: WsLike
    try {
      ws = new Ws(this.o.liqUrl)
    } catch (e) {
      this.o.log('liquidation stream: ' + (e as Error).message)
      this.reconnectLater()
      return
    }
    this.ws = ws
    ws.onopen = () => {
      this.wsRetry = 0
      this.markUp(this.o.now())
    }
    ws.onmessage = (ev) => {
      let msg: unknown
      try {
        msg = JSON.parse(String(ev.data))
      } catch {
        return
      }
      const l = parseLiq(msg)
      if (!l || !this.symbols.includes(l.s)) return
      const a = this.acc(Math.floor(l.T / this.o.stepMs) * this.o.stepMs, l.s)
      if (l.long) a.liqLong += l.usd
      else a.liqShort += l.usd
      a.liqN++
    }
    ws.onerror = () => {}
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.markDown(this.o.now())
      // Logged on the first failure only (a 451 would otherwise log every few minutes).
      if (this.wsRetry === 0) this.o.log('liquidation stream closed — liquidation columns stay null while it is down; reconnecting')
      this.reconnectLater()
    }
  }

  private reconnectLater(): void {
    if (this.stopped) return
    const wait = Math.min(600_000, 5_000 * 2 ** this.wsRetry++)
    this.wsTimer = setTimeout(() => {
      this.wsTimer = null
      if (!this.stopped) this.connect()
    }, wait)
    this.wsTimer.unref?.()
  }

  private markUp(t: number): void {
    const last = this.up[this.up.length - 1]
    if (!last || last[1] != null) this.up.push([t, null])
  }

  private markDown(t: number): void {
    const last = this.up[this.up.length - 1]
    if (last && last[1] == null) last[1] = t
  }

  /** Fraction of [from, to) the liquidation stream was connected. */
  liqCover(from: number, to: number, now = this.o.now()): number {
    let ms = 0
    for (const [s, e] of this.up) ms += Math.max(0, Math.min(to, e ?? now) - Math.max(from, s))
    return Math.min(1, ms / (to - from))
  }

  /** Writes every bar closed at least 60 s ago (late forced orders) with no sample left to take. */
  private flush(now: number): void {
    const step = this.o.stepMs
    for (const [bar, m] of [...this.bars]) {
      if (now < bar + step + 60_000) continue
      if (this.queue.some((j) => j.bar === bar)) continue
      this.bars.delete(bar)
      const cover = this.liqCover(bar, bar + step, now)
      const rows = [...m].map(([s, a]) => toRow(s, bar, a, cover)).filter((r) => (r.n_spot as number) > 0 || (r.n_fut as number) > 0 || r.liq_cover != null)
      if (!rows.length) continue
      const p = this.o
        .write(rows)
        .catch((e) => this.o.log(`write ${new Date(bar).toISOString()}: ${(e as Error).message}`))
        .finally(() => {
          this.writing = this.writing.filter((x) => x !== p)
        })
      this.writing.push(p)
    }
    // Up-time older than two bars is no longer needed.
    this.up = this.up.filter(([, e]) => e == null || e > now - 2 * step)
  }
}
