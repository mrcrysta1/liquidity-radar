// Companion charts for the price-action multi-chart layouts.
//
// One cell of the grid is the *active* chart: the full main chart (#chartWrap),
// which the toolbar drives — coin, timeframe, style, indicators, drawings,
// replay. Like the Pro terminal, there is one set of controls, not one per
// chart: clicking another cell makes it the active one. The main chart then
// takes over that cell's coin, timeframe, style and indicators and moves into
// its place (CSS `order`), and the chart it was showing becomes a companion
// in the cell it left. Nothing on screen changes position; the controls just
// follow the chart you picked.
//
// This module owns the other cells: it builds them into #chartLayout, gives
// each a REST load and kline socket, and tears them down again when the
// layout shrinks. Chart plumbing mirrors multiCharts.ts; candle
// loading goes through the shared resampling loader so companions support the
// same intervals as the main chart. Live bars arrive over the shared kline hub
// (services/failover), so any number of companions share one socket.
//
// Each companion carries its own indicator set (indicators/panelStore, slot
// 'c<cell position>'), drawn by its own renderer over its own candles. The
// active cell's set lives in the main chart's store; the two swap with it.
import * as LightweightCharts from 'lightweight-charts'
import { createZonedChart } from './zonedTimeScale'
import { keepMainPane } from './chartPalette'
import { isInstrument } from '../../constants/instruments'
import { baseOf, coinMeta } from '../../utils/coins'
import { fmt, pfmt, priceDecimals } from '../../utils/format'
import { $ } from '../../utils/dom'
import {
  barBefore,
  createPriceSeries,
  legendCandles,
  legendExchange,
  legendSymbol,
  priceSeriesData,
  priceSeriesPoint,
  syncPricePrecision,
  themePriceSeries,
} from './chartRender'
import { syncBaselineBase } from './series/lineFamily'
import { derivedSize } from './series/derivedBars'
import { buildStyleBars } from './series/reversalSettings'
import {
  chartPalette,
  resetTvLastPrice,
  tvChartOptions,
  tvLastPrice,
  syncTvWatermark,
  volumeColor,
} from './chartPalette'
import { LAYOUTS, MAX_CHARTS, cells, layoutSpec, rowCount } from './layouts'
import { isDailyTf } from './timezone'
import { chartSettings, subscribeChartSettings } from './chartSettings'
import { settingsSeriesOptions } from './chartSettingsMath'
import { handOffCandles, loadCandles } from '../../services/marketData'
import { candlesTag } from '../../services/symbolScope'
import { replayNow, subscribeReplay } from './replay'
import { countAtOrBefore } from './replayMath'
import { mdCacheGet, mdCachePut, mdSym, mdTf } from '../../services/market'
import { klineHub } from '../../services/failover'
import type { CandleFlat } from '../../services/market'
import { TIMEFRAMES, bucketEnd, tfDef } from '../../services/timeframe'
import { applyTradeToBar, foldPending, keepNewerTrade } from '../../services/liveTickMath'
import type { PendingTrade } from '../../services/liveTickMath'
import type { Folder } from '../../services/timeframe'
import { storageGet, storageSet } from '../../services/storage'
import { getTimeframe, setTimeframe, subscribeTimeframe } from './timeframes'
import { getChartStyle, manualRangeFor, setChartStyle, styleDef, subscribeChartStyle } from './chartStyle'
import type { ChartStyleId } from './chartStyle'
import { mainIndicatorStore, serializeIndicators } from './indicators/store'
import { state } from '../../services/store'
import { setSymbol, subscribeSymbol } from '../actions/userActions'
import { createIndicatorRenderer } from './indicators/render'
import type { IndicatorRenderer } from './indicators/render'
import { panelIndicatorStore } from './indicators/panelStore'
import { unmountCoinPickers } from '../../components/chart/mountCoinPicker'
import { registerCrosshairSync } from './crosshairSync'
import { getLinkGroup, getSyncOptions, registerTimeSync, setMainLinkKey, subscribeLinks } from './linkGroups'
import type { TimeSyncHandle } from './linkGroups'
import { mountLinkChip, unmountLinkChips } from '../../components/chart/mountLinkChip'
import { createDrawingOverlay } from './drawings/overlay'
import type { DrawingOverlay } from './drawings/overlay'

type Any = any

/** What a cell shows; the active cell's comes from the main chart. */
interface CellCfg {
  sym: string
  tf: string
  style: ChartStyleId
}

interface Panel {
  id: number
  /** Grid position (0-based); the main chart holds `active`. */
  pos: number
  sym: string
  tf: string
  style: ChartStyleId
  el: HTMLElement | null
  chart: Any
  /** The price series, built for `style` (see chartRender createPriceSeries). */
  candleSeries: Any
  volSeries: Any
  folder: Folder | null
  /** Unsubscribe from the kline hub. */
  off: (() => void) | null
  /** Unsubscribe from the symbol's trade tape. */
  offTrade?: (() => void) | null
  /** The frame's trades not yet painted, and the last one painted. */
  tradePending?: PendingTrade | null
  tradeFrame?: number
  lastTrade?: PendingTrade | null
  ro: ResizeObserver | null
  token: number
  /** Indicator slot, 'c<pos>': the panel's cell in the layout. */
  slot: string
  /** Candles on the chart, kept for the panel's indicators. */
  candles: CandleFlat[]
  /** Bars on the chart: the candles, or range bars / renko built from them. */
  shown: CandleFlat[]
  /** Range-bar size and the closed-candle key it was sized on. */
  rangeSize: number
  rangeKey: string
  ind: IndicatorRenderer | null
  indOff: (() => void) | null
  indTimer: ReturnType<typeof setTimeout> | null
  indAt: number
  /** The crosshair is on a bar: its OHLC owns the legend, not live ticks. */
  hover: boolean
  /** Leave the crosshair-sync hub. */
  syncOff: (() => void) | null
  /** Its place in its link group's time-range sync. */
  timeLink: TimeSyncHandle | null
  /** The main chart's drawings for this coin, read-only (./drawings/overlay). */
  drawOv: DrawingOverlay | null

  /** The bar-replay cut it was last drawn at ('' = live). */
  cut: string
  /** Failed loads in a row (backoff for the retry), and its pending timer. */
  fails: number
  retry: ReturnType<typeof setTimeout> | null
  /** When a live-bar gap last forced a reload (throttle). */
  gapAt: number
}

/** Live ticks redraw a panel's indicators at most this often. */
const IND_THROTTLE_MS = 1000

const STORE_KEY = 'lr-chartLayout'
const FALLBACK_SYMS = [
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'SUIUSDT',
  'TRXUSDT',
  'DOTUSDT',
  'LTCUSDT',
  'BCHUSDT',
  'NEARUSDT',
  'APTUSDT',
]

let layout = storedLayout()
/** Grid position of the main (active) chart. */
let active = 0
/** Last known setup of every position, so a cell comes back as it was. */
let saved: Array<CellCfg | null> = []
const panels: Panel[] = []
let idCounter = 0
let tokenCounter = 0

function storedLayout(): number {
  const s = storageGet<Any>(STORE_KEY, null)
  const n = s && typeof s === 'object' ? Number(s.n) : 1
  return LAYOUTS.some((l) => l.n === n) ? n : 1
}

function cleanCfg(p: Any): CellCfg | null {
  if (!p || typeof p.sym !== 'string' || !p.sym) return null
  return { sym: String(p.sym), tf: mdTf(p.tf), style: styleDef(p.style).id }
}

;(function restorePanels() {
  const s = storageGet<Any>(STORE_KEY, null)
  if (!s || typeof s !== 'object') return
  if (Array.isArray(s.cells)) {
    // { n, active, cells: [by grid position] }
    saved = s.cells.slice(0, MAX_CHARTS).map(cleanCfg)
    const a = Number(s.active)
    active = Number.isInteger(a) && a >= 0 && a < layout ? a : 0
  } else if (Array.isArray(s.panels)) {
    // Older shape: { n, panels: [cells 2..n] }, main chart always first.
    saved = [null as CellCfg | null].concat(s.panels.slice(0, MAX_CHARTS - 1).map(cleanCfg))
  }
})()

/** The active cell's setup, read live from the main chart. */
function mainCfg(): CellCfg {
  return { sym: String(state.symbol || ''), tf: getTimeframe(), style: getChartStyle() }
}

/**
 * What linked cells follow: the main chart, or — while restoreLayout builds
 * the grid before handing the main chart its new coin — the incoming setup,
 * so linked cells load the new coin once instead of the old one first.
 */
let restoring: CellCfg | null = null
const leadCfg = (): CellCfg => restoring || mainCfg()

const panelAt = (pos: number) => panels.find((p) => p.pos === pos)

let persistTimer: ReturnType<typeof setTimeout> | null = null
function persistSoon(): void {
  if (persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    persist()
  }, 0)
}

function persist(): void {
  panels.forEach((p) => {
    saved[p.pos] = { sym: p.sym, tf: p.tf, style: p.style }
  })
  saved[active] = mainCfg()
  storageSet(STORE_KEY, { n: layout, active, cells: saved })
}

export function getLayout(): number {
  return layout
}

/** Grid position of the chart the toolbar is driving. */
export function getActiveCell(): number {
  return active
}

type Listener = () => void
const listeners: Listener[] = []
export function subscribeLayout(fn: Listener): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}
function emit(): void {
  listeners.slice().forEach((fn) => fn())
}

export function setLayout(n: number): void {
  const spec = layoutSpec(n)
  if (spec.n === layout) return
  layout = spec.n
  applyLayout()
  persist()
  emit()
}

let booted = false

/** Re-apply the current layout — also the entry point used on boot. */
export function applyLayout(): void {
  if (!booted) {
    booted = true
    // The app boots on its default coin; when the active chart is another
    // cell, that cell's coin is what the main chart was showing. This runs
    // before the engine's first load and stream connect, which then simply
    // use it — no second round of requests.
    const want = active > 0 && active < layout ? saved[active]?.sym : ''
    if (want && want !== state.symbol) {
      state.symbol = want
      const sel = $('symSelect') as HTMLSelectElement | null
      if (sel) {
        if (!sel.querySelector('option[value="' + want + '"]')) {
          const opt = document.createElement('option')
          opt.value = want
          opt.textContent = baseOf(want) + '/USDT'
          sel.appendChild(opt)
        }
        sel.value = want
      }
    }
    // Keep the stored active cell current as the toolbar changes it, so a
    // reload (or another device) comes back to the same charts.
    subscribeTimeframe(persistSoon)
    subscribeChartStyle(persistSoon)
    subscribeSymbol(persistSoon)
    // Linked cells follow the main chart's coin and interval (./linkGroups).
    subscribeTimeframe(alignLinks)
    subscribeSymbol(alignLinks)
    subscribeLinks(alignLinks)
    // Bar replay plays every cell to the same moment as the main chart.
    subscribeReplay(syncReplayCells)
  }
  applyGrid()
  // Panel headers changed: the indicator buttons re-mount into them.
  emit()
}

function applyGrid(): void {
  const grid = $('chartLayout')
  const wrap = $('chartWrap')
  if (!grid || !wrap) return
  const spec = layoutSpec(layout)
  // The active chart is in a cell the new layout drops: hand the controls
  // back to the first cell before it goes.
  if (active >= spec.n) {
    if (panelAt(0)) activateCell(0)
    else active = 0
  }
  const rows = rowCount(spec)

  grid.style.gridTemplateColumns = 'repeat(' + spec.cols + ', minmax(0, 1fr))'
  grid.style.gridTemplateRows = 'repeat(' + rows + ', minmax(0, 1fr))'
  grid.style.height = ''
  grid.style.minHeight = ''
  syncStageHeight()
  grid.classList.toggle('multi', spec.n > 1)
  // A new layout shows all of its charts.
  maxed = false
  grid.classList.remove('maxed')

  for (let i = panels.length - 1; i >= 0; i--) if (panels[i].pos >= spec.n) destroyPanel(i)
  for (let pos = 0; pos < spec.n; pos++) if (pos !== active && !panelAt(pos)) addPanel(pos)
  placeCells()
  alignLinks()
  requestAnimationFrame(resizeAll)
}

/** Put every cell, the main chart included, at its grid position. */
function placeCells(): void {
  const wrap = $('chartWrap')
  if (!wrap) return
  const spec = layoutSpec(layout)
  const geom = cells(spec)
  wrap.style.order = String(active)
  wrap.style.gridColumn = 'span ' + (geom[active]?.span || 1)
  wrap.classList.toggle('is-active', spec.n > 1)
  // The main chart takes the link group of the cell it sits in.
  setMainLinkKey('c' + active)
  let chip = wrap.querySelector<HTMLElement>(':scope > .rc-link-main')
  if (!chip) {
    chip = document.createElement('div')
    chip.className = 'rc-link-main'
    wrap.appendChild(chip)
  }
  chip.hidden = spec.n < 2
  mountLinkChip(chip, 'c' + active)
  let maxBtn = wrap.querySelector<HTMLButtonElement>(':scope > .rc-max')
  if (!maxBtn) {
    maxBtn = document.createElement('button')
    maxBtn.type = 'button'
    maxBtn.className = 'rc-max'
    maxBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      toggleMaximize()
    })
    wrap.appendChild(maxBtn)
  }
  maxBtn.hidden = spec.n < 2
  syncMaxBtn()
  panels.forEach((p) => {
    if (!p.el) return
    p.el.style.order = String(p.pos)
    p.el.style.gridColumn = 'span ' + (geom[p.pos]?.span || 1)
  })
}

/**
 * Make the chart at grid position `pos` the active one — the one the toolbar
 * drives. The main chart takes over that cell's coin, timeframe, style and
 * indicators and moves into its place; what the main chart was showing
 * becomes a companion in the cell it leaves. Drawings follow the coin
 * already, so they come along on their own.
 */
export function activateCell(pos: number): void {
  const p = panelAt(pos)
  if (!p || pos === active) return
  const from = active
  const incoming: CellCfg = { sym: p.sym, tf: p.tf, style: p.style }
  const mainSet = serializeIndicators(mainIndicatorStore.getIndicators())
  const cellSet = serializeIndicators(panelIndicatorStore(p.slot).getIndicators())
  // Swap bars in memory, as TradingView does: the main chart draws this cell's
  // bars at once and the cell it leaves gets the main chart's, instead of both
  // sitting on "Loading…" for a fresh fetch. Each still refreshes behind.
  handOffCandles(p.sym, p.tf, p.candles, p.folder)
  const mainBars = state.candles.slice()
  const mainTag = state.candlesKey

  destroyPanel(panels.indexOf(p))
  panelIndicatorStore('c' + pos).replace([])
  panelIndicatorStore('c' + from).replace(mainSet)
  saved[from] = mainCfg()
  active = pos
  // A layout shrinking past the active cell lands here: the cell it leaves
  // is about to be dropped, so don't build a chart only to destroy it.
  if (from < layout) addPanel(from, (q) => (mainTag === candlesTag(q.sym, mdTf(q.tf)) ? mainBars : []))
  placeCells()

  mainIndicatorStore.replace(cellSet)
  // Linked cells follow the incoming pair, not the half-changed main chart.
  restoring = incoming
  try {
    if (incoming.style !== getChartStyle()) setChartStyle(incoming.style)
    // Coin and timeframe both changing: one load of the new pair, not a load
    // of the old coin at the new timeframe first (fast clicking queued those
    // behind each other and kept the old candles on screen).
    const symChange = !!incoming.sym && incoming.sym !== state.symbol
    if (incoming.tf !== getTimeframe()) setTimeframe(incoming.tf, { reload: !symChange })
    if (symChange) void setSymbol(incoming.sym, { keepTab: true })
  } finally {
    restoring = null
  }
  persist()
  emit()
}

// ---- Maximize (TradingView's Alt+Enter) ------------------------------
// The active chart fills the whole grid; the other cells stay alive (sockets,
// drawings, indicators) behind it and come back as they were.
let maxed = false
export function isMaximized(): boolean {
  return maxed
}
function syncMaxBtn(): void {
  const b = $('chartWrap')?.querySelector<HTMLButtonElement>(':scope > .rc-max')
  if (!b) return
  b.textContent = maxed ? '⤡' : '⤢'
  b.title = (maxed ? 'Restore layout' : 'Maximize chart') + ' (Alt+Enter)'
  b.setAttribute('aria-pressed', String(maxed))
}
export function toggleMaximize(on = !maxed): void {
  const grid = $('chartLayout')
  if (!grid) return
  const next = on && layoutSpec(layout).n > 1
  if (next === maxed) return
  maxed = next
  grid.classList.toggle('maxed', maxed)
  syncMaxBtn()
  requestAnimationFrame(resizeAll)
}

/** A layout as data: what every cell shows and which one is active. */
export interface LayoutState {
  n: number
  active: number
  /** By grid position (the active cell's read live from the main chart). */
  cells: Array<CellCfg | null>
}

/** The layout on screen, for saving it under a name (see ./savedLayouts). */
export function captureLayout(): LayoutState {
  const cellsNow = saved.slice(0, MAX_CHARTS).map((c) => (c ? { ...c } : null))
  panels.forEach((p) => {
    cellsNow[p.pos] = { sym: p.sym, tf: p.tf, style: p.style }
  })
  cellsNow[active] = mainCfg()
  for (let i = 0; i < cellsNow.length; i++) if (cellsNow[i] === undefined) cellsNow[i] = null
  return { n: layout, active, cells: cellsNow }
}

/**
 * Put a whole layout on screen: cell count, every companion's coin, timeframe
 * and style, and the active cell — whose setup goes to the main chart through
 * the toolbar's own setters. `cellSets` are the indicator sets by slot
 * ('c<pos>'; the active cell's goes to the main chart).
 */
export function restoreLayout(
  next: LayoutState,
  sets?: { main: unknown[]; cells: Record<string, unknown[]> },
): void {
  const spec = layoutSpec(next.n)
  const a = Number.isInteger(next.active) && next.active >= 0 && next.active < spec.n ? next.active : 0
  const cellsNext = next.cells.slice(0, MAX_CHARTS).map((c) => cleanCfg(c))
  // Every companion is rebuilt from the new setup.
  for (let i = panels.length - 1; i >= 0; i--) destroyPanel(i)
  if (sets) {
    for (let pos = 0; pos < MAX_CHARTS; pos++) {
      const slot = 'c' + pos
      const want = pos === a ? [] : sets.cells[slot] || []
      const store = panelIndicatorStore(slot)
      if (want.length || store.indicatorCount()) store.replace(want)
    }
    mainIndicatorStore.replace(sets.main)
  }
  // The active cell's own setup lives in the main chart, not in `saved`.
  const incoming = cellsNext[a] || mainCfg()
  saved = cellsNext
  layout = spec.n
  active = a
  // Until the main chart holds the incoming pair (the timeframe changes before
  // the coin), linked cells follow the incoming setup, not the half-changed one.
  restoring = incoming
  try {
    applyGrid()
    if (incoming.style !== getChartStyle()) setChartStyle(incoming.style)
    // One load of the new pair, as in activateCell.
    const symChange = !!incoming.sym && incoming.sym !== state.symbol
    if (incoming.tf !== getTimeframe()) setTimeframe(incoming.tf, { reload: !symChange })
    if (symChange) void setSymbol(incoming.sym, { keepTab: true })
  } finally {
    restoring = null
  }
  persist()
  emit()
}

/**
 * What the main chart shares with a cell in its link group: its coin and/or
 * interval, per the layout's sync options. Companions have no controls of
 * their own, so the main chart is what moves a group; a group without it
 * lines up behind its first cell.
 */
function linkedSeed(pos: number, seed: CellCfg): CellCfg {
  const o = getSyncOptions('layout')
  const g = getLinkGroup('c' + pos)
  if (!g || pos === active || g !== getLinkGroup('c' + active)) return seed
  const main = leadCfg()
  return {
    ...seed,
    sym: o.symbol && main.sym ? main.sym : seed.sym,
    tf: o.interval ? main.tf : seed.tf,
  }
}

/** Point every linked cell at its group's coin and interval. */
function alignLinks(): void {
  const o = getSyncOptions('layout')
  if (!o.symbol && !o.interval) return
  const lead = new Map<string, CellCfg>()
  const mg = getLinkGroup('c' + active)
  if (mg) lead.set(mg, leadCfg())
  let moved = false
  panels
    .slice()
    .sort((a, b) => a.pos - b.pos)
    .forEach((p) => {
      const g = getLinkGroup(p.slot)
      if (!g) return
      const l = lead.get(g)
      if (!l) {
        lead.set(g, { sym: p.sym, tf: p.tf, style: p.style })
        return
      }
      const sym = o.symbol && l.sym ? l.sym : p.sym
      const tf = o.interval ? l.tf : p.tf
      if (sym === p.sym && tf === p.tf) return
      p.sym = sym
      p.tf = tf
      relink(p)
      moved = true
    })
  if (moved) persistSoon()
}

/** A cell's coin or interval changed under it: clear the old bars and load. */
function relink(p: Panel): void {
  syncTitle(p)
  if (!p.chart || !p.candleSeries) return
  // Old bars must not share the time scale with the new interval's, even
  // for a moment (see chartRender updateChartData).
  p.ind?.blank()
  p.candleSeries.setData([])
  p.volSeries?.setData([])
  p.candles = []
  p.shown = []
  p.hover = false
  p.drawOv?.redraw()
  p.chart.applyOptions({ timeScale: { secondsVisible: isRangeCell(p) } })
  reload(p)
}

function defaultFor(pos: number): CellCfg {
  const s = saved[pos]
  if (s) return s
  const n = FALLBACK_SYMS.length
  return { sym: FALLBACK_SYMS[(pos - 1 + n) % n], tf: getTimeframe(), style: getChartStyle() }
}

function addPanel(pos: number, seedBars?: (p: Panel) => CandleFlat[]): void {
  const grid = $('chartLayout')
  if (!grid) return
  const seed = linkedSeed(pos, defaultFor(pos))
  const p: Panel = {
    id: idCounter++,
    pos,
    sym: seed.sym,
    tf: seed.tf,
    style: seed.style,
    el: null,
    chart: null,
    candleSeries: null,
    volSeries: null,
    folder: null,
    off: null,
    ro: null,
    token: 0,
    slot: 'c' + pos,
    candles: [],
    shown: [],
    rangeSize: 0,
    rangeKey: '',
    ind: null,
    indOff: null,
    indTimer: null,
    indAt: 0,
    hover: false,
    syncOff: null,
    timeLink: null,
    drawOv: null,

    cut: '',
    fails: 0,
    retry: null,
    gapAt: 0,
  }
  // No controls of its own: the toolbar drives whichever chart is active,
  // and clicking this one (or Enter/Space on it) makes it the active chart.
  const cell = document.createElement('div')
  cell.className = 'rc-cell'
  cell.tabIndex = 0
  cell.setAttribute('role', 'button')
  cell.innerHTML =
    '<div class="rc-head">' +
    '<span class="rc-link"></span>' +
    '<span class="rc-title"></span>' +
    '<span class="rc-meta"></span>' +
    '</div>' +
    '<div class="rc-body"><div class="rc-legend">Loading…</div></div>'
  // DOM order follows grid position, so Tab moves through cells in the
  // order they are seen.
  const next = panels
    .filter((q) => q.pos > pos && q.el)
    .sort((a, b) => a.pos - b.pos)[0]
  grid.insertBefore(cell, next ? next.el : null)
  p.el = cell
  panels.push(p)
  const chip = cell.querySelector<HTMLElement>('.rc-link')
  if (chip) mountLinkChip(chip, p.slot)
  // Panning or scaling a chart ends in a click too: only a press that stays
  // put picks the chart.
  let downX = 0
  let downY = 0
  cell.addEventListener('pointerdown', (e) => {
    downX = e.clientX
    downY = e.clientY
  })
  cell.addEventListener('click', (e) => {
    if (Math.abs(e.clientX - downX) > 4 || Math.abs(e.clientY - downY) > 4) return
    activateCell(p.pos)
  })
  cell.addEventListener('keydown', (e) => {
    if (e.target !== cell || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    activateCell(p.pos)
    // The focused cell is gone (it became the main chart): keep focus there.
    const wrap = $('chartWrap')
    if (wrap) {
      wrap.tabIndex = -1
      wrap.focus({ preventScroll: true })
    }
  })
  syncTitle(p)
  if (seedBars) p.candles = seedBars(p)
  initChart(p)
}

function syncTitle(p: Panel): void {
  const name = baseOf(p.sym) + '/USDT'
  const tf = TIMEFRAMES.find((t) => t.id === p.tf)?.label || p.tf
  const el = p.el?.querySelector('.rc-title')
  if (el) el.textContent = coinMeta(p.sym).icon + ' ' + name
  const meta = p.el?.querySelector('.rc-meta')
  if (meta) meta.textContent = tf
  p.el?.setAttribute('aria-label', name + ' ' + tf + ' chart. Select to make it the active chart')
  p.el?.setAttribute('title', 'Click to make ' + name + ' ' + tf + ' the active chart')
}

function destroyPanel(i: number): void {
  const p = panels[i]
  if (!p) return
  p.token = -1
  closeWs(p)
  if (p.retry) clearTimeout(p.retry)
  p.retry = null
  if (p.indOff) p.indOff()
  p.indOff = null
  if (p.indTimer) clearTimeout(p.indTimer)
  p.indTimer = null
  // Before chart.remove(): it removes its series and drops its Pine listener.
  p.ind?.dispose()
  p.ind = null
  if (p.ro) p.ro.disconnect()
  p.syncOff?.()
  p.syncOff = null
  p.timeLink?.off()
  p.timeLink = null
  p.drawOv?.dispose()
  p.drawOv = null
  if (p.chart) {
    try {
      p.chart.remove()
    } catch (e) {
      /* already gone */
    }
  }
  if (p.el) {
    unmountCoinPickers(p.el)
    unmountLinkChips(p.el)
  }
  p.el?.remove()
  panels.splice(i, 1)
}

function closeWs(p: Panel): void {
  if (p.offTrade) {
    p.offTrade()
    p.offTrade = null
  }
  if (p.tradeFrame) cancelAnimationFrame(p.tradeFrame)
  p.tradeFrame = 0
  p.tradePending = null
  p.lastTrade = null
  if (!p.off) return
  p.off()
  p.off = null
}

/**
 * The tape between kline frames: the last bar's close and wick follow every
 * fill, painted once per frame, as the main chart does. Range cells and a
 * replay cut keep to the kline path (their bars are rebuilt from candles).
 */
function paintTrades(p: Panel, token: number): void {
  p.tradeFrame = 0
  const tr = p.tradePending
  p.tradePending = null
  if (!tr || p.token !== token || !p.candleSeries || p.cut || isRangeCell(p)) return
  const arr = p.candles
  const last = arr[arr.length - 1]
  if (!last) return
  const c = applyTradeToBar(last, tr, bucketEnd(last.t, tfDef(p.tf)))
  if (!c) return
  p.lastTrade = tr
  arr[arr.length - 1] = c
  p.shown = arr
  p.candleSeries.update(priceSeriesPoint(p.style, c, barBefore(arr, c.t), arr))
  tvLastPrice(p.candleSeries, c.c >= c.o)
  liveLegend(p)
}

function initChart(p: Panel): void {
  const body = p.el?.querySelector('.rc-body') as HTMLElement | null
  if (!body) return
  // The main chart's TradingView look (./chartPalette), a size smaller.
  const tv: Any = tvChartOptions(undefined, () => isDailyTf(p.tf))
  const chart: Any = createZonedChart(LightweightCharts, body, () => isDailyTf(p.tf), {
    // Same reason as the main chart: let the library measure its own box so it
    // never writes inline sizes that outlive the layout that caused them.
    autoSize: true,
    ...tv,
    layout: { ...tv.layout, fontSize: 11 },
    // Range bars are spaced by the second (see series/rangeBars), like the main chart.
    timeScale: {
      ...tv.timeScale,
      timeVisible: true,
      secondsVisible: isRangeCell(p),
      rightOffset: 5,
    },
    // Crosshair style and magnet follow the chart settings (tvChartOptions).
    // Capped at the instrument's own precision, as on the main chart, so the
    // decimals do not flip as a coin crosses 1.00.
    localization: {
      ...tv.localization,
      priceFormatter: (v: number) => {
        const last = p.shown[p.shown.length - 1]
        return last && isFinite(v) ? fmt(v, Math.min(priceDecimals(v), priceDecimals(last.c))) : pfmt(v)
      },
    },
  } as Any)
  keepMainPane(chart)
  p.chart = chart
  // The same series the main chart builds for this style, so a cell keeps its
  // look whether or not it is the active one.
  p.candleSeries = createPriceSeries(chart, p.style)
  p.candleSeries.applyOptions(settingsSeriesOptions(chartSettings(), p.style))
  p.volSeries = chart.addSeries(LightweightCharts.HistogramSeries, {
    priceFormat: { type: 'volume' },
    priceScaleId: 'vol',
    lastValueVisible: false,
    priceLineVisible: false,
  })
  p.volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } })
  const store = panelIndicatorStore(p.slot)
  p.ind = createIndicatorRenderer(store.getIndicators, {
    sizesKey: 'lr-paneSizes:' + store.id,
    // Candles and volume make room for the panes; with none, the panel looks
    // exactly as it did before it had indicators.
    priceLayout: (c: Any, bottom: number) => {
      c.priceScale('right').applyOptions({
        scaleMargins: bottom ? { top: 0.08, bottom: bottom + 0.1 } : { top: 0.2, bottom: 0.1 },
      })
      c.priceScale('vol').applyOptions({
        scaleMargins: bottom ? { top: 1 - bottom - 0.1, bottom } : { top: 0.8, bottom: 0 },
      })
    },
  })
  p.ind.attach(chart)
  p.indOff = store.subscribe(() => drawIndicators(p))
  p.drawOv = createDrawingOverlay({
    host: body,
    chart,
    series: () => p.candleSeries,
    bars: () => p.shown,
    sym: () => p.sym,
    tf: () => p.tf,
    scope: 'layout',
    key: () => p.slot,
  })
  chart.subscribeCrosshairMove((param: Any) =>
    hoverLegend(p, param.time && param.point ? param.time : null),
  )
  // Crosshair sync with the other cells: a synced crosshair drives the legend too.
  p.syncOff = registerCrosshairSync({
    chart,
    series: () => p.candleSeries,
    bars: () => legendCandles(p.style, p.shown),
    onSync: (t) => hoverLegend(p, t),
  })
  // Scrolling and zooming with the charts in its link group (./linkGroups).
  p.timeLink = registerTimeSync({
    scope: 'layout',
    key: () => p.slot,
    chart,
    owns: (t) => body.contains(t),
    times: () => p.shown.map((c) => Math.floor(c.t / 1000)),
    syncable: () => !isRangeCell(p),
  })
  // autoSize keeps the bar spacing as the cell grows (full screen, a wider
  // window, a smaller layout), which left the candles bunched in the right
  // part of the cell with blank space before them. When the whole history is
  // already in view, fit it to the new width; a zoomed-in view is left alone.
  let lastW = body.clientWidth
  p.ro = new ResizeObserver(() => {
    const w = body.clientWidth
    if (!w || w <= lastW + 1) {
      lastW = w || lastW
      return
    }
    lastW = w
    requestAnimationFrame(() => {
      // Torn down meanwhile (destroyPanel sets the token to -1).
      if (p.token === -1 || p.chart !== chart || !p.shown.length) return
      const r = chart.timeScale().getVisibleLogicalRange()
      if (r && r.from <= 0) {
        chart.timeScale().fitContent()
        p.timeLink?.adopt()
      }
    })
  })
  p.ro.observe(body)
  // Bars handed over by activateCell, or loaded for this pair in the last
  // moments (a layout switched back, a cell re-added), show now; the load
  // below refreshes them.
  if (!p.candles.length) p.candles = (mdCacheGet(p.sym, p.tf) || []).slice()
  const seeded = p.candles.length > 0
  if (seeded) draw(p, p.candles)
  reload(p, seeded)
}

/**
 * The bar under the crosshair (time in seconds), else the live one — read from
 * the panel's own bars so every style (line, footprint, ...) gets the full
 * OHLC readout.
 */
function hoverLegend(p: Panel, time: Any): void {
  const legend = p.el?.querySelector('.rc-legend') as HTMLElement | null
  if (!legend) return
  const bars = legendCandles(p.style, p.shown)
  const i = time ? bars.findIndex((c) => Math.floor(c.t / 1000) === time) : -1
  if (i >= 0) {
    p.hover = true
    legend.innerHTML = legendHtml(p, bars[i], bars[i - 1])
  } else if (p.hover) {
    p.hover = false
    liveLegend(p)
  }
}

/** Retry delays after a failed load (ms); the last one repeats. */
const RETRY_MS = [2000, 5000, 15000, 30000]

function reload(p: Panel, seeded = false): void {
  const token = ++tokenCounter
  p.token = token
  if (p.retry) clearTimeout(p.retry)
  p.retry = null
  closeWs(p)
  const legend = p.el?.querySelector('.rc-legend') as HTMLElement | null
  if (legend && !seeded) legend.textContent = 'Loading…'
  // Background priority; a load superseded before its turn is dropped unsent.
  loadCandles(p.sym, p.tf, { isStale: () => p.token !== token })
    .then(({ candles, folder }) => {
      // A later symbol/interval change, or a teardown, wins over this response.
      if (p.token !== token || !p.candleSeries) return
      p.fails = 0
      p.folder = folder
      mdCachePut(p.sym, p.tf, candles.slice())
      draw(p, candles)
      connect(p, token)
    })
    .catch((e) => {
      // Superseded (including a dropped, never-sent load): nothing to report.
      if (p.token !== token) return
      console.warn('companion load', e)
      if (legend) legend.textContent = 'Data unavailable, retrying…'
      // A failed cell used to stay blank (and without a socket) until the
      // layout changed: try again, backing off, while it is still this load.
      const wait = RETRY_MS[Math.min(p.fails++, RETRY_MS.length - 1)]
      p.retry = setTimeout(() => {
        p.retry = null
        if (p.token === token) reload(p)
      }, wait)
    })
}

/** Redraw the panel's indicators over its candles, now. */
function drawIndicators(p: Panel): void {
  if (p.indTimer) clearTimeout(p.indTimer)
  p.indTimer = null
  p.indAt = Date.now()
  if (!p.ind || !p.chart) return
  try {
    // Over the bars on screen, so indicators share the price series' times.
    p.ind.render(p.shown)
  } catch (e) {
    console.warn('companion indicators', e)
  }
}

/** Live ticks: at most one indicator redraw per IND_THROTTLE_MS, trailing. */
function scheduleIndicators(p: Panel): void {
  if (!p.ind || p.indTimer || !panelIndicatorStore(p.slot).indicatorCount()) return
  const wait = Math.max(0, IND_THROTTLE_MS - (Date.now() - p.indAt))
  p.indTimer = setTimeout(() => drawIndicators(p), wait)
}

const isRangeCell = (p: Panel): boolean => !!styleDef(p.style).rangeBars

/**
 * What the panel draws: its candles, or for Range bars the bars built from
 * them. Sized like the main chart (rangeView): the coin's manual size, else
 * ATR(14) of the closed candles, never below the safe floor — and keyed on
 * the closed candles so the size holds still while the live one ticks.
 */
function barsFor(p: Panel): CandleFlat[] {
  const src = cellSource(p)
  if (!isRangeCell(p) || !src.length) return src
  // Tick bars come from the focused symbol's trade stream only; a cell has
  // none, so it shows its time candles rather than an empty chart.
  if (p.style === 'tick') return src
  const n = src.length
  const manual = manualRangeFor(p.sym, p.style)
  const key = [p.style, p.sym, n, src[0].t, n > 1 ? src[n - 2].t : 0, manual ?? 'a'].join('|')
  if (key !== p.rangeKey) {
    p.rangeKey = key
    p.rangeSize = derivedSize(src, manual).size
  }
  return buildStyleBars(p.style, src, p.rangeSize)
}

const volBar = (c: CandleFlat): Any => ({
  time: Math.floor(c.t / 1000),
  value: c.v,
  color: volumeColor(c.c >= c.o),
})

const sameBar = (a: CandleFlat, b: CandleFlat): boolean =>
  a.t === b.t && a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c

/**
 * A live tick on range bars: it can extend the last bar, close it and open
 * new ones, or reshape earlier ones. update() only reaches the last bar, so
 * anything deeper is a setData with the view kept (as chartRender does).
 */
function pushRangeBars(p: Panel): void {
  const next = barsFor(p)
  const prev = p.shown
  let k = Math.max(0, prev.length - 64)
  while (k < prev.length && k < next.length && sameBar(prev[k], next[k])) k++
  const tailOnly =
    prev.length > 0 &&
    next.length >= prev.length &&
    k >= prev.length - 1 &&
    (k === prev.length || next[k].t === prev[k].t)
  if (tailOnly) {
    for (let i = Math.max(k, prev.length - 1); i < next.length; i++) {
      p.candleSeries.update(priceSeriesPoint(p.style, next[i], next[i - 1]))
      p.volSeries.update(volBar(next[i]))
    }
  } else {
    const ts = p.chart.timeScale()
    const keep = ts.getVisibleLogicalRange()
    p.candleSeries.setData(priceSeriesData(p.style, next))
    p.volSeries.setData(next.map(volBar))
    if (keep) ts.setVisibleLogicalRange(keep)
  }
  p.shown = next
}

/**
 * The cell's candles as of the replay's "now": every bar opened by then, the
 * same moment the main chart is cut at. Live (all of them) outside replay.
 */
function cellSource(p: Panel): CandleFlat[] {
  const now = replayNow()
  return now == null ? p.candles : p.candles.slice(0, countAtOrBefore(p.candles, now))
}

/**
 * Bar replay moved (or started / ended): redraw each cell at the new cut,
 * keeping its view while stepping and returning to the latest bar when
 * replay starts or ends.
 */
function syncReplayCells(): void {
  const now = replayNow()
  const cut = now == null ? '' : String(now)
  panels.forEach((p) => {
    if (cut === p.cut || !p.chart || !p.candleSeries) return
    const modeChanged = (cut === '') !== (p.cut === '')
    p.cut = cut
    if (!p.candles.length) return
    const ts = p.chart.timeScale()
    const keep = ts.getVisibleLogicalRange()
    p.shown = barsFor(p)
    p.candleSeries.setData(priceSeriesData(p.style, p.shown))
    p.volSeries?.setData(p.shown.map(volBar))
    if (p.style === 'baseline') syncBaselineBase(p.chart, p.candleSeries, () => p.shown)
    drawIndicators(p)
    if (modeChanged) ts.scrollToRealTime()
    else if (keep) ts.setVisibleLogicalRange(keep)
    const last = p.shown[p.shown.length - 1]
    if (last) tvLastPrice(p.candleSeries, last.c >= last.o)
    liveLegend(p)
  })
}

function draw(p: Panel, candles: CandleFlat[]): void {
  p.candles = candles.slice()
  const now = replayNow()
  p.cut = now == null ? '' : String(now)
  p.shown = barsFor(p)
  p.candleSeries.setData(priceSeriesData(p.style, p.shown))
  syncPricePrecision(p.candleSeries, p.shown[p.shown.length - 1]?.c)
  // Baseline follows the mid of the visible range, as on the main chart.
  if (p.style === 'baseline') syncBaselineBase(p.chart, p.candleSeries, () => p.shown)
  p.volSeries.setData(p.shown.map(volBar))
  drawIndicators(p)
  p.chart.timeScale().fitContent()
  // A linked cell opens on its group's time range instead (audit U16: cells
  // showing different stretches of time).
  p.timeLink?.adopt()
  syncTvWatermark(p.chart, watermarkOf(p), 32)
  const last = p.shown[p.shown.length - 1]
  if (last) tvLastPrice(p.candleSeries, last.c >= last.o)
  liveLegend(p)
  p.drawOv?.redraw()
}

/** "BTCUSDT, 1h" behind the bars, as on the main chart. */
function watermarkOf(p: Panel): string {
  return legendSymbol(p.sym) + ', ' + (TIMEFRAMES.find((t) => t.id === p.tf)?.label || p.tf)
}
/** TradingView legend for a cell: symbol · interval · exchange, O H L C, change. */
function legendHtml(p: Panel, c: CandleFlat, prev?: CandleFlat): string {
  const pal = chartPalette()
  const col = c.c >= c.o ? pal.up : pal.dn
  const ref = prev && prev.c > 0 ? prev.c : c.o
  const d = c.c - ref
  const pct = ref ? (d / ref) * 100 : 0
  const sign = (x: number) => (x >= 0 ? '+' : '\u2212')
  // Classes for the chart settings' status-line switches (index.css r4-ux).
  const val = (k: string, x: number) =>
    '<span class="leg-k leg-o">' + k + '</span><b class="leg-o" style="color:' + col + '">' + pfmt(x) + '</b>'
  return (
    '<span class="leg-sym">' +
    legendSymbol(p.sym) +
    '<i>\u00b7</i>' +
    (TIMEFRAMES.find((t) => t.id === p.tf)?.label || p.tf) +
    '<i>\u00b7</i>' +
    legendExchange(p.sym) +
    '</span>' +
    val('O', c.o) +
    val('H', c.h) +
    val('L', c.l) +
    val('C', c.c) +
    '<b class="leg-chg" style="color:' +
    col +
    '">' +
    sign(d) +
    pfmt(Math.abs(d)) +
    ' (' +
    sign(pct) +
    Math.abs(pct).toFixed(2) +
    '%)</b>'
  )
}
function liveLegend(p: Panel): void {
  if (p.hover) return
  const legend = p.el?.querySelector('.rc-legend') as HTMLElement | null
  const bars = legendCandles(p.style, p.shown)
  const last = bars[bars.length - 1]
  if (legend && last) legend.innerHTML = legendHtml(p, last, bars[bars.length - 2])
}

function connect(p: Panel, token: number): void {
  // Its candles come from loadCandles and so work for any instrument, but
  // there is no Binance socket for one — the panel stays on its REST snapshot
  // instead of retrying a stream that can never open.
  if (isInstrument(p.sym)) return
  const def = tfDef(p.tf)
  closeWs(p)
  try {
    // The hub reconnects and re-subscribes on its own.
    p.off = klineHub.subscribe(String(mdSym(p.sym)), def.base, (d: Any) => {
      if (p.token !== token || !p.candleSeries) return
      const k = d.k
      if (!k) return
      const raw: CandleFlat = { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v }
      if (!isFinite(raw.c) || raw.c <= 0) return
      let c = p.folder ? p.folder.push(raw) : raw
      // A frame older than the last print already drawn keeps that price.
      c = keepNewerTrade(c, p.lastTrade ?? null, +d.E || 0, bucketEnd(c.t, def))
      const arr = p.candles
      const lastT = arr.length ? arr[arr.length - 1].t : -Infinity
      // Bars missed while the socket was down (sleep, reconnect, a bar that
      // closed between the snapshot and the subscribe): reload rather than
      // set the next bar beside a hole. At most once a minute per cell.
      const step = arr.length > 1 ? arr[arr.length - 1].t - arr[arr.length - 2].t : 0
      if (step > 0 && c.t > lastT + step * 1.5 && Date.now() - p.gapAt > 60000) {
        p.gapAt = Date.now()
        reload(p)
        return
      }
      if (c.t === lastT) arr[arr.length - 1] = c
      else if (c.t > lastT) {
        arr.push(c)
        if (arr.length > 1500) arr.shift()
      }
      // Replaying: the tape is kept but not drawn — the cell stays at the cut.
      if (p.cut) return
      if (isRangeCell(p)) pushRangeBars(p)
      else {
        p.shown = arr
        p.candleSeries.update(priceSeriesPoint(p.style, c, barBefore(arr, c.t), arr))
        p.volSeries.update(volBar(c))
        if (p.style === 'baseline') syncBaselineBase(p.chart, p.candleSeries, () => p.shown)
      }
      scheduleIndicators(p)
      const lb = p.shown[p.shown.length - 1]
      if (lb) tvLastPrice(p.candleSeries, lb.c >= lb.o)
      liveLegend(p)
      p.drawOv?.redraw()
    })
    p.offTrade = klineHub.subscribeTrades(String(mdSym(p.sym)), (d) => {
      if (p.token !== token) return
      const price = +d.p
      if (!isFinite(price) || price <= 0) return
      p.tradePending = foldPending(p.tradePending ?? null, { p: price, q: +d.q, T: +d.T })
      if (!p.tradeFrame) p.tradeFrame = requestAnimationFrame(() => paintTrades(p, token))
    })
  } catch (e) {
    /* stream cap reached: the panel keeps its REST snapshot */
  }
}

/**
 * Companions size themselves via autoSize; kept so callers have one entry
 * point. Only a panel that has nothing in view yet is fitted (the same rule
 * as its ResizeObserver): fitting all of them reset every companion's zoom
 * on each tab switch.
 */
export function resizeAll(): void {
  panels.forEach((p) => {
    const ts = p.chart?.timeScale()
    const r = ts?.getVisibleLogicalRange()
    if (ts && (!r || r.from <= 0)) {
      ts.fitContent()
      p.timeLink?.adopt()
    }
  })
}

/**
 * Publish the chart area's height as a concrete pixel value on the stage.
 *
 * Doing the arithmetic here rather than in CSS keeps one rule in one place:
 * the grid and the side panel both read `--stage-h`, so they can never
 * disagree, and there is no cascade to lose. Full screen opts out — flex
 * already gives the stage a definite height there.
 */
export function syncStageHeight(): void {
  const grid = $('chartLayout')
  const stage = grid?.parentElement
  if (!grid || !stage) return
  if (document.documentElement.classList.contains('radar-fs')) {
    stage.style.removeProperty('--stage-h')
    return
  }
  const rows = rowCount(layoutSpec(layout))
  // A phone on its side: the fixed 280-340px chart ran under the tab bar.
  // Size it to what is left between the card's header, its range bar and
  // the tab bar (the page header scrolls away there, index.css), never
  // under 200px.
  const sideways = window.matchMedia('(max-width:1000px) and (max-height:500px) and (orientation:landscape)').matches
  const ch = sideways
    ? Math.max(200, window.innerHeight - 165)
    : parseInt(getComputedStyle(document.documentElement).getPropertyValue('--ch'), 10) || 400
  const base = rows > 1 ? Math.max(ch, rows * 175) : ch
  // Stacked on a narrow screen, or with no panel out, the chart keeps its own
  // height; side by side it grows so the panel has somewhere to live.
  const stacked = window.matchMedia('(max-width:900px) and (orientation:portrait)').matches
  const sideOpen = stage.classList.contains('side-open')
  const h =
    stacked || !sideOpen
      ? base
      : Math.max(base, Math.min(720, Math.round(window.innerHeight * 0.8)))
  stage.style.setProperty('--stage-h', h + 'px')
}

let stageWatch = false
export function watchStageHeight(): void {
  if (stageWatch) return
  stageWatch = true
  window.addEventListener('resize', syncStageHeight)
}

/** Re-theme companions when the palette or light/dark mode changes. */
/** A new chart time zone: redraw each companion so its day labels move (see reweightTimeScale). */
export function companionReweight(): void {
  panels.forEach((p) => {
    if (!p.chart || !p.candleSeries || !p.candles.length) return
    const ts = p.chart.timeScale()
    const keep = ts.getVisibleLogicalRange()
    p.candleSeries.setData([])
    p.volSeries?.setData([])
    p.ind?.blank()
    draw(p, p.candles)
    if (keep) ts.setVisibleLogicalRange(keep)
  })
}

// Chart settings (the gear) re-theme the cells as they do the main chart.
subscribeChartSettings(() => applyCompanionTheme())

export function applyCompanionTheme(): void {
  const pal = chartPalette()
  panels.forEach((p) => {
    if (!p.chart) return
    const tv: Any = tvChartOptions(pal, () => isDailyTf(p.tf))
    p.chart.applyOptions({
      ...tv,
      layout: { ...tv.layout, fontSize: 11 },
    })
    syncTvWatermark(p.chart, watermarkOf(p), 32, pal)
    if (p.candleSeries) {
      themePriceSeries(p.candleSeries, p.style)
      resetTvLastPrice(p.candleSeries)
      const last = p.shown[p.shown.length - 1]
      if (last) tvLastPrice(p.candleSeries, last.c >= last.o)
    }
    // Hollow candles carry their colours per bar: re-colour the data too.
    if (p.candleSeries && p.style === 'hollow' && p.shown.length)
      p.candleSeries.setData(priceSeriesData(p.style, p.shown))
    // Volume colours are baked into each bar.
    if (p.volSeries && p.shown.length) p.volSeries.setData(p.shown.map(volBar))
    p.ind?.refreshColors()
    liveLegend(p)
  })
}
