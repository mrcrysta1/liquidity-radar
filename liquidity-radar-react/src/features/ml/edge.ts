// Is a direction model's holdout accuracy actually an edge? Pure helpers
// (tested in scripts/test-engines.mjs), shared by the model, the scanner and
// the panels that report it.
//
// "Accuracy" alone flatters a model: in a trending stretch, always guessing the
// common direction already scores well above 50%. So a model is compared with
// that majority-class baseline on the same holdout, and only the part of its
// lead that is larger than chance could produce counts.

/** Accuracy of always predicting the more common class (labels are 0/1). */
export function majorityBaseline(ys: number[]): number {
  if (!ys.length) return 0.5
  const up = ys.reduce((a, y) => a + (y ? 1 : 0), 0) / ys.length
  return Math.max(up, 1 - up)
}

/**
 * How far above the baseline accuracy must be before it is unlikely to be luck:
 * a one-sided 95% bound for n holdout samples (1.645 standard errors).
 */
export function noiseBar(baseline: number, n: number): number {
  if (!(n > 0)) return 1
  return 1.645 * Math.sqrt((baseline * (1 - baseline)) / n)
}

/** The part of the model's lead over the baseline that noise does not explain (<= 0 means no edge). */
export function provenEdge(accuracy: number, baseline: number, n: number): number {
  return accuracy - baseline - noiseBar(baseline, n)
}

/** Mean squared error of probabilities against 0/1 outcomes (lower is better; 0.25 = a coin). */
export function brierScore(p: number[], y: number[]): number | null {
  if (!p.length || p.length !== y.length) return null
  let s = 0
  for (let i = 0; i < p.length; i++) s += (p[i] - y[i]) ** 2
  return s / p.length
}

/**
 * Brier skill against the control that knows only the training window's base
 * rate (always predicting P(up) = that rate): 1 - model / control. Above 0 the
 * model's probabilities beat the control on the holdout; at or below 0 they
 * carry no information the base rate did not.
 */
export function brierSkill(model: number | null, control: number | null): number | null {
  if (model == null || control == null || !(control > 0)) return null
  return 1 - model / control
}

/**
 * One honest line on a direction model's holdout: its accuracy beside the
 * always-guess baseline, whether the lead is more than chance, and whether
 * its probabilities beat the base-rate control (Brier skill).
 */
export function holdoutSummary(h: {
  accuracy: number
  baseline: number
  n: number
  brier?: number | null
  baseRateBrier?: number | null
}): string {
  const pc = (v: number) => (v * 100).toFixed(1) + '%'
  const edge = provenEdge(h.accuracy, h.baseline, h.n) > 0
  let out = `Holdout accuracy ${pc(h.accuracy)} on ${h.n} bars vs ${pc(h.baseline)} always-guessing — ${edge ? 'beats it by more than chance' : 'no edge beyond chance'}`
  const sk = brierSkill(h.brier ?? null, h.baseRateBrier ?? null)
  if (sk != null) out += `; probabilities ${sk > 0 ? 'beat' : 'do not beat'} the base rate (Brier skill ${sk >= 0 ? '+' : ''}${(sk * 100).toFixed(1)}%)`
  return out + '.'
}

// ---- calibration ---------------------------------------------------------

/** One bucket of a reliability (calibration) table. */
export interface ReliabilityBin {
  lo: number
  hi: number
  n: number
  /** Mean predicted P(up) of the samples in the bucket. */
  meanP: number
  /** How often those samples actually went up. */
  observed: number
}

/** Reliability table: predictions bucketed by P(up), each bucket's mean prediction vs its hit rate. */
export function reliabilityBins(p: number[], y: number[], bins = 5): ReliabilityBin[] {
  const out: ReliabilityBin[] = Array.from({ length: bins }, (_, i) => ({
    lo: i / bins,
    hi: (i + 1) / bins,
    n: 0,
    meanP: 0,
    observed: 0,
  }))
  if (p.length !== y.length) return out
  for (let i = 0; i < p.length; i++) {
    const b = out[Math.min(bins - 1, Math.max(0, Math.floor(p[i] * bins)))]
    b.n++
    b.meanP += p[i]
    b.observed += y[i] ? 1 : 0
  }
  out.forEach((b) => {
    if (b.n) {
      b.meanP /= b.n
      b.observed /= b.n
    }
  })
  return out
}

/** Expected calibration error: the sample-weighted gap between predicted and observed rates (0 = perfectly calibrated). */
export function expectedCalibrationError(p: number[], y: number[], bins = 5): number | null {
  if (!p.length || p.length !== y.length) return null
  return reliabilityBins(p, y, bins).reduce((s, b) => s + (b.n / p.length) * Math.abs(b.meanP - b.observed), 0)
}

/** Platt scaling: P = σ(a·logit(p) + b). */
export interface PlattCalibration {
  a: number
  b: number
}

const logit = (p: number) => {
  const q = Math.min(1 - 1e-6, Math.max(1e-6, p))
  return Math.log(q / (1 - q))
}

/**
 * Fits Platt scaling to holdout probabilities by Newton's method, with a small
 * ridge pull toward the identity (a = 1, b = 0) so a short holdout cannot fit
 * itself into extreme probabilities. Null with fewer than 20 samples.
 */
export function plattFit(p: number[], y: number[], ridge = 1): PlattCalibration | null {
  if (p.length < 20 || p.length !== y.length) return null
  let a = 1
  let b = 0
  const x = p.map(logit)
  for (let it = 0; it < 50; it++) {
    // gradient and Hessian of the penalised negative log-likelihood
    let ga = ridge * (a - 1)
    let gb = ridge * b
    let haa = ridge
    let hab = 0
    let hbb = ridge
    for (let i = 0; i < x.length; i++) {
      const q = 1 / (1 + Math.exp(-(a * x[i] + b)))
      const r = q - y[i]
      const w = q * (1 - q)
      ga += r * x[i]
      gb += r
      haa += w * x[i] * x[i]
      hab += w * x[i]
      hbb += w
    }
    const det = haa * hbb - hab * hab
    if (!(Math.abs(det) > 1e-12)) break
    const da = (hbb * ga - hab * gb) / det
    const db = (haa * gb - hab * ga) / det
    a -= da
    b -= db
    if (Math.abs(da) < 1e-9 && Math.abs(db) < 1e-9) break
  }
  return isFinite(a) && isFinite(b) ? { a, b } : null
}

export function plattApply(cal: PlattCalibration | null | undefined, p: number): number {
  if (!cal) return p
  return 1 / (1 + Math.exp(-(cal.a * logit(p) + cal.b)))
}

// ---- what the headline may say -------------------------------------------

/** Calibrated P(up) between these reads as a coin flip: no call. */
export const NO_TRADE_ZONE: readonly [number, number] = [0.45, 0.55]

export type DirectionCall =
  | { kind: 'edge'; pUp: number; side: 'up' | 'down' }
  | { kind: 'no-edge'; pUp: number | null; reason: string }

/**
 * Whether the direction model may show a call, and which. It may only when
 * the holdout says it is better than the trivial alternatives (its accuracy
 * beats always-guessing the common direction by more than chance, and, when
 * known, its probabilities beat the base rate's Brier score) AND the
 * calibrated probability now is outside the no-trade zone. Otherwise the
 * honest headline is "No edge", whatever the network outputs.
 */
export function directionCall(h: {
  accuracy: number
  baseline: number
  n: number
  brier?: number | null
  baseRateBrier?: number | null
  pUp: number | null
  zone?: readonly [number, number]
}): DirectionCall {
  const zone = h.zone ?? NO_TRADE_ZONE
  if (provenEdge(h.accuracy, h.baseline, h.n) <= 0)
    return {
      kind: 'no-edge',
      pUp: h.pUp,
      reason:
        h.accuracy <= h.baseline
          ? 'holdout accuracy does not beat always-guessing'
          : 'lead over always-guessing is within chance',
    }
  const sk = brierSkill(h.brier ?? null, h.baseRateBrier ?? null)
  if (sk != null && sk <= 0)
    return { kind: 'no-edge', pUp: h.pUp, reason: 'probabilities do not beat the base rate (Brier)' }
  if (h.pUp == null) return { kind: 'no-edge', pUp: null, reason: 'no live prediction yet' }
  if (h.pUp > zone[0] && h.pUp < zone[1])
    return {
      kind: 'no-edge',
      pUp: h.pUp,
      reason: `P(up) inside the ${Math.round(zone[0] * 100)}–${Math.round(zone[1] * 100)}% no-trade zone`,
    }
  return { kind: 'edge', pUp: h.pUp, side: h.pUp >= 0.5 ? 'up' : 'down' }
}
