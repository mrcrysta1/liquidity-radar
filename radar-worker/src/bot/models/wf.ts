// Walk-forward for any Predictor: the same loop as walkforward.walkForward
// (fresh model per test block, trained only on bars before it with a purge
// gap of one horizon, one position at a time, side with the best EV, trade
// only when EV after costs clears minEvR) — with the model and the feature set
// pluggable. With the MLP and the base features it reproduces walkForward's
// trades (test/bot-models.test.ts checks that), so the comparison is fair.
//
// It also records every out-of-sample prediction (both sides, every test bar)
// for calibration scores, and replays the trading at other EV thresholds.
import { contextSeries, featureAt, featureAtV2, indicators, outcomeAt, costR } from '../features.ts'
import type { Bar, Context, Ind } from '../features.ts'
import { metrics } from '../walkforward.ts'
import type { Metrics, WfConfig } from '../walkforward.ts'
import type { Predictor } from '../predictor.ts'
import { createPredictor } from './index.ts'
import type { PredictorKind, PredictorOpts } from './index.ts'
import { clampP } from './common.ts'

export interface Spec {
  label: string
  kind: PredictorKind
  features: 'v1' | 'v2'
  opts?: Partial<PredictorOpts>
}

/** One out-of-sample test bar: both sides' predictions and outcomes. */
export interface OosRow {
  i: number
  fold: number
  pL: number
  pS: number
  evL: number
  evS: number
  /** Net R and exit bar if taken, per side. */
  rL: number
  rS: number
  endL: number
  endS: number
  yL: number
  yS: number
}

export interface Calib {
  n: number
  logLoss: number
  brier: number
  /** Log loss of always predicting the training base rate — the bar to beat. */
  baseLogLoss: number
  ece: number
  auc: number
}

export interface SpecResult {
  spec: Spec
  rows: OosRow[]
  folds: number
  calib: Calib
}

export function featureFn(b: Bar[], ind: Ind, set: 'v1' | 'v2', ctx?: Context): (i: number) => number[] | null {
  if (set === 'v1') return (i) => featureAt(b, ind, i)
  const cs = contextSeries(b, ind, ctx)
  return (i) => featureAtV2(b, ind, cs, i)
}

export function makePredictor(spec: Spec, cfg: WfConfig, seed: number): Predictor {
  return createPredictor(spec.kind, {
    costs: cfg.costs,
    slAtr: cfg.bracket.slAtr,
    atrPctIndex: 10,
    purge: cfg.bracket.horizon,
    mlp: cfg.mlp,
    ...spec.opts,
    seed,
  })
}

/** Run one spec over the bars; returns every out-of-sample prediction. */
export function runSpec(b: Bar[], cfg: WfConfig, spec: Spec, ctx?: Context): SpecResult {
  const ind = indicators(b)
  const feat = featureFn(b, ind, spec.features, ctx)
  const H = cfg.bracket.horizon
  const X: Array<number[] | null> = b.map((_, i) => feat(i))
  const out: OosRow[] = []
  const baseRates: Array<{ p: number; n: number }> = []
  let fold = 0
  let folds = 0
  for (let start = cfg.trainBars; start + H < b.length; start += cfg.testBars) {
    const from = Math.max(0, start - cfg.trainBars)
    const to = start - H
    const seed = (cfg.mlp.seed ?? 0) + 100 + fold++
    const side = (s: 1 | -1) => {
      const rows: Array<{ x: number[]; r: number }> = []
      for (let i = from; i < to; i++) {
        const x = X[i]
        if (!x) continue
        const o = outcomeAt(b, ind, i, s, cfg.bracket)
        if (o) rows.push({ x, r: o.r })
      }
      return rows
    }
    const rl = side(1)
    const rs = side(-1)
    if (rl.length < 200 || rs.length < 200) continue
    const long = makePredictor(spec, cfg, seed)
    const short = makePredictor(spec, cfg, seed + 1)
    long.fit(rl)
    short.fit(rs)
    folds++
    const br = (r: Array<{ r: number }>) => r.filter((x) => x.r > 0).length / r.length
    const end = Math.min(b.length - H - 1, start + cfg.testBars)
    for (let i = start; i < end; i++) {
      const x = X[i]
      if (!x) continue
      const oL = outcomeAt(b, ind, i, 1, cfg.bracket)
      const oS = outcomeAt(b, ind, i, -1, cfg.bracket)
      if (!oL || !oS) continue
      const dist = cfg.bracket.slAtr * ind.atr[i]
      const L = long.predict(x)
      const S = short.predict(x)
      out.push({
        i,
        fold: folds - 1,
        pL: L.pWin,
        pS: S.pWin,
        evL: L.expectedR,
        evS: S.expectedR,
        rL: oL.r - costR(b[i].c, dist, cfg.costs, oL.exit),
        rS: oS.r - costR(b[i].c, dist, cfg.costs, oS.exit),
        endL: oL.end,
        endS: oS.end,
        yL: oL.r > 0 ? 1 : 0,
        yS: oS.r > 0 ? 1 : 0,
      })
      baseRates.push({ p: br(rl), n: 1 }, { p: br(rs), n: 1 })
    }
  }
  const pts = out.flatMap((r) => [
    { p: r.pL, y: r.yL },
    { p: r.pS, y: r.yS },
  ])
  return { spec, rows: out, folds, calib: calibStats(pts, baseRates.map((x) => x.p)) }
}

export function calibStats(pts: Array<{ p: number; y: number }>, base: number[]): Calib {
  const n = pts.length
  let ll = 0
  let bl = 0
  let br = 0
  pts.forEach((x, k) => {
    const p = clampP(x.p)
    ll -= x.y ? Math.log(p) : Math.log(1 - p)
    const q = clampP(base[k] ?? 0.5)
    bl -= x.y ? Math.log(q) : Math.log(1 - q)
    br += (x.p - x.y) ** 2
  })
  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }))
  for (const x of pts) {
    const k = Math.min(9, Math.max(0, Math.floor(x.p * 10)))
    bins[k].n++
    bins[k].p += x.p
    bins[k].y += x.y
  }
  const ece = bins.reduce((a, s) => (s.n ? a + (Math.abs(s.p - s.y) / n) : a), 0)
  // AUC by rank sum.
  const sorted = [...pts].sort((a, b) => a.p - b.p)
  let pos = 0
  let rankSum = 0
  for (let k = 0; k < sorted.length; ) {
    let j = k
    while (j < sorted.length && sorted[j].p === sorted[k].p) j++
    const avg = (k + j + 1) / 2
    for (let m = k; m < j; m++)
      if (sorted[m].y) {
        pos++
        rankSum += avg
      }
    k = j
  }
  const neg = n - pos
  const auc = pos && neg ? (rankSum - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5
  return { n, logLoss: n ? ll / n : 0, brier: n ? br / n : 0, baseLogLoss: n ? bl / n : 0, ece, auc }
}

/** Replay the bot's trading on the recorded predictions at an EV threshold. */
export function tradeAt(res: SpecResult, minEvR: number): Metrics {
  return tradesAt(res, minEvR).metrics
}

export function tradesAt(res: SpecResult, minEvR: number): { metrics: Metrics; r: number[] } {
  const trades: Array<{ i: number; t: number; side: 1 | -1; p: number; ev: number; r: number; exit: 'tp' | 'sl' | 'time' }> = []
  const foldR = new Array(res.folds).fill(0)
  let freeAt = -1
  let lastFold = -1
  for (const row of res.rows) {
    // A new block starts flat, as in walkForward.
    if (row.fold !== lastFold) {
      lastFold = row.fold
      freeAt = -1
    }
    if (row.i < freeAt) continue
    const side: 1 | -1 = row.evL >= row.evS ? 1 : -1
    const ev = Math.max(row.evL, row.evS)
    if (!(ev >= minEvR)) continue
    const r = side > 0 ? row.rL : row.rS
    trades.push({ i: row.i, t: 0, side, p: side > 0 ? row.pL : row.pS, ev, r, exit: 'time' })
    foldR[row.fold] += r
    freeAt = (side > 0 ? row.endL : row.endS) + 1
  }
  return { metrics: metrics(trades, foldR), r: trades.map((t) => t.r) }
}
