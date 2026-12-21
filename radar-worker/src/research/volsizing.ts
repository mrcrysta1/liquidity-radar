// Volatility-forecast sizing research for F1 (docs/research/vol-sizing-plan-2026-12-20.md):
// realised-vol inputs and target, the EWMA and ridge-HAR forecasters, forecast
// accuracy (MSE of log vol, QLIKE), the vol-target size, and the bot-like
// portfolio replay with per-trade weights. Tested in test/research-volsizing.test.ts.
//
// Every input at bar i uses only bars 0..i of the market, BTC's bar with the
// same open time, and funding settled by bar i's close.
import type { Bar } from '../bot/features.ts'
import type { Funding } from '../bot/data.ts'
import { applyScaler, fitScaler, solveSpd } from '../bot/models/common.ts'

/** Forward window of the target (7 days of 4h bars). */
export const VOL_H = 42
/** Bars of history a row needs (the 180-bar realised vol). */
export const VOL_WARMUP = 181
/** EWMA half-life in bars (3.5 days). */
export const EWMA_HALF_LIFE = 21
export const RIDGE_LAMBDA = 1e-3
/** Floor on a vol before taking its log (a halted or flat market). */
const VOL_FLOOR = 1e-5
const DEFAULT_FUNDING = 0.0001

export const VOL_INPUTS = [
  'log_pk1',
  'log_rv6',
  'log_rv42',
  'log_rv180',
  'log_pk6',
  'log_pk42',
  'log_vol_ratio',
  'ret42',
  'funding3d_bps',
  'funding3d_abs_bps',
  'btc_log_rv6',
  'btc_log_rv42',
] as const

export const logVol = (v: number) => Math.log(Math.max(VOL_FLOOR, v))

/** 4h log close-to-close returns; r[0] = 0. */
export function logReturns(b: Bar[]): number[] {
  return b.map((x, i) => (i && b[i - 1].c > 0 && x.c > 0 ? Math.log(x.c / b[i - 1].c) : 0))
}

/** Parkinson per-bar vol: ln(h/l) / (2 sqrt(ln 2)). */
export function parkinson(x: Bar): number {
  return x.h > 0 && x.l > 0 ? Math.log(x.h / x.l) / (2 * Math.sqrt(Math.LN2)) : 0
}

/** Prefix sums: p[i + 1] = v[0] + … + v[i]. */
function prefix(v: number[]): Float64Array {
  const p = new Float64Array(v.length + 1)
  for (let i = 0; i < v.length; i++) p[i + 1] = p[i] + v[i]
  return p
}

/** sqrt(mean of sq over indices a..b inclusive) from prefix sums of squares. */
const rmsOf = (p: Float64Array, a: number, b: number) => Math.sqrt(Math.max(0, (p[b + 1] - p[a]) / (b - a + 1)))

/** Realised vol over the last n bars ending at i (returns i-n+1..i), per bar. */
export function realisedVol(r: number[], n: number): number[] {
  const p = prefix(r.map((x) => x * x))
  return r.map((_, i) => (i + 1 >= n + 1 ? rmsOf(p, i - n + 1, i) : NaN))
}

/** EWMA vol of r (half-life in bars); seeded with the mean square of the first `seed` returns. */
export function ewmaVol(r: number[], halfLife = EWMA_HALF_LIFE, seed = 42): number[] {
  const lam = Math.pow(0.5, 1 / halfLife)
  const out: number[] = new Array(r.length).fill(NaN)
  if (r.length <= seed) return out
  let v = 0
  for (let i = 1; i <= seed; i++) v += r[i] * r[i] / seed
  out[seed] = Math.sqrt(v)
  for (let i = seed + 1; i < r.length; i++) {
    v = lam * v + (1 - lam) * r[i] * r[i]
    out[i] = Math.sqrt(v)
  }
  return out
}

/** One market's rows: inputs x at bar i (null when not computable) and the target y (log forward vol; NaN at the end). */
export interface VolSeries {
  sym: string
  t: number[]
  x: Array<number[] | null>
  y: number[]
  /** Open time of the last target bar + one bar: when the target is known. */
  yKnown: number[]
  ewma: number[]
  rv42: number[]
}

/**
 * Inputs and target for each bar of one market. `btc` is the reference BTC
 * series (matched by open time); `fund` sorted oldest first.
 */
export function volSeries(sym: string, b: Bar[], btc: Bar[], fund: Funding[], step: number, h = VOL_H): VolSeries {
  const r = logReturns(b)
  const p2 = prefix(r.map((x) => x * x))
  const pk = b.map(parkinson)
  const pk2 = prefix(pk.map((x) => x * x))
  const pv = prefix(b.map((x) => x.v))
  const rb = logReturns(btc)
  const btcRv6 = realisedVol(rb, 6)
  const btcRv42 = realisedVol(rb, 42)
  const btcAt = new Map(btc.map((x, i) => [x.t, i]))
  const ewma = ewmaVol(r)
  const n = b.length
  const x: Array<number[] | null> = new Array(n).fill(null)
  const y: number[] = new Array(n).fill(NaN)
  const yKnown: number[] = new Array(n).fill(Infinity)
  const rv42: number[] = new Array(n).fill(NaN)
  let f = 0
  for (let i = 0; i < n; i++) {
    if (i + h < n) {
      y[i] = logVol(rmsOf(p2, i + 1, i + h))
      yKnown[i] = b[i + h].t + step
    }
    if (i >= 42) rv42[i] = rmsOf(p2, i - 41, i)
    const close = b[i].t + step
    while (f < fund.length && fund[f].t <= close) f++
    if (i < VOL_WARMUP - 1) continue
    const bi = btcAt.get(b[i].t)
    if (bi == null || !(btcRv6[bi] >= 0) || !(btcRv42[bi] >= 0)) continue
    const v6 = (pv[i + 1] - pv[i - 5]) / 6
    const v180 = (pv[i + 1] - pv[i - 179]) / 180
    if (!(v6 > 0) || !(v180 > 0) || !(b[i - 42].c > 0)) continue
    let fs = 0
    let fn = 0
    for (let k = Math.max(0, f - 9); k < f; k++) (fs += fund[k].rate), fn++
    const fm = (fn ? fs / fn : DEFAULT_FUNDING) * 1e4
    const row = [
      logVol(pk[i]),
      logVol(rmsOf(p2, i - 5, i)),
      logVol(rmsOf(p2, i - 41, i)),
      logVol(rmsOf(p2, i - 179, i)),
      logVol(rmsOf(pk2, i - 5, i)),
      logVol(rmsOf(pk2, i - 41, i)),
      Math.log(v6 / v180),
      Math.log(b[i].c / b[i - 42].c),
      fm,
      Math.abs(fm),
      logVol(btcRv6[bi]),
      logVol(btcRv42[bi]),
    ]
    if (row.every(Number.isFinite)) x[i] = row
  }
  return { sym, t: b.map((z) => z.t), x, y, yKnown, ewma, rv42 }
}

export interface RidgeModel {
  mean: number[]
  std: number[]
  beta: number[]
  intercept: number
}

/** Ridge regression on standardised inputs, penalty lambda·n on the diagonal, intercept unpenalised. */
export function fitRidge(X: number[][], y: number[], lambda = RIDGE_LAMBDA): RidgeModel {
  const n = X.length
  if (!n) throw new Error('fitRidge: no rows')
  const sc = fitScaler(X)
  const d = X[0].length
  const ym = y.reduce((a, v) => a + v, 0) / n
  const A = new Array(d * d).fill(0)
  const c = new Array(d).fill(0)
  for (let k = 0; k < n; k++) {
    const z = applyScaler(sc, X[k])
    const e = y[k] - ym
    for (let i = 0; i < d; i++) {
      c[i] += z[i] * e
      for (let j = 0; j <= i; j++) A[i * d + j] += z[i] * z[j]
    }
  }
  for (let i = 0; i < d; i++) {
    for (let j = 0; j < i; j++) A[j * d + i] = A[i * d + j]
    A[i * d + i] += lambda * n
  }
  // The scaler centres the training rows (up to ±5 sd clipping), so the intercept is the mean target less the fitted shift.
  const beta = solveSpd(A, c, d)
  let shift = 0
  for (let k = 0; k < n; k++) {
    const z = applyScaler(sc, X[k])
    for (let i = 0; i < d; i++) shift += (beta[i] * z[i]) / n
  }
  return { mean: sc.mean, std: sc.std, beta, intercept: ym - shift }
}

export function predictRidge(m: RidgeModel, x: number[]): number {
  const z = applyScaler({ mean: m.mean, std: m.std }, x)
  let s = m.intercept
  for (let i = 0; i < z.length; i++) s += m.beta[i] * z[i]
  return s
}

/** Half-year fold starts (1 Jan / 1 Jul) from `from` up to and including the one containing `to`. */
export function halfYearStarts(from: number, to: number): number[] {
  const out: number[] = []
  const d = new Date(from)
  let y = d.getUTCFullYear()
  let m = d.getUTCMonth() < 6 ? 0 : 6
  for (;;) {
    const t = Date.UTC(y, m, 1)
    if (t > to) break
    if (t >= from) out.push(t)
    m += 6
    if (m >= 12) (m = 0), y++
  }
  return out
}

/**
 * Walk-forward ridge forecasts (log vol) for `predict` series, each half-year
 * fitted on `train` rows whose target was known before the fold started.
 * Returns per predict-series arrays of log-vol forecasts (NaN without a model).
 */
export function walkRidge(train: VolSeries[], predict: VolSeries[], folds: number[], lambda = RIDGE_LAMBDA): number[][] {
  const out = predict.map((s) => new Array<number>(s.t.length).fill(NaN))
  for (let k = 0; k < folds.length; k++) {
    const from = folds[k]
    const to = folds[k + 1] ?? Infinity
    const X: number[][] = []
    const Y: number[] = []
    for (const s of train)
      for (let i = 0; i < s.t.length; i++) {
        const xi = s.x[i]
        if (xi && s.yKnown[i] <= from && Number.isFinite(s.y[i])) (X.push(xi), Y.push(s.y[i]))
      }
    if (X.length < 1000) continue
    const m = fitRidge(X, Y, lambda)
    predict.forEach((s, p) => {
      for (let i = 0; i < s.t.length; i++) {
        const xi = s.x[i]
        if (xi && s.t[i] >= from && s.t[i] < to) out[p][i] = predictRidge(m, xi)
      }
    })
  }
  return out
}

export interface Accuracy {
  n: number
  /** Mean squared error of log vol. */
  mse: number
  /** QLIKE on variance: σ²/h − ln(σ²/h) − 1. */
  qlike: number
}

/** Accuracy of log-vol forecasts f against log-vol targets y (pairs with both finite). */
export function accuracy(f: number[], y: number[]): Accuracy {
  let n = 0
  let se = 0
  let ql = 0
  for (let i = 0; i < f.length; i++) {
    if (!Number.isFinite(f[i]) || !Number.isFinite(y[i])) continue
    n++
    se += (f[i] - y[i]) ** 2
    const ratio = Math.exp(2 * (y[i] - f[i]))
    ql += ratio - Math.log(ratio) - 1
  }
  return { n, mse: n ? se / n : NaN, qlike: n ? ql / n : NaN }
}

/** The vol-target size in units: target / forecast, clipped (non-finite forecast → 1). */
export function volScale(target: number, forecast: number, lo = 0.5, hi = 1.5): number {
  if (!(forecast > 0) || !(target > 0)) return 1
  return Math.min(hi, Math.max(lo, target / forecast))
}

/** q-quantile (nearest rank on the sorted finite values). */
export function quantile(v: number[], q: number): number {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b)
  if (!s.length) return NaN
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]
}

/** A candidate F1 trade: signal bar time t, entry T, exit tExit, net R. */
export interface Cand {
  sym: string
  t: number
  T: number
  tExit: number
  r: number
}
export interface Taken {
  sym: string
  T: number
  tExit: number
  w: number
  r: number
}

export interface ReplayCfg {
  maxOpen: number
  /** Long-side heat cap in units (2.4% / 0.75% = 3.2). */
  sideUnits: number
  /** Total heat cap in units (3.15% / 0.75% = 4.2). */
  totalUnits: number
  maxPerDay: number
}
export const BOT_REPLAY: ReplayCfg = { maxOpen: 4, sideUnits: 3.2, totalUnits: 4.2, maxPerDay: 10 }
const DAY = 86_400_000

/**
 * The bot's portfolio over candidates sorted by (T, sym): one position per
 * market, exits before entries, max open, entries a UTC day, and the heat
 * caps — a trade whose size does not fit is refused, never shrunk.
 */
export function replay(cands: Cand[], weight: (c: Cand) => number, cfg: ReplayCfg = BOT_REPLAY): Taken[] {
  const open: Taken[] = []
  const out: Taken[] = []
  const day = new Map<number, number>()
  let k = 0
  while (k < cands.length) {
    const T = cands[k].T
    for (let q = open.length - 1; q >= 0; q--) if (open[q].tExit <= T) open.splice(q, 1)
    for (; k < cands.length && cands[k].T === T; k++) {
      const c = cands[k]
      if (open.some((p) => p.sym === c.sym)) continue
      const d = Math.floor(T / DAY)
      if ((day.get(d) ?? 0) >= cfg.maxPerDay) continue
      if (open.length >= cfg.maxOpen) continue
      const w = weight(c)
      if (!(w > 0)) continue
      const heat = open.reduce((s, p) => s + p.w, 0)
      if (heat + w > Math.min(cfg.sideUnits, cfg.totalUnits) * (1 + 1e-9)) continue
      const tk = { sym: c.sym, T, tExit: c.tExit, w, r: c.r }
      open.push(tk)
      out.push(tk)
      day.set(d, (day.get(d) ?? 0) + 1)
    }
  }
  return out
}

export interface Stats {
  n: number
  units: number
  totalR: number
  maxDd: number
  worstMonth: string
  worstMonthR: number
  retDd: number
}

/** Closed-trade curve by exit time: total R (w × r), max drawdown, worst calendar month of exit. */
export function stats(xs: Taken[]): Stats {
  const s = [...xs].sort((a, b) => a.tExit - b.tExit)
  let eq = 0
  let peak = 0
  let dd = 0
  const months = new Map<string, number>()
  for (const x of s) {
    eq += x.w * x.r
    peak = Math.max(peak, eq)
    dd = Math.max(dd, peak - eq)
    const m = new Date(x.tExit).toISOString().slice(0, 7)
    months.set(m, (months.get(m) ?? 0) + x.w * x.r)
  }
  let wm = ''
  let wr = Infinity
  for (const [m, r] of months) if (r < wr) [wm, wr] = [m, r]
  return { n: s.length, units: s.reduce((a, x) => a + x.w, 0), totalR: eq, maxDd: dd, worstMonth: wm, worstMonthR: wr === Infinity ? 0 : wr, retDd: dd > 0 ? eq / dd : 0 }
}

/** The plan's pass test (unseen): return/DD higher, total R within 10%, worst month not worse. */
export function passes(v: Stats, base: Stats): { retDd: boolean; totalR: boolean; worstMonth: boolean } {
  return {
    retDd: v.retDd > base.retDd,
    totalR: v.totalR >= base.totalR - 0.1 * Math.abs(base.totalR),
    worstMonth: v.worstMonthR >= base.worstMonthR,
  }
}
