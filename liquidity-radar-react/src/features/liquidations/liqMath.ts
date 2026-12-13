// Pure liquidation maths for the chart's Liquidations layer: reading a
// Binance forceOrder frame, the rolling buffer, the size tiers and the
// per-bar aggregation used when markers crowd. No DOM, no state import.
import { coinFloor } from '../whales/whaleMath'
import { fmtUsdShort } from '../whales/whaleDisplay'

/**
 * One forced liquidation as Binance printed it. `side` is the liquidated
 * position: a SELL forced order closes a long, a BUY closes a short.
 */
export interface LiqEvent {
  /** Binance USDⓈ-M symbol (e.g. "BTCUSDT", "1000PEPEUSDT"). */
  sym: string
  side: 'long' | 'short'
  /** Average fill price (the order price if no fill price was sent). */
  price: number
  /** Filled quantity in contract units. */
  qty: number
  /** price × qty. */
  usd: number
  /** Trade time (ms). */
  t: number
}

/** A forceOrder frame's `o` object (or a whole frame / combined-stream frame) → event, or null. */
export function parseForceOrder(frame: unknown): LiqEvent | null {
  if (!frame || typeof frame !== 'object') return null
  const f = frame as Record<string, unknown>
  const data = (f.data && typeof f.data === 'object' ? f.data : f) as Record<string, unknown>
  const o = (data.o && typeof data.o === 'object' ? data.o : data) as Record<string, unknown>
  const sym = typeof o.s === 'string' ? o.s.toUpperCase() : ''
  if (!sym || (o.S !== 'BUY' && o.S !== 'SELL')) return null
  const ap = Number(o.ap)
  const price = ap > 0 ? ap : Number(o.p)
  const z = Number(o.z)
  const qty = z > 0 ? z : Number(o.q)
  const t = Number(o.T) || Number(data.E) || 0
  if (!(price > 0) || !(qty > 0) || !(t > 0)) return null
  return { sym, side: o.S === 'SELL' ? 'long' : 'short', price, qty, usd: price * qty, t }
}

// ---- buffer ---------------------------------------------------------------

export const LIQ_KEEP_MS = 6 * 3600_000
export const LIQ_MAX_PER_SYMBOL = 4000

/**
 * Insert `e` into a time-ordered list (in place), dropping exact duplicates
 * (same time, side, price and qty: a reconnect replaying a frame), anything
 * older than `keepMs` before `now`, and the oldest beyond `max`. True if added.
 */
export function insertLiq(list: LiqEvent[], e: LiqEvent, now: number, keepMs = LIQ_KEEP_MS, max = LIQ_MAX_PER_SYMBOL): boolean {
  if (e.t < now - keepMs) return false
  let i = list.length
  while (i > 0 && list[i - 1].t > e.t) i--
  for (let j = i - 1; j >= 0 && list[j].t === e.t; j--)
    if (list[j].side === e.side && list[j].price === e.price && list[j].qty === e.qty) return false
  list.splice(i, 0, e)
  let cut = 0
  while (cut < list.length && list[cut].t < now - keepMs) cut++
  if (list.length - cut > max) cut = list.length - max
  if (cut) list.splice(0, cut)
  return true
}

/** Long and short liquidation totals (USD) at or after `from`. */
export function liqTotals(list: LiqEvent[], from = 0): { long: number; short: number; n: number } {
  let long = 0
  let short = 0
  let n = 0
  for (const e of list) {
    if (e.t < from) continue
    n++
    if (e.side === 'long') long += e.usd
    else short += e.usd
  }
  return { long, short, n }
}

// ---- tiers ----------------------------------------------------------------

export const LIQ_TIER_COUNT = 4

/**
 * Tier floors (USD) for a chart symbol: BTC $0 / $10K / $100K / $1M, scaled
 * down with the coin's whale floor (ETH $5K / $50K / $500K, large caps $3K…,
 * the rest $2K…).
 */
export function liqTierThresholds(chartSym: string): number[] {
  const k = coinFloor(chartSym) / 50_000
  return [0, 10_000 * k, 100_000 * k, 1_000_000 * k]
}

export function liqTierOf(usd: number, th: number[]): number {
  let t = 0
  for (let i = 1; i < th.length; i++) if (usd >= th[i]) t = i
  return t
}

/** "<$10K", "$10K+", "$100K+", "$1M+" for a coin's tier floors. */
export function liqTierLabels(th: number[]): string[] {
  return th.map((v, i) => (i === 0 ? '<' + fmtUsdShort(th[1]) : fmtUsdShort(v) + '+'))
}

/** Marker half-size (px) per tier. */
export const LIQ_TIER_R = [3, 4.5, 6.5, 9]

// ---- aggregation ----------------------------------------------------------

/** A liquidation placed on the pane (spot units, pixel position). */
export interface PlacedLiq {
  bar: number
  x: number
  y: number
  side: 'long' | 'short'
  usd: number
  qty: number
  price: number
  t: number
}

/** What is drawn: one liquidation or several merged (n > 1). */
export interface LiqMarker extends PlacedLiq {
  n: number
  /** Price range and time range of the merged liquidations. */
  pLo: number
  pHi: number
  t1: number
}

/**
 * Merge liquidations per bar and side when they crowd: with more than
 * `maxPerBarSide` in one bar and side, or bars narrower than `minBarPx`, the
 * bar's side becomes one marker at the USD-weighted price; otherwise markers
 * within `px` pixels vertically of each other merge. Totals are exact sums.
 */
export function aggregateLiqs(
  list: PlacedLiq[],
  opts: { maxPerBarSide: number; px: number; barPx: number; minBarPx: number },
): LiqMarker[] {
  const groups = new Map<string, PlacedLiq[]>()
  for (const p of list) {
    const k = p.bar + (p.side === 'long' ? 'L' : 'S')
    const g = groups.get(k)
    if (g) g.push(p)
    else groups.set(k, [p])
  }
  const out: LiqMarker[] = []
  const merge = (g: PlacedLiq[]): LiqMarker => {
    let usd = 0
    let qty = 0
    let wy = 0
    let pLo = Infinity
    let pHi = -Infinity
    let t0 = Infinity
    let t1 = -Infinity
    let x = 0
    for (const p of g) {
      usd += p.usd
      qty += p.qty
      wy += p.y * p.usd
      x += p.x
      pLo = Math.min(pLo, p.price)
      pHi = Math.max(pHi, p.price)
      t0 = Math.min(t0, p.t)
      t1 = Math.max(t1, p.t)
    }
    return {
      bar: g[0].bar,
      side: g[0].side,
      x: x / g.length,
      y: usd > 0 ? wy / usd : g[0].y,
      usd,
      qty,
      price: qty > 0 ? usd / qty : g[0].price,
      t: t0,
      t1,
      n: g.length,
      pLo,
      pHi,
    }
  }
  for (const g of groups.values()) {
    if (g.length > opts.maxPerBarSide || opts.barPx < opts.minBarPx) {
      out.push(merge(g))
      continue
    }
    const byY = g.slice().sort((a, b) => a.y - b.y)
    let run: PlacedLiq[] = [byY[0]]
    for (let i = 1; i < byY.length; i++) {
      if (byY[i].y - run[run.length - 1].y <= opts.px) run.push(byY[i])
      else {
        out.push(merge(run))
        run = [byY[i]]
      }
    }
    out.push(merge(run))
  }
  // Biggest first: drawn first, so smaller markers stay visible on top.
  return out.sort((a, b) => b.usd - a.usd)
}
