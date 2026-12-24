// "My journal trades" on the price chart (Panes & overlays): the Pro Desk
// Trader Tools journal's trades on the charted market as a series primitive,
// like the Pro levels (../proLevels/proLevelsOverlay) — entry and exit
// markers joined by a line coloured by outcome (green won, red lost, grey
// break-even), the exit tagged with R and PnL; an open trade shows its entry
// with a dashed line to the right edge. The journal is this browser's own
// data (localStorage), nothing is fetched.
//
// This module is loaded on demand by the toolbar (OverlayTogglePicker) only
// when the switch is on, so it stays out of the first-load bundle.
import { state } from '../../../services/store'
import { chartPalette } from '../chartPalette'
import { getPriceSeries, onPriceSeriesChange } from '../chartRender'
import { withAlpha } from '../series/lineFamily'
import { displayCandles } from '../series/rangeView'
import { JOURNAL_KEY, loadTrades, onJournalChange, type Trade } from '../../pro/tools/journal'
import { barIndexAt, journalMarks, withinBar, type JournalMark } from './journalTradesMath'
import { getShowJournalTrades, onJournalTradesSettingsChange } from './journalTradesSettings'

type Any = any

const FONT = '600 10px "JetBrains Mono", monospace'
const FLAT = '#8fa0b5'
const R = 4.5

let chart: Any = null
let series: Any = null
let requestUpdate: (() => void) | null = null

// Trades re-read from storage only when the journal says it changed.
let trades: Trade[] | null = null
let marksSym = ''
let marks: JournalMark[] = []
function currentMarks(): JournalMark[] {
  if (!trades) {
    trades = loadTrades()
    marksSym = ''
  }
  if (marksSym !== state.symbol) {
    marksSym = state.symbol
    marks = journalMarks(trades, state.symbol)
  }
  return marks
}
function invalidate(): void {
  trades = null
  renderJournalTrades()
}

/** Journal trades on the charted market right now (for the toolbar panel). */
export function journalMarksOnChart(): JournalMark[] {
  return currentMarks()
}

function tag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, W: number): void {
  ctx.font = FONT
  const w = ctx.measureText(text).width + 10
  // Right of the exit unless that runs off the pane, then to its left.
  const left = x + 8 + w > W ? x - 8 - w : x + 8
  ctx.fillStyle = withAlpha(color, 0.9)
  ctx.beginPath()
  ctx.roundRect(left, y - 8, w, 16, 3)
  ctx.fill()
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, left + 5, y + 0.5)
}

function marker(ctx: CanvasRenderingContext2D, x: number, y: number, long: boolean, entry: boolean, color: string): void {
  ctx.fillStyle = color
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  if (entry) {
    // Entry: a triangle pointing the trade's way.
    const d = long ? 1 : -1
    ctx.moveTo(x, y - d * R * 1.2)
    ctx.lineTo(x + R, y + d * R * 0.8)
    ctx.lineTo(x - R, y + d * R * 0.8)
    ctx.closePath()
  } else ctx.arc(x, y, R, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

function draw(target: Any): void {
  if (!chart || !series || !getShowJournalTrades()) return
  const list = currentMarks()
  if (!list.length) return
  const candles = displayCandles()
  if (candles.length < 2) return
  const times = candles.map((c) => c.t)
  const ts = chart.timeScale()
  const x0 = ts.logicalToCoordinate(0)
  const x1 = ts.logicalToCoordinate(1)
  const spacing = x0 != null && x1 != null ? x1 - x0 : 6
  const lastSpan = times[times.length - 1] - times[times.length - 2] || 60_000
  const spanAt = (i: number) => (i + 1 < times.length ? times[i + 1] - times[i] : lastSpan)
  const pal = chartPalette()
  const xy = (t: number | null, price: number, fallbackIdx?: number): { x: number; y: number } | null => {
    const i = t == null ? (fallbackIdx ?? -1) : barIndexAt(times, t)
    if (i < 0) return null
    const bx = ts.logicalToCoordinate(i)
    const y = series.priceToCoordinate(price)
    if (bx == null || y == null) return null
    return { x: bx + withinBar(times[i], spanAt(i), t) * spacing, y }
  }

  target.useMediaCoordinateSpace((scope: Any) => {
    const { context: ctx, mediaSize } = scope
    const W: number = mediaSize.width
    const H: number = mediaSize.height
    ctx.save()
    for (const m of list) {
      const color = m.win == null ? (m.open ? pal.up : FLAT) : m.win ? pal.up : pal.dn
      const e = xy(m.entryT, m.entry)
      if (!e) continue
      if (m.open) {
        if (e.x < -R || e.x > W + R || e.y < -R || e.y > H + R) continue
        ctx.strokeStyle = withAlpha(color, 0.7)
        ctx.lineWidth = 1
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        ctx.moveTo(e.x, e.y)
        ctx.lineTo(W, e.y)
        ctx.stroke()
        ctx.setLineDash([])
        marker(ctx, e.x, e.y, m.side === 'long', true, color)
        tag(ctx, e.x, e.y, 'open ' + m.side, color, W)
        continue
      }
      // A closed trade without an exit time sits in the entry bar (no later bar is known).
      const x = xy(m.exitT, m.exit!, m.exitT == null ? barIndexAt(times, m.entryT) : undefined)
      if (!x) continue
      const minX = Math.min(e.x, x.x)
      const maxX = Math.max(e.x, x.x)
      if (maxX < -R || minX > W + R) continue
      ctx.strokeStyle = withAlpha(color, 0.85)
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(e.x, e.y)
      ctx.lineTo(x.x, x.y)
      ctx.stroke()
      marker(ctx, e.x, e.y, m.side === 'long', true, color)
      marker(ctx, x.x, x.y, m.side === 'long', false, color)
      if (x.y > -8 && x.y < H + 8) tag(ctx, x.x, x.y, m.label, color, W)
    }
    ctx.restore()
  })
}

const view = { zOrder: () => 'top' as const, renderer: () => ({ draw }) }
const primitive = {
  attached(p: Any) {
    chart = p.chart
    requestUpdate = p.requestUpdate
  },
  detached() {
    requestUpdate = null
  },
  updateAllViews() {},
  paneViews: () => (getShowJournalTrades() ? [view] : []),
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
/** Repaint on the next frame (journal edited, a setting flipped). */
export function renderJournalTrades(): void {
  attach()
  if (frame || typeof requestAnimationFrame !== 'function') return
  frame = requestAnimationFrame(() => {
    frame = 0
    requestUpdate?.()
  })
}

if (typeof document !== 'undefined') {
  onPriceSeriesChange(renderJournalTrades)
  onJournalTradesSettingsChange(renderJournalTrades)
  onJournalChange(invalidate)
  // Another tab's edits to the journal.
  window.addEventListener('storage', (e) => {
    if (e.key === JOURNAL_KEY || e.key === null) invalidate()
  })
  attach()
}
