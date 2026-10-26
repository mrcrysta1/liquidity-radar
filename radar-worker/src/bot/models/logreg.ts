// L2-regularised logistic regression, fitted by Newton's method (IRLS) on
// standardised features. The penalty is chosen from a small grid on the most
// recent slice of the training rows, then the model is refitted on all of them.
import { applyScaler, fitScaler, logLossOf, sigmoid, solveSpd } from './common.ts'
import type { Scaler } from './common.ts'

export interface LogRegOpts {
  /** Candidate penalties (on the summed log loss); picked on the validation slice. */
  l2Grid?: number[]
  validFrac?: number
  iters?: number
}

export interface LogRegModel {
  scaler: Scaler
  w: number[]
  b: number
  l2: number
}

/** Fit on already-scaled X. Penalty λ/2·|w|² on the summed loss; the bias is not penalised. */
export function fitLogRegRaw(X: number[][], y: number[], l2: number, iters = 25): { w: number[]; b: number } {
  const n = X.length
  const d = X[0]?.length || 0
  const D = d + 1 // last coordinate = bias
  const beta = new Array(D).fill(0)
  const mean = y.reduce((a, v) => a + v, 0) / Math.max(1, n)
  beta[d] = Math.log(Math.max(1e-6, mean) / Math.max(1e-6, 1 - mean))
  for (let it = 0; it < iters; it++) {
    const g = new Array(D).fill(0)
    const H = new Array(D * D).fill(0)
    for (let i = 0; i < n; i++) {
      const x = X[i]
      let z = beta[d]
      for (let j = 0; j < d; j++) z += beta[j] * x[j]
      const p = sigmoid(z)
      const r = p - y[i]
      const h = Math.max(p * (1 - p), 1e-9)
      for (let j = 0; j < D; j++) {
        const xj = j < d ? x[j] : 1
        g[j] += r * xj
        const row = j * D
        for (let k = 0; k <= j; k++) H[row + k] += h * xj * (k < d ? x[k] : 1)
      }
    }
    for (let j = 0; j < D; j++) for (let k = 0; k < j; k++) H[k * D + j] = H[j * D + k]
    for (let j = 0; j < d; j++) {
      g[j] += l2 * beta[j]
      H[j * D + j] += l2
    }
    H[d * D + d] += 1e-6
    const step = solveSpd(H, g, D)
    let mx = 0
    for (let j = 0; j < D; j++) {
      beta[j] -= step[j]
      mx = Math.max(mx, Math.abs(step[j]))
    }
    if (mx < 1e-7) break
  }
  return { w: beta.slice(0, d), b: beta[d] }
}

export const logRegLogit = (w: number[], b: number, x: number[]) => {
  let z = b
  for (let j = 0; j < w.length; j++) z += w[j] * x[j]
  return z
}

export function fitLogReg(Xraw: number[][], y: number[], o: LogRegOpts = {}): LogRegModel {
  const scaler = fitScaler(Xraw)
  const X = Xraw.map((x) => applyScaler(scaler, x))
  const grid = o.l2Grid ?? [1, 10, 100, 1000]
  const nValid = Math.floor(X.length * (o.validFrac ?? 0.2))
  let l2 = grid[Math.floor(grid.length / 2)]
  if (nValid >= 50 && grid.length > 1) {
    const nTr = X.length - nValid
    let best = Infinity
    for (const c of grid) {
      // Scale the penalty with the sample count so the grid means the same on both fits.
      const m = fitLogRegRaw(X.slice(0, nTr), y.slice(0, nTr), (c * nTr) / X.length, o.iters)
      const ll = logLossOf(X.slice(nTr).map((x) => sigmoid(logRegLogit(m.w, m.b, x))), y.slice(nTr))
      if (ll < best) {
        best = ll
        l2 = c
      }
    }
  }
  const m = fitLogRegRaw(X, y, l2, o.iters)
  return { scaler, w: m.w, b: m.b, l2 }
}

export function logRegProb(m: LogRegModel, x: number[]): number {
  return sigmoid(logRegLogit(m.w, m.b, applyScaler(m.scaler, x)))
}
