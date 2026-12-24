// Pure math for the Pro Desk Correlations section: log returns aligned on a
// shared clock, Pearson correlation, beta, rolling correlation, annualised
// volatility, matrix ordering (by BTC or clustered) and the hour x weekday
// volatility seasonality grid. No fetching, no DOM; tested in corrMath.test.ts.

/** Closes keyed by their bar open time (ms), as Binance klines give them. */
export type Series = { times: number[]; closes: number[] }

/** A pair needs at least this many overlapping returns before we quote a number. */
export const MIN_PAIRS = 20
/** Rolling correlation window, in bars. */
export const ROLL_WINDOW = 30

const ok = (v: number) => Number.isFinite(v)

// --- returns ----------------------------------------------------------------

/** ln(c[i] / c[i-1]); NaN where either close is missing or not positive. */
export function logReturns(closes: number[]): number[] {
  const out: number[] = []
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1]
    const b = closes[i]
    out.push(ok(a) && ok(b) && a > 0 && b > 0 ? Math.log(b / a) : NaN)
  }
  return out
}

/**
 * Log returns of `s` on the `base` clock: one value per consecutive pair of
 * base times, NaN when the coin has no bar at either time. A coin listed
 * halfway through the window simply has NaN for the bars before it, and a
 * gap never produces a return that spans it.
 */
export function alignedReturns(base: number[], s: Series): number[] {
  const m = new Map<number, number>()
  for (let i = 0; i < s.times.length; i++) m.set(s.times[i], s.closes[i])
  const out: number[] = []
  for (let i = 1; i < base.length; i++) {
    const a = m.get(base[i - 1])
    const b = m.get(base[i])
    out.push(a != null && b != null && a > 0 && b > 0 ? Math.log(b / a) : NaN)
  }
  return out
}

// --- pairwise stats ---------------------------------------------------------

type Moments = { n: number; sa: number; sb: number; saa: number; sbb: number; sab: number }

function moments(a: number[], b: number[], from = 0, to = Math.min(a.length, b.length)): Moments {
  const m: Moments = { n: 0, sa: 0, sb: 0, saa: 0, sbb: 0, sab: 0 }
  for (let i = from; i < to; i++) {
    const x = a[i]
    const y = b[i]
    if (!ok(x) || !ok(y)) continue
    m.n++
    m.sa += x
    m.sb += y
    m.saa += x * x
    m.sbb += y * y
    m.sab += x * y
  }
  return m
}

// A constant series leaves a variance of ~1e-19 instead of 0 in the one-pass
// sums; relative to the raw sum of squares that is flat.
const flat = (variance: number, sumSq: number) => variance <= 1e-9 * sumSq

function corrOf(m: Moments, minPairs: number): number | null {
  if (m.n < minPairs) return null
  const cov = m.sab - (m.sa * m.sb) / m.n
  const va = m.saa - (m.sa * m.sa) / m.n
  const vb = m.sbb - (m.sb * m.sb) / m.n
  if (flat(va, m.saa) || flat(vb, m.sbb)) return null
  // Rounding can push a perfect fit a hair past 1.
  return Math.max(-1, Math.min(1, cov / Math.sqrt(va * vb)))
}

/** Pearson correlation over the bars where both series have a value, or null when too few. */
export function pearson(a: number[], b: number[], minPairs = MIN_PAIRS): number | null {
  return corrOf(moments(a, b), minPairs)
}

/** OLS beta of `a` on `ref` (cov / var(ref)); null when too few pairs or `ref` is flat. */
export function beta(a: number[], ref: number[], minPairs = MIN_PAIRS): number | null {
  const m = moments(a, ref)
  if (m.n < minPairs) return null
  const cov = m.sab - (m.sa * m.sb) / m.n
  const vb = m.sbb - (m.sb * m.sb) / m.n
  return flat(vb, m.sbb) ? null : cov / vb
}

/**
 * Correlation over a trailing window ending at each bar: one entry per bar,
 * null until the window has `minPairs` usable pairs. O(n * window) — a few
 * hundred thousand steps for 720 bars, nothing a phone notices.
 */
export function rollingCorr(a: number[], b: number[], window = ROLL_WINDOW, minPairs = Math.min(MIN_PAIRS, window)): Array<number | null> {
  const n = Math.min(a.length, b.length)
  const out: Array<number | null> = []
  for (let i = 0; i < n; i++) {
    if (i + 1 < window) {
      out.push(null)
      continue
    }
    out.push(corrOf(moments(a, b, i + 1 - window, i + 1), minPairs))
  }
  return out
}

/** Sample standard deviation of the finite returns scaled by sqrt(bars per year), as a fraction (0.65 = 65 %). */
export function annualisedVol(rets: number[], barsPerYear: number, minBars = MIN_PAIRS): number | null {
  let n = 0
  let s = 0
  let ss = 0
  for (const r of rets) {
    if (!ok(r)) continue
    n++
    s += r
    ss += r * r
  }
  if (n < minBars) return null
  const v = (ss - (s * s) / n) / (n - 1)
  return flat(v, ss) ? 0 : Math.sqrt(v) * Math.sqrt(barsPerYear)
}

// --- matrix -----------------------------------------------------------------

export type Matrix = Array<Array<number | null>>

/** Symmetric Pearson matrix; the diagonal is 1 wherever the coin has data. */
export function corrMatrix(rets: number[][], minPairs = MIN_PAIRS): Matrix {
  const n = rets.length
  const m: Matrix = Array.from({ length: n }, () => Array<number | null>(n).fill(null))
  for (let i = 0; i < n; i++) {
    const self = pearson(rets[i], rets[i], minPairs)
    m[i][i] = self == null ? null : 1
    for (let j = i + 1; j < n; j++) {
      const r = pearson(rets[i], rets[j], minPairs)
      m[i][j] = r
      m[j][i] = r
    }
  }
  return m
}

/** Indexes ordered by correlation to `ref` (ref first, then descending; coins without a number last). */
export function orderByRef(m: Matrix, ref: number): number[] {
  const idx = m.map((_, i) => i).filter((i) => i !== ref)
  idx.sort((i, j) => {
    const a = m[ref]?.[i]
    const b = m[ref]?.[j]
    if (a == null && b == null) return i - j
    if (a == null) return 1
    if (b == null) return -1
    return b - a
  })
  return m.length ? [ref, ...idx] : []
}

/**
 * Hierarchical (average-linkage, agglomerative) leaf order: coins that move
 * together end up next to each other, so blocks show up in the heatmap.
 * Missing pairs count as 0. Each merge is oriented so the two clusters touch
 * at their most similar ends.
 */
export function clusterOrder(m: Matrix): number[] {
  const n = m.length
  if (n < 3) return m.map((_, i) => i)
  const sim = (i: number, j: number) => m[i][j] ?? 0
  let clusters: number[][] = m.map((_, i) => [i])
  const avg = (a: number[], b: number[]) => {
    let s = 0
    for (const i of a) for (const j of b) s += sim(i, j)
    return s / (a.length * b.length)
  }
  while (clusters.length > 1) {
    let bi = 0
    let bj = 1
    let best = -Infinity
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const v = avg(clusters[i], clusters[j])
        if (v > best) {
          best = v
          bi = i
          bj = j
        }
      }
    }
    const a = clusters[bi]
    const b = clusters[bj]
    const ra = [...a].reverse()
    const rb = [...b].reverse()
    const options = [
      [...a, ...b],
      [...a, ...rb],
      [...ra, ...b],
      [...ra, ...rb],
    ]
    let merged = options[0]
    let join = -Infinity
    for (const o of options) {
      const v = sim(o[a.length - 1], o[a.length])
      if (v > join) {
        join = v
        merged = o
      }
    }
    clusters = clusters.filter((_, k) => k !== bi && k !== bj)
    clusters.push(merged)
  }
  return clusters[0]
}

// --- per-coin table ---------------------------------------------------------

export type CoinStats = {
  sym: string
  /** Pearson vs BTC on this timeframe (null for BTC itself and for too-short data). */
  corr: number | null
  /** OLS beta vs BTC. */
  beta: number | null
  /** Annualised volatility as a fraction. */
  vol: number | null
  /** Bars with a return. */
  bars: number
}

export function coinStats(sym: string, rets: number[], btc: number[], barsPerYear: number, isBtc = false): CoinStats {
  return {
    sym,
    corr: isBtc ? null : pearson(rets, btc),
    beta: isBtc ? null : beta(rets, btc),
    vol: annualisedVol(rets, barsPerYear),
    bars: rets.filter(ok).length,
  }
}

/** The coin that tracks BTC most closely and the one that least does (by |ρ|), among those with a number. */
export function callouts(stats: CoinStats[]): { btcLike: CoinStats | null; independent: CoinStats | null } {
  const withCorr = stats.filter((s) => s.corr != null)
  if (!withCorr.length) return { btcLike: null, independent: null }
  let btcLike = withCorr[0]
  let independent = withCorr[0]
  for (const s of withCorr) {
    if ((s.corr as number) > (btcLike.corr as number)) btcLike = s
    if (Math.abs(s.corr as number) < Math.abs(independent.corr as number)) independent = s
  }
  return { btcLike, independent }
}

// --- seasonality ------------------------------------------------------------

export type ClockMode = 'utc' | 'local'

export type Seasonality = {
  /** Mean |log return| in %, rows Monday..Sunday, columns hour 0..23; null when no bar fell there. */
  grid: Array<Array<number | null>>
  /** Bars behind each cell. */
  counts: number[][]
  /** Mean |log return| in % by hour over every weekday. */
  byHour: Array<number | null>
  /** Mean |log return| in % by weekday (Monday first). */
  byDay: Array<number | null>
  /** Busiest and quietest cell, as [row, hour]. */
  maxCell: [number, number] | null
  minCell: [number, number] | null
  /** Busiest and quietest hour of day. */
  maxHour: number | null
  minHour: number | null
  /** Returns counted. */
  bars: number
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

/** Monday-first row for a JS day number (0 = Sunday). */
export const dayRow = (jsDay: number): number => (jsDay + 6) % 7

/**
 * Average absolute return by hour-of-day x weekday. Each return belongs to
 * the bar that produced it (its open time); `mode` picks the UTC or browser
 * clock for the bucket.
 */
export function seasonality(times: number[], closes: number[], mode: ClockMode = 'utc'): Seasonality {
  const sum: number[][] = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  const counts: number[][] = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  let bars = 0
  const rets = logReturns(closes)
  for (let i = 0; i < rets.length; i++) {
    const r = rets[i]
    if (!ok(r)) continue
    const d = new Date(times[i + 1])
    const row = dayRow(mode === 'utc' ? d.getUTCDay() : d.getDay())
    const h = mode === 'utc' ? d.getUTCHours() : d.getHours()
    sum[row][h] += Math.abs(r) * 100
    counts[row][h]++
    bars++
  }
  const grid = sum.map((row, d) => row.map((s, h) => (counts[d][h] ? s / counts[d][h] : null)))
  const byHour: Array<number | null> = []
  for (let h = 0; h < 24; h++) {
    let s = 0
    let c = 0
    for (let d = 0; d < 7; d++) {
      s += sum[d][h]
      c += counts[d][h]
    }
    byHour.push(c ? s / c : null)
  }
  const byDay = sum.map((row, d) => {
    const c = counts[d].reduce((a, b) => a + b, 0)
    return c ? row.reduce((a, b) => a + b, 0) / c : null
  })
  let maxCell: [number, number] | null = null
  let minCell: [number, number] | null = null
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const v = grid[d][h]
      if (v == null) continue
      if (!maxCell || v > (grid[maxCell[0]][maxCell[1]] as number)) maxCell = [d, h]
      if (!minCell || v < (grid[minCell[0]][minCell[1]] as number)) minCell = [d, h]
    }
  }
  let maxHour: number | null = null
  let minHour: number | null = null
  byHour.forEach((v, h) => {
    if (v == null) return
    if (maxHour == null || v > (byHour[maxHour] as number)) maxHour = h
    if (minHour == null || v < (byHour[minHour] as number)) minHour = h
  })
  return { grid, counts, byHour, byDay, maxCell, minCell, maxHour, minHour, bars }
}

// --- sessions ---------------------------------------------------------------

export type SessionSeg = { label: string; from: number; to: number; row: number }

/** Conventional session hours in UTC: Asia (Tokyo open to London open), London, New York. */
export const SESSIONS_UTC: ReadonlyArray<{ label: string; from: number; to: number; row: number }> = [
  { label: 'Asia', from: 0, to: 8, row: 0 },
  { label: 'London', from: 8, to: 16, row: 1 },
  { label: 'New York', from: 13, to: 21, row: 0 },
]

/**
 * Session bands on a 24-hour axis that starts at `offsetHours` from UTC
 * (0 for UTC, the browser's offset for local time). A band that crosses
 * midnight is split in two. `row` keeps the overlapping London / NY apart.
 */
export function sessionSegments(offsetHours: number): SessionSeg[] {
  const out: SessionSeg[] = []
  const shift = Math.round(offsetHours)
  for (const s of SESSIONS_UTC) {
    const from = (((s.from + shift) % 24) + 24) % 24
    const to = from + (s.to - s.from)
    if (to <= 24) out.push({ label: s.label, from, to, row: s.row })
    else {
      out.push({ label: s.label, from, to: 24, row: s.row })
      out.push({ label: s.label, from: 0, to: to - 24, row: s.row })
    }
  }
  return out
}

/** Hours east of UTC for the browser clock (India = 5.5, New York winter = -5). */
export const localOffsetHours = (d = new Date()): number => -d.getTimezoneOffset() / 60
