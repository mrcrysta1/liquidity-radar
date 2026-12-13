// Order-flow wiring for the main chart: feeds the real footprint book and the
// tick-chart tape from the aggTrade stream, samples the deep local order book
// (services/orderbook/localBook) for the depth heatmap, draws the large-order
// walls, and keeps both layers on the current price series.
//
// chartRender calls attachOrderflow() once; everything after that runs off
// the stream hook (services/streams onTradePrint), the book's own updates, a
// sampling timer and the overlay toggles, so the chart's own code needs no
// other change.
import { state } from '../../../services/store'
import { onTradePrint } from '../../../services/streams'
import { bookStatus, getBookView } from '../../../services/orderbook/localBook'
import { subscribeChartStyle } from '../chartStyle'
import { getShowDepthHeatmap, onOverlayTogglesChange } from '../overlayToggles'
import { displayCandles } from '../series/rangeView'
import { addFootprintTrade } from './footprintBook'
import { liveFootprint } from './footprintSource'
import { recordTick } from './tickSource'
import { bucketBook, clearDepthHistory, createDepthHistory, pickStep, pushDepthCol } from './depthHistory'
import { createDepthHeatmap } from './depthHeatmap'
import { createWallLayer } from './wallLayer'
import { initBookSignals, onBookSignals } from '../../orderbook/bookSignals'
import { getShowWalls, onWallSettingsChange } from '../../orderbook/wallSettings'
import { poll } from '../../../services/pollScheduler'

type Any = any

/** Book sampling interval; WINDOW samples at this rate is one hour. */
const SAMPLE_MS = 1000
const WINDOW = 3600
/** A fallback book that has not changed for this long is a stalled stream, not a quiet market. */
const STALE_MS = 10_000

const history = createDepthHistory(WINDOW)
let histKey = ''
let histSince = 0
let lastOb: unknown = null
let lastObAt = 0

let attached = false
let getSeries: () => Any = () => null
let onSeries: Any = null
let heat: ReturnType<typeof createDepthHeatmap> | null = null
let walls: ReturnType<typeof createWallLayer> | null = null

/** Move the layers onto the chart's current price series (it is rebuilt per style). */
function ensureOnSeries(): void {
  const s = getSeries()
  if (s === onSeries) return
  for (const p of [heat?.primitive, walls?.primitive]) {
    if (!p) continue
    try {
      onSeries?.detachPrimitive(p)
    } catch {
      /* the old series is already gone with the style change */
    }
  }
  onSeries = s
  try {
    if (heat) s?.attachPrimitive(heat.primitive)
    if (walls) s?.attachPrimitive(walls.primitive)
  } catch {
    onSeries = null
  }
}

interface Lv {
  price: number
  qty: number
}

/**
 * Where the local book is not running (its snapshot failed, or the market
 * has none), the 15-level stream book plus the 500-level REST book stand in.
 */
function fallbackBook(): { bids: Lv[]; asks: Lv[] } | null {
  const ob = state.ob
  if (!ob || !ob.bids?.length || !ob.asks?.length) return null
  const now = Date.now()
  if (ob !== lastOb) {
    lastOb = ob
    lastObAt = now
  } else if (now - lastObAt > STALE_MS) return null
  const bids: Lv[] = ob.bids.map((l) => ({ price: +l[0], qty: +l[1] }))
  const asks: Lv[] = ob.asks.map((l) => ({ price: +l[0], qty: +l[1] }))
  const mid = (bids[0].price + asks[0].price) / 2
  const d = state.deepOb
  // The REST book is refreshed on its own schedule and cleared on a coin
  // switch; one far from the live touch belongs to something else.
  if (d && d.bids?.length && d.asks?.length && Math.abs(d.bids[0].price / mid - 1) < 0.05) {
    const lo = bids[bids.length - 1].price
    const hi = asks[asks.length - 1].price
    for (const l of d.bids) if (l.price < lo) bids.push({ price: l.price, qty: l.size })
    for (const l of d.asks) if (l.price > hi) asks.push({ price: l.price, qty: l.size })
  }
  return { bids, asks }
}

function sampleBook(): void {
  ensureOnSeries()
  const st = bookStatus()
  const live = st.sym === state.symbol
  const key = state.symbol + '|' + (live ? st.market : '')
  if (key !== histKey) {
    clearDepthHistory(history)
    histKey = key
    histSince = 0
    lastOb = null
  }
  const v = live ? getBookView(3000) : null
  const book = v ?? fallbackBook()
  if (!book || !book.bids.length || !book.asks.length) return
  const now = Date.now()
  if (!history.step) history.step = pickStep((book.bids[0].price + book.asks[0].price) / 2)
  const col = bucketBook(now, book.bids, book.asks, history.step)
  if (!col) return
  if (!histSince) histSince = now
  pushDepthCol(history, col)
  // Sampled while hidden too, so switching it on shows history at once; but
  // the chart is only asked to repaint when the layer is on screen.
  if (getShowDepthHeatmap()) heat?.repaint()
}

export function attachOrderflow(chart: Any, series: () => Any): void {
  getSeries = series
  if (attached) {
    ensureOnSeries()
    return
  }
  attached = true
  onTradePrint((sym, price, info) => {
    if (!info) return
    addFootprintTrade(liveFootprint, {
      key: sym + '|' + info.tf,
      bar: info.bar,
      end: info.barEnd,
      price,
      qty: info.qty,
      buyerMaker: info.buyerMaker,
      time: info.time,
    })
    recordTick(sym, price, info.qty, info.time)
  })
  heat = createDepthHeatmap({
    chart,
    history,
    bars: displayCandles,
    maxGapMs: SAMPLE_MS * 3,
    since: () => histSince,
  })
  // Large-order walls on the same series, fed by the shared book signals.
  initBookSignals()
  walls = createWallLayer({ chart, bars: displayCandles })
  walls.mountTip()
  onBookSignals(() => {
    if (getShowWalls()) walls?.repaint()
  })
  onWallSettingsChange(() => {
    ensureOnSeries()
    if (!getShowWalls()) walls?.hideTip()
    walls?.repaint()
  })
  ensureOnSeries()
  // A style change swaps the price series after its listeners run: look on
  // the next tick, once the new series exists.
  subscribeChartStyle(() => setTimeout(ensureOnSeries, 0))
  onOverlayTogglesChange(() => {
    ensureOnSeries()
    heat?.repaint()
  })
  // Paused while the page is hidden (nothing is drawn then) and sampled once
  // on return; the history tolerates the gap (maxGapMs) and shows it as no-data.
  poll(sampleBook, SAMPLE_MS)
}
