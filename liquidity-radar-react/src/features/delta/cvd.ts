// Pure order-flow maths for the Delta / CVD pane: per-bar taker delta, the
// cumulative series with its reset (anchor) modes, CVD candles, divergence
// and absorption. No DOM, no imports that touch the network, so the unit tests
// load it directly.
//
// Definitions (Binance, TradingView, Velo all use the same ones):
//  - delta of a bar = taker buy volume − taker sell volume. From a kline that
//    is 2 × takerBuyBase − volume (field 9 is the taker-buy base volume); from
//    the trade tape an aggTrade with m = true (buyer is maker) is a sell.
//  - CVD = the running sum of delta from an anchor: the start of the session
//    (UTC day on intraday charts), the first bar on screen, or the first bar
//    loaded.

/** The fields of a candle this module reads. */
export interface FlowBar {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
  tb?: number
}

/** Where the cumulative sum restarts from zero. */
export type CvdReset = 'session' | 'visible' | 'loaded'
export const CVD_RESETS: readonly CvdReset[] = ['session', 'visible', 'loaded']
export function isCvdReset(x: unknown): x is CvdReset {
  return typeof x === 'string' && (CVD_RESETS as readonly string[]).includes(x)
}

/** Kline delta, or null when the feed has no taker-buy volume. */
export function klineDelta(c: FlowBar): number | null {
  if (c.tb == null || !Number.isFinite(c.tb) || !Number.isFinite(c.v)) return null
  return 2 * c.tb - c.v
}

const DAY = 86_400_000
const WEEK = 7 * DAY
// 1970-01-01 was a Thursday: Monday-based weeks start 3 days later.
const WEEK_OFFSET = 4 * DAY

/**
 * Start of the "session" a bar belongs to. Intraday bars anchor to the UTC
 * day, daily bars to the UTC week (Monday) and weekly or longer bars to the
 * UTC month — a session reset on a daily chart would otherwise reset every bar
 * and the CVD would just be the delta.
 */
export function sessionStart(t: number, barMs: number): number {
  if (barMs < DAY) return Math.floor(t / DAY) * DAY
  if (barMs < WEEK) return Math.floor((t - WEEK_OFFSET) / WEEK) * WEEK + WEEK_OFFSET
  const d = new Date(t)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

/** Running sum of `deltas` (no reset). prefix[i] = d[0] + … + d[i]. */
export function prefixSum(deltas: number[]): number[] {
  const out = new Array<number>(deltas.length)
  let s = 0
  for (let i = 0; i < deltas.length; i++) {
    s += deltas[i]
    out[i] = s
  }
  return out
}

/**
 * CVD per bar for a reset mode. Every mode is the plain running sum shifted
 * by a constant per anchor, so it stays exact and the shape between anchors
 * is identical:
 *  - 'loaded': from the first loaded bar;
 *  - 'visible': zero just before `visibleFrom` (the first bar on screen), so
 *    the line reads as the flow since the left edge (bars left of it read
 *    negative / positive relative to it);
 *  - 'session': restarts at every session start (see sessionStart).
 */
export function cvdSeries(
  times: number[],
  deltas: number[],
  reset: CvdReset,
  opts: { barMs?: number; visibleFrom?: number } = {},
): number[] {
  const n = deltas.length
  const pre = prefixSum(deltas)
  if (reset === 'loaded' || !n) return pre
  if (reset === 'visible') {
    const from = opts.visibleFrom
    if (from == null) return pre
    let a = 0
    while (a < n && times[a] < from) a++
    const base = a > 0 ? pre[a - 1] : 0
    return pre.map((x) => x - base)
  }
  const barMs = opts.barMs ?? (n > 1 ? times[1] - times[0] : 60_000)
  const out = new Array<number>(n)
  let base = 0
  let cur = NaN
  for (let i = 0; i < n; i++) {
    const s = sessionStart(times[i], barMs)
    if (s !== cur) {
      cur = s
      base = i > 0 ? pre[i - 1] : 0
    }
    out[i] = pre[i] - base
  }
  return out
}

export interface CvdCandle {
  open: number
  high: number
  low: number
  close: number
}

/**
 * CVD as candles: open = the CVD before the bar, close = after it. Klines do
 * not say how the delta moved inside the bar, so the wick is only drawn where
 * the tape watched the whole bar (`intra`: the running delta's own low/high
 * within the bar); elsewhere the candle is its body.
 */
export function cvdCandles(
  cvd: number[],
  deltas: number[],
  intra?: Array<{ lo: number; hi: number } | undefined>,
): CvdCandle[] {
  return cvd.map((close, i) => {
    const open = close - deltas[i]
    let high = Math.max(open, close)
    let low = Math.min(open, close)
    const x = intra?.[i]
    if (x) {
      high = Math.max(high, open + x.hi)
      low = Math.min(low, open + x.lo)
    }
    return { open, high, low, close }
  })
}

// ---- divergence --------------------------------------------------------------

/** Swing highs / lows: the extreme of `left` bars before and `right` after. */
export function pivots(
  values: number[],
  kind: 'high' | 'low',
  left = 5,
  right = 5,
): number[] {
  const out: number[] = []
  for (let i = left; i < values.length - right; i++) {
    const v = values[i]
    let ok = true
    for (let j = i - left; j <= i + right && ok; j++) {
      if (j === i) continue
      // Strict on the left, loose on the right: a flat top marks its first bar.
      if (kind === 'high' ? (j < i ? values[j] >= v : values[j] > v) : j < i ? values[j] <= v : values[j] < v)
        ok = false
    }
    if (ok) out.push(i)
  }
  return out
}

export interface Divergence {
  kind: 'bullish' | 'bearish'
  /** Index of the earlier and the later swing. */
  from: number
  to: number
}

/**
 * Regular CVD divergence on consecutive swings:
 *  - bearish: price makes a higher swing high while CVD at that swing is lower
 *    than at the previous one (buyers are not pushing the new high);
 *  - bullish: a lower swing low with a higher CVD (sellers are drying up).
 * `cvd` should be a never-reset running sum so a session reset between the two
 * swings cannot fake one. Swings further apart than `maxGap` bars or closer
 * than `minGap` are not compared.
 */
export function detectDivergences(
  bars: Array<Pick<FlowBar, 'h' | 'l'>>,
  cvd: number[],
  opts: { left?: number; right?: number; minGap?: number; maxGap?: number } = {},
): Divergence[] {
  const { left = 5, right = 5, minGap = 4, maxGap = 60 } = opts
  const out: Divergence[] = []
  const pair = (idx: number[], kind: Divergence['kind']) => {
    for (let k = 1; k < idx.length; k++) {
      const a = idx[k - 1]
      const b = idx[k]
      const gap = b - a
      if (gap < minGap || gap > maxGap) continue
      if (kind === 'bearish' && bars[b].h > bars[a].h && cvd[b] < cvd[a]) out.push({ kind, from: a, to: b })
      if (kind === 'bullish' && bars[b].l < bars[a].l && cvd[b] > cvd[a]) out.push({ kind, from: a, to: b })
    }
  }
  pair(pivots(bars.map((b) => b.h), 'high', left, right), 'bearish')
  pair(pivots(bars.map((b) => b.l), 'low', left, right), 'bullish')
  return out.sort((x, y) => x.to - y.to)
}

/**
 * The divergence that is still "live": confirmed (the later swing has its
 * `right` bars) within the last `within` bars.
 */
export function latestDivergence(
  divs: Divergence[],
  n: number,
  right = 5,
  within = 12,
): Divergence | null {
  const last = divs[divs.length - 1]
  if (!last) return null
  return n - 1 - (last.to + right) <= within ? last : null
}

// ---- absorption --------------------------------------------------------------

export interface Absorption {
  i: number
  /** Bullish: heavy selling that did not move price down (buyers absorbed it). */
  kind: 'bullish' | 'bearish'
}

/**
 * Absorption: a bar whose |delta| is at least `deltaMult` × the average
 * |delta| of the `lookback` bars before it, while its body (|close − open|)
 * is at most `bodyFrac` × their average range — aggressive flow that limit
 * orders soaked up. Heavy net selling that fails to push price down reads
 * bullish; heavy net buying that fails to lift it reads bearish.
 */
export function detectAbsorption(
  bars: Array<Pick<FlowBar, 'o' | 'h' | 'l' | 'c'>>,
  deltas: number[],
  opts: { lookback?: number; deltaMult?: number; bodyFrac?: number } = {},
): Absorption[] {
  const { lookback = 50, deltaMult = 2.5, bodyFrac = 0.3 } = opts
  const out: Absorption[] = []
  let sumD = 0
  let sumR = 0
  for (let i = 0; i < bars.length; i++) {
    if (i >= lookback) {
      const avgD = sumD / lookback
      const avgR = sumR / lookback
      const d = deltas[i]
      const body = Math.abs(bars[i].c - bars[i].o)
      if (avgD > 0 && avgR > 0 && Math.abs(d) >= deltaMult * avgD && body <= bodyFrac * avgR) {
        // A body that moved against the flow still counts; one that moved with
        // it by more than the allowance was already excluded above.
        out.push({ i, kind: d < 0 ? 'bullish' : 'bearish' })
      }
      sumD -= Math.abs(deltas[i - lookback])
      sumR -= bars[i - lookback].h - bars[i - lookback].l
    }
    sumD += Math.abs(deltas[i])
    sumR += bars[i].h - bars[i].l
  }
  return out
}
