// Probability calibration, fitted on a held-out slice the model never trained on.
//
//   Platt     — p' = σ(a + b·logit(p)), two parameters, a weak prior toward
//               the identity (a = 0, b = 1) so a small slice cannot run wild.
//   isotonic  — pool-adjacent-violators: the best non-decreasing step map,
//               smoothed toward the base rate (pseudo-counts) and interpolated
//               between block centres, so it is monotonic and never 0 or 1.
import { clampP, logit, sigmoid } from './common.ts'

export type Calibrator = { kind: 'platt'; a: number; b: number } | { kind: 'isotonic'; x: number[]; y: number[] } | { kind: 'none' }

export function fitPlatt(p: number[], y: number[], prior = 1): Calibrator {
  let a = 0
  let b = 1
  const z = p.map(logit)
  for (let it = 0; it < 50; it++) {
    let ga = prior * a
    let gb = prior * (b - 1)
    let haa = prior
    let hab = 0
    let hbb = prior
    for (let i = 0; i < z.length; i++) {
      const q = sigmoid(a + b * z[i])
      const r = q - y[i]
      const w = Math.max(q * (1 - q), 1e-9)
      ga += r
      gb += r * z[i]
      haa += w
      hab += w * z[i]
      hbb += w * z[i] * z[i]
    }
    const det = haa * hbb - hab * hab
    if (!(det > 0)) break
    const da = (hbb * ga - hab * gb) / det
    const db = (haa * gb - hab * ga) / det
    a -= da
    b -= db
    if (Math.abs(da) + Math.abs(db) < 1e-9) break
  }
  // A negative slope would invert the ranking; refuse it.
  return { kind: 'platt', a, b: Math.max(0, b) }
}

/** Isotonic regression (PAV) with `pseudo` prior counts at the base rate in every block. */
export function fitIsotonic(p: number[], y: number[], pseudo = 2): Calibrator {
  const order = p.map((_, i) => i).sort((i, j) => p[i] - p[j])
  const rate = y.reduce((a, v) => a + v, 0) / Math.max(1, y.length)
  // Blocks: sum of x, sum of y, count.
  const sx: number[] = []
  const sy: number[] = []
  const cnt: number[] = []
  for (const i of order) {
    sx.push(p[i])
    sy.push(y[i])
    cnt.push(1)
    while (sy.length > 1) {
      const k = sy.length - 1
      if (sy[k - 1] / cnt[k - 1] <= sy[k] / cnt[k]) break
      sx[k - 1] += sx[k]
      sy[k - 1] += sy[k]
      cnt[k - 1] += cnt[k]
      sx.pop()
      sy.pop()
      cnt.pop()
    }
  }
  const x = sx.map((v, k) => v / cnt[k])
  const yy = sy.map((v, k) => clampP((v + pseudo * rate) / (cnt[k] + pseudo)))
  // Smoothing can break monotonicity between blocks of different size; restore it.
  for (let k = 1; k < yy.length; k++) yy[k] = Math.max(yy[k], yy[k - 1])
  return { kind: 'isotonic', x, y: yy }
}

export function applyCalibrator(c: Calibrator, p: number): number {
  if (c.kind === 'platt') return clampP(sigmoid(c.a + c.b * logit(p)))
  if (c.kind === 'isotonic') {
    const { x, y } = c
    if (!x.length) return p
    if (p <= x[0]) return y[0]
    if (p >= x[x.length - 1]) return y[y.length - 1]
    let lo = 0
    let hi = x.length - 1
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (x[m] <= p) lo = m
      else hi = m
    }
    const w = x[hi] > x[lo] ? (p - x[lo]) / (x[hi] - x[lo]) : 0
    return y[lo] + w * (y[hi] - y[lo])
  }
  return p
}
