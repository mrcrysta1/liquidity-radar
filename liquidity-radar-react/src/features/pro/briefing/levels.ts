// Key levels for the Briefing: estimated liquidation clusters, options max
// pain and heavy strikes, and the latest confirmed swing high / low from 1h
// candles, all sorted by price with their distance from the current price.
// Pure, unit-tested.
import { findPivots } from '../heatmaps/rsiMath'
import type { MapView } from '../liqmap/mapMath'
import type { StrikeOi } from '../options/optionsMath'
import type { Cluster, LiqInfo, Strike, Swing } from './types'

export type LevelKind = 'liq-long' | 'liq-short' | 'max-pain' | 'strike' | 'swing-high' | 'swing-low'

export type KeyLevel = {
  kind: LevelKind
  label: string
  price: number
  /** % from the current price; positive is above. */
  distPct: number
  /** Estimated USD for liquidation clusters, contracts for strikes. */
  size: number | null
}

export const distPct = (level: number, price: number): number => ((level - price) / price) * 100

/**
 * The `n` biggest liquidation buckets per side of a bucketized map view.
 * Longs liquidate below price and shorts above (mapMath puts price on a
 * bucket edge), so the two lists never overlap.
 */
export function topClusters(view: MapView, n = 2): Pick<LiqInfo, 'below' | 'above'> {
  const pick = (side: Cluster['side']): Cluster[] =>
    view.buckets
      .filter((b) => b.side === side && b.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, n)
      .map((b) => {
        const price = (b.lo + b.hi) / 2
        return { price, usd: b.total, distPct: distPct(price, view.price), side }
      })
  return { below: pick('long'), above: pick('short') }
}

/** Strikes with the most total open interest, biggest first, within `band` of spot (0.5..1.6 like the Options section). */
export function topOiStrikes(strikes: StrikeOi[], spot: number, n = 3, band: readonly [number, number] = [0.5, 1.6]): Strike[] {
  return strikes
    .filter((s) => s.strike >= spot * band[0] && s.strike <= spot * band[1] && s.callOi + s.putOi > 0)
    .map((s) => ({ strike: s.strike, oi: s.callOi + s.putOi }))
    .sort((a, b) => b.oi - a.oi)
    .slice(0, n)
}

/**
 * Latest confirmed swing high and low of a candle series (oldest first).
 * `left`/`right` bars each side, as the Heatmaps divergence scanner uses;
 * the last `right` bars can never be a pivot, so these do not repaint.
 */
export function swingLevels(highs: number[], lows: number[], left = 5, right = 5): Swing {
  const hi = findPivots(highs, 'high', left, right)
  const lo = findPivots(lows, 'low', left, right)
  return {
    high: hi.length ? highs[hi[hi.length - 1]] : null,
    low: lo.length ? lows[lo[lo.length - 1]] : null,
  }
}

export type LevelInputs = {
  price: number
  liq?: Pick<LiqInfo, 'below' | 'above'> | null
  maxPain?: number | null
  strikes?: Strike[] | null
  swing?: Swing | null
}

/** Every level we know, highest price first. The caller marks where price sits. */
export function buildKeyLevels(inp: LevelInputs): KeyLevel[] {
  const p = inp.price
  const out: KeyLevel[] = []
  if (!(p > 0)) return out
  const add = (kind: LevelKind, label: string, price: number | null | undefined, size: number | null = null) => {
    if (price == null || !Number.isFinite(price) || price <= 0) return
    out.push({ kind, label, price, distPct: distPct(price, p), size })
  }
  for (const c of inp.liq?.above ?? []) add('liq-short', 'Short liquidations (est.)', c.price, c.usd)
  for (const c of inp.liq?.below ?? []) add('liq-long', 'Long liquidations (est.)', c.price, c.usd)
  add('max-pain', 'Options max pain', inp.maxPain)
  for (const s of inp.strikes ?? []) add('strike', 'Heavy option strike', s.strike, s.oi)
  add('swing-high', 'Swing high (1h)', inp.swing?.high)
  add('swing-low', 'Swing low (1h)', inp.swing?.low)
  return out.sort((a, b) => b.price - a.price)
}
