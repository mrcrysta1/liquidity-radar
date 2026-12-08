// Feature standardisation shared by the direction model (model.ts) and the
// RL policy (rl.ts). Both carried an identical copy; this is that copy,
// operation for operation, so every trained standardizer is reproduced bit
// for bit.

export interface Standardizer {
  mean: number[]
  std: number[]
}

/** Per-column mean and population standard deviation (a flat column gets std 1). */
export function computeStandardizer(rows: number[][]): Standardizer {
  const n = rows.length
  const dims = rows[0].length
  const mean = new Array(dims).fill(0)
  for (const r of rows) for (let d = 0; d < dims; d++) mean[d] += r[d] / n
  const std = new Array(dims).fill(0)
  for (const r of rows) for (let d = 0; d < dims; d++) std[d] += (r[d] - mean[d]) ** 2 / n
  for (let d = 0; d < dims; d++) std[d] = Math.sqrt(std[d]) || 1
  return { mean, std }
}

/** One feature vector as z-scores. */
export function standardizeOne(x: number[], s: Standardizer): number[] {
  return x.map((v, d) => (v - s.mean[d]) / s.std[d])
}

/** Every row as z-scores. */
export function standardizeRows(rows: number[][], s: Standardizer): number[][] {
  return rows.map((r) => standardizeOne(r, s))
}
