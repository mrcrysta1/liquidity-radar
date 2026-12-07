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
