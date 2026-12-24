// Pure maths for the Pro Desk live liquidations board: reading each
// exchange's frames into one shape, minute buckets for the rolling totals,
// the tape and the session's biggest print. No sockets, no DOM.
import { parseForceOrder } from '../../liquidations/liqMath'

export type Exchange = 'binance' | 'bybit' | 'okx'
export const EXCHANGES: Exchange[] = ['binance', 'bybit', 'okx']
export const EX_LABEL: Record<Exchange, string> = { binance: 'Binance', bybit: 'Bybit', okx: 'OKX' }

/** One liquidation. `side` is the position that was liquidated. */
export type LiveLiq = { ex: Exchange; sym: string; side: 'long' | 'short'; usd: number; price: number; t: number }

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

/** Binance forceOrder `o` object (SELL order = long liquidated). Reuses the chart's parser. */
export function fromBinance(o: unknown): LiveLiq | null {
  const e = parseForceOrder(o)
  return e ? { ex: 'binance', sym: e.sym, side: e.side, usd: e.usd, price: e.price, t: e.t } : null
}

/**
 * Bybit v5 allLiquidation.<SYMBOL> push. Bybit's docs: "When you receive a
 * Buy update, this means that a long position has been liquidated". `v` is
 * size in coin, `p` the bankruptcy price.
 */
export function fromBybit(msg: unknown): LiveLiq[] {
  const m = msg as { topic?: unknown; data?: unknown }
  if (!m || typeof m.topic !== 'string' || !m.topic.startsWith('allLiquidation.') || !Array.isArray(m.data)) return []
  const out: LiveLiq[] = []
  for (const d of m.data as Record<string, unknown>[]) {
    const price = num(d?.p)
    const qty = num(d?.v)
    const t = num(d?.T)
    if (!(price > 0) || !(qty > 0) || !(t > 0) || (d.S !== 'Buy' && d.S !== 'Sell')) continue
    out.push({ ex: 'bybit', sym: String(d.s ?? ''), side: d.S === 'Buy' ? 'long' : 'short', usd: price * qty, price, t })
  }
  return out
}

/** OKX contract spec: linear contracts are `ctVal` coins each, inverse ones `ctVal` USD. */
export type OkxSpec = { ctVal: number; inverse: boolean }

/** OKX /public/instruments?instType=SWAP → spec by instId. */
export function parseOkxInstruments(raw: unknown): Map<string, OkxSpec> {
  const out = new Map<string, OkxSpec>()
  const list = (raw as { data?: unknown })?.data
  if (!Array.isArray(list)) return out
  for (const r of list as Record<string, unknown>[]) {
    const ctVal = num(r?.ctVal) * (num(r?.ctMult) || 1)
    if (typeof r?.instId === 'string' && ctVal > 0) out.set(r.instId, { ctVal, inverse: r.ctType === 'inverse' })
  }
  return out
}

/**
 * OKX liquidation-orders push. `sz` is in contracts, so USD needs the
 * instrument's contract size; instruments with no known spec are skipped
 * rather than guessed. posSide names the liquidated position; in net mode
 * it is "net" and a sell closes a long.
 */
export function fromOkx(msg: unknown, specs: Map<string, OkxSpec>): LiveLiq[] {
  const m = msg as { arg?: { channel?: unknown }; data?: unknown }
  if (!m || m.arg?.channel !== 'liquidation-orders' || !Array.isArray(m.data)) return []
  const out: LiveLiq[] = []
  for (const row of m.data as Record<string, unknown>[]) {
    const id = String(row?.instId ?? '')
    const spec = specs.get(id)
    if (!spec || !Array.isArray(row.details)) continue
    for (const d of row.details as Record<string, unknown>[]) {
      const price = num(d?.bkPx)
      const sz = num(d?.sz)
      const t = num(d?.ts)
      if (!(price > 0) || !(sz > 0) || !(t > 0)) continue
      const side = d.posSide === 'long' || d.posSide === 'short' ? d.posSide : d.side === 'sell' ? 'long' : 'short'
      const usd = spec.inverse ? sz * spec.ctVal : sz * spec.ctVal * price
      out.push({ ex: 'okx', sym: id.replace(/-SWAP$/, '').replace('-', ''), side, usd, price, t })
    }
  }
  return out
}

// ---- rolling totals ---------------------------------------------------------

export const MINUTE = 60_000
/** 24h of minute buckets per exchange and side. */
export const KEEP_MIN = 1440

/** minute index → [long USD, short USD, count]. */
export type Buckets = Map<number, [number, number, number]>
export type Book = Record<Exchange, Buckets>

export const emptyBook = (): Book => ({ binance: new Map(), bybit: new Map(), okx: new Map() })

/** Add one liquidation to its minute; buckets older than 24h before `now` are dropped. */
export function addToBook(book: Book, e: LiveLiq, now: number): void {
  const m = Math.floor(e.t / MINUTE)
  const nowM = Math.floor(now / MINUTE)
  if (m <= nowM - KEEP_MIN) return
  const b = book[e.ex]
  const cell = b.get(m) ?? [0, 0, 0]
  if (e.side === 'long') cell[0] += e.usd
  else cell[1] += e.usd
  cell[2]++
  b.set(m, cell)
  // Prune now and then, not on every print: the map is small either way.
  if (b.size > KEEP_MIN + 60) for (const k of b.keys()) if (k <= nowM - KEEP_MIN) b.delete(k)
}

export type Totals = { long: number; short: number; n: number }

/**
 * Totals per exchange from `from` (ms) on. Minute-resolution: the first
 * minute counts whole, so a 1h window may include up to one extra minute.
 */
export function totalsSince(book: Book, from: number): Record<Exchange, Totals> {
  const fromM = Math.floor(from / MINUTE)
  const out = {} as Record<Exchange, Totals>
  for (const ex of EXCHANGES) {
    const t: Totals = { long: 0, short: 0, n: 0 }
    for (const [m, c] of book[ex]) {
      if (m < fromM) continue
      t.long += c[0]
      t.short += c[1]
      t.n += c[2]
    }
    out[ex] = t
  }
  return out
}

export function sumTotals(by: Record<Exchange, Totals>): Totals {
  const s: Totals = { long: 0, short: 0, n: 0 }
  for (const ex of EXCHANGES) {
    s.long += by[ex].long
    s.short += by[ex].short
    s.n += by[ex].n
  }
  return s
}

/** Newest-first tape, capped. */
export function pushTape(tape: LiveLiq[], e: LiveLiq, max: number): LiveLiq[] {
  const next = [e, ...tape]
  // Frames can arrive slightly out of order across venues; keep newest first.
  if (tape.length && e.t < tape[0].t) next.sort((a, b) => b.t - a.t)
  return next.length > max ? next.slice(0, max) : next
}

/** First `n` tape rows at or above `minUsd`. */
export function filterTape(tape: LiveLiq[], minUsd: number, n: number): LiveLiq[] {
  const out: LiveLiq[] = []
  for (const e of tape) {
    if (e.usd >= minUsd) out.push(e)
    if (out.length >= n) break
  }
  return out
}

export const biggest = (cur: LiveLiq | null, e: LiveLiq): LiveLiq => (!cur || e.usd > cur.usd ? e : cur)
