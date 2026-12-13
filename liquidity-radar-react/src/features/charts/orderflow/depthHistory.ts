// Order-book history for the depth heatmap: the deep local book
// (services/orderbook/localBook) sampled into columns, each a run of
// fixed-size price buckets holding the USD resting there — positive for
// bids, negative for asks — kept in a rolling window.
//
// The bucket size is fixed per symbol (about 2 bp of price, rounded to a nice
// number), so every column shares one absolute price grid and the renderer
// maps a bucket to a pixel row once per paint, not once per cell.
//
// Pure: no DOM, no store — scripts/test-engines.mjs runs it directly.

export interface DepthCol {
  t: number
  /** Bucket index of v[0]: bucket k spans [k·step, (k+1)·step). */
  i0: number
  /** USD per bucket: > 0 bids, < 0 asks, 0 nothing resting. */
  v: Float32Array
}

export interface DepthHistory {
  max: number
  /** Bucket size (price units); 0 until the first column picks one. */
  step: number
  cols: DepthCol[]
}

export function createDepthHistory(max = 3600): DepthHistory {
  return { max, step: 0, cols: [] }
}

export function clearDepthHistory(h: DepthHistory): void {
  h.cols.length = 0
  h.step = 0
}

export function pushDepthCol(h: DepthHistory, col: DepthCol): void {
  const last = h.cols[h.cols.length - 1]
  // Out of order (a clock step back): the window must stay sorted for the
  // renderer's time search, so drop it.
  if (last && col.t <= last.t) return
  h.cols.push(col)
  if (h.cols.length > h.max) h.cols.splice(0, h.cols.length - h.max)
}

/** A 1 / 2 / 2.5 / 5 × 10^k bucket size near `frac` of price. */
export function pickStep(mid: number, frac = 0.0002): number {
  if (!(mid > 0)) return 0
  const raw = mid * frac
  const k = Math.pow(10, Math.floor(Math.log10(raw)))
  const m = raw / k
  const nice = m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.5 ? 2.5 : m < 7.5 ? 5 : 10
  return nice * k
}

interface SideLevel {
  price: number
  qty: number
}

/**
 * One column from a book: every level summed into its bucket as USD, at most
 * `maxPerSide` buckets out from the touch on each side.
 */
export function bucketBook(
  t: number,
  bids: SideLevel[],
  asks: SideLevel[],
  step: number,
  maxPerSide = 300,
): DepthCol | null {
  if (!(step > 0) || !bids.length || !asks.length) return null
  const top = Math.floor(bids[0].price / step)
  const lo = top - maxPerSide
  const askTop = Math.floor(asks[0].price / step)
  const hi = askTop + maxPerSide
  let minI = Infinity
  let maxI = -Infinity
  for (const l of bids) {
    const i = Math.floor(l.price / step)
    if (i < lo) break
    if (i < minI) minI = i
    if (i > maxI) maxI = i
  }
  for (const l of asks) {
    const i = Math.floor(l.price / step)
    if (i > hi) break
    if (i < minI) minI = i
    if (i > maxI) maxI = i
  }
  if (!isFinite(minI)) return null
  const v = new Float32Array(maxI - minI + 1)
  for (const l of bids) {
    const i = Math.floor(l.price / step)
    if (i < lo) break
    v[i - minI] += l.price * l.qty
  }
  for (const l of asks) {
    const i = Math.floor(l.price / step)
    if (i > hi) break
    // The touch bucket can hold both sides: it keeps the bigger one.
    const k = i - minI
    const usd = l.price * l.qty
    v[k] = v[k] > 0 ? (v[k] >= usd ? v[k] : -usd) : v[k] - usd
  }
  return { t, i0: minI, v }
}

/**
 * The values that map to the bottom and the top of the colour ramp: the
 * `lo` and `hi` percentiles of the non-zero cells (Bookmap-style clipping),
 * so one huge wall does not wash every other level out. Past `sample`
 * non-zero cells it reads an even sample: this runs inside a paint.
 */
export function clipRange(
  cells: ArrayLike<number>,
  lo = 0.02,
  hi = 0.98,
  sample = 4000,
): [number, number] {
  let n = 0
  for (let i = 0; i < cells.length; i++) if (cells[i] > 0) n++
  const stride = Math.max(1, Math.ceil(n / sample))
  const vals: number[] = []
  let seen = 0
  for (let i = 0; i < cells.length; i++) if (cells[i] > 0 && seen++ % stride === 0) vals.push(cells[i])
  if (!vals.length) return [0, 0]
  vals.sort((a, b) => a - b)
  const at = (p: number): number => vals[Math.min(vals.length - 1, Math.floor(p * (vals.length - 1)))]
  return [at(lo), at(hi)]
}

/** 0–1 intensity of `x` between the clip values, square-root scaled. */
export function intensity(x: number, lo: number, hi: number): number {
  if (!(x > 0) || !(hi > 0)) return 0
  if (hi <= lo) return x >= hi ? 1 : 0
  const k = (x - lo) / (hi - lo)
  return k <= 0 ? 0 : k >= 1 ? 1 : Math.sqrt(k)
}

/** Index of the last column at or before `t` (-1 when all are later). */
export function colAtOrBefore(cols: DepthCol[], t: number): number {
  let lo = 0
  let hi = cols.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cols[mid].t <= t) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}
