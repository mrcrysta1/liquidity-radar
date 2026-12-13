// Time → x on the chart's bar axis, for layers that place things by wall-clock
// time inside bars (the depth heatmap's columns, the large-order walls).
// lightweight-charts only maps bar times; a moment inside a bar is
// interpolated across that bar's slot, which runs from half a bar before its
// centre to half a bar after.
import type { CandleFlat } from '../../../services/market'

type Any = any

/** X (media px) of time `t`; null before the first bar or when the scale cannot say. */
export function xOfTime(chart: Any, bars: CandleFlat[], t: number): number | null {
  let lo = 0
  let hi = bars.length - 1
  if (hi < 1 || t < bars[0].t) return null
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (bars[mid].t <= t) lo = mid
    else hi = mid - 1
  }
  const start = bars[lo].t
  const next = lo + 1 < bars.length ? bars[lo + 1].t : start + (start - bars[lo - 1].t)
  const frac = next > start ? Math.min(1, (t - start) / (next - start)) : 0
  const ts = chart.timeScale()
  const x0 = ts.logicalToCoordinate(lo)
  const x1 = ts.logicalToCoordinate(lo + 1)
  if (x0 == null || x1 == null) return null
  return x0 + (x1 - x0) * (frac - 0.5)
}
