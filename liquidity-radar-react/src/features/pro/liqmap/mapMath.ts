// Pure maths for the Pro Desk Liquidation Map (CoinGlass-style ESTIMATE).
//
// Method: every period where Binance open interest rose, the new contracts
// are treated as positions opened at that candle's typical price. They are
// split long/short by that period's taker buy/sell volume (or the account
// long/short ratio when taker data is missing), then spread across leverage
// tiers. Each (side, tier) slice implies a liquidation price. A later candle
// trading through that price removes it (those positions are gone), and a
// fall in open interest shrinks every level by the same fraction.
//
// Why not features/analysis/liqHeatmap/engine.ts: that engine sizes levels by
// candle volume with a decay and keeps one blended grid for a time×price
// heatmap. This map needs real OI deltas in USD and levels kept per side and
// per tier, so only its LeverageTier shape is shared.
import type { LeverageTier } from '../../analysis/liqHeatmap/engine'

export type { LeverageTier }

/** Default tier mix: 10x/25x/50x/100x at 30/30/25/15%. */
export const DEFAULT_TIERS: LeverageTier[] = [
  { lev: 10, weight: 0.3 },
  { lev: 25, weight: 0.3 },
  { lev: 50, weight: 0.25 },
  { lev: 100, weight: 0.15 },
]

/** Maintenance margin assumed in the liquidation formula (0.5%). */
export const MMR = 0.005

export type Side = 'long' | 'short'

export function liqPrice(entry: number, lev: number, side: Side): number {
  return side === 'long' ? entry * (1 - 1 / lev + MMR) : entry * (1 + 1 / lev - MMR)
}

export type MapCandle = { t: number; h: number; l: number; c: number }
/** Open interest snapshot: `coins` is contracts in base coin (sumOpenInterest). */
export type MapOi = { t: number; coins: number }

export type MapInput = {
  candles: MapCandle[]
  oi: MapOi[]
  /** Long share 0..1 of new positions keyed by period open time. */
  longShare: Map<number, number>
  tiers: LeverageTier[]
  /** Latest price; levels already on the wrong side of it are dropped. */
  price: number
}

export type Level = { side: Side; tier: number; entry: number; liq: number; usd: number; t: number }

/** Taker buy ÷ sell ratio → share of new positions that were longs, bounded 0.2..0.8. */
export function shareFromRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0.5
  return Math.max(0.2, Math.min(0.8, ratio / (1 + ratio)))
}

/** Tier weights scaled to sum 1; non-positive or broken weights drop out. */
export function normTiers(tiers: LeverageTier[]): LeverageTier[] {
  const ok = tiers.filter((t) => t.lev > 1 && Number.isFinite(t.weight) && t.weight > 0)
  const sum = ok.reduce((s, t) => s + t.weight, 0)
  return sum > 0 ? ok.map((t) => ({ lev: t.lev, weight: t.weight / sum })) : []
}

/**
 * Outstanding estimated liquidation levels after replaying the window.
 * The OI change between snapshots at T−p and T happened during the candle
 * that opens at T−p, so that candle prices it.
 */
export function buildLevels(inp: MapInput): Level[] {
  const tiers = normTiers(inp.tiers)
  const byT = new Map(inp.candles.map((c) => [c.t, c]))
  const oi = [...inp.oi].filter((p) => p.coins > 0).sort((a, b) => a.t - b.t)
  const candles = [...inp.candles].sort((a, b) => a.t - b.t)
  let levels: Level[] = []
  let ci = 0
  for (let i = 1; i < oi.length; i++) {
    const at = oi[i - 1].t
    // Sweep with every candle up to (not including) the one that opened
    // these positions: a level is only tested by candles after it exists.
    while (ci < candles.length && candles[ci].t < at) levels = sweep(levels, candles[ci++])
    const c = byT.get(at)
    const d = oi[i].coins - oi[i - 1].coins
    if (d < 0) {
      // Closed contracts are spread across the whole book, so every level
      // shrinks by the fraction OI fell.
      const f = oi[i].coins / oi[i - 1].coins
      for (const l of levels) l.usd *= f
    } else if (d > 0 && c) {
      const px = (c.h + c.l + c.c) / 3
      const ls = inp.longShare.get(at) ?? 0.5
      for (let k = 0; k < tiers.length; k++) {
        const t = tiers[k]
        const usd = d * px * t.weight
        levels.push({ side: 'long', tier: t.lev, entry: px, liq: liqPrice(px, t.lev, 'long'), usd: usd * ls, t: at })
        levels.push({ side: 'short', tier: t.lev, entry: px, liq: liqPrice(px, t.lev, 'short'), usd: usd * (1 - ls), t: at })
      }
    }
  }
  while (ci < candles.length) levels = sweep(levels, candles[ci++])
  const p = inp.price
  return levels.filter((l) => l.usd > 0 && (l.side === 'long' ? l.liq < p : l.liq > p))
}

/** Drop levels the candle traded through (only those opened before it). */
function sweep(levels: Level[], c: MapCandle): Level[] {
  return levels.filter((l) => l.t >= c.t || (l.side === 'long' ? c.l > l.liq : c.h < l.liq))
}

export type Bucket = {
  lo: number
  hi: number
  /** USD per tier, same order as the tier list. */
  byTier: number[]
  total: number
  side: Side
}

export type MapView = {
  price: number
  lo: number
  hi: number
  buckets: Bucket[]
  maxBucket: number
  /** Cumulative long liquidations from price down to each bucket (index-aligned). */
  cumLong: number[]
  cumShort: number[]
  totalLong: number
  totalShort: number
  above: { price: number; usd: number; distPct: number } | null
  below: { price: number; usd: number; distPct: number } | null
}

/**
 * Bucket levels within ±rangePct of price. The bucket count is made even so
 * price is a bucket edge: everything left of it is long liquidations and
 * everything right is shorts (buildLevels guarantees which side each is on).
 */
export function bucketize(levels: Level[], price: number, rangePct: number, n: number, tierLevs: number[]): MapView {
  n = Math.max(2, Math.ceil(n / 2) * 2)
  const half = n / 2
  const lo = price * (1 - rangePct / 100)
  const hi = price * (1 + rangePct / 100)
  const step = (hi - lo) / n
  const buckets: Bucket[] = Array.from({ length: n }, (_, i) => ({
    lo: lo + i * step,
    hi: lo + (i + 1) * step,
    byTier: tierLevs.map(() => 0),
    total: 0,
    side: i < half ? 'long' : 'short',
  }))
  for (const l of levels) {
    if (l.liq < lo || l.liq >= hi) continue
    const k = tierLevs.indexOf(l.tier)
    if (k < 0) continue
    const i = Math.min(n - 1, Math.floor((l.liq - lo) / step))
    // Float edge: a level a hair from price could land on the wrong half.
    const b = buckets[l.side === 'long' ? Math.min(i, half - 1) : Math.max(i, half)]
    b.byTier[k] += l.usd
    b.total += l.usd
  }
  // Cumulative curves grow away from price: the size that a move from here
  // down (or up) to that bucket would liquidate.
  const cumLong = new Array<number>(n).fill(0)
  const cumShort = new Array<number>(n).fill(0)
  let run = 0
  for (let i = half - 1; i >= 0; i--) cumLong[i] = run += buckets[i].total
  const totalLong = run
  run = 0
  for (let i = half; i < n; i++) cumShort[i] = run += buckets[i].total
  const totalShort = run
  let maxBucket = 0
  let above: MapView['above'] = null
  let below: MapView['below'] = null
  for (const b of buckets) {
    if (b.total > maxBucket) maxBucket = b.total
    if (b.total <= 0) continue
    const mid = (b.lo + b.hi) / 2
    const hit = { price: mid, usd: b.total, distPct: ((mid - price) / price) * 100 }
    if (b.side === 'short' && (!above || b.total > above.usd)) above = hit
    if (b.side === 'long' && (!below || b.total > below.usd)) below = hit
  }
  return { price, lo, hi, buckets, maxBucket, cumLong, cumShort, totalLong, totalShort, above, below }
}

/** Price label: whole numbers above 1000, cents above 1, 4 significant digits below. */
export function fmtPx(p: number): string {
  if (!Number.isFinite(p)) return '—'
  if (p >= 1000) return Math.round(p).toLocaleString('en-US')
  if (p >= 1) return p.toFixed(2)
  return p.toPrecision(4)
}
