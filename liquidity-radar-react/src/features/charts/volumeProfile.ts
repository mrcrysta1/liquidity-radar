// Volume-by-price histogram over a lookback window, plus the standard
// Point-of-Control / Value-Area-High / Value-Area-Low markers derived from
// it. Pure math — no DOM — so both the existing side-panel list and the new
// chart overlay can share one source of truth instead of computing it twice.
import type { CandleFlat } from '../../services/market'
// Extension kept: scripts/test-engines.mjs runs this file in Node as is.
import { periodBreaks, type PeriodKind } from './chartProMath.ts'

export interface VolumeProfile {
  lo: number
  hi: number
  binSize: number
  /** Total volume per row, bottom (lo) to top (hi). */
  buckets: number[]
  /**
   * Buy share of each row's volume: taker-buy volume where the bars carry it
   * (Binance klines), else the whole volume of up bars (close >= open).
   */
  buy: number[]
  /** Sell share of each row's volume (taker sell, or down bars). */
  sell: number[]
  /** Every bar with volume carried taker-buy volume, so buy/sell is real taker flow. */
  taker: boolean
  pocIdx: number
  vahIdx: number
  valIdx: number
  maxVol: number
  totalVol: number
}

export const VP_ROWS_MIN = 8
export const VP_ROWS_MAX = 200
export const VP_ROWS_DEFAULT = 48
export const VP_VA_MIN = 10
export const VP_VA_MAX = 99
export const VP_VA_DEFAULT = 70

export function clampRows(n: number): number {
  if (!Number.isFinite(n)) return VP_ROWS_DEFAULT
  return Math.max(VP_ROWS_MIN, Math.min(VP_ROWS_MAX, Math.round(n)))
}
export function clampValueArea(n: number): number {
  if (!Number.isFinite(n)) return VP_VA_DEFAULT
  return Math.max(VP_VA_MIN, Math.min(VP_VA_MAX, Math.round(n)))
}

/** The lookback the chart profiles: last `windowMs` of candles, bounded both ways. */
export function profileWindow(candles: CandleFlat[], windowMs = 24 * 60 * 60 * 1000): CandleFlat[] {
  if (!candles.length) return []
  const cutoff = candles[candles.length - 1].t - windowMs
  // Falls back to a fixed candle count on very low timeframes/short history,
  // where a 24h window could be thousands of bars — bounded either way.
  let w = candles.filter((c) => c.t >= cutoff)
  if (w.length < 20) w = candles.slice(-96)
  if (w.length > 1500) w = w.slice(-1500)
  return w
}

/**
 * What the chart overlay profiles, TradingView's volume-profile family:
 *  - 'visible': the bars on screen — Visible Range VP, follows scroll and zoom;
 *  - 'session': the current UTC day — Session VP;
 *  - 'fixed': a fixed lookback, the last 24 h (profileWindow);
 *  - 'all': every loaded bar;
 *  - 'periodic': one profile per day / week / month / N bars, each drawn in
 *    its own slot (splitPeriods);
 *  - 'auto': anchored at the visible range's highest high, lowest low or
 *    biggest-volume bar, profiling from there to the newest bar (autoAnchorIndex).
 * Visible range is the default: it is the only range whose POC and value area
 * are always about the prices on screen. On 1m a 24 h or all-loaded profile
 * put the POC hundreds of dollars away from the 2 h of candles in view.
 */
export type VpMode = 'visible' | 'session' | 'fixed' | 'all' | 'periodic' | 'auto'
export const VP_MODES: readonly VpMode[] = ['visible', 'session', 'fixed', 'all', 'periodic', 'auto']
export const VP_MODE_DEFAULT: VpMode = 'visible'
export function isVpMode(x: unknown): x is VpMode {
  return typeof x === 'string' && (VP_MODES as readonly string[]).includes(x)
}

/** How the rows are coloured: value area, taker buy/sell split, or net delta per row. */
export type VpDisplay = 'va' | 'updown' | 'delta'
export function isVpDisplay(x: unknown): x is VpDisplay {
  return x === 'va' || x === 'updown' || x === 'delta'
}

const DAY_MS = 24 * 60 * 60 * 1000
/** Most bars a visible-range profile reads: a fully zoomed-out 1m chart is ~5000. */
const VISIBLE_MAX = 5000
/** Most bars an all-loaded profile reads (the chart holds a few thousand). */
const ALL_MAX = 20000

/**
 * The candles a profile in `mode` covers. `range` is the visible time span in
 * ms ('visible' only); without one (no chart laid out yet) it falls back to
 * the loaded window rather than drawing nothing.
 */
export function profileCandles(
  mode: VpMode,
  candles: CandleFlat[],
  range?: { from: number; to: number } | null,
): CandleFlat[] {
  if (!candles.length) return []
  if (mode === 'session') {
    // The UTC day the newest bar is in. On a daily-or-longer interval that is
    // one bar, which still gives an honest (if coarse) single-bar profile.
    const last = candles[candles.length - 1].t
    const dayStart = Math.floor(last / DAY_MS) * DAY_MS
    const w = candles.filter((c) => c.t >= dayStart)
    return w.length ? w : candles.slice(-1)
  }
  if (mode === 'visible' && range && range.to >= range.from) {
    const w = candles.filter((c) => c.t >= range.from && c.t <= range.to)
    return w.length > VISIBLE_MAX ? w.slice(-VISIBLE_MAX) : w
  }
  if (mode === 'all') return candles.length > ALL_MAX ? candles.slice(-ALL_MAX) : candles
  return profileWindow(candles)
}

/**
 * Profile of exactly these candles. Each bar's volume is spread evenly over
 * every row its high–low range touches (not dumped at its close, which
 * skews the POC toward wherever bars happened to settle) — an approximation:
 * klines do not say at which prices inside the bar the volume traded. The
 * buy/sell split uses the bar's taker-buy volume where it has one (Binance),
 * else up bar = buy, down bar = sell. `valueArea` is a fraction (0.7 = 70%).
 */
export function buildVolumeProfile(
  w: CandleFlat[],
  rows = VP_ROWS_DEFAULT,
  valueArea = VP_VA_DEFAULT / 100,
): VolumeProfile | null {
  if (!w.length) return null
  rows = clampRows(rows)
  let lo = Infinity
  let hi = -Infinity
  for (const c of w) {
    if (c.l < lo) lo = c.l
    if (c.h > hi) hi = c.h
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
  const binSize = (hi - lo || 1) / rows
  const buckets = new Array(rows).fill(0) as number[]
  const buy = new Array(rows).fill(0) as number[]
  const sell = new Array(rows).fill(0) as number[]
  const row = (p: number) => Math.max(0, Math.min(rows - 1, Math.floor((p - lo) / binSize)))
  let taker = true
  for (const c of w) {
    const vol = Number(c.v) || 0
    if (vol <= 0) continue
    const a = row(c.l)
    const b = row(c.h)
    const share = vol / (b - a + 1)
    const tb = c.tb != null && Number.isFinite(c.tb) ? Math.max(0, Math.min(vol, c.tb)) : null
    if (tb == null) taker = false
    const buyFrac = tb != null ? tb / vol : c.c >= c.o ? 1 : 0
    for (let i = a; i <= b; i++) {
      buckets[i] += share
      buy[i] += share * buyFrac
      sell[i] += share * (1 - buyFrac)
    }
  }
  const totalVol = buckets.reduce((s, x) => s + x, 0)
  let pocIdx = 0
  for (let i = 1; i < rows; i++) if (buckets[i] > buckets[pocIdx]) pocIdx = i
  const maxVol = buckets[pocIdx] || 1

  // Value area: expand outward from the POC, each step taking whichever
  // neighbour (above/below the current area) holds more volume, until the
  // area holds `valueArea` of the traded volume — the standard VA rule.
  let lowI = pocIdx
  let highI = pocIdx
  let covered = buckets[pocIdx]
  const target = totalVol * valueArea
  while (covered < target && (lowI > 0 || highI < rows - 1)) {
    const below = lowI > 0 ? buckets[lowI - 1] : -1
    const above = highI < rows - 1 ? buckets[highI + 1] : -1
    if (above >= below) {
      highI++
      covered += buckets[highI]
    } else {
      lowI--
      covered += buckets[lowI]
    }
  }

  return {
    lo,
    hi,
    binSize,
    buckets,
    buy,
    sell,
    taker,
    pocIdx,
    vahIdx: highI,
    valIdx: lowI,
    maxVol,
    totalVol,
  }
}

export function computeVolumeProfile(
  candles: CandleFlat[],
  rows = VP_ROWS_DEFAULT,
  valueArea = VP_VA_DEFAULT / 100,
  windowMs = 24 * 60 * 60 * 1000,
): VolumeProfile | null {
  return buildVolumeProfile(profileWindow(candles, windowMs), rows, valueArea)
}

/**
 * Developing POC: the POC row after each bar of `w`, bar by bar, on the final
 * profile's own rows (`vp` = buildVolumeProfile(w, …)), TradingView style.
 * Each bar's volume is spread exactly as buildVolumeProfile spreads it, in the
 * same order, so the running row totals after the last bar are the profile's
 * own and the last value is vp.pocIdx. Ties go to the lower row, as in the
 * final POC. Incremental: only the rows a bar touches can overtake, so the
 * POC moves only when one of them does. Bars with no volume repeat the
 * previous value.
 */
export function developingPoc(w: CandleFlat[], vp: VolumeProfile): number[] {
  const rows = vp.buckets.length
  const acc = new Array(rows).fill(0) as number[]
  const out = new Array<number>(w.length)
  const row = (p: number) => Math.max(0, Math.min(rows - 1, Math.floor((p - vp.lo) / vp.binSize)))
  let poc = 0
  for (let k = 0; k < w.length; k++) {
    const c = w[k]
    const vol = Number(c.v) || 0
    if (vol > 0) {
      const a = row(c.l)
      const b = row(c.h)
      const share = vol / (b - a + 1)
      for (let i = a; i <= b; i++) acc[i] += share
      for (let i = a; i <= b; i++) if (acc[i] > acc[poc] || (acc[i] === acc[poc] && i < poc)) poc = i
    }
    out[k] = poc
  }
  return out
}

/** Price of a row's middle (where the POC line is drawn). */
export function rowMid(vp: VolumeProfile, i: number): number {
  return vp.lo + (i + 0.5) * vp.binSize
}

/** POC price of a profile: the middle of its busiest row. */
export function pocPrice(vp: VolumeProfile): number {
  return vp.lo + (vp.pocIdx + 0.5) * vp.binSize
}

export interface SessionPoc {
  /** Session (UTC day) start and end, ms. */
  t0: number
  t1: number
  price: number
}

/**
 * The POC of every complete UTC-day session in `candles` (the day still in
 * progress is left out: its POC is still moving), newest `maxSessions` only.
 * Intraday bars only — on a daily chart a session is a single bar.
 */
export function sessionPocs(candles: CandleFlat[], rows = VP_ROWS_DEFAULT, maxSessions = 30): SessionPoc[] {
  const n = candles.length
  if (n < 2 || candles[n - 1].t - candles[n - 2].t >= DAY_MS) return []
  const today = Math.floor(candles[n - 1].t / DAY_MS)
  const out: SessionPoc[] = []
  let i = n - 1
  // Walk back over today, then one day at a time.
  while (i >= 0 && Math.floor(candles[i].t / DAY_MS) === today) i--
  while (i >= 0 && out.length < maxSessions) {
    const day = Math.floor(candles[i].t / DAY_MS)
    const end = i
    while (i >= 0 && Math.floor(candles[i].t / DAY_MS) === day) i--
    const vp = buildVolumeProfile(candles.slice(i + 1, end + 1), rows)
    if (vp && vp.totalVol > 0) out.push({ t0: day * DAY_MS, t1: (day + 1) * DAY_MS, price: pocPrice(vp) })
  }
  return out.reverse()
}

/**
 * Naked POCs: session POCs that no bar after their session has traded
 * through (its low–high range never reached the price). Traders watch them
 * as magnets / reaction levels; each is drawn from its session's end to the
 * right edge until it is touched.
 */
export function nakedPocs(candles: CandleFlat[], pocs: SessionPoc[]): SessionPoc[] {
  return pocs.filter((p) => {
    for (let i = candles.length - 1; i >= 0; i--) {
      const c = candles[i]
      if (c.t < p.t1) break
      if (c.l <= p.price && c.h >= p.price) return false
    }
    return true
  })
}

export function bucketPriceRange(vp: VolumeProfile, i: number): [number, number] {
  return [vp.lo + i * vp.binSize, vp.lo + (i + 1) * vp.binSize]
}

/**
 * Right edge of the plot area in overlay-canvas pixels: where the chart
 * element starts on the canvas, plus the left price scale, plus the plot's
 * own width (timeScale().width()). Built from the plot rather than "chart
 * right minus price-scale width", which drew the bars under the price labels
 * whenever the scale's width read 0 or the chart element ran wider than the
 * canvas. Capped to the canvas; 0 when nothing is laid out yet.
 */
export function plotRightEdge(chartLeft: number, leftScaleW: number, plotW: number, canvasW: number): number {
  if (!(plotW > 0) || !(canvasW > 0)) return 0
  const x = (chartLeft > 0 ? chartLeft : 0) + (leftScaleW > 0 ? leftScaleW : 0) + plotW
  return Math.max(0, Math.min(canvasW, x))
}

// ------------------------------------------------------ periodic profiles

/** Period of a periodic volume profile: a calendar period, or every N bars. */
export type VpPeriod = 'day' | 'week' | 'month' | 'bars'
export const VP_PERIODS: readonly VpPeriod[] = ['day', 'week', 'month', 'bars']
export function isVpPeriod(x: unknown): x is VpPeriod {
  return typeof x === 'string' && (VP_PERIODS as readonly string[]).includes(x)
}
export const VP_PERIOD_BARS_MIN = 2
export const VP_PERIOD_BARS_MAX = 2000
export const VP_PERIOD_BARS_DEFAULT = 50
export function clampPeriodBars(n: number): number {
  if (!Number.isFinite(n)) return VP_PERIOD_BARS_DEFAULT
  return Math.max(VP_PERIOD_BARS_MIN, Math.min(VP_PERIOD_BARS_MAX, Math.round(n)))
}

/** A period's bars: [a, b) indices into the candle array. */
export type PeriodSpan = { a: number; b: number }

/**
 * The bar interval in ms: the smallest gap between consecutive bars near the
 * end of the array (a missing bar makes a gap bigger, never smaller). 0 when
 * there is no second bar.
 */
export function barMsOf(candles: CandleFlat[]): number {
  let best = Infinity
  for (let i = Math.max(1, candles.length - 60); i < candles.length; i++) {
    const d = candles[i].t - candles[i - 1].t
    if (d > 0 && d < best) best = d
  }
  return Number.isFinite(best) ? best : 0
}

/**
 * Cuts the bars into periods, oldest first. Calendar periods roll over on the
 * wall clock `offsetMin` ahead of UTC (0 = the crypto session, UTC 00:00);
 * 'bars' cuts every `nBars` bars on an absolute grid (bar time / (n × interval)),
 * so a new bar, or an old one dropping off the front, never shifts the
 * earlier cuts — and their cached profiles stay valid.
 */
export function splitPeriods(
  candles: CandleFlat[],
  period: VpPeriod,
  nBars = VP_PERIOD_BARS_DEFAULT,
  offsetMin = 0,
): PeriodSpan[] {
  const n = candles.length
  if (!n) return []
  const times = candles.map((c) => c.t)
  let breaks: number[]
  if (period === 'bars') {
    const step = clampPeriodBars(nBars) * (barMsOf(candles) || 1)
    breaks = []
    let prev = Math.floor(times[0] / step)
    for (let i = 1; i < n; i++) {
      const k = Math.floor(times[i] / step)
      if (k !== prev) breaks.push(i)
      prev = k
    }
  } else {
    breaks = periodBreaks(times, period as PeriodKind, () => offsetMin)
  }
  const out: PeriodSpan[] = []
  let a = 0
  for (const b of breaks) {
    out.push({ a, b })
    a = b
  }
  out.push({ a, b: n })
  return out
}

/**
 * One profile per period, from the loaded bars only (no fetch). `cache` is
 * keyed by the period's bars and the forming bar's values, so a complete
 * period is built once for the life of the chart and only the current one
 * is rebuilt as it trades. Bounded: the oldest key goes once it holds 512.
 */
export function periodProfiles(
  candles: CandleFlat[],
  spans: PeriodSpan[],
  rows: number,
  valueArea: number,
  cache: Map<string, VolumeProfile | null>,
): Array<VolumeProfile | null> {
  const out = new Array<VolumeProfile | null>(spans.length)
  for (let k = 0; k < spans.length; k++) {
    const { a, b } = spans[k]
    if (b <= a) {
      out[k] = null
      continue
    }
    const last = candles[b - 1]
    const key = [candles[a].t, last.t, b - a, last.h, last.l, last.v, rows, valueArea].join('|')
    let vp = cache.get(key)
    if (vp === undefined) {
      vp = buildVolumeProfile(candles.slice(a, b), rows, valueArea)
      if (cache.size >= 512) {
        const first = cache.keys().next().value
        if (first !== undefined) cache.delete(first)
      }
      cache.set(key, vp)
    }
    out[k] = vp
  }
  return out
}

export interface DevelopingLevels {
  /** Row index after each bar. */
  poc: number[]
  vah: number[]
  val: number[]
}

/**
 * Developing POC / VAH / VAL: the three levels after each bar of `w`, on the
 * final profile's rows — developingPoc plus the value area recomputed per bar
 * (rows × bars: fine for a period's few hundred bars). The last values are
 * the profile's own.
 */
export function developingLevels(w: CandleFlat[], vp: VolumeProfile, valueArea = VP_VA_DEFAULT / 100): DevelopingLevels {
  const rows = vp.buckets.length
  const acc = new Array(rows).fill(0) as number[]
  const poc = new Array<number>(w.length)
  const vah = new Array<number>(w.length)
  const val = new Array<number>(w.length)
  const row = (p: number) => Math.max(0, Math.min(rows - 1, Math.floor((p - vp.lo) / vp.binSize)))
  let p = 0
  let total = 0
  for (let k = 0; k < w.length; k++) {
    const c = w[k]
    const vol = Number(c.v) || 0
    if (vol > 0) {
      const a = row(c.l)
      const b = row(c.h)
      const share = vol / (b - a + 1)
      for (let i = a; i <= b; i++) acc[i] += share
      for (let i = a; i <= b; i++) if (acc[i] > acc[p] || (acc[i] === acc[p] && i < p)) p = i
      total += vol
    }
    // Value area from the running rows, the same rule as buildVolumeProfile.
    let lo = p
    let hi = p
    let covered = acc[p]
    const target = total * valueArea
    while (covered < target && (lo > 0 || hi < rows - 1)) {
      const below = lo > 0 ? acc[lo - 1] : -1
      const above = hi < rows - 1 ? acc[hi + 1] : -1
      if (above >= below) covered += acc[++hi]
      else covered += acc[--lo]
    }
    poc[k] = p
    vah[k] = hi
    val[k] = lo
  }
  return { poc, vah, val }
}

// ---------------------------------------------------------- auto anchor

/** What an auto-anchored profile anchors to, within the visible range. */
export type VpAnchorBy = 'high' | 'low' | 'volume'
export function isVpAnchorBy(x: unknown): x is VpAnchorBy {
  return x === 'high' || x === 'low' || x === 'volume'
}

/**
 * Index of the bar an auto-anchored profile starts at: the highest high,
 * lowest low or largest-volume bar among the bars in `range` (ms; the whole
 * array without one). Ties take the earliest bar. -1 with no bars.
 */
export function autoAnchorIndex(
  candles: CandleFlat[],
  range: { from: number; to: number } | null | undefined,
  by: VpAnchorBy,
): number {
  const n = candles.length
  if (!n) return -1
  let a = 0
  let b = n - 1
  if (range && range.to >= range.from) {
    while (a < n && candles[a].t < range.from) a++
    while (b > a && candles[b].t > range.to) b--
    // Nothing on screen (scrolled past the data): fall back to the whole array.
    if (a > b) {
      a = 0
      b = n - 1
    }
  }
  let best = a
  for (let i = a + 1; i <= b; i++) {
    const c = candles[i]
    const k = candles[best]
    if (by === 'high' ? c.h > k.h : by === 'low' ? c.l < k.l : (Number(c.v) || 0) > (Number(k.v) || 0)) best = i
  }
  return best
}

// ------------------------------------------------------- session breaks

/** Where a session break goes: 'day' = UTC 00:00 on the exchange clock (the crypto session). */
export type SessionBreakKind = 'day' | 'week' | 'month'
export function isSessionBreakKind(x: unknown): x is SessionBreakKind {
  return x === 'day' || x === 'week' || x === 'month'
}
/** Which clock the breaks fall on: the exchange's (UTC), the browser's, or the chart's timezone. */
export type SessionBreakZone = 'utc' | 'local' | 'chart'
export function isSessionBreakZone(x: unknown): x is SessionBreakZone {
  return x === 'utc' || x === 'local' || x === 'chart'
}

/** Session breaks only make sense inside a day: hidden from 1d up. */
export function sessionBreaksApply(barMs: number): boolean {
  return barMs > 0 && barMs < DAY_MS
}

/** Indices of the first bar of each new session (chartProMath.periodBreaks). */
export function sessionBreakIndices(
  times: number[],
  kind: SessionBreakKind,
  offsetOf: (ms: number) => number,
): number[] {
  return periodBreaks(times, kind, offsetOf)
}

// ------------------------------------------- anchored / fixed-range drawing

/** Settings of a fixed-range or anchored volume profile drawing. */
export interface VpDrawingSettings {
  rows: number
  /** Value area, percent. */
  va: number
  /** POC / VAH / VAL lines and labels. */
  levels: boolean
  /** Up / down volume split per row, else total. */
  split: boolean
  /** Longest row as a share of the drawing's span, percent. */
  width: number
  /** Rows grow from the left edge rightwards, or from the right edge leftwards. */
  side: 'left' | 'right'
}
export const VP_DRAWING_DEFAULTS: VpDrawingSettings = {
  rows: 24,
  va: VP_VA_DEFAULT,
  levels: true,
  split: false,
  width: 70,
  side: 'left',
}
/** Saved drawing settings → valid ones; anything missing takes its default. */
export function normalizeVpDrawing(raw: Partial<VpDrawingSettings> | null | undefined): VpDrawingSettings {
  const r = raw || {}
  const D = VP_DRAWING_DEFAULTS
  const width = Number(r.width)
  return {
    rows: clampRows(Number(r.rows ?? D.rows)),
    va: clampValueArea(Number(r.va ?? D.va)),
    levels: r.levels !== false,
    split: r.split === true,
    width: Number.isFinite(width) && r.width != null ? Math.max(10, Math.min(100, Math.round(width))) : D.width,
    side: r.side === 'right' ? 'right' : 'left',
  }
}
