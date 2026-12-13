// Pure maths for "Spot + Perp CVD": the spot market's and the USDⓈ-M
// perpetual's cumulative taker delta side by side in one pane (Velo style).
// No DOM, no network: features/delta/spotPerpFlow fetches the klines, the
// Delta / CVD pane draws the result, the unit tests load this directly.
//
// Units: spot is counted in coins and a perpetual in contracts (1000PEPEUSDT
// is 1000 PEPE per contract), so the two are only comparable in money. Both
// lines are in USD notional: per kline, taker buy quote volume − taker sell
// quote volume = 2 × takerBuyQuote − quoteVolume (fields 10 and 7). That is
// the exact Σ price × qty of every aggressive trade, not delta × close.
//
// The CVD itself is the pane's own cvdSeries over the chart's bar times, with
// the same reset (session / visible range / all loaded), so the shape and the
// anchors are identical to the single-market CVD; only the unit differs.
import { cvdSeries, prefixSum, type CvdReset } from './cvd.ts'

/** One kline of one market, the fields the flow needs. */
export interface FlowRow {
  /** Open time, ms. */
  t: number
  /** Base volume and taker-buy base volume (fields 5 and 9). */
  v: number
  tb: number
  /** Quote volume and taker-buy quote volume (fields 7 and 10). */
  q: number
  tbq: number
}

/** A Binance kline row ([t, o, h, l, c, v, T, q, n, tb, tbq, …]) → FlowRow, or null. */
export function flowRowFromKline(k: unknown): FlowRow | null {
  if (!Array.isArray(k) || k.length < 11) return null
  const r = { t: Number(k[0]), v: Number(k[5]), q: Number(k[7]), tb: Number(k[9]), tbq: Number(k[10]) }
  return Number.isFinite(r.t) && Number.isFinite(r.v) && Number.isFinite(r.q) && Number.isFinite(r.tb) && Number.isFinite(r.tbq)
    ? r
    : null
}

/** USD-notional taker delta of a row: taker buy quote − taker sell quote. */
export function usdDelta(r: Pick<FlowRow, 'q' | 'tbq'>): number {
  return 2 * r.tbq - r.q
}

/** Coin-unit taker delta of a row (what the single-market pane plots). */
export function baseDelta(r: Pick<FlowRow, 'v' | 'tb'>): number {
  return 2 * r.tb - r.v
}

/**
 * Merge rows into `store` by open time (a poll's fresh copy of the forming
 * bar replaces the old one), ascending. Returns a new array.
 */
export function mergeRows(store: FlowRow[], fresh: FlowRow[]): FlowRow[] {
  if (!fresh.length) return store
  const byT = new Map<number, FlowRow>()
  for (const r of store) byT.set(r.t, r)
  for (const r of fresh) byT.set(r.t, r)
  return Array.from(byT.values()).sort((a, b) => a.t - b.t)
}

/**
 * One market's CVD aligned to the chart's bars.
 *
 * `bucketOf` maps an open time to the chart's bucket number (the identity on
 * a native interval, timeframe.bucketIndex on a resampled one), so base rows
 * fold into the chart bar they belong to however each market stamps them.
 * Mismatched bar sets:
 *  - a market row in a bucket the chart has no bar for (a gap on the chart)
 *    counts toward the chart's next bar, so the running sum loses nothing;
 *  - rows before the chart's first bar or after its last are left out (the
 *    CVD covers the bars on the chart, like the single-market CVD);
 *  - a chart bar the market has no row for adds 0 (the line holds);
 *  - chart bars before the market's first row or after its last row read
 *    null (drawn as a gap) rather than a made-up value.
 */
export function alignedCvd(
  chartTimes: number[],
  rows: FlowRow[],
  delta: (r: FlowRow) => number,
  reset: CvdReset,
  opts: { barMs?: number; visibleFrom?: number; bucketOf?: (t: number) => number } = {},
): { cvd: Array<number | null>; deltas: number[] } {
  const n = chartTimes.length
  const deltas = new Array<number>(n).fill(0)
  const cvdOut = new Array<number | null>(n).fill(null)
  if (!n || !rows.length) return { cvd: cvdOut, deltas }
  const key = opts.bucketOf ?? ((t: number) => t)
  const keys = chartTimes.map(key)
  let first = -1
  let last = -1
  let j = 0
  for (const r of rows) {
    const k = key(r.t)
    if (k < keys[0] || k > keys[n - 1]) continue
    // The first chart bar whose bucket is at or after the row's.
    while (j < n && keys[j] < k) j++
    if (j >= n) break
    // Rows arrive ascending, but be safe if one steps back.
    while (j > 0 && keys[j - 1] >= k) j--
    deltas[j] += delta(r)
    if (first < 0) first = j
    last = j
  }
  if (first < 0) return { cvd: cvdOut, deltas }
  const full = cvdSeries(chartTimes, deltas, reset, { barMs: opts.barMs, visibleFrom: opts.visibleFrom })
  for (let i = first; i <= last; i++) cvdOut[i] = full[i]
  return { cvd: cvdOut, deltas }
}

export type FlowLead = 'perp-led' | 'spot-led' | null

export interface LeadRead {
  lead: FlowLead
  /** Net USD flow of each market over the window. */
  spot: number
  perp: number
  bars: number
}

/**
 * Which market leads over the last `bars` closed bars (the forming bar is
 * left out). Flagged only when the two disagree on direction: spot net buying
 * while perp net selling, or the reverse. The leader is the side with the
 * larger net flow; agreeing markets, a flat side or too little history read
 * null. Uses the never-reset deltas, so a session reset cannot fake a turn.
 */
export function leadOf(spotDeltas: number[], perpDeltas: number[], bars = 20): LeadRead {
  const n = Math.min(spotDeltas.length, perpDeltas.length)
  const end = n - 1 // exclusive: the forming bar
  const start = end - bars
  if (start < 0) return { lead: null, spot: 0, perp: 0, bars: 0 }
  const s = prefixSum(spotDeltas.slice(start, end)).pop() ?? 0
  const p = prefixSum(perpDeltas.slice(start, end)).pop() ?? 0
  const lead: FlowLead = s === 0 || p === 0 || Math.sign(s) === Math.sign(p) ? null : Math.abs(p) > Math.abs(s) ? 'perp-led' : 'spot-led'
  return { lead, spot: s, perp: p, bars }
}
