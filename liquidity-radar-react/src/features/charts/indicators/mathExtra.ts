// Indicator maths added for TradingView built-in parity (see registry.ts),
// kept apart from math.ts so that file's diffs stay small. Same conventions:
// equal-length output, `null` during warm-up, a series index = a candle index.
// Inputs follow TradingView's defaults; each formula names the TV source it
// follows where the shape is not obvious.
import type { CandleFlat } from '../../../services/market'
import type { Series, ZigPivot } from './math'
import {
  atr,
  awesome,
  bollinger,
  cci,
  dmi,
  elderRay,
  ema,
  highest,
  hma,
  ichimoku,
  lowest,
  macd,
  momentum,
  onDefined,
  rma,
  rsi,
  sma,
  stdev,
  stochRsi,
  stochastic,
  tsi,
  ultimate,
  vwma,
  williamsR,
  wma,
  zigzag,
} from './math.ts'
import { vwapPeriod } from '../../../utils/indicators.ts'
import { klineDelta } from '../../delta/cvd.ts'
import { barStepMs } from './mtf.ts'

const NaNs = (n: number): Series => Array(n).fill(null)
const nz = (v: number | null | undefined, d = 0): number => (v == null || !isFinite(v) ? d : v)
export const hl2 = (c: CandleFlat[]): number[] => c.map((k) => (k.h + k.l) / 2)
export const hlc3 = (c: CandleFlat[]): number[] => c.map((k) => (k.h + k.l + k.c) / 3)
/** Pine's ta.change(src): bar-to-bar difference, null at the first bar. */
export const change = (v: number[]): Series => v.map((x, i) => (i ? x - v[i - 1] : null))
/** Pine's ta.cum: running sum, nulls counted as 0. */
export const cum = (v: Series): Series => {
  let s = 0
  return v.map((x) => (s += nz(x)))
}
/** Element-wise a − b, null where either side is. */
export const sub = (a: Series, b: Series): Series => a.map((x, i) => (x != null && b[i] != null ? x - (b[i] as number) : null))
const bin = (a: Series, b: Series, f: (x: number, y: number) => number): Series =>
  a.map((x, i) => (x != null && b[i] != null ? f(x, b[i] as number) : null))
const map1 = (a: Series, f: (x: number, i: number) => number | null): Series =>
  a.map((x, i) => (x == null ? null : f(x, i)))
/** EMA of a series that may start with nulls (seeded on its defined tail). */
const emaS = (s: Series, p: number): Series => onDefined(s, (v) => ema(v, p))
const smaS = (s: Series, p: number): Series => onDefined(s, (v) => sma(v, p))

// ------------------------------------------------------------ volume

/** Accumulation / Distribution: cum of the close-location money flow (TV: 0 when high == low). */
export function accDist(c: CandleFlat[]): Series {
  let s = 0
  return c.map((k) => {
    const r = k.h - k.l
    return (s += r ? ((2 * k.c - k.l - k.h) / r) * k.v : 0)
  })
}

/** Chaikin Oscillator: EMA(A/D, fast) − EMA(A/D, slow). */
export function chaikinOsc(c: CandleFlat[], fast = 3, slow = 10): Series {
  const ad = accDist(c) as number[]
  return sub(ema(ad, fast), ema(ad, slow))
}

/** Balance of Power: (close − open) / (high − low), 0 on a flat bar. */
export const balanceOfPower = (c: CandleFlat[]): Series =>
  c.map((k) => (k.h === k.l ? 0 : (k.c - k.o) / (k.h - k.l)))

/** Ease of Movement: SMA(divisor × Δhl2 × (high − low) / volume, length). */
export function easeOfMovement(c: CandleFlat[], len = 14, divisor = 10000): Series {
  const mid = hl2(c)
  const emv: Series = c.map((k, i) => (i && k.v ? (divisor * (mid[i] - mid[i - 1]) * (k.h - k.l)) / k.v : i ? 0 : null))
  return smaS(emv, len)
}

/** Elder Force Index: EMA(Δclose × volume, length). */
export const elderForce = (c: CandleFlat[], len = 13): Series =>
  emaS(
    c.map((k, i) => (i ? (k.c - c[i - 1].c) * k.v : null)),
    len,
  )

/** Net Volume: volume signed by the close's direction against the previous close. */
export const netVolume = (c: CandleFlat[]): Series =>
  c.map((k, i) => (!i ? 0 : k.c > c[i - 1].c ? k.v : k.c < c[i - 1].c ? -k.v : 0))

/** Price Volume Trend: cum(Δclose / close[1] × volume). */
export const pvt = (c: CandleFlat[]): Series =>
  cum(c.map((k, i) => (i && c[i - 1].c ? ((k.c - c[i - 1].c) / c[i - 1].c) * k.v : 0)))

/** Volume Oscillator: (EMA(v, short) − EMA(v, long)) / EMA(v, long) × 100. */
export function volumeOsc(c: CandleFlat[], short = 5, long = 10): Series {
  const v = c.map((k) => k.v)
  return bin(ema(v, short), ema(v, long), (s, l) => (l ? ((s - l) / l) * 100 : 0))
}

/**
 * Klinger Oscillator as TradingView's built-in: volume signed by the
 * direction of hlc3, then EMA 34 − EMA 55 with an EMA 13 signal.
 */
export function klinger(c: CandleFlat[], fast = 34, slow = 55, sig = 13): { kvo: Series; signal: Series } {
  const tp = hlc3(c)
  const sv = c.map((k, i) => (!i || tp[i] - tp[i - 1] >= 0 ? k.v : -k.v))
  const kvo = sub(ema(sv, fast), ema(sv, slow))
  return { kvo, signal: emaS(kvo, sig) }
}

/** Taker buy − sell volume of a bar: the delta pane's klineDelta (2 × taker
 *  buy − volume) where the kline has it, else the whole bar signed by its colour. */
export const barDelta = (k: CandleFlat): number => {
  const d = klineDelta(k)
  return d != null ? Math.max(-k.v, Math.min(k.v, d)) : k.c >= k.o ? k.v : -k.v
}

/** Up volume (taker buy, or the whole up bar) and down volume (negative). */
export function upDownVolume(c: CandleFlat[]): { up: Series; down: Series; delta: Series } {
  const up: Series = []
  const down: Series = []
  const delta: Series = []
  for (const k of c) {
    const d = barDelta(k)
    const u = (k.v + d) / 2
    up.push(u)
    down.push(u - k.v)
    delta.push(d)
  }
  return { up, down, delta }
}

/** Cumulative volume delta, restarting each period (0 none, 1 day, 2 week, 3 month). */
export function cvd(c: CandleFlat[], reset = 1): Series {
  let s = 0
  let period = NaN
  return c.map((k) => {
    const key = reset ? vwapPeriod(k.t, reset) : 0
    if (key !== period) {
      period = key
      s = 0
    }
    return (s += barDelta(k))
  })
}

// ----------------------------------------------------- moving averages

/** DEMA: 2·EMA − EMA(EMA). */
export function dema(v: number[], p: number): Series {
  const e1 = ema(v, p)
  const e2 = emaS(e1, p)
  return bin(e1, e2, (a, b) => 2 * a - b)
}

/** TEMA: 3·EMA − 3·EMA² + EMA³. */
export function tema(v: number[], p: number): Series {
  const e1 = ema(v, p)
  const e2 = emaS(e1, p)
  const e3 = emaS(e2, p)
  return e1.map((a, i) => (a != null && e2[i] != null && e3[i] != null ? 3 * a - 3 * (e2[i] as number) + (e3[i] as number) : null))
}

/** Arnaud Legoux MA: Gaussian-weighted window (offset 0.85, sigma 6 as TV). */
export function alma(v: number[], window = 9, offset = 0.85, sigma = 6): Series {
  const n = v.length
  const out = NaNs(n)
  const w = Math.max(1, Math.floor(window))
  const m = offset * (w - 1)
  const s = w / sigma
  const wts: number[] = []
  let norm = 0
  for (let j = 0; j < w; j++) {
    const x = Math.exp(-((j - m) * (j - m)) / (2 * s * s))
    wts.push(x)
    norm += x
  }
  for (let i = w - 1; i < n; i++) {
    let acc = 0
    for (let j = 0; j < w; j++) acc += v[i - w + 1 + j] * wts[j]
    out[i] = acc / norm
  }
  return out
}

/** McGinley Dynamic (TV): md = md₁ + (src − md₁) / (len · (src / md₁)⁴), EMA-seeded. */
export function mcginley(v: number[], len = 14): Series {
  const out = NaNs(v.length)
  const seed = ema(v, len)
  let md: number | null = null
  for (let i = 0; i < v.length; i++) {
    if (md == null) {
      if (seed[i] != null) md = seed[i]
      out[i] = md
      continue
    }
    const prev: number = md
    const r: number = prev > 0 ? v[i] / prev : 1
    md = prev + (v[i] - prev) / Math.max(1e-9, len * r * r * r * r)
    out[i] = md
  }
  return out
}

/** Median (Pine ta.median: percentile by nearest rank, 50). */
export function median(v: number[], len = 3): Series {
  const out = NaNs(v.length)
  const p = Math.max(1, Math.floor(len))
  const at = Math.ceil(p * 0.5) - 1
  for (let i = p - 1; i < v.length; i++) {
    const w = v.slice(i - p + 1, i + 1).sort((a, b) => a - b)
    out[i] = w[at]
  }
  return out
}

/** Envelopes: a basis MA with bands `pct` percent either side. */
export function envelopes(v: number[], len = 20, pct = 10, exponential = false) {
  const basis = exponential ? ema(v, len) : sma(v, len)
  return {
    basis,
    upper: map1(basis, (b) => b * (1 + pct / 100)),
    lower: map1(basis, (b) => b * (1 - pct / 100)),
  }
}

/** The MA kinds the MA Ribbon offers, in option order. */
export const MA_KINDS = ['SMA', 'EMA', 'WMA', 'HMA', 'RMA', 'VWMA', 'DEMA', 'TEMA']
export function maOf(kind: number, v: number[], c: CandleFlat[], p: number): Series {
  switch (kind) {
    case 1:
      return ema(v, p)
    case 2:
      return wma(v, p)
    case 3:
      return hma(v, p)
    case 4:
      return rma(v, p)
    case 5:
      return vwma(v, c, p)
    case 6:
      return dema(v, p)
    case 7:
      return tema(v, p)
    default:
      return sma(v, p)
  }
}

/**
 * Anchored VWAP for every TV anchor: 1 session/day, 2 week, 3 month,
 * 4 quarter, 5 year, 6 decade, 7 a bar picked by date (`dateNum` as
 * YYYYMMDD; the VWAP runs from the first bar on or after that UTC day).
 */
export function vwapAnchored(c: CandleFlat[], anchor = 1, mult = 0, dateNum = 0) {
  const n = c.length
  const v = NaNs(n)
  const u = NaNs(n)
  const l = NaNs(n)
  const keyOf = (t: number): number => {
    if (anchor <= 3) return vwapPeriod(t, Math.max(1, anchor))
    const d = new Date(t)
    if (anchor === 4) return d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3)
    if (anchor === 5) return d.getUTCFullYear()
    return Math.floor(d.getUTCFullYear() / 10)
  }
  let start = 0
  if (anchor === 7) {
    const y = Math.floor(dateNum / 10000)
    const m = Math.floor((dateNum % 10000) / 100)
    const dd = dateNum % 100
    const t0 = dateNum > 0 ? Date.UTC(y, Math.max(0, m - 1), Math.max(1, dd)) : -Infinity
    while (start < n && c[start].t < t0) start++
  }
  let pv = 0
  let pv2 = 0
  let vol = 0
  let period = NaN
  for (let i = start; i < n; i++) {
    const k = anchor === 7 ? 0 : keyOf(c[i].t)
    if (k !== period) {
      period = k
      pv = pv2 = vol = 0
    }
    const tp = (c[i].h + c[i].l + c[i].c) / 3
    pv += tp * c[i].v
    pv2 += tp * tp * c[i].v
    vol += c[i].v
    if (!vol) continue
    const mean = pv / vol
    v[i] = mean
    if (mult > 0) {
      const sd = Math.sqrt(Math.max(0, pv2 / vol - mean * mean))
      u[i] = mean + mult * sd
      l[i] = mean - mult * sd
    }
  }
  return { v, u, l }
}

// ------------------------------------------------------------ oscillators

/** Chande Kroll Stop (p 10, x 1, q 9): ATR stops off the window's extremes, smoothed again. */
export function chandeKroll(c: CandleFlat[], p = 10, x = 1, q = 9): { long: Series; short: Series } {
  const a = atr(c, p)
  const hh = highest(c.map((k) => k.h), p)
  const ll = lowest(c.map((k) => k.l), p)
  const firstHigh = bin(hh, a, (h, t) => h - x * t)
  const firstLow = bin(ll, a, (l, t) => l + x * t)
  return {
    short: onDefined(firstHigh, (s) => highest(s, q)),
    long: onDefined(firstLow, (s) => lowest(s, q)),
  }
}

/** Pine ta.percentrank: % of the previous `len` values at or below the current one. */
export function percentRank(v: Series, len: number): Series {
  const out = NaNs(v.length)
  for (let i = len; i < v.length; i++) {
    const x = v[i]
    if (x == null) continue
    let k = 0
    let seen = 0
    for (let j = i - len; j < i; j++) {
      const y = v[j]
      if (y == null) continue
      seen++
      if (y <= x) k++
    }
    if (seen) out[i] = (100 * k) / seen
  }
  return out
}

/** Connors RSI (3, 2, 100): mean of RSI, RSI of the up/down streak and the %rank of ROC(1). */
export function connorsRsi(v: number[], rsiLen = 3, streakLen = 2, rankLen = 100): Series {
  const streak: number[] = []
  let s = 0
  for (let i = 0; i < v.length; i++) {
    if (!i) s = 0
    else if (v[i] > v[i - 1]) s = s > 0 ? s + 1 : 1
    else if (v[i] < v[i - 1]) s = s < 0 ? s - 1 : -1
    else s = 0
    streak.push(s)
  }
  const r1 = rsi(v, rsiLen)
  const r2 = rsi(streak, streakLen)
  const roc1: Series = v.map((x, i) => (i && v[i - 1] ? ((x - v[i - 1]) / v[i - 1]) * 100 : null))
  const pr = percentRank(roc1, rankLen)
  return r1.map((a, i) => (a != null && r2[i] != null && pr[i] != null ? (a + (r2[i] as number) + (pr[i] as number)) / 3 : null))
}

/** Price Oscillator (PPO): (EMA fast − EMA slow) / EMA slow × 100, with signal and histogram. */
export function ppo(v: number[], fast = 12, slow = 26, sig = 9) {
  const line = bin(ema(v, fast), ema(v, slow), (f, s) => (s ? ((f - s) / s) * 100 : 0))
  const signal = emaS(line, sig)
  return { line, signal, hist: sub(line, signal) }
}

/** Pine ta.swma: symmetric 4-bar weights 1,2,2,1 / 6. */
export function swma(v: Series): Series {
  return v.map((_, i) => {
    if (i < 3) return null
    const a = v[i - 3]
    const b = v[i - 2]
    const c = v[i - 1]
    const d = v[i]
    return a == null || b == null || c == null || d == null ? null : (a + 2 * b + 2 * c + d) / 6
  })
}

/** Relative Vigor Index (10): SMA(swma(close − open)) / SMA(swma(high − low)), signal = swma(RVI). */
export function rvi(c: CandleFlat[], len = 10): { rvi: Series; signal: Series } {
  const num = smaS(swma(c.map((k) => k.c - k.o)), len)
  const den = smaS(swma(c.map((k) => k.h - k.l)), len)
  const line = bin(num, den, (a, b) => (b ? a / b : 0))
  return { rvi: line, signal: swma(line) }
}

/** Stochastic Momentum Index (10, 3, 3): 200 × double-EMA(close − mid) / double-EMA(range). */
export function smi(c: CandleFlat[], k = 10, d = 3, emaLen = 3): { smi: Series; signal: Series } {
  const hh = highest(c.map((x) => x.h), k)
  const ll = lowest(c.map((x) => x.l), k)
  const rel = c.map((x, i) => (hh[i] != null ? x.c - ((hh[i] as number) + (ll[i] as number)) / 2 : null))
  const rng = sub(hh, ll)
  const rr = emaS(emaS(rel, d), d)
  const er = emaS(emaS(rng, d), d)
  const line = bin(rr, er, (a, b) => (b ? (200 * a) / b : 0))
  return { smi: line, signal: emaS(line, emaLen) }
}

/** SMI Ergodic (20, 5, 5): TSI on a 0–1 scale with an EMA signal. */
export function smiErgodic(v: number[], long = 20, short = 5, sig = 5): { erg: Series; signal: Series } {
  const t = tsi(v, short, long, sig)
  return { erg: map1(t.line, (x) => x / 100), signal: map1(t.signal, (x) => x / 100) }
}

/** Woodies CCI: CCI 14 (histogram) with the turbo CCI 6 line. */
export const woodiesCci = (c: CandleFlat[], len = 14, turbo = 6) => ({ cci: cci(c, len), turbo: cci(c, turbo) })

/**
 * Chop Zone (TV): the angle, in degrees, of the EMA 34 against the price,
 * scaled by the 30-bar range. Positive = rising (TV's turquoise/greens),
 * negative = falling (yellow/reds). The registry draws it as a signed bar.
 */
export function chopZone(c: CandleFlat[], periods = 30, emaLen = 34): Series {
  const avg = hlc3(c)
  const hiP = highest(c.map((k) => k.h), periods)
  const loP = lowest(c.map((k) => k.l), periods)
  const e = ema(c.map((k) => k.c), emaLen)
  return c.map((_, i) => {
    const h = hiP[i]
    const l = loP[i]
    const prev = i ? e[i - 1] : null
    if (h == null || l == null || prev == null || h === l || !avg[i]) return null
    const range = (25 / (h - l)) * l
    const y2 = (prev / avg[i] - 1) * range
    const len = Math.sqrt(1 + y2 * y2)
    const ang = Math.round((180 * Math.acos(1 / len)) / Math.PI)
    return y2 > 0 ? -ang : ang
  })
}

/** Williams Vix Fix (22, 20, 2, 50, 0.85): the "VIX" of a chart with its Bollinger and range-high triggers. */
export function vixFix(c: CandleFlat[], pd = 22, bbl = 20, mult = 2, lb = 50, ph = 0.85) {
  const hc = highest(c.map((k) => k.c), pd)
  const wvf = c.map((k, i) => (hc[i] ? (((hc[i] as number) - k.l) / (hc[i] as number)) * 100 : null))
  const mid = smaS(wvf, bbl)
  const sd = onDefined(wvf, (v) => stdev(v, bbl))
  const upper = bin(mid, sd, (m, s) => m + mult * s)
  const rangeHigh = map1(onDefined(wvf, (v) => highest(v, lb)), (x) => x * ph)
  const hot = NaNs(c.length)
  const cold = NaNs(c.length)
  wvf.forEach((x, i) => {
    if (x == null) return
    const u = upper[i]
    const r = rangeHigh[i]
    if ((u != null && x >= u) || (r != null && x >= r)) hot[i] = x
    else cold[i] = x
  })
  return { wvf, upper, rangeHigh, hot, cold }
}

/** Bollinger Bands Trend (20, 50, 2): (|lowS − lowL| − |upS − upL|) / midS × 100. */
export function bbTrend(v: number[], short = 20, long = 50, mult = 2): Series {
  const s = bollinger(v, short, mult)
  const l = bollinger(v, long, mult)
  return v.map((_, i) => {
    const ls = s.lower[i]
    const ll = l.lower[i]
    const us = s.upper[i]
    const ul = l.upper[i]
    const m = s.mid[i]
    if (ls == null || ll == null || us == null || ul == null || !m) return null
    return ((Math.abs(ls - ll) - Math.abs(us - ul)) / m) * 100
  })
}

/** Trend Strength Index (TV): Pearson correlation of price with the bar index over `len` bars. */
export function trendStrength(v: number[], len = 14): Series {
  const out = NaNs(v.length)
  const p = Math.max(2, Math.floor(len))
  for (let i = p - 1; i < v.length; i++) {
    let sx = 0
    let sy = 0
    let sxy = 0
    let sxx = 0
    let syy = 0
    for (let j = 0; j < p; j++) {
      const y = v[i - p + 1 + j]
      sx += j
      sy += y
      sxy += j * y
      sxx += j * j
      syy += y * y
    }
    const cov = p * sxy - sx * sy
    const den = Math.sqrt((p * sxx - sx * sx) * (p * syy - sy * sy))
    out[i] = den ? cov / den : 0
  }
  return out
}

// ---------------------------------------------------------- Bill Williams

/** Williams Alligator: SMMA of hl2, each line shifted forward (13/8, 8/5, 5/3). */
export function alligator(c: CandleFlat[], jaw = 13, jawOff = 8, teeth = 8, teethOff = 5, lips = 5, lipsOff = 3) {
  const src = hl2(c)
  const shift = (s: Series, off: number): Series => {
    const out = NaNs(s.length)
    for (let i = off; i < s.length; i++) out[i] = s[i - off]
    return out
  }
  return { jaw: shift(rma(src, jaw), jawOff), teeth: shift(rma(src, teeth), teethOff), lips: shift(rma(src, lips), lipsOff) }
}

/** Williams Fractals (n = 2): a high above the n bars either side, and the mirror low. */
export function fractals(c: CandleFlat[], n = 2): { up: Series; down: Series } {
  const up = NaNs(c.length)
  const down = NaNs(c.length)
  const p = Math.max(1, Math.floor(n))
  for (let i = p; i < c.length - p; i++) {
    let isUp = true
    let isDown = true
    for (let k = 1; k <= p && (isUp || isDown); k++) {
      if (!(c[i].h > c[i - k].h && c[i].h > c[i + k].h)) isUp = false
      if (!(c[i].l < c[i - k].l && c[i].l < c[i + k].l)) isDown = false
    }
    if (isUp) up[i] = c[i].h
    if (isDown) down[i] = c[i].l
  }
  return { up, down }
}

// ----------------------------------------------------------- structure

/**
 * Auto Pitchfork from the last three ZigZag pivots: the median line from
 * the oldest through the midpoint of the other two, and the parallels
 * through each of those two, all run to the last bar.
 */
export function autoPitchfork(c: CandleFlat[], devPct = 3, depth = 5): { median: Series; upper: Series; lower: Series } {
  const n = c.length
  const median = NaNs(n)
  const upper = NaNs(n)
  const lower = NaNs(n)
  const z = zigzag(c, devPct, depth)
  const pts: ZigPivot[] = z.pivots.slice()
  if (z.last && (!pts.length || z.last.i > pts[pts.length - 1].i)) pts.push(z.last)
  if (pts.length < 3) return { median, upper, lower }
  const [p0, p1, p2] = pts.slice(-3)
  const mi = (p1.i + p2.i) / 2
  const mp = (p1.price + p2.price) / 2
  if (mi === p0.i) return { median, upper, lower }
  const slope = (mp - p0.price) / (mi - p0.i)
  const hiP = p1.price >= p2.price ? p1 : p2
  const loP = hiP === p1 ? p2 : p1
  for (let i = p0.i; i < n; i++) median[i] = p0.price + slope * (i - p0.i)
  for (let i = hiP.i; i < n; i++) upper[i] = hiP.price + slope * (i - hiP.i)
  for (let i = loP.i; i < n; i++) lower[i] = loP.price + slope * (i - loP.i)
  return { median, upper, lower }
}

// ------------------------------------------------------ technical ratings

export const RATING_TEXTS = ['Strong sell', 'Sell', 'Neutral', 'Buy', 'Strong buy']
/** TradingView's bands: ≥ 0.5 strong buy, ≥ 0.1 buy, > −0.1 neutral, > −0.5 sell, else strong sell. */
export const ratingCode = (r: number): number => (r >= 0.5 ? 4 : r >= 0.1 ? 3 : r > -0.1 ? 2 : r > -0.5 ? 1 : 0)

/** +1 / −1 / 0 as TradingView's Technical Ratings cast each vote. */
const vote = (cond: boolean, anti: boolean): number => (cond ? 1 : anti ? -1 : 0)
/** ADX (14, 14): buy when +DI > −DI, ADX > 20 and ADX rising; sell the mirror. */
export const adxVote = (adx: number, prevAdx: number, plus: number, minus: number): number =>
  vote(plus > minus && adx > 20 && adx > prevAdx, plus < minus && adx > 20 && adx < prevAdx)
/**
 * Ichimoku (9, 26, 52, 26), TradingView's documented rule: buy when lead A >
 * lead B, base > lead A, conversion > base and close > conversion (the whole
 * stack in order above the cloud drawn under this bar); sell the mirror.
 */
export const ichimokuVote = (close: number, conv: number, base: number, leadA: number, leadB: number): number =>
  vote(leadA > leadB && base > leadA && conv > base && close > conv, leadA < leadB && base < leadA && conv < base && close < conv)

/**
 * Technical Ratings as TradingView computes them: the MA group (SMA / EMA
 * 10…200, HMA 9, VWMA 20, Ichimoku) votes by the close against each line;
 * the oscillator group (RSI, Stoch, CCI, ADX, AO, Momentum, MACD, Stoch
 * RSI, %R, Bull Bear Power, UO) by its own TV rule. Each vote is +1 / −1 /
 * 0 and a group's rating is the mean; `total` averages all votes.
 */
export function technicalRatings(c: CandleFlat[]): { total: Series; ma: Series; osc: Series; code: Series } {
  const n = c.length
  const close = c.map((k) => k.c)
  // --- moving averages
  const maLines: Series[] = []
  for (const p of [10, 20, 30, 50, 100, 200]) maLines.push(sma(close, p), ema(close, p))
  maLines.push(hma(close, 9), vwma(close, c, 20))
  const ich = ichimoku(c, 9, 26, 52, 26)
  const r = rsi(close, 14)
  const st = stochastic(c, 14, 3)
  const cc = cci(c, 20)
  const dm = dmi(c, 14, 14)
  const ao = awesome(c)
  const mom = momentum(close, 10)
  const mc = macd(close, 12, 26, 9)
  const sr = stochRsi(close, 14, 14, 3, 3)
  const wr = williamsR(c, 14)
  const er = elderRay(c, 13)
  const uo = ultimate(c, 7, 14, 28)
  const sma50 = sma(close, 50)
  const total = NaNs(n)
  const ma = NaNs(n)
  const osc = NaNs(n)
  const code = NaNs(n)
  const at = (s: Series, i: number): number | null => (i >= 0 ? s[i] : null)
  for (let i = 0; i < n; i++) {
    let mv = 0
    let mk = 0
    for (const s of maLines) {
      const m = s[i]
      if (m == null) continue
      mk++
      mv += vote(close[i] > m, close[i] < m)
    }
    const a = ich.spanA[i]
    const b = ich.spanB[i]
    const cv = ich.conversion[i]
    const bs = ich.base[i]
    if (a != null && b != null && cv != null && bs != null) {
      mk++
      mv += ichimokuVote(close[i], cv, bs, a, b)
    }
    let ov = 0
    let ok = 0
    const add = (cur: number | null, prev: number | null, buy: (x: number, p: number) => boolean, sell: (x: number, p: number) => boolean) => {
      if (cur == null || prev == null) return
      ok++
      ov += vote(buy(cur, prev), sell(cur, prev))
    }
    const trendUp = sma50[i] != null && close[i] > (sma50[i] as number)
    const trendDn = sma50[i] != null && close[i] < (sma50[i] as number)
    add(r[i], at(r, i - 1), (x, p) => x < 30 && x > p, (x, p) => x > 70 && x < p)
    if (st.k[i] != null && st.d[i] != null) {
      ok++
      const k = st.k[i] as number
      const d = st.d[i] as number
      ov += vote(k < 20 && d < 20 && k > d, k > 80 && d > 80 && k < d)
    }
    add(cc[i], at(cc, i - 1), (x, p) => x < -100 && x > p, (x, p) => x > 100 && x < p)
    const adxPrev = at(dm.adx, i - 1)
    if (dm.adx[i] != null && adxPrev != null && dm.plus[i] != null && dm.minus[i] != null) {
      ok++
      ov += adxVote(dm.adx[i] as number, adxPrev, dm.plus[i] as number, dm.minus[i] as number)
    }
    const ao0 = ao[i]
    const ao1 = at(ao, i - 1)
    const ao2 = at(ao, i - 2)
    if (ao0 != null && ao1 != null && ao2 != null) {
      ok++
      ov += vote(
        (ao0 > 0 && ao1 < 0) || (ao0 > 0 && ao1 > 0 && ao0 > ao1 && ao2 > ao1),
        (ao0 < 0 && ao1 > 0) || (ao0 < 0 && ao1 < 0 && ao0 < ao1 && ao2 < ao1),
      )
    }
    add(mom[i], at(mom, i - 1), (x, p) => x > p, (x, p) => x < p)
    if (mc.line[i] != null && mc.signal[i] != null) {
      ok++
      ov += vote((mc.line[i] as number) > (mc.signal[i] as number), (mc.line[i] as number) < (mc.signal[i] as number))
    }
    if (sr.k[i] != null && sr.d[i] != null) {
      ok++
      const k = sr.k[i] as number
      const d = sr.d[i] as number
      ov += vote(trendDn && k < 20 && d < 20 && k > d, trendUp && k > 80 && d > 80 && k < d)
    }
    add(wr[i], at(wr, i - 1), (x, p) => x < -80 && x > p, (x, p) => x > -20 && x < p)
    if (er.bull[i] != null && er.bear[i] != null) {
      ok++
      const bull = er.bull[i] as number
      const bear = er.bear[i] as number
      const pb = at(er.bear, i - 1)
      const pu = at(er.bull, i - 1)
      ov += vote(trendUp && bear < 0 && pb != null && bear > pb, trendDn && bull > 0 && pu != null && bull < pu)
    }
    add(uo[i], uo[i], (x) => x > 70, (x) => x < 30)
    if (!mk && !ok) continue
    if (mk) ma[i] = mv / mk
    if (ok) osc[i] = ov / ok
    const t = (mv + ov) / (mk + ok)
    total[i] = t
    code[i] = ratingCode(t)
  }
  return { total, ma, osc, code }
}

// ----------------------------------------------------- external series

/** A series fetched from outside the klines (open interest), by sample time. */
export interface ExtSeries {
  t: number[]
  v: number[]
  /** The venue has no such data for this symbol (a spot-only coin). */
  none?: boolean
}
export type ExtData = Record<string, ExtSeries | null | undefined>

/**
 * External samples onto chart bars: each bar takes the newest sample at or
 * before its close (null before the first sample). Samples are ascending.
 */
export function alignExt(c: CandleFlat[], s: ExtSeries | null | undefined): Series {
  const out = NaNs(c.length)
  if (!s || !s.t.length) return out
  const step = barStepMs(c)
  let j = 0
  for (let i = 0; i < c.length; i++) {
    const end = c[i].t + step
    while (j + 1 < s.t.length && s.t[j + 1] <= end) j++
    if (s.t[j] <= end) out[i] = s.v[j]
  }
  return out
}
