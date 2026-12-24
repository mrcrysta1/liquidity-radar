// Draws the volume-by-price histogram directly on the price chart as
// horizontal bars hugging the price axis, plus POC/VAH/VAL price lines —
// the same data already shown as a side list (see analysis/analytics.ts
// vpHtml), just placed where traders actually read support/resistance from.
//
// Implemented as its own canvas layer, the same pattern the drawing tools
// use (see chartRender.ts setupDrawLayer): lightweight-charts has no native
// "volume profile" series type, so pixel positions come from the candle
// series' own priceToCoordinate() on every redraw.
import type { CandleFlat } from '../../services/market'
import {
  autoAnchorIndex,
  buildVolumeProfile,
  bucketPriceRange,
  developingPoc,
  rowMid,
  nakedPocs,
  plotRightEdge,
  profileCandles,
  sessionPocs,
  type SessionPoc,
  type VolumeProfile,
  type VpAnchorBy,
  type VpMode,
} from './volumeProfile'
import { fmtChartDate } from './timezone'
import { getSessionBreaks, getShowVolumeProfile, getVolumeProfileSettings } from './overlayToggles'
import { mainPaneHeight } from './chartPalette'
import { wrapSize } from './wrapSize'
import { fitCanvas } from './canvasDpr'

type Any = any

let chart: Any = null
let candleSeries: Any = null
let canvas: HTMLCanvasElement | null = null
let lastCandles: CandleFlat[] = []
let sizedChart: Any = null

// The periodic profile and session breaks live in ./volumeProfileExtras,
// fetched the first time either is switched on; the frame that finds it
// missing paints without it and the load repaints.
type Extras = typeof import('./volumeProfileExtras')
let extras: Extras | null = null
let extrasLoading = false
function loadExtras(): void {
  if (extras || extrasLoading) return
  extrasLoading = true
  import('./volumeProfileExtras')
    .then((m) => {
      extras = m
      renderVolumeProfile(lastCandles)
    })
    .catch(() => {
      extrasLoading = false
    })
}

/** Whether the layer must follow every scroll: its content depends on the view. */
function followsView(): boolean {
  const mode = getVolumeProfileSettings().mode
  return mode === 'visible' || mode === 'auto' || mode === 'periodic' || getSessionBreaks().on
}

export function attachVolumeProfile(c: Any, series: Any, wrap: HTMLElement): void {
  chart = c
  candleSeries = series
  // The price axis widens and narrows with its labels (a new digit, a style
  // switch) without the wrap resizing, and the bars end at its left edge, so
  // follow the plot area's width too. Once per chart: a style change
  // re-attaches with the same chart.
  if (sizedChart !== c) {
    sizedChart = c
    try {
      c.timeScale().subscribeSizeChange(() => renderVolumeProfile(lastCandles))
      // A visible-range profile is of the bars on screen: every scroll and
      // zoom changes which ones. (Coalesced to a frame by renderVolumeProfile.)
      c.timeScale().subscribeVisibleLogicalRangeChange(() => {
        if (followsView()) renderVolumeProfile(lastCandles)
      })
    } catch (e) {
      /* older chart API: the wrap's resize redraw still applies */
    }
  }
  if (!canvas) {
    canvas = document.createElement('canvas')
    canvas.id = 'vpCanvas'
    canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;z-index:3;pointer-events:none;'
    wrap.style.position = 'relative'
    wrap.appendChild(canvas)
  }
}

/**
 * X of the right price scale's left edge in canvas pixels. The canvas covers
 * the whole wrap, but the bars belong to the plot area: drawn to the wrap's
 * edge they sat underneath the price labels (see plotRightEdge).
 */
function plotRight(cw: number): number {
  try {
    // The chart element's offset inside the wrap moves only with a layout
    // change; measured once per wrap size rather than on every paint (two
    // getBoundingClientRect calls per frame forced a reflow each).
    const { w, h } = wrapSize()
    if (plotLeftKey !== w + 'x' + h) {
      const el: HTMLElement | undefined = chart.chartElement?.()
      plotLeft = el ? el.getBoundingClientRect().left - canvas!.getBoundingClientRect().left : 0
      plotLeftKey = w + 'x' + h
    }
    const left = plotLeft
    const leftW = Number(chart.priceScale('left').width()) || 0
    return plotRightEdge(left, leftW, Number(chart.timeScale().width()) || 0, cw)
  } catch (e) {
    // Not laid out: draw nothing rather than under the price axis.
    return 0
  }
}

let plotLeft = 0
let plotLeftKey = ''
/** Size the backing store; returns the pixel ratio it was sized at. */
function resizeCanvas(): number {
  if (!canvas) return 1
  // Observed wrap size (./wrapSize): the canvas fills the wrap. The ratio is
  // capped on phones (./canvasDpr); fitCanvas rounds, so a fractional DPR
  // does not reallocate the canvas on every redraw.
  const size = wrapSize()
  return fitCanvas(canvas, size.w, size.h)
}

/**
 * The visible time span in ms, for a visible-range profile. Read as times
 * (getVisibleRange) rather than bar indices: the logical range counts the
 * bars drawn, which on range / Renko / Kagi bars are not these candles.
 */
function visibleSpan(): { from: number; to: number } | null {
  try {
    const r = chart?.timeScale().getVisibleRange()
    if (r && r.from != null && r.to != null) return { from: Number(r.from) * 1000, to: Number(r.to) * 1000 }
  } catch (e) {
    /* no data yet */
  }
  return null
}

// The chart redraws this layer on every tick and every mouse move, but the
// profile only changes when the candles it covers or the settings do. The
// window is anchored to the last candle, so these fields pin it exactly —
// plus, for a visible-range profile, the span on screen.
let memoKey = ''
let memoVp: VolumeProfile | null = null
/** The bars memoVp profiles, for the developing POC. */
let memoW: CandleFlat[] = []
/** Developing POC rows of memoW, built on first use per profile. */
let memoDev: number[] | null = null
function profileFor(
  candles: CandleFlat[],
  rows: number,
  valueArea: number,
  mode: VpMode,
  anchorBy: VpAnchorBy,
): VolumeProfile | null {
  const n = candles.length
  const first = candles[0]
  const last = candles[n - 1]
  const span = mode === 'visible' || mode === 'auto' ? visibleSpan() : null
  const key = n
    ? [n, first.t, last.t, last.o, last.h, last.l, last.c, last.v, rows, valueArea, mode, anchorBy, span?.from, span?.to].join('|')
    : ''
  if (key !== memoKey) {
    memoKey = key
    // Auto-anchored: from the visible range's extreme bar to the newest one.
    const w = !n ? [] : mode === 'auto' ? candles.slice(autoAnchorIndex(candles, span, anchorBy)) : profileCandles(mode, candles, span)
    memoVp = w.length ? buildVolumeProfile(w, rows, valueArea / 100) : null
    memoW = w
    memoDev = null
    // The bars profiled (first open time, last open time, count), for checks.
    if (canvas) canvas.dataset.span = w.length ? w[0].t + ',' + w[w.length - 1].t + ',' + w.length : ''
  }
  return memoVp
}

/**
 * Repaint on the next frame. The chart asks on every trade print and every
 * step of a pan or zoom, often several times a frame, and each paint reads the
 * layout (the canvas and plot sizes) right after the chart and legend have
 * written to the DOM — a forced reflow per call. Coalesced, it paints once a
 * frame, alongside the chart's own repaint.
 */
let frame = 0
export function renderVolumeProfile(candles: CandleFlat[]): void {
  lastCandles = candles
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    paint(lastCandles)
  })
}

function paint(candles: CandleFlat[]): void {
  if (!canvas || !chart || !candleSeries) return
  const t0 = performance.now()
  const dpr = resizeCanvas()
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const { w: cvW, h: cvH } = wrapSize()
  ctx.clearRect(0, 0, cvW, cvH)
  if (!cvW || !cvH) return
  // Everything below is laid out against the plot area, not the canvas: `cw`
  // is where the price axis starts, and nothing is painted past it.
  const cw = plotRight(cvW)
  const ch = mainPaneHeight(chart, cvH)
  if (cw < 1) return
  const settings = getVolumeProfileSettings()
  const showVp = getShowVolumeProfile()
  const sessions = getSessionBreaks()
  const needExtras = sessions.on || (showVp && settings.mode === 'periodic')
  if (needExtras && !extras) loadExtras()
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, cw, ch)
  ctx.clip()
  const light = document.documentElement.getAttribute('data-theme') === 'light'
  const env = { ctx, chart, series: candleSeries, candles, cw, ch, light }
  if (sessions.on && extras) canvas.dataset.breaks = String(extras.paintSessionBreaks(env, sessions))
  else delete canvas.dataset.breaks
  if (showVp && settings.mode === 'periodic') {
    if (extras) {
      const lv = extras.paintPeriodic(env, settings)
      canvas.dataset.levels = lv ? lv.map((x) => +x.toPrecision(10)).join(',') : ''
      // Naked POCs are per UTC day whatever the period, as in the other modes.
      if (settings.naked) paintNaked(ctx, candles, settings.rows, cw, ch)
    }
    finish(ctx, t0, candles.length)
    return
  }
  if (!showVp) {
    finish(ctx, t0, candles.length)
    return
  }
  paintProfile(ctx, candles, settings, cw, ch)
  finish(ctx, t0, candles.length)
}

/** Closes the clip and records how long the frame took and over how many bars (canvas data-ms / data-n, for checks). */
function finish(ctx: CanvasRenderingContext2D, t0: number, n: number): void {
  ctx.restore()
  if (!canvas) return
  canvas.dataset.ms = (performance.now() - t0).toFixed(2)
  canvas.dataset.n = String(n)
}

/** The single profile hugging the price axis: visible / session / 24 h / all / auto. */
function paintProfile(
  ctx: CanvasRenderingContext2D,
  candles: CandleFlat[],
  settings: ReturnType<typeof getVolumeProfileSettings>,
  cw: number,
  ch: number,
): void {
  const { rows, valueArea, display, mode, naked, dpoc, anchorBy } = settings
  const vp = profileFor(candles, rows, valueArea, mode, anchorBy)
  if (!vp) return
  // The levels, readable from the page (tests and checks compare them with
  // a profile rebuilt from the exchange's own klines).
  const lv = [vp.lo + (vp.pocIdx + 0.5) * vp.binSize, vp.lo + (vp.vahIdx + 1) * vp.binSize, vp.lo + vp.valIdx * vp.binSize]
  canvas!.dataset.levels = lv.map((x) => +x.toPrecision(10)).join(',')
  const split = display === 'updown'
  // Net delta per row: bar length is |buy − sell| against the largest such
  // row, coloured by which side won.
  let maxDelta = 0
  if (display === 'delta')
    for (let i = 0; i < vp.buckets.length; i++) maxDelta = Math.max(maxDelta, Math.abs(vp.buy[i] - vp.sell[i]))
  // A phone plot (~290px) gave the longest bar 46px, a sixth of the candles'
  // room; there it stays a thinner strip.
  const maxBarPx = cw < 480 ? Math.max(28, cw * 0.11) : Math.max(40, cw * 0.16)

  vp.buckets.forEach((vol, i) => {
    const [p0, p1] = bucketPriceRange(vp, i)
    const y0 = candleSeries.priceToCoordinate(p0)
    const y1 = candleSeries.priceToCoordinate(p1)
    if (y0 == null || y1 == null) return
    const top = Math.min(y0, y1)
    const h = Math.max(1, Math.abs(y1 - y0) - 1)
    const w = Math.max(2, (vol / vp.maxVol) * maxBarPx)
    const isPoc = i === vp.pocIdx
    const inValueArea = i >= vp.valIdx && i <= vp.vahIdx
    if (display === 'delta') {
      const d = vp.buy[i] - vp.sell[i]
      const dw = maxDelta > 0 ? Math.max(1, (Math.abs(d) / maxDelta) * maxBarPx) : 0
      const a = isPoc || inValueArea ? 0.55 : 0.25
      ctx.fillStyle = d >= 0 ? 'rgba(34,224,138,' + a + ')' : 'rgba(255,77,94,' + a + ')'
      ctx.fillRect(cw - dw, top, dw, h)
      if (isPoc) {
        ctx.strokeStyle = 'rgba(255,193,7,.9)'
        ctx.lineWidth = 1
        ctx.strokeRect(cw - Math.max(dw, 4) + 0.5, top + 0.5, Math.max(dw, 4) - 1, Math.max(0, h - 1))
      }
      return
    }
    if (split) {
      // Taker buy volume on the left of the bar, taker sell on the right; the
      // value area reads brighter than the tails, the POC gets a gold edge.
      const a = isPoc || inValueArea ? 0.42 : 0.18
      const buyW = vol > 0 ? w * (vp.buy[i] / vol) : 0
      ctx.fillStyle = 'rgba(34,224,138,' + a + ')'
      ctx.fillRect(cw - w, top, buyW, h)
      ctx.fillStyle = 'rgba(255,77,94,' + a + ')'
      ctx.fillRect(cw - w + buyW, top, w - buyW, h)
      if (isPoc) {
        ctx.strokeStyle = 'rgba(255,193,7,.9)'
        ctx.lineWidth = 1
        ctx.strokeRect(cw - w + 0.5, top + 0.5, w - 1, Math.max(0, h - 1))
      }
      return
    }
    ctx.fillStyle = isPoc
      ? 'rgba(255,193,7,.55)'
      : inValueArea
        ? 'rgba(41,98,255,.32)'
        : 'rgba(143,160,181,.18)'
    ctx.fillRect(cw - w, top, w, h)
  })

  // POC / VAH / VAL as thin dashed lines across the visible width, labelled
  // on the right where the bars already draw the eye. The top-left corner is
  // the legend's, so labels never go there; each sits just above its line,
  // drops below it at the top edge of the pane, and steps away from a label
  // already placed (VAH and POC are often a bin apart).
  const lines: Array<[number, string, string]> = [
    [vp.lo + (vp.pocIdx + 0.5) * vp.binSize, 'POC', 'rgba(255,193,7,.9)'],
    [vp.lo + (vp.vahIdx + 1) * vp.binSize, 'VAH', 'rgba(41,98,255,.85)'],
    [vp.lo + vp.valIdx * vp.binSize, 'VAL', 'rgba(41,98,255,.85)'],
  ]
  const lineEnd = cw - maxBarPx - 4
  const labelH = 11
  const placed: number[] = []
  ctx.font = '10px "JetBrains Mono", monospace'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  lines.forEach(([price, label, color]) => {
    const y = candleSeries.priceToCoordinate(price)
    if (y == null || y < 0 || y > ch) return
    ctx.strokeStyle = color
    ctx.setLineDash([4, 3])
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(lineEnd, y)
    ctx.stroke()
    ctx.setLineDash([])
    let ly = y - 6
    if (ly < labelH / 2) ly = y + 7
    const clashes = (v: number) => placed.some((p) => Math.abs(p - v) < labelH)
    if (clashes(ly)) ly = y + 7
    if (clashes(ly) || ly > ch - labelH / 2) return
    placed.push(ly)
    // A dim backing keeps the label readable over candles and wicks.
    const tw = ctx.measureText(label).width
    ctx.fillStyle = 'rgba(10,14,22,.62)'
    ctx.fillRect(lineEnd - tw - 5, ly - labelH / 2, tw + 6, labelH)
    ctx.fillStyle = color
    ctx.fillText(label, lineEnd - 2, ly)
  })
  if (naked) paintNaked(ctx, candles, rows, lineEnd, ch)
  if (dpoc) paintDevelopingPoc(ctx, vp, lineEnd, ch)
  else delete canvas!.dataset.dpoc
  if (mode === 'auto') paintAnchor(ctx, anchorBy, ch)
  else delete canvas!.dataset.anchor
}

/**
 * Auto-anchored: a dashed vertical at the anchor bar with what it is (HH /
 * LL / VOL), so the profile's start is never a mystery as the view moves.
 */
function paintAnchor(ctx: CanvasRenderingContext2D, by: VpAnchorBy, ch: number): void {
  if (!memoW.length) return
  const x = chart.timeScale().timeToCoordinate(Math.floor(memoW[0].t / 1000))
  canvas!.dataset.anchor = String(memoW[0].t)
  if (x == null) return
  const color = 'rgba(255,193,7,.75)'
  ctx.strokeStyle = color
  ctx.setLineDash([3, 3])
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(Math.round(x) + 0.5, 0)
  ctx.lineTo(Math.round(x) + 0.5, ch)
  ctx.stroke()
  ctx.setLineDash([])
  const label = by === 'high' ? '⚓ HH' : by === 'low' ? '⚓ LL' : '⚓ VOL'
  ctx.font = '10px "JetBrains Mono", monospace'
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  const tw = ctx.measureText(label).width
  ctx.fillStyle = 'rgba(10,14,22,.62)'
  ctx.fillRect(x + 3, 24, tw + 6, 13)
  ctx.fillStyle = color
  ctx.fillText(label, x + 6, 25)
}

const DPOC_COLOR = 'rgba(255,82,130,.9)'

/**
 * Developing POC: a stepped line through the profiled bars, each step at the
 * POC the profile had after that bar (volumeProfile.developingPoc), from the
 * first profiled bar to the last, then on to the POC labels.
 */
function paintDevelopingPoc(ctx: CanvasRenderingContext2D, vp: VolumeProfile, lineEnd: number, ch: number): void {
  if (!memoW.length) return
  memoDev ??= developingPoc(memoW, vp)
  const dev = memoDev
  // The last value, readable from the page: it must equal the POC.
  canvas!.dataset.dpoc = String(+rowMid(vp, dev[dev.length - 1]).toPrecision(10))
  const ts = chart.timeScale()
  ctx.strokeStyle = DPOC_COLOR
  ctx.lineWidth = 1.5
  ctx.setLineDash([])
  ctx.beginPath()
  let started = false
  let prevY = 0
  for (let k = 0; k < memoW.length; k++) {
    const x = ts.timeToCoordinate(Math.floor(memoW[k].t / 1000))
    const y = candleSeries.priceToCoordinate(rowMid(vp, dev[k]))
    if (x == null || y == null) continue
    if (!started) {
      ctx.moveTo(x, y)
      started = true
    } else {
      // Hold the previous level up to this bar, then step.
      ctx.lineTo(x, prevY)
      if (y !== prevY) ctx.lineTo(x, y)
    }
    prevY = y
  }
  if (!started) return
  // Carry the last level a little past the last bar (not into the profile bars).
  const lastX = ts.timeToCoordinate(Math.floor(memoW[memoW.length - 1].t / 1000))
  if (lastX != null) ctx.lineTo(Math.min(lineEnd, lastX + 6), prevY)
  ctx.stroke()
  if (prevY >= 0 && prevY <= ch && lastX != null) {
    ctx.font = '10px "JetBrains Mono", monospace'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const lx = Math.min(lastX + 8, lineEnd - 34)
    ctx.fillStyle = 'rgba(10,14,22,.62)'
    ctx.fillRect(lx - 2, prevY + 2, 34, 11)
    ctx.fillStyle = DPOC_COLOR
    ctx.fillText('dPOC', lx, prevY + 7.5)
  }
}

// Naked POCs: prior UTC-day sessions' POCs no later bar has traded through,
// extended right from their session's end. Recomputed only when the bars or
// the forming bar's range change (a touch retires one).
let nakedKey = ''
let nakedMemo: SessionPoc[] = []
function nakedFor(candles: CandleFlat[], rows: number): SessionPoc[] {
  const n = candles.length
  const lastC = candles[n - 1]
  const key = n ? [n, candles[0].t, lastC.t, lastC.h, lastC.l, rows].join('|') : ''
  if (key !== nakedKey) {
    nakedKey = key
    nakedMemo = n ? nakedPocs(candles, sessionPocs(candles, rows)) : []
  }
  return nakedMemo
}

function paintNaked(ctx: CanvasRenderingContext2D, candles: CandleFlat[], rows: number, lineEnd: number, ch: number): void {
  const list = nakedFor(candles, rows)
  if (!list.length) return
  const ts = chart.timeScale()
  const color = 'rgba(255,152,0,.85)'
  ctx.font = '10px "JetBrains Mono", monospace'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  for (const p of list) {
    const y = candleSeries.priceToCoordinate(p.price)
    if (y == null || y < 0 || y > ch) continue
    // The session ends where the next day's first bar starts.
    const next = candles.find((c) => c.t >= p.t1)
    const x = next ? ts.timeToCoordinate(Math.floor(next.t / 1000)) : null
    const x0 = x == null ? 0 : Math.max(0, x)
    if (x0 >= lineEnd) continue
    ctx.strokeStyle = color
    ctx.setLineDash([2, 3])
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x0, y)
    ctx.lineTo(lineEnd, y)
    ctx.stroke()
    ctx.setLineDash([])
    const label = 'nPOC ' + fmtChartDate(p.t0, { month: 'short', day: 'numeric' })
    const tw = ctx.measureText(label).width
    const lx = Math.min(x0 + 4, lineEnd - tw - 8)
    ctx.fillStyle = 'rgba(10,14,22,.62)'
    ctx.fillRect(lx - 2, y - 12, tw + 4, 11)
    ctx.fillStyle = color
    ctx.fillText(label, lx, y - 6.5)
  }
}

export function clearVolumeProfile(): void {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
}
