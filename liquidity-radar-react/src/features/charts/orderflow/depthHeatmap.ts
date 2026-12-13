// Order-book depth heatmap: resting liquidity by price over time, painted
// under the candles in the price pane (Bookmap-style).
//
// It is a series primitive with a 'bottom' z-order rather than a canvas over
// the chart: the chart then draws it inside the price pane only, beneath the
// candles, on the pane's own price scale — nothing to clip, size or keep out
// of the indicator panes. Primitives belong to a series and the price series
// is rebuilt on every style change, so the layer re-attaches itself whenever
// the series it sits on is no longer the chart's.
//
// The history (./depthHistory) is the deep local book sampled every second
// into fixed price buckets. Each paint folds the visible columns into a small
// grid (a pixel column every COL_PX, a row every ROW_PX) — bids and asks in
// separate grids, so they get their own colour ramps (bids cool green-blue,
// asks warm red-orange) — clips the colour scale to the 2nd–98th percentile
// of what is on screen, square-root scaled, turns it into an image once and
// draws that image scaled up. The chart repaints on every trade, so the grid
// is memoised on everything that moves it: the view, the scale and the data.
//
// There is no free order-book history to load, so on load the current book
// is drawn faintly across the visible range left of where the recording
// starts — the heatmap is never empty — with a "recording since" marker, and
// stretches with no sample (a hidden tab, a lost socket) are greyed as
// no-data rather than painted as an empty book.
import type { CandleFlat } from '../../../services/market'
import { getShowDepthHeatmap } from '../overlayToggles'
import { fmtChartDate } from '../timezone'
import { clipRange, colAtOrBefore, intensity, type DepthCol, type DepthHistory } from './depthHistory'
import { xOfTime } from './timeX'

type Any = any

const COL_PX = 2
const ROW_PX = 2
/** More buckets than this on screen (zoomed far out) is not worth a paint. */
const MAX_BUCKETS = 60_000
/** The current book drawn left of the recording is this much fainter. */
const GHOST_ALPHA = 0.55

/** Bids: deep teal → cyan → pale mint. */
function bidRamp(v: number, out: Uint8ClampedArray, o: number, a: number): void {
  const k = v < 0.5 ? v / 0.5 : (v - 0.5) / 0.5
  if (v < 0.5) {
    out[o] = 0
    out[o + 1] = 70 + 110 * k
    out[o + 2] = 120 + 80 * k
  } else {
    out[o] = 170 * k
    out[o + 1] = 180 + 75 * k
    out[o + 2] = 200 + 30 * k
  }
  out[o + 3] = Math.round(255 * (0.12 + 0.68 * v) * a)
}

/** Asks: deep red → orange → pale yellow. */
function askRamp(v: number, out: Uint8ClampedArray, o: number, a: number): void {
  const k = v < 0.5 ? v / 0.5 : (v - 0.5) / 0.5
  if (v < 0.5) {
    out[o] = 110 + 120 * k
    out[o + 1] = 20 + 70 * k
    out[o + 2] = 30 + 10 * k
  } else {
    out[o] = 230 + 25 * k
    out[o + 1] = 90 + 130 * k
    out[o + 2] = 40 + 80 * k
  }
  out[o + 3] = Math.round(255 * (0.12 + 0.68 * v) * a)
}

export interface DepthHeatmapDeps {
  chart: Any
  history: DepthHistory
  /** The bars on the chart's time axis (rangeView's displayCandles). */
  bars: () => CandleFlat[]
  /** Longest gap between two columns still painted as continuous (ms). */
  maxGapMs: number
  /** When the recording for this symbol began (ms), 0 if unknown. */
  since: () => number
}

export function createDepthHeatmap(deps: DepthHeatmapDeps): {
  primitive: Any
  repaint: () => void
} {
  let series: Any = null
  let requestUpdate: (() => void) | null = null
  let memoKey = ''
  let image: HTMLCanvasElement | null = null
  let imageW = 0
  let imageH = 0
  let bidG = new Float32Array(0)
  let askG = new Float32Array(0)
  let counts = new Uint16Array(0)
  /** 0 = nothing, 1 = recorded, 2 = no data (gap), 3 = current book (ghost). */
  let kind = new Uint8Array(0)
  let tmpB = new Float32Array(0)
  let tmpA = new Float32Array(0)
  let edgeY = new Float32Array(0)
  /** X where the recording starts (media px), for the marker; null when off screen. */
  let startX: number | null = null

  /** Fold one column into the temp row arrays. Returns false when nothing landed. */
  function binCol(col: DepthCol, idxLo: number, idxHi: number, rows: number): boolean {
    tmpB.fill(0)
    tmpA.fill(0)
    let any = false
    const a = Math.max(idxLo, col.i0)
    const b = Math.min(idxHi, col.i0 + col.v.length - 1)
    for (let k = a; k <= b; k++) {
      const val = col.v[k - col.i0]
      if (!val) continue
      // Bucket k spans price [k·step, (k+1)·step): its top edge is edge k+1.
      const yTop = edgeY[k + 1 - idxLo]
      const yBot = edgeY[k - idxLo]
      if (!(yBot >= 0) || !(yTop <= rows * ROW_PX)) continue
      const r0 = Math.max(0, Math.floor(Math.min(yTop, yBot) / ROW_PX))
      const r1 = Math.min(rows - 1, Math.floor(Math.max(yTop, yBot) / ROW_PX))
      const into = val > 0 ? tmpB : tmpA
      const add = Math.abs(val)
      for (let r = r0; r <= r1; r++) into[r] += add
      any = true
    }
    return any
  }

  function addTo(c0: number, c1: number, rows: number, k: number): void {
    for (let c = c0; c <= c1; c++) {
      if (kind[c] === 1 && k !== 1) continue
      if (k === 1 && kind[c] !== 1) {
        // Recorded data replaces a ghost or a gap in this column.
        bidG.fill(0, c * rows, c * rows + rows)
        askG.fill(0, c * rows, c * rows + rows)
        counts[c] = 0
      }
      kind[c] = k
      counts[c]++
      const off = c * rows
      for (let r = 0; r < rows; r++) {
        if (tmpB[r]) bidG[off + r] += tmpB[r]
        if (tmpA[r]) askG[off + r] += tmpA[r]
      }
    }
  }

  function build(w: number, h: number): HTMLCanvasElement | null {
    const hist = deps.history
    const all = hist.cols
    const bars = deps.bars()
    const step = hist.step
    startX = null
    if (!series || !all.length || !(step > 0) || bars.length < 2 || w < 2 || h < 2) return null
    const cols = Math.ceil(w / COL_PX)
    const rows = Math.ceil(h / ROW_PX)
    const n = cols * rows
    if (bidG.length < n) {
      bidG = new Float32Array(n)
      askG = new Float32Array(n)
    } else {
      bidG.fill(0, 0, n)
      askG.fill(0, 0, n)
    }
    if (counts.length < cols) {
      counts = new Uint16Array(cols)
      kind = new Uint8Array(cols)
    } else {
      counts.fill(0, 0, cols)
      kind.fill(0, 0, cols)
    }
    if (tmpB.length !== rows) {
      tmpB = new Float32Array(rows)
      tmpA = new Float32Array(rows)
    }
    // Bucket range on screen, and every bucket edge's y, once per paint.
    const pTop = series.coordinateToPrice(0)
    const pBot = series.coordinateToPrice(h)
    if (pTop == null || pBot == null) return null
    const idxLo = Math.floor(Math.min(pTop, pBot) / step) - 1
    const idxHi = Math.floor(Math.max(pTop, pBot) / step) + 1
    if (!(idxHi > idxLo) || idxHi - idxLo > MAX_BUCKETS) return null
    const edges = idxHi - idxLo + 2
    if (edgeY.length < edges) edgeY = new Float32Array(edges)
    for (let i = 0; i < edges; i++) {
      const y = series.priceToCoordinate((idxLo + i) * step)
      edgeY[i] = y == null ? NaN : y
    }
    const ts = deps.chart.timeScale()
    const vr = ts.getVisibleLogicalRange()
    const firstBar = vr ? bars[Math.max(0, Math.min(bars.length - 1, Math.floor(vr.from)))] : bars[0]
    const from = Math.max(0, colAtOrBefore(all, firstBar.t))
    let firstC = -1
    let prevEndC = -1
    for (let j = from; j < all.length; j++) {
      const col = all[j]
      const x = xOfTime(deps.chart, bars, col.t)
      if (x == null) continue
      if (x > w) break
      const nextT = j + 1 < all.length ? all[j + 1].t : col.t + deps.maxGapMs / 3
      const end = Math.min(nextT, col.t + deps.maxGapMs)
      const xe = xOfTime(deps.chart, bars, end) ?? x
      const c0 = Math.max(0, Math.floor(x / COL_PX))
      const c1 = Math.min(cols - 1, Math.max(c0, Math.ceil(xe / COL_PX) - 1))
      if (c1 < 0 || c0 >= cols) continue
      if (firstC < 0) {
        firstC = c0
        startX = x >= 0 ? x : null
      }
      // A stretch with no sample between this column and the last one.
      if (prevEndC >= 0 && c0 > prevEndC + 1) for (let c = prevEndC + 1; c < c0; c++) if (!kind[c]) kind[c] = 2
      prevEndC = Math.max(prevEndC, c1)
      if (binCol(col, idxLo, idxHi, rows)) addTo(c0, c1, rows, 1)
    }
    // Left of the recording: the current book, faint, so the layer is never
    // empty on load and the levels read across the whole visible range.
    const ghostTo = firstC < 0 ? cols - 1 : firstC - 1
    if (ghostTo >= 0 && binCol(all[all.length - 1], idxLo, idxHi, rows)) addTo(0, ghostTo, rows, 3)
    // Average where several columns share a pixel column: it must not read
    // brighter only because more samples fell into it.
    for (let c = 0; c < cols; c++) {
      const k = counts[c]
      if (k > 1) {
        const off = c * rows
        for (let r = 0; r < rows; r++) {
          bidG[off + r] /= k
          askG[off + r] /= k
        }
      }
    }
    // One clip range for both sides, so a bid and an ask of the same size
    // carry the same intensity.
    const sample = new Float32Array(Math.min(n, 8000) * 2)
    const strideCells = Math.max(1, Math.floor(n / 8000))
    let s = 0
    for (let i = 0; i < n && s < sample.length - 1; i += strideCells) {
      sample[s++] = bidG[i]
      sample[s++] = askG[i]
    }
    const [lo, hi] = clipRange(sample.subarray(0, s), 0.02, 0.98)
    if (!(hi > 0)) return null
    if (!image) image = document.createElement('canvas')
    if (imageW !== cols || imageH !== rows) {
      image.width = imageW = cols
      image.height = imageH = rows
    }
    const ictx = image.getContext('2d')
    if (!ictx) return null
    const img = ictx.createImageData(cols, rows)
    const px = img.data
    for (let c = 0; c < cols; c++) {
      const k = kind[c]
      if (!k) continue
      const off = c * rows
      if (k === 2) {
        for (let r = 0; r < rows; r++) {
          const o = (r * cols + c) * 4
          px[o] = px[o + 1] = px[o + 2] = 128
          px[o + 3] = 14
        }
        continue
      }
      const a = k === 3 ? GHOST_ALPHA : 1
      for (let r = 0; r < rows; r++) {
        const b = bidG[off + r]
        const q = askG[off + r]
        if (!b && !q) continue
        const bid = b >= q
        const v = intensity(bid ? b : q, lo, hi)
        if (v < 0.03) continue
        if (bid) bidRamp(v, px, (r * cols + c) * 4, a)
        else askRamp(v, px, (r * cols + c) * 4, a)
      }
    }
    ictx.putImageData(img, 0, 0)
    return image
  }

  function draw(target: Any): void {
    if (!getShowDepthHeatmap()) return
    target.useMediaCoordinateSpace((scope: Any) => {
      const { context: ctx, mediaSize } = scope
      const w = mediaSize.width
      const h = mediaSize.height
      const cols = deps.history.cols
      const vr = deps.chart.timeScale().getVisibleLogicalRange()
      // Two prices pin the (linear or log) scale's mapping as it autoscales.
      const last = cols[cols.length - 1]
      const ref = last ? (last.i0 + last.v.length / 2) * deps.history.step : 1
      const key = [
        w,
        h,
        vr ? vr.from.toFixed(2) : '',
        vr ? vr.to.toFixed(2) : '',
        cols.length,
        last ? last.t : 0,
        series?.priceToCoordinate(ref),
        series?.priceToCoordinate(ref * 1.01),
        deps.bars().length,
      ].join('|')
      if (key !== memoKey) {
        memoKey = key
        if (!build(w, h)) {
          memoKey = ''
          image = null
          imageW = 0
          return
        }
      }
      if (!image || !imageW) return
      ctx.save()
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(image, 0, 0, imageW, imageH, 0, 0, imageW * COL_PX, imageH * ROW_PX)
      // Where the recording starts: everything left of it is the current book.
      const since = deps.since()
      if (startX != null && startX > 40 && since) {
        ctx.strokeStyle = 'rgba(143,163,191,.45)'
        ctx.setLineDash([3, 4])
        ctx.beginPath()
        ctx.moveTo(Math.round(startX) + 0.5, 0)
        ctx.lineTo(Math.round(startX) + 0.5, h)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.font = '600 10px "JetBrains Mono", monospace'
        ctx.fillStyle = 'rgba(143,163,191,.85)'
        ctx.textBaseline = 'top'
        const t = fmtChartDate(since, { hour: '2-digit', minute: '2-digit' })
        ctx.textAlign = 'right'
        ctx.fillText('◂ current book', Math.round(startX) - 4, 6)
        if (startX < w - 150) {
          ctx.textAlign = 'left'
          ctx.fillText('book since ' + t + ' ▸', Math.round(startX) + 4, 6)
        }
      }
      ctx.restore()
    })
  }

  const view = {
    zOrder: () => 'bottom' as const,
    renderer: () => ({ draw }),
  }
  const primitive = {
    attached(p: Any) {
      series = p.series
      requestUpdate = p.requestUpdate
      memoKey = ''
    },
    detached() {
      series = null
      requestUpdate = null
    },
    updateAllViews() {},
    paneViews: () => (getShowDepthHeatmap() ? [view] : []),
  }
  return {
    primitive,
    repaint: () => {
      memoKey = ''
      requestUpdate?.()
    },
  }
}
