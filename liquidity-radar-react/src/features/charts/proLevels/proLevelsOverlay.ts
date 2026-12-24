// Pro Desk levels on the price chart (Panes & overlays → "Liquidation levels"
// and "Options levels"): one series primitive on the price series, like the
// liquidation diamonds (../liqOverlay), that draws
//
// - Liquidation levels (ESTIMATE): the biggest liquidation clusters from the
//   Pro Desk map as horizontal bands — longs below price in red, shorts above
//   in green, thicker and more opaque the bigger the cluster — tagged at the
//   right with "$size · leverage mix". The top cluster per side also gets a
//   price-scale label.
// - Options levels (Deribit, BTC/ETH): dashed lines at max pain (amber), the
//   top 3 call-OI (red, resistance) and put-OI (green, support) strikes and
//   the GEX flip (violet), tagged at the left and labelled on the price scale.
//
// Why a primitive and not a catalogue indicator: indicators/registry.ts is
// synchronous maths over the chart's candles (computed in a worker too);
// these levels come from other venues' data on their own 5-minute clock, so
// they are a layer, like the whale bubbles and forced liquidations.
import { state } from '../../../services/store'
import { pfmt } from '../../../utils/format'
import { chartPalette, narrowPlot } from '../chartPalette'
import { getPriceSeries, onPriceSeriesChange } from '../chartRender'
import { withAlpha } from '../series/lineFamily'
import { currentLiqClusters, currentOptLevels, onProLevelsData, syncProLevels } from './proLevelsData'
import { liqClusterLabel, optLevelColorKind, thinLabels, type LiqCluster, type OptLevel, type OptLevelKind } from './proLevelsMath'
import { getShowLiqLevels, getShowOptLevels, onProLevelsSettingsChange } from './proLevelsSettings'

type Any = any

const FONT = '600 10px "JetBrains Mono", monospace'
const LABEL_GAP = 13
/** Colours with no theme twin: amber for max pain, violet for the GEX flip (read on light and dark). */
const MAXPAIN = '#F59E0B'
const FLIP = '#A855F7'

let series: Any = null
let requestUpdate: (() => void) | null = null
let lastSym = ''
let lastH = 0

type Placed = { y: number; color: string; text: string; price: number; axis: boolean }
let placed: Placed[] = []

function optColor(kind: OptLevelKind, pal: { up: string; dn: string }): string {
  return kind === 'maxpain' ? MAXPAIN : kind === 'flip' ? FLIP : kind === 'call' ? pal.dn : pal.up
}

/** Everything to draw this frame, in pixels. Also notices a symbol change. */
function layout(H: number): { liq: Array<LiqCluster & { y1: number; y2: number; color: string }>; opt: Array<OptLevel & { y: number; color: string; expiry: string }> } {
  if (state.symbol !== lastSym) {
    lastSym = state.symbol
    // Never fetch from inside a paint.
    setTimeout(syncProLevels, 0)
  }
  const pal = chartPalette()
  const liq: Array<LiqCluster & { y1: number; y2: number; color: string }> = []
  for (const c of currentLiqClusters()) {
    const y1 = series.priceToCoordinate(c.hi)
    const y2 = series.priceToCoordinate(c.lo)
    if (y1 == null || y2 == null || y2 < -2 || y1 > H + 2) continue
    liq.push({ ...c, y1, y2, color: c.side === 'long' ? pal.dn : pal.up })
  }
  const opt: Array<OptLevel & { y: number; color: string; expiry: string }> = []
  const levels = currentOptLevels()
  if (levels)
    for (const l of levels.levels) {
      const y = series.priceToCoordinate(l.price)
      if (y == null || y < -2 || y > H + 2) continue
      opt.push({ ...l, y, color: optColor(optLevelColorKind(l), pal), expiry: levels.expiry })
    }
  return { liq, opt }
}

function tag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, alignRight: boolean): void {
  ctx.font = FONT
  const tw = ctx.measureText(text).width
  const w = tw + 10
  const left = alignRight ? x - w : x
  ctx.fillStyle = withAlpha(color, 0.85)
  ctx.beginPath()
  ctx.roundRect(left, y - 7, w, 14, 3)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, left + 5, y + 0.5)
}

function drawBands(target: Any): void {
  if (!series) return
  target.useMediaCoordinateSpace((scope: Any) => {
    const { context: ctx, mediaSize } = scope
    const W: number = mediaSize.width
    const H: number = mediaSize.height
    lastH = H
    const { liq, opt } = layout(H)
    ctx.save()
    for (const c of liq) {
      // The band is the bucket's price span, never thinner than the size line.
      const thick = 1 + 5 * c.share
      const top = Math.min(c.y1, c.y2)
      const h = Math.max(Math.abs(c.y2 - c.y1), thick)
      ctx.fillStyle = withAlpha(c.color, 0.12 + 0.3 * c.share)
      ctx.fillRect(0, top, W, h)
      ctx.strokeStyle = withAlpha(c.color, 0.45 + 0.45 * c.share)
      ctx.lineWidth = Math.max(1, thick * 0.5)
      ctx.beginPath()
      ctx.moveTo(0, (c.y1 + c.y2) / 2)
      ctx.lineTo(W, (c.y1 + c.y2) / 2)
      ctx.stroke()
    }
    ctx.setLineDash([6, 4])
    ctx.lineWidth = 1
    for (const l of opt) {
      ctx.strokeStyle = withAlpha(l.color, l.kinds.includes('maxpain') || l.kinds.includes('flip') ? 0.9 : 0.6)
      ctx.beginPath()
      ctx.moveTo(0, l.y)
      ctx.lineTo(W, l.y)
      ctx.stroke()
    }
    ctx.restore()
  })
}

function drawLabels(target: Any): void {
  placed = []
  if (!series) return
  target.useMediaCoordinateSpace((scope: Any) => {
    const { context: ctx, mediaSize } = scope
    const W: number = mediaSize.width
    const H: number = mediaSize.height
    const { liq, opt } = layout(H)
    ctx.save()
    // Liquidation tags on the right, biggest kept when two would overlap.
    const liqY = liq.map((c) => (c.y1 + c.y2) / 2)
    const keep = new Set(thinLabels(liqY, LABEL_GAP))
    // A phone-width pane cannot hold a right tag with two tiers next to a left tag.
    const tiers = narrowPlot() ? 1 : 2
    // Clusters come biggest-first per side: only the first visible one per
    // side gets a price-scale label, so the axis stays readable.
    const axisDone = new Set<string>()
    liq.forEach((c, i) => {
      const y = liqY[i]
      if (y < 7 || y > H - 7) return
      const axis = !axisDone.has(c.side)
      axisDone.add(c.side)
      placed.push({ y, color: c.color, text: pfmt(c.price), price: c.price, axis })
      if (keep.has(i)) tag(ctx, W - 6, y, (c.side === 'long' ? 'Longs ' : 'Shorts ') + liqClusterLabel(c, tiers), c.color, true)
    })
    // Options tags on the left.
    const optKeep = new Set(thinLabels(opt.map((l) => l.y), LABEL_GAP))
    opt.forEach((l, i) => {
      if (l.y < 7 || l.y > H - 7) return
      placed.push({ y: l.y, color: l.color, text: pfmt(l.price), price: l.price, axis: true })
      if (optKeep.has(i)) tag(ctx, 8, l.y, l.label + (l.kinds.includes('maxpain') ? ' ' + l.expiry : ''), l.color, false)
    })
    ctx.restore()
  })
}

/** A price-scale label for one level (lightweight-charts ISeriesPrimitiveAxisView). */
const axisView = (p: Placed) => ({
  coordinate: () => p.y,
  text: () => p.text,
  textColor: () => '#fff',
  backColor: () => p.color,
  visible: () => p.y >= 0 && p.y <= lastH,
  tickVisible: () => true,
})

const bandsView = { zOrder: () => 'bottom' as const, renderer: () => ({ draw: drawBands }) }
const labelsView = { zOrder: () => 'top' as const, renderer: () => ({ draw: drawLabels }) }
const on = (): boolean => getShowLiqLevels() || getShowOptLevels()
const primitive = {
  attached(p: Any) {
    requestUpdate = p.requestUpdate
  },
  detached() {
    requestUpdate = null
  },
  updateAllViews() {},
  paneViews: () => (on() ? [bandsView, labelsView] : []),
  // Built from the last paint: the library asks for axis views right after the panes.
  priceAxisViews: () => (on() ? placed.filter((p) => p.axis).map(axisView) : []),
}

/** Move onto the (re)built price series; a style change makes a new one. */
function attach(): void {
  const s = getPriceSeries()
  if (s === series) return
  try {
    series?.detachPrimitive(primitive)
  } catch {
    /* the old series went with the style change */
  }
  series = s
  try {
    s?.attachPrimitive(primitive)
  } catch {
    series = null
  }
}

let frame = 0
/** Repaint on the next frame (data arrived, a setting flipped). */
export function renderProLevels(): void {
  attach()
  if (frame || typeof requestAnimationFrame !== 'function') return
  frame = requestAnimationFrame(() => {
    frame = 0
    requestUpdate?.()
  })
}

if (typeof document !== 'undefined') {
  onPriceSeriesChange(renderProLevels)
  onProLevelsData(renderProLevels)
  onProLevelsSettingsChange(renderProLevels)
  attach()
}
