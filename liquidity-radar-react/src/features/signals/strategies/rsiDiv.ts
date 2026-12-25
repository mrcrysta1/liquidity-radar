// Regular RSI divergence on confirmed price pivots. Shared by the composite
// (scoring.ts, which used to compare the last close with a 10-bar window) and
// the "RSI divergence" strategy, so both see the same divergence.
//
// A pivot low is a bar whose low is below the `left` bars before it and the
// `right` bars after it, so it is only known `right` bars later — nothing here
// reads the future. Bullish: a lower pivot low in price while RSI at that pivot
// is higher than at the previous pivot low. Bearish: the mirror on pivot highs.
// Kept deliberately free of the chart's indicator library: scoring.ts runs in
// the scanner's own chunk and must stay small.
import { rsiSeries } from '../../../utils/indicators.ts'

export interface RsiDivergence {
  kind: 'bullish' | 'bearish'
  /** Bar index of the earlier and the later pivot. */
  from: number
  to: number
  rsiFrom: number
  rsiTo: number
}

export interface RsiDivOpts {
  left?: number
  right?: number
  /** The later pivot must have been confirmed within this many bars of the last one. */
  within?: number
  minGap?: number
  maxGap?: number
  rsiLen?: number
}

/** Indices of swing lows (`kind` = 'low') or highs: strict on the left, loose on the right. */
export function swingIdx(values: number[], kind: 'high' | 'low', left: number, right: number): number[] {
  const out: number[] = []
  for (let i = left; i < values.length - right; i++) {
    const v = values[i]
    let ok = true
    for (let j = i - left; j <= i + right && ok; j++) {
      if (j === i) continue
      const before = j < i
      if (kind === 'high' ? (before ? values[j] >= v : values[j] > v) : before ? values[j] <= v : values[j] < v) ok = false
    }
    if (ok) out.push(i)
  }
  return out
}

export function rsiDivergence(
  candles: Array<{ h: number; l: number; c: number }>,
  opts: RsiDivOpts = {},
): RsiDivergence | null {
  const { left = 5, right = 2, within = 3, minGap = 4, maxGap = 40, rsiLen = 14 } = opts
  const n = candles.length
  if (n < rsiLen + left + right + minGap) return null
  const rsi = rsiSeries(
    candles.map((c) => c.c),
    rsiLen,
  )
  const latest = (idx: number[], kind: RsiDivergence['kind']): RsiDivergence | null => {
    // Only the newest pair matters, and only when the later pivot just confirmed.
    for (let k = idx.length - 1; k >= 1; k--) {
      const b = idx[k]
      if (n - 1 - (b + right) > within) return null
      const a = idx[k - 1]
      const gap = b - a
      if (gap < minGap || gap > maxGap) continue
      const ra = rsi[a]
      const rb = rsi[b]
      if (ra == null || rb == null) continue
      if (kind === 'bullish' && candles[b].l < candles[a].l && rb > ra + 1) return { kind, from: a, to: b, rsiFrom: ra, rsiTo: rb }
      if (kind === 'bearish' && candles[b].h > candles[a].h && rb < ra - 1) return { kind, from: a, to: b, rsiFrom: ra, rsiTo: rb }
    }
    return null
  }
  return (
    latest(swingIdx(candles.map((c) => c.l), 'low', left, right), 'bullish') ??
    latest(swingIdx(candles.map((c) => c.h), 'high', left, right), 'bearish')
  )
}
