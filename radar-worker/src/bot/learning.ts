// Learning from every trade. Pure functions (tested in test/bot-learning-loop.test.ts);
// the trader feeds them from the database and stores what they return.
//
//   regimeOf          — which market regime a decision was made in.
//   calibrate /       — an online win-probability correction per symbol, side
//   updateCalibration   and regime: p' = σ(a + b·logit(p)), one gradient step
//                       per closed trade, pulled toward the identity (a=0, b=1)
//                       by a Gaussian prior. Stored in bot_calibration, so it
//                       survives restarts and retrains.
//   resolveShadow     — did a virtual (shadow) trade hit its target or its stop
//                       first? Same rules as the training labels.
//   splitForChallenger / scoreModel / selectChampion
//                     — retrain on bars plus stored trade outcomes, hold out the
//                       most recent slice, and let the challenger replace the
//                       champion only if it is better there on log loss AND on
//                       expectancy.
//   perfMetrics / ece / equityDrawdown — the figures the web app shows.
import { FEATURES, WARMUP, costR, featureAt, outcomeAt } from './features.ts'
import type { Bar, Costs, Ind } from './features.ts'
import { predictorFor } from './predictor.ts'
import type { Predictor, StoredModel } from './predictor.ts'
import type { Sample, WfConfig } from './walkforward.ts'

// ---- regimes ----------------------------------------------------------------

/** Trend (EMA20 vs EMA50) × volatility tercile (ATR rank over 200 bars), e.g. "up-hi". */
export function regimeOf(f: Record<string, number> | number[]): string {
  const get = (name: string) => (Array.isArray(f) ? f[FEATURES.indexOf(name as (typeof FEATURES)[number])] : f[name])
  const trend = Number(get('ema20_vs_50_atr')) >= 0 ? 'up' : 'down'
  const rank = Number(get('atr_rank_200'))
  const vol = !isFinite(rank) ? 'mid' : rank < 1 / 3 ? 'lo' : rank > 2 / 3 ? 'hi' : 'mid'
  return trend + '-' + vol
}

/** Feature record (as stored with a trade) → the model's input vector; null if incomplete. */
export function featureVector(f: unknown): number[] | null {
  const o = (typeof f === 'string' ? JSON.parse(f) : f) as Record<string, unknown> | null
  if (!o) return null
  const x = FEATURES.map((k) => Number(o[k]))
  return x.every((v) => isFinite(v)) ? x : null
}

// ---- online calibration -----------------------------------------------------

export interface Calib {
  a: number
  b: number
  /** Trades learned from. */
  n: number
  wins: number
}

export const CAL_PRIOR: Calib = { a: 0, b: 1, n: 0, wins: 0 }

export interface CalOpts {
  lr: number
  /** Strength of the pull back toward the identity (the prior). */
  prior: number
}
export const DEFAULT_CAL: CalOpts = { lr: 0.1, prior: 0.01 }

const clampP = (p: number) => Math.min(1 - 1e-6, Math.max(1e-6, p))
const logit = (p: number) => Math.log(clampP(p) / (1 - clampP(p)))
const sigmoid = (z: number) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)))

export function calibrate(p: number, c: Calib | null | undefined): number {
  if (!c || !isFinite(p)) return p
  return sigmoid(c.a + c.b * logit(p))
}

/** One Bayesian-regularised logistic step on (raw probability, outcome 0/1). */
export function updateCalibration(c: Calib, pRaw: number, y: 0 | 1, o: CalOpts = DEFAULT_CAL): Calib {
  if (!isFinite(pRaw)) return c
  const z = logit(pRaw)
  const g = sigmoid(c.a + c.b * z) - y
  // Big steps while it knows little, smaller as evidence piles up.
  const lr = o.lr / Math.sqrt(1 + c.n / 50)
  const a = c.a - lr * (g + o.prior * c.a)
  const b = c.b - lr * (g * z + o.prior * (c.b - 1))
  return { a: Math.max(-4, Math.min(4, a)), b: Math.max(0.05, Math.min(4, b)), n: c.n + 1, wins: c.wins + y }
}

/** The label the model and the calibration learn: did the trade make money before costs? */
export function winLabel(exit: string, rGross: number): 0 | 1 {
  if (exit === 'tp') return 1
  if (exit === 'sl') return 0
  return rGross > 0 ? 1 : 0
}

// ---- shadow trades ----------------------------------------------------------

export interface ShadowSpec {
  side: 1 | -1
  entry: number
  sl: number
  tp: number
  /** Open time of the bar the decision was made on (its close = the virtual entry). */
  barTime: number
  horizon: number
}

export type ShadowResult =
  | { status: 'closed'; exit: 'tp' | 'sl' | 'time'; exitPrice: number; rGross: number; rNet: number; closedAt: number }
  | { status: 'expired'; reason: string }

/**
 * Resolve a shadow trade on closed bars (oldest first): whichever of target and
 * stop is touched first decides; a bar touching both counts as the stop; the
 * time exit is the close `horizon` bars on. null = not decided yet.
 */
export function resolveShadow(s: ShadowSpec, bars: Bar[], stepMs: number, costs: Costs): ShadowResult | null {
  const after = bars.filter((x) => x.t > s.barTime).sort((a, b) => a.t - b.t)
  if (!after.length) return null
  if (after[0].t > s.barTime + stepMs) return { status: 'expired', reason: 'bars after the decision are missing' }
  const dist = Math.abs(s.entry - s.sl)
  if (!(dist > 0)) return { status: 'expired', reason: 'bad stop distance' }
  const done = (exit: 'tp' | 'sl' | 'time', price: number, bar: Bar): ShadowResult => {
    const rGross = (s.side * (price - s.entry)) / dist
    return { status: 'closed', exit, exitPrice: price, rGross, rNet: rGross - costR(s.entry, dist, costs, exit), closedAt: bar.t + stepMs }
  }
  for (let j = 0; j < Math.min(s.horizon, after.length); j++) {
    const x = after[j]
    const hitSl = s.side > 0 ? x.l <= s.sl : x.h >= s.sl
    const hitTp = s.side > 0 ? x.h >= s.tp : x.l <= s.tp
    if (hitSl) return done('sl', s.sl, x)
    if (hitTp) return done('tp', s.tp, x)
  }
  if (after.length >= s.horizon) return done('time', after[s.horizon - 1].c, after[s.horizon - 1])
  return null
}

// ---- champion / challenger --------------------------------------------------

/** A stored closed trade (real or shadow), as training / evaluation data. */
export interface Experience {
  x: number[]
  side: 1 | -1
  rGross: number
  rNet: number
  barTime: number
  closedAt: number
  entry: number
  slDist: number
}

/** One held-out example: features, when its outcome became known, and the outcome(s). */
export interface EvalRow {
  x: number[]
  knownAt: number
  winCost: number
  lossCost: number
  outcomes: Array<{ side: 1 | -1; rGross: number; rNet: number }>
}

export interface ChallengerData {
  /** Bars [trainFrom, trainTo) to fit on. */
  trainFrom: number
  trainTo: number
  extra: Sample[]
  holdout: EvalRow[]
}

/**
 * Split for a challenger: the most recent `holdoutBars` labelled bars, and the
 * stored trades decided in that window, are held out. The challenger trains on
 * bars before it (with a purge gap of one horizon) plus the stored trades that
 * had closed before the window began.
 */
export function splitForChallenger(b: Bar[], ind: Ind, exp: Experience[], cfg: WfConfig, holdoutBars: number, stepMs: number): ChallengerData {
  const H = cfg.bracket.horizon
  const end = b.length - H // rows i < end have a known outcome
  const hStart = Math.max(WARMUP, end - Math.max(1, holdoutBars))
  const trainTo = Math.max(0, hStart - H)
  const trainFrom = Math.max(0, trainTo - cfg.trainBars)
  const t0 = b[hStart]?.t ?? Infinity
  const holdout: EvalRow[] = []
  for (let i = hStart; i < end; i++) {
    const x = featureAt(b, ind, i)
    if (!x) continue
    const dist = cfg.bracket.slAtr * ind.atr[i]
    if (!(dist > 0)) continue
    const outcomes: EvalRow['outcomes'] = []
    for (const side of [1, -1] as const) {
      const o = outcomeAt(b, ind, i, side, cfg.bracket)
      if (o) outcomes.push({ side, rGross: o.r, rNet: o.r - costR(b[i].c, dist, cfg.costs, o.exit) })
    }
    holdout.push({ x, knownAt: b[i].t + (H + 1) * stepMs, winCost: costR(b[i].c, dist, cfg.costs, 'tp'), lossCost: costR(b[i].c, dist, cfg.costs, 'sl'), outcomes })
  }
  const extra: Sample[] = []
  for (const e of [...exp].sort((a, b) => a.closedAt - b.closedAt)) {
    if (e.barTime >= t0)
      holdout.push({
        x: e.x,
        knownAt: e.closedAt,
        winCost: costR(e.entry, e.slDist, cfg.costs, 'tp'),
        lossCost: costR(e.entry, e.slDist, cfg.costs, 'sl'),
        outcomes: [{ side: e.side, rGross: e.rGross, rNet: e.rNet }],
      })
    else if (e.closedAt <= t0) extra.push({ x: e.x, side: e.side, r: e.rGross })
    // Decided before the window but closed inside it: purged from both.
  }
  return { trainFrom, trainTo, extra, holdout }
}

export interface Score {
  /** Labelled outcomes scored. */
  n: number
  logLoss: number
  /** Trades the model would have taken (best side, EV > minEvR) and their mean net R. */
  trades: number
  expectancyR: number
  winRate: number
}

/**
 * Per held-out row: the net R of the trade the model would have taken there
 * (best side, EV > minEvR), or 0 if it would have stayed out. Two models scored
 * on the same rows give the paired series the promotion test runs on.
 */
export function rowValues(m: StoredModel | Predictor, rows: EvalRow[], minEvR = 0): Array<number | null> {
  const p = predictorFor(m)
  return rows.map((row) => {
    const d = p.predict({ x: row.x, winCost: row.winCost, lossCost: row.lossCost })
    const side = d.long.expectedR >= d.short.expectedR ? 1 : -1
    if (!(Math.max(d.long.expectedR, d.short.expectedR) > minEvR)) return 0
    const o = row.outcomes.find((x) => x.side === side)
    // The side it would take has no known outcome on this row: not comparable.
    return o ? o.rNet : null
  })
}

export function scoreModel(m: StoredModel | Predictor, rows: EvalRow[], minEvR = 0): Score {
  const pr = predictorFor(m)
  let n = 0
  let ll = 0
  const taken: number[] = []
  for (const row of rows) {
    const d = pr.predict({ x: row.x, winCost: row.winCost, lossCost: row.lossCost })
    for (const o of row.outcomes) {
      const p = clampP(o.side > 0 ? d.long.pWin : d.short.pWin)
      ll -= o.rGross > 0 ? Math.log(p) : Math.log(1 - p)
      n++
    }
    const side = d.long.expectedR >= d.short.expectedR ? 1 : -1
    if (Math.max(d.long.expectedR, d.short.expectedR) > minEvR) {
      const o = row.outcomes.find((x) => x.side === side)
      if (o) taken.push(o.rNet)
    }
  }
  const t = taken.length
  return {
    n,
    logLoss: n ? ll / n : Infinity,
    trades: t,
    expectancyR: t ? taken.reduce((a, v) => a + v, 0) / t : 0,
    winRate: t ? taken.filter((v) => v > 0).length / t : 0,
  }
}

// ---- is the challenger really better? ---------------------------------------

/** Small seeded PRNG (mulberry32), so a verdict can be reproduced. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface PairedTest {
  /** Rows both models could be scored on. */
  n: number
  /** Mean of (challenger − champion) net R per row, and its sum. */
  meanDiff: number
  sumDiff: number
  /** Share of bootstrap resamples in which the challenger's mean was higher. */
  pBetter: number
  /** 5th / 95th percentile of the resampled mean difference. */
  lo: number
  hi: number
  /** Diebold–Mariano-style statistic: mean / Newey–West standard error (lag = block − 1). */
  dm: number
  block: number
  resamples: number
}

/**
 * Paired moving-block bootstrap on per-row net R. Neighbouring rows share most
 * of their bracket (outcomes overlap for `horizon` bars), so rows are resampled
 * in blocks of about that length — resampling single rows would treat one
 * market move as many independent wins and overstate the confidence.
 */
export function pairedTest(champ: Array<number | null>, chall: Array<number | null>, block: number, resamples = 1000, seed = 1): PairedTest {
  const d: number[] = []
  for (let i = 0; i < Math.min(champ.length, chall.length); i++) {
    const a = champ[i]
    const b = chall[i]
    if (a != null && b != null) d.push(b - a)
  }
  const n = d.length
  const empty = { n, meanDiff: 0, sumDiff: 0, pBetter: 0, lo: 0, hi: 0, dm: 0, block: 0, resamples: 0 }
  if (!n) return empty
  const sum = d.reduce((a, v) => a + v, 0)
  const mean = sum / n
  const L = Math.max(1, Math.min(Math.round(block), Math.floor(n / 4) || 1))
  // Newey–West long-run variance with Bartlett weights.
  const c = d.map((v) => v - mean)
  const gamma = (k: number) => {
    let s = 0
    for (let i = k; i < n; i++) s += c[i] * c[i - k]
    return s / n
  }
  let lrv = gamma(0)
  for (let k = 1; k < L; k++) lrv += 2 * (1 - k / L) * gamma(k)
  const dm = lrv > 0 ? mean / Math.sqrt(lrv / n) : mean > 0 ? Infinity : mean < 0 ? -Infinity : 0
  const r = rng(seed)
  const means: number[] = []
  const starts = n - L + 1
  for (let b = 0; b < resamples; b++) {
    let s = 0
    let k = 0
    while (k < n) {
      const st = Math.floor(r() * starts)
      for (let j = 0; j < L && k < n; j++, k++) s += d[st + j]
    }
    means.push(s / n)
  }
  means.sort((x, y) => x - y)
  const q = (p: number) => means[Math.min(means.length - 1, Math.max(0, Math.floor(p * means.length)))]
  return {
    n,
    meanDiff: mean,
    sumDiff: sum,
    pBetter: means.filter((v) => v > 0).length / means.length,
    lo: q(0.05),
    hi: q(0.95),
    dm,
    block: L,
    resamples,
  }
}

export interface SelectOpts {
  /** Fewest held-out outcomes a comparison needs. */
  minHoldout: number
  /** Fewest held-out trades the challenger must have taken for its expectancy to count. */
  minTrades: number
  /** The challenger's log loss may be at most this much worse (it must not lose calibration). */
  maxLogLossLoss: number
  /** Bootstrap share of resamples in which the challenger must be better (one-sided confidence). */
  confidence: number
}
export const DEFAULT_SELECT: SelectOpts = { minHoldout: 20, minTrades: 30, maxLogLossLoss: 0.005, confidence: 0.95 }

/**
 * Should the challenger replace the champion? Both are scored on the same
 * held-out rows, after fees and slippage. It must have taken enough trades,
 * not be worse calibrated, make at least as much per trade, and be better per
 * row with `confidence` under the paired block bootstrap. Anything less keeps
 * the champion: a retrain that only looks better by chance changes nothing.
 */
export function selectChampion(champ: Score | null, chall: Score, o: SelectOpts = DEFAULT_SELECT, test?: PairedTest | null): { promote: boolean; reason: string } {
  if (!champ) return { promote: true, reason: 'no champion yet' }
  if (chall.n < o.minHoldout) return { promote: false, reason: `held-out slice too small (${chall.n} < ${o.minHoldout})` }
  const ll = `log loss ${chall.logLoss.toFixed(4)} vs ${champ.logLoss.toFixed(4)}`
  const ex = `expectancy ${chall.expectancyR.toFixed(3)}R vs ${champ.expectancyR.toFixed(3)}R (${chall.trades} vs ${champ.trades} trades)`
  if (chall.trades < o.minTrades) return { promote: false, reason: `too few held-out trades (${chall.trades} < ${o.minTrades}); ${ex}` }
  if (!(chall.logLoss <= champ.logLoss + o.maxLogLossLoss)) return { promote: false, reason: `${ll} worse; ${ex}` }
  if (!(chall.expectancyR >= champ.expectancyR)) return { promote: false, reason: `${ex} worse; ${ll}` }
  if (!test || !test.n) return { promote: false, reason: `no paired test; ${ex}; ${ll}` }
  const t = `P(better) ${(test.pBetter * 100).toFixed(1)}% · Δ ${test.sumDiff >= 0 ? '+' : ''}${test.sumDiff.toFixed(1)}R over ${test.n} rows · DM ${isFinite(test.dm) ? test.dm.toFixed(2) : test.dm}`
  if (!(test.meanDiff > 0 && test.pBetter >= o.confidence))
    return { promote: false, reason: `not significant (${t}, need ${(o.confidence * 100).toFixed(0)}%); ${ex}; ${ll}` }
  return { promote: true, reason: `${t}; ${ex}; ${ll}` }
}

// ---- batch recalibration ----------------------------------------------------

export interface CalPoint {
  /** Raw model probability. */
  p: number
  y: 0 | 1
}

export interface PlattOpts {
  /** Strength of the Gaussian prior pulling (a, b) toward the identity (0, 1), in pseudo-trades. */
  prior: number
  /** Recency half-life, in trades: older outcomes count less as the market changes. */
  halfLife: number
  iters: number
}
export const DEFAULT_PLATT: PlattOpts = { prior: 20, halfLife: 150, iters: 25 }

/**
 * Platt scaling refit on recent outcomes (oldest first): the MAP fit of
 * p' = σ(a + b·logit(p)) under a Gaussian prior around the identity, by
 * Newton's method. With few outcomes it stays near the identity; with many it
 * follows the data. The prior keeps it well-posed with one outcome or one class.
 */
export function fitPlatt(points: CalPoint[], o: PlattOpts = DEFAULT_PLATT): Calib {
  const pts = points.filter((x) => isFinite(x.p))
  const n = pts.length
  const wins = pts.filter((x) => x.y === 1).length
  if (!n) return { ...CAL_PRIOR }
  const z = pts.map((x) => logit(x.p))
  const w = pts.map((_, i) => Math.pow(0.5, (n - 1 - i) / o.halfLife))
  // Prior precision per parameter: `prior` pseudo-trades at the typical curvature 0.25.
  const lam = o.prior * 0.25
  let a = 0
  let b = 1
  for (let it = 0; it < o.iters; it++) {
    let ga = lam * a
    let gb = lam * (b - 1)
    let haa = lam
    let hab = 0
    let hbb = lam
    for (let i = 0; i < n; i++) {
      const q = sigmoid(a + b * z[i])
      const g = w[i] * (q - pts[i].y)
      const h = w[i] * q * (1 - q)
      ga += g
      gb += g * z[i]
      haa += h
      hab += h * z[i]
      hbb += h * z[i] * z[i]
    }
    const det = haa * hbb - hab * hab
    if (!(det > 1e-12)) break
    const da = (hbb * ga - hab * gb) / det
    const db = (haa * gb - hab * ga) / det
    a -= da
    b -= db
    if (Math.abs(da) + Math.abs(db) < 1e-9) break
  }
  return { a: Math.max(-4, Math.min(4, a)), b: Math.max(0.05, Math.min(4, b)), n, wins }
}

/** Calibration key for all regimes of a symbol and side together. */
export const ALL_REGIMES = '*'

/** The regime's own calibration once it has seen enough trades, else the pooled one. */
export function pickCalibration(regime: Calib | null, pooled: Calib | null, minRegime = 30): Calib | null {
  if (regime && regime.n >= minRegime) return regime
  return pooled
}

// ---- metrics for the web app -----------------------------------------------

export interface Perf {
  trades: number
  winRate: number
  expectancyR: number
  /** null when there are no losing trades. */
  profitFactor: number | null
  totalR: number
  maxDrawdownR: number
  tradesPerDay: number
}

/** From net R per trade, oldest first, over a period of `days`. */
export function perfMetrics(r: number[], days: number): Perf {
  const n = r.length
  const gains = r.filter((v) => v > 0).reduce((a, v) => a + v, 0)
  const pains = -r.filter((v) => v < 0).reduce((a, v) => a + v, 0)
  let eq = 0
  let peak = 0
  let dd = 0
  for (const v of r) {
    eq += v
    peak = Math.max(peak, eq)
    dd = Math.max(dd, peak - eq)
  }
  return {
    trades: n,
    winRate: n ? r.filter((v) => v > 0).length / n : 0,
    expectancyR: n ? eq / n : 0,
    profitFactor: pains > 0 ? gains / pains : null,
    totalR: eq,
    maxDrawdownR: dd,
    tradesPerDay: days > 0 ? n / days : 0,
  }
}

/** Expected calibration error: |mean p − win rate| per probability bin, weighted by bin size. */
export function ece(points: Array<{ p: number; y: number }>, bins = 10): number | null {
  const ok = points.filter((x) => isFinite(x.p))
  if (!ok.length) return null
  const s = Array.from({ length: bins }, () => ({ n: 0, p: 0, y: 0 }))
  for (const x of ok) {
    const k = Math.min(bins - 1, Math.max(0, Math.floor(x.p * bins)))
    s[k].n++
    s[k].p += x.p
    s[k].y += x.y
  }
  return s.reduce((a, b) => (b.n ? a + (Math.abs(b.p / b.n - b.y / b.n) * b.n) / ok.length : a), 0)
}

/** What the web app reads (bot_state 'metrics'). */
export function buildMetrics(
  inp: {
    real: Array<{ symbol: string; r: number }>
    shadow: Array<{ symbol: string; r: number }>
    calib: Array<{ p: number; y: number }>
    equity: number[]
    models: Array<{ symbol: string; interval: string; id: number; version: number; createdAt: number }>
    /** Live-performance guard per symbol and side (risk.ts). */
    guards?: Array<{ symbol: string; side: 1 | -1; mode: string; sizeMult: number; n: number; liveExpR: number | null; driftZ: number | null }>
  },
  t: number,
  days: number,
) {
  const symbols = [...new Set(inp.real.map((x) => x.symbol))].sort()
  const shadowSymbols = [...new Set(inp.shadow.map((x) => x.symbol))].sort()
  return {
    t,
    windowDays: days,
    ...perfMetrics(inp.real.map((x) => x.r), days),
    maxDrawdownPct: equityDrawdown(inp.equity),
    calibrationError: ece(inp.calib),
    calibrationSamples: inp.calib.length,
    shadow: perfMetrics(inp.shadow.map((x) => x.r), days),
    bySymbol: Object.fromEntries(symbols.map((s) => [s, perfMetrics(inp.real.filter((x) => x.symbol === s).map((x) => x.r), days)])),
    shadowBySymbol: Object.fromEntries(shadowSymbols.map((s) => [s, perfMetrics(inp.shadow.filter((x) => x.symbol === s).map((x) => x.r), days)])),
    models: inp.models,
    guards: inp.guards ?? [],
  }
}

/** Largest peak-to-trough fall of an equity series, as a fraction. */
export function equityDrawdown(eq: number[]): number {
  let peak = 0
  let dd = 0
  for (const v of eq) {
    peak = Math.max(peak, v)
    if (peak > 0) dd = Math.max(dd, 1 - v / peak)
  }
  return dd
}
