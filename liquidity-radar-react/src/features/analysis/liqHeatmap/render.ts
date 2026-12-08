// Raster side of the liquidation heatmap: colour lookup, axis ticks and the
// cell painter. Kept apart from the React panel so the per-pixel loop owns
// its buffers — nothing is allocated while it paints, only when the plot's
// size or the grid's shape changes.
import { colorAt } from './engine.ts'

type Rgb = [number, number, number]

/**
 * 256-entry RGB lookup. `gamma` < 1 lifts the low end, so thin bands still
 * read against the floor colour the way they do on CoinGlass.
 */
export function buildLut(map: Rgb[], gamma = 1): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3)
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = colorAt(map, Math.pow(i / 255, gamma))
    lut[i * 3] = r
    lut[i * 3 + 1] = g
    lut[i * 3 + 2] = b
  }
  return lut
}

/** CSS gradient of the same ramp, for the colour-bar legend. */
export function rampCss(lut: Uint8ClampedArray, dir: 'to top' | 'to right'): string {
  const stops: string[] = []
  const N = 16
  for (let i = 0; i <= N; i++) {
    const k = Math.round((i / N) * 255) * 3
    stops.push('rgb(' + lut[k] + ',' + lut[k + 1] + ',' + lut[k + 2] + ') ' + ((i / N) * 100).toFixed(1) + '%')
  }
  return 'linear-gradient(' + dir + ',' + stops.join(',') + ')'
}

/** A 1/2/5 × 10ⁿ step that splits `span` into roughly `count` parts. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0)) return 1
  const raw = span / Math.max(1, count)
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / p
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p
}

/** Round-numbered ticks inside [lo, hi]. */
export function niceTicks(lo: number, hi: number, count: number): number[] {
  if (!(hi > lo)) return []
  const step = niceStep(hi - lo, count)
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    out.push(Number(v.toPrecision(12)))
  }
  return out
}

/** Compact USD for the colour-bar ticks: 60M, 2.5M, 750K. */
export function tickUsd(v: number): string {
  const [d, u] = v >= 1e9 ? [1e9, 'B'] : v >= 1e6 ? [1e6, 'M'] : v >= 1e3 ? [1e3, 'K'] : [1, '']
  return Number((v / d).toPrecision(3)) + u
}

const MIN = 60000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const TIME_STEPS = [5 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 3 * DAY, 7 * DAY, 14 * DAY, 30 * DAY]

/**
 * Time-axis ticks on round local-time boundaries (every 6 h, every day …),
 * spaced at least `minPx` apart. Returns [bar index, isDayLabel] pairs; the
 * tick sits on the bar's left edge, where the boundary falls.
 */
export function timeTicks(times: number[], width: number, minPx: number, tzOffsetMs: number): Array<[number, boolean]> {
  const n = times.length
  if (n < 2 || !(width > 0)) return []
  const bar = (times[n - 1] - times[0]) / (n - 1)
  const pxPerMs = width / (bar * n)
  const step = TIME_STEPS.find((s) => s * pxPerMs >= minPx && s >= bar) ?? TIME_STEPS[TIME_STEPS.length - 1]
  const out: Array<[number, boolean]> = []
  let prev = Math.floor((times[0] - tzOffsetMs) / step)
  for (let i = 1; i < n; i++) {
    const local = times[i] - tzOffsetMs
    const b = Math.floor(local / step)
    if (b === prev) continue
    prev = b
    out.push([i, step >= DAY || local % DAY < bar])
  }
  return out
}

/**
 * Paints a cols × bins grid into a cols-wide, `height`-tall image: one pixel
 * per column (the panel stretches it without smoothing, so bars stay crisp)
 * and one pixel per device row, blending the two nearest bins so bands are
 * smooth vertically instead of stair-stepped.
 */
export class HeatRaster {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D | null
  private img: ImageData | null = null
  private rowBin = new Int32Array(0)
  private rowFrac = new Float32Array(0)
  private shapeBins = 0

  constructor() {
    this.canvas = document.createElement('canvas')
    this.ctx = this.canvas.getContext('2d')
  }

  paint(
    grid: Float32Array,
    cols: number,
    bins: number,
    height: number,
    clip: number,
    lut: Uint8ClampedArray,
  ): HTMLCanvasElement {
    const ctx = this.ctx
    const h = Math.max(1, height | 0)
    if (!ctx) return this.canvas
    if (!this.img || this.img.width !== cols || this.img.height !== h) {
      this.canvas.width = cols
      this.canvas.height = h
      this.img = ctx.createImageData(cols, h)
      this.shapeBins = 0
    }
    if (this.shapeBins !== bins || this.rowBin.length !== h) {
      if (this.rowBin.length !== h) {
        this.rowBin = new Int32Array(h)
        this.rowFrac = new Float32Array(h)
      }
      for (let py = 0; py < h; py++) {
        // Row centre → fractional bin, top of the image = highest price.
        const pos = (1 - (py + 0.5) / h) * bins - 0.5
        const b0 = Math.max(0, Math.min(bins - 1, Math.floor(pos)))
        this.rowBin[py] = b0
        this.rowFrac[py] = Math.max(0, Math.min(1, pos - b0))
      }
      this.shapeBins = bins
    }
    const d = this.img.data
    const rowBin = this.rowBin
    const rowFrac = this.rowFrac
    const scale = clip > 0 ? 255 / clip : 0
    const top = bins - 1
    let o = 0
    for (let py = 0; py < h; py++) {
      const b0 = rowBin[py]
      const b1 = b0 < top ? b0 + 1 : b0
      const f = rowFrac[py]
      for (let c = 0, base = 0; c < cols; c++, base += bins) {
        const a = grid[base + b0]
        const v = a + (grid[base + b1] - a) * f
        let k = (v * scale) | 0
        if (k > 255) k = 255
        else if (k < 0) k = 0
        k *= 3
        d[o] = lut[k]
        d[o + 1] = lut[k + 1]
        d[o + 2] = lut[k + 2]
        d[o + 3] = 255
        o += 4
      }
    }
    ctx.putImageData(this.img, 0, 0)
    return this.canvas
  }
}
