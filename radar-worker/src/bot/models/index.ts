// Predictor implementations: the existing MLP, L2 logistic regression,
// gradient-boosted trees, and a calibrated ensemble of them.
//
// Every predictor learns P(win) for one side of the bot's bracket trade and
// turns it into expected R after costs with the same formula as
// walkforward.decide (see common.ts). The ensemble fits its members on the
// older part of the training rows and its combiner / calibrator on the most
// recent slice, with a purge gap of one trade horizon between them, so the
// calibration is fitted on predictions the members made out-of-sample.
import type { Predictor } from '../predictor.ts'
import { applyScaler as mlpApplyScaler, fitScaler as mlpFitScaler, predict as mlpPredict, train as mlpTrain } from '../mlp.ts'
import type { MlpWeights, Scaler as MlpScaler, TrainOpts as MlpOpts } from '../mlp.ts'
import { applyCalibrator, fitIsotonic, fitPlatt } from './calibration.ts'
import type { Calibrator } from './calibration.ts'
import { expectedR, label, logit, payoff, sigmoid } from './common.ts'
import type { CostModel, Payoff, TrainRow } from './common.ts'
import { fitGbdt, gbdtProb } from './gbdt.ts'
import type { GbdtModel, GbdtOpts } from './gbdt.ts'
import { fitLogReg, fitLogRegRaw, logRegLogit, logRegProb } from './logreg.ts'
import type { LogRegModel, LogRegOpts } from './logreg.ts'

export const PREDICTOR_KINDS = ['mlp', 'logreg', 'gbdt', 'ensemble'] as const
export type PredictorKind = (typeof PREDICTOR_KINDS)[number]
export type BaseKind = Exclude<PredictorKind, 'ensemble'>
export type Combine = 'stack' | 'avg-platt' | 'avg-iso'

export interface PredictorOpts extends CostModel {
  seed?: number
  /** Rows between the members' training rows and the calibration slice (one trade horizon). */
  purge?: number
  mlp?: MlpOpts
  gbdt?: GbdtOpts
  logreg?: LogRegOpts
  /** Ensemble only. */
  members?: BaseKind[]
  combine?: Combine
  /** Share of the (most recent) rows used to fit the combiner / calibrator. */
  calFrac?: number
}

/** Same network settings as walkforward.DEFAULT_WF.mlp. */
export const DEFAULT_MLP: MlpOpts = { hidden: 6, epochs: 60, lr: 0.01, l2: 2e-3, batch: 64, validFrac: 0.2, patience: 8 }

/**
 * The predictor the bot should use. Stays 'mlp' (the incumbent) unless a new
 * model beats it out of sample after costs — see the comparison in
 * src/bot/models/bench.ts and the PR notes.
 */
export const DEFAULT_PREDICTOR: { kind: PredictorKind; features: 'v1' | 'v2'; opts: Partial<PredictorOpts> } = {
  kind: 'mlp',
  features: 'v1',
  opts: {},
}

abstract class Base implements Predictor {
  abstract name: string
  abstract kind: PredictorKind
  opts: PredictorOpts
  pay: Payoff = { winR: 0, lossR: 1 }
  constructor(opts: PredictorOpts) {
    this.opts = opts
  }
  abstract prob(x: number[]): number
  abstract fitXY(X: number[][], y: number[], rows: TrainRow[]): void
  abstract state(): unknown
  abstract restore(s: unknown): void
  fit(rows: TrainRow[]): void {
    this.pay = payoff(rows)
    this.fitXY(
      rows.map((r) => r.x),
      rows.map((r) => label(r.r)),
      rows,
    )
  }
  predict(f: number[]): { pWin: number; expectedR: number } {
    const p = this.prob(f)
    return { pWin: p, expectedR: expectedR(p, this.pay, f, this.opts) }
  }
  toJSON(): unknown {
    return { kind: this.kind, opts: this.opts, pay: this.pay, state: this.state() }
  }
}

class MlpPredictor extends Base {
  name = 'mlp'
  kind = 'mlp' as const
  m: { w: MlpWeights; scaler: MlpScaler } | null = null
  fitXY(X: number[][], y: number[]) {
    const scaler = mlpFitScaler(X)
    const w = mlpTrain(
      X.map((x) => mlpApplyScaler(scaler, x)),
      y,
      { ...DEFAULT_MLP, ...this.opts.mlp, seed: this.opts.seed ?? this.opts.mlp?.seed },
    )
    this.m = { w, scaler }
  }
  prob(x: number[]) {
    return this.m ? mlpPredict(this.m.w, mlpApplyScaler(this.m.scaler, x)) : 0.5
  }
  state() {
    return this.m
  }
  restore(s: unknown) {
    this.m = s as MlpPredictor['m']
  }
}

class LogRegPredictor extends Base {
  name = 'logreg'
  kind = 'logreg' as const
  m: LogRegModel | null = null
  fitXY(X: number[][], y: number[]) {
    this.m = fitLogReg(X, y, this.opts.logreg)
  }
  prob(x: number[]) {
    return this.m ? logRegProb(this.m, x) : 0.5
  }
  state() {
    return this.m
  }
  restore(s: unknown) {
    this.m = s as LogRegModel
  }
}

class GbdtPredictor extends Base {
  name = 'gbdt'
  kind = 'gbdt' as const
  m: GbdtModel | null = null
  fitXY(X: number[][], y: number[]) {
    this.m = fitGbdt(X, y, { ...this.opts.gbdt, seed: this.opts.seed ?? this.opts.gbdt?.seed })
  }
  prob(x: number[]) {
    return this.m ? gbdtProb(this.m, x) : 0.5
  }
  state() {
    return this.m
  }
  restore(s: unknown) {
    this.m = s as GbdtModel
  }
}

function base(kind: BaseKind, opts: PredictorOpts): Base {
  if (kind === 'mlp') return new MlpPredictor(opts)
  if (kind === 'logreg') return new LogRegPredictor(opts)
  return new GbdtPredictor(opts)
}

class EnsemblePredictor extends Base {
  kind = 'ensemble' as const
  members: Base[]
  combine: Combine
  /** Stacker weights (one per member) + bias, or null when averaging. */
  stack: { w: number[]; b: number } | null = null
  cal: Calibrator = { kind: 'none' }
  constructor(opts: PredictorOpts) {
    super(opts)
    const kinds = opts.members ?? ['mlp', 'logreg', 'gbdt']
    this.members = kinds.map((k, i) => base(k, { ...opts, seed: (opts.seed ?? 1) * 7 + i }))
    this.combine = opts.combine ?? 'avg-platt'
  }
  get name() {
    return `ensemble(${this.members.map((m) => m.kind).join('+')},${this.combine})`
  }
  fitXY(X: number[][], y: number[], rows: TrainRow[]) {
    const n = rows.length
    const nCal = Math.floor(n * (this.opts.calFrac ?? 0.25))
    const fitEnd = n - nCal - (this.opts.purge ?? 0)
    this.stack = null
    this.cal = { kind: 'none' }
    if (fitEnd < 200 || nCal < 100) {
      // Too little data to hold a slice out: plain average, uncalibrated.
      for (const m of this.members) m.fit(rows)
      return
    }
    for (const m of this.members) m.fit(rows.slice(0, fitEnd))
    const Xc = X.slice(n - nCal)
    const yc = y.slice(n - nCal)
    const Z = Xc.map((x) => this.members.map((m) => logit(m.prob(x))))
    if (this.combine === 'stack') {
      this.stack = fitLogRegRaw(Z, yc, 5)
      return
    }
    const raw = Z.map((z) => this.mix(z))
    this.cal = this.combine === 'avg-iso' ? fitIsotonic(raw, yc) : fitPlatt(raw, yc)
  }
  mix(z: number[]) {
    return sigmoid(z.reduce((a, v) => a + v, 0) / z.length)
  }
  prob(x: number[]) {
    const z = this.members.map((m) => logit(m.prob(x)))
    if (this.stack) return sigmoid(logRegLogit(this.stack.w, this.stack.b, z))
    return applyCalibrator(this.cal, this.mix(z))
  }
  state() {
    return { members: this.members.map((m) => m.toJSON()), combine: this.combine, stack: this.stack, cal: this.cal }
  }
  restore(s: unknown) {
    const o = s as { members: unknown[]; combine: Combine; stack: EnsemblePredictor['stack']; cal: Calibrator }
    this.members = o.members.map((j) => loadPredictor(j) as Base)
    this.combine = o.combine
    this.stack = o.stack
    this.cal = o.cal
  }
}

export function createPredictor(kind: PredictorKind, opts: PredictorOpts): Predictor {
  return kind === 'ensemble' ? new EnsemblePredictor(opts) : base(kind, opts)
}

/** Rebuild a fitted predictor from its toJSON(). */
export function loadPredictor(json: unknown): Predictor {
  const o = (typeof json === 'string' ? JSON.parse(json) : json) as { kind: PredictorKind; opts: PredictorOpts; pay: Payoff; state: unknown }
  if (!PREDICTOR_KINDS.includes(o.kind)) throw new Error('unknown predictor kind: ' + o.kind)
  const p = createPredictor(o.kind, o.opts) as Base
  p.pay = o.pay
  p.restore(o.state)
  return p
}
