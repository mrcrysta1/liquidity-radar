// The Delta / CVD pane under the price candles (its own lightweight-charts v5
// pane, always the bottom one). Two modes:
//  - Delta (per bar): taker buy − taker sell volume of each bar, a histogram;
//  - CVD: the running sum of that delta from an anchor (session, the first bar
//    on screen, or the first bar loaded), as a line or as candles.
//
// Closed bars come from the klines' taker-buy volume (2 × tb − v), so the whole
// loaded history is exact from the first paint and survives reconnects. The
// bar still forming follows the trade tape trade by trade whenever the tape saw
// that bar from its open (features/delta/delta.ts), else the kline stream's own
// taker volume. Divergence and absorption markers are computed from the same
// series (features/delta/cvd.ts).
import { CandlestickSeries, HistogramSeries, LineSeries, createSeriesMarkers } from 'lightweight-charts'
import type { CandleFlat } from '../../services/market'
import { state } from '../../services/store'
import { nfmt } from '../../utils/format'
import { getDeltaBars, resetDelta, type DeltaBar } from '../delta/delta'
import { onPriceRouteChange } from '../../services/priceSource'
import {
  cvdCandles,
  cvdSeries,
  detectAbsorption,
  detectDivergences,
  klineDelta,
  latestDivergence,
  prefixSum,
  sessionStart,
  type Divergence,
} from '../delta/cvd'
import { fmtChartDate } from './timezone'
import {
  RESET_LABEL,
  getDeltaSettings,
  onDeltaSettingsChange,
  setDeltaSettings,
  type DeltaSettings,
} from '../delta/deltaSettings'
import { getShowDelta } from './overlayToggles'
import { indicatorPaneMaximized } from './indicators/render'

export type CvdDivergence = 'bullish' | 'bearish' | null

/** What the pane drew last, for the CVD badge in the Panes menu. */
export interface CvdSnapshot {
  /** CVD of the newest bar under the current reset. */
  cvd: number
  /** Delta of the newest bar. */
  delta: number
  settings: DeltaSettings
  divergence: CvdDivergence
  /** Base asset the volumes are in (BTC for BTCUSDT). */
  unit: string
  /** Bars with kline taker volume vs bars that only the tape could fill. */
  klineBars: number
  bars: number
  /**
   * Session reset only: the loaded history starts after the session began, so
   * the CVD runs from this bar (ms) rather than from the session start.
   */
  partialFrom: number | null
}

type Any = any

let chart: Any = null
let series: Any = null
let seriesKind: 'hist' | 'line' | 'candles' | null = null
let markersApi: Any = null
let legend: HTMLDivElement | null = null
let pop: HTMLDivElement | null = null
let lastCandles: CandleFlat[] = []
let lastOther = 0
let snapshot: CvdSnapshot | null = null
const snapListeners = new Set<() => void>()
let wiredChart: Any = null
let globalsWired = false

export function getCvdSnapshot(): CvdSnapshot | null {
  return snapshot
}
export function onCvdSnapshot(fn: () => void): () => void {
  snapListeners.add(fn)
  return () => {
    snapListeners.delete(fn)
  }
}

export function attachDeltaPane(c: Any): void {
  chart = c
  series = null
  seriesKind = null
  markersApi = null
  if (wiredChart === c) return
  wiredChart = c
  // Spot to perp or back: the tape switches market, so its bars start over
  // (the forming bar uses the kline until the tape has seen a whole bar).
  if (!globalsWired) {
    globalsWired = true
    onPriceRouteChange(() => resetDelta(state.symbol))
    // Settings change the series type or its numbers: redraw in full.
    onDeltaSettingsChange(() => {
      removeSeries()
      renderDeltaPane(lastCandles, lastOther)
    })
  }
  try {
    // A "visible range" CVD restarts at the left edge: follow scroll and zoom,
    // once a frame. Pane heights change with divider drags: keep the label.
    let frame = 0
    c.timeScale().subscribeVisibleLogicalRangeChange(() => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (getDeltaSettings().reset === 'visible' && getDeltaSettings().mode === 'cvd')
          renderDeltaPane(lastCandles, lastOther)
        else placeLegend()
      })
    })
    c.timeScale().subscribeSizeChange(() => placeLegend())
  } catch {
    /* older chart API */
  }
}

/** The series type the settings call for. */
function kindFor(s: DeltaSettings): 'hist' | 'line' | 'candles' {
  return s.mode === 'delta' ? 'hist' : s.style === 'candles' ? 'candles' : 'line'
}

/**
 * The pane lives in its own native pane, always the last one, under any
 * indicator panes. A pane added after it (a new RSI) would leave it in the
 * middle, so it is then re-created at the bottom.
 */
function ensureSeries(): void {
  if (!chart) return
  const kind = kindFor(getDeltaSettings())
  if (series && seriesKind === kind) {
    try {
      const panes = chart.panes()
      if (series.getPane().paneIndex() === panes.length - 1) return
    } catch {
      /* fall through: re-create */
    }
  }
  removeSeries()
  const common = {
    priceScaleId: 'right',
    priceFormat: { type: 'volume' },
    lastValueVisible: true,
    priceLineVisible: false,
  }
  const pane = chart.panes().length
  if (kind === 'hist') series = chart.addSeries(HistogramSeries, { ...common, lastValueVisible: false, base: 0 }, pane)
  else if (kind === 'line')
    series = chart.addSeries(
      LineSeries,
      { ...common, color: '#29b6f6', lineWidth: 2, crosshairMarkerRadius: 3 },
      pane,
    )
  else
    series = chart.addSeries(
      CandlestickSeries,
      {
        ...common,
        upColor: 'rgba(0,230,118,.85)',
        downColor: 'rgba(255,23,68,.85)',
        borderVisible: false,
        wickUpColor: 'rgba(0,230,118,.85)',
        wickDownColor: 'rgba(255,23,68,.85)',
      },
      pane,
    )
  seriesKind = kind
  try {
    // Headroom for the pane label and the divergence / absorption marks.
    series.priceScale().applyOptions({ scaleMargins: { top: 0.3, bottom: 0.1 } })
  } catch {
    /* older API */
  }
  markersApi = null
  freshPane = true
  drawn = { first: 0, last: 0 }
}

function removeSeries(): void {
  if (series && chart) {
    try {
      markersApi?.detach?.()
    } catch {
      /* already gone */
    }
    try {
      chart.removeSeries(series)
    } catch {
      /* already detached */
    }
  }
  series = null
  seriesKind = null
  markersApi = null
  drawn = { first: 0, last: 0 }
}

/** Set when the strip's pane was just created: its size is set once, so a divider drag sticks. */
let freshPane = false
function layout(): void {
  if (!chart || !series || !freshPane) return
  // A maximized indicator pane keeps the chart: the strip gets its size on
  // restore (freshPane stays set until then).
  if (indicatorPaneMaximized()) return
  freshPane = false
  // A thin strip: half the height of an indicator pane.
  try {
    series.getPane().setStretchFactor(0.5)
    // Until an indicator pane has laid things out, the price pane is still at
    // the default factor 1 and the strip took a third of the chart.
    const main = chart.panes()[0]
    if (main && main.getStretchFactor() < 2.4) main.setStretchFactor(2.4)
  } catch {
    /* pane not mounted yet */
  }
}

// ---- data --------------------------------------------------------------------

/** The tape bar for time t, searched from the newest end. */
function tapeBar(bars: DeltaBar[], t: number): DeltaBar | undefined {
  for (let i = bars.length - 1; i >= 0; i--) {
    if (bars[i].t === t) return bars[i]
    if (bars[i].t < t) break
  }
  return undefined
}

/**
 * Delta of one bar. A closed bar uses its kline (exact, whole history); the
 * forming bar prefers the tape when the tape watched it from its open (it is
 * trade by trade, the kline stream updates every ~2 s); feeds without taker
 * volume (Bybit / OKX fallbacks) fall back to the tape, else 0.
 */
function barDelta(c: CandleFlat, tape: DeltaBar | undefined, forming: boolean): { d: number; k: boolean } {
  const k = klineDelta(c)
  if (forming && tape?.complete) return { d: tape.delta, k: k != null }
  if (k != null) return { d: k, k: true }
  return { d: tape?.delta ?? 0, k: false }
}

interface Computed {
  times: number[]
  deltas: number[]
  values: number[]
  intra: Array<{ lo: number; hi: number } | undefined>
  divs: Divergence[]
  klineBars: number
}

function barMs(candles: CandleFlat[]): number {
  const n = candles.length
  return n > 1 ? candles[n - 1].t - candles[n - 2].t : 60_000
}

/** First bar time on screen (ms), for a visible-range reset. */
function visibleFrom(): number | undefined {
  try {
    const r = chart?.timeScale().getVisibleRange()
    if (r && r.from != null) return Number(r.from) * 1000
  } catch {
    /* not laid out */
  }
  return undefined
}

function compute(candles: CandleFlat[], s: DeltaSettings): Computed {
  const tape = getDeltaBars()
  const byT = new Map(tape.map((b) => [b.t, b]))
  const n = candles.length
  const times = new Array<number>(n)
  const deltas = new Array<number>(n)
  const intra: Computed['intra'] = new Array(n)
  let klineBars = 0
  for (let i = 0; i < n; i++) {
    const c = candles[i]
    const tb = byT.get(c.t)
    const r = barDelta(c, tb, i === n - 1)
    times[i] = c.t
    deltas[i] = r.d
    if (r.k) klineBars++
    // A wick only where the tape saw the whole bar and the body is the tape's.
    if (tb?.complete && (i === n - 1 || klineDelta(c) == null)) intra[i] = { lo: tb.lo, hi: tb.hi }
  }
  const values =
    s.mode === 'delta'
      ? deltas
      : cvdSeries(times, deltas, s.reset, { barMs: barMs(candles), visibleFrom: visibleFrom() })
  // Divergence reads a never-reset running sum: a session reset between two
  // swings must not fake one.
  const divs = n > 20 ? detectDivergences(candles, prefixSum(deltas)) : []
  return { times, deltas, values, intra, divs, klineBars }
}

const histPoint = (t: number, v: number) => ({
  time: Math.floor(t / 1000),
  value: v,
  color: v >= 0 ? 'rgba(0,230,118,.75)' : 'rgba(255,23,68,.75)',
})

function points(k: Computed, s: DeltaSettings): Any[] {
  const { times, values, deltas, intra } = k
  if (s.mode === 'delta') return times.map((t, i) => histPoint(t, values[i]))
  if (s.style === 'line') return times.map((t, i) => ({ time: Math.floor(t / 1000), value: values[i] }))
  const cs = cvdCandles(values, deltas, intra)
  return times.map((t, i) => ({ time: Math.floor(t / 1000), ...cs[i] }))
}

/** Markers: divergence at the later swing, absorption at its bar. */
function markersFor(k: Computed, candles: CandleFlat[]): Any[] {
  const out: Any[] = []
  const t = (i: number) => Math.floor(candles[i].t / 1000)
  k.divs.slice(-24).forEach((d) => {
    const bull = d.kind === 'bullish'
    out.push({
      time: t(d.to),
      position: bull ? 'belowBar' : 'aboveBar',
      shape: bull ? 'arrowUp' : 'arrowDown',
      color: bull ? '#00e676' : '#ff1744',
      // Short: the strip is thin and swings cluster. Arrow + colour give the side.
      text: 'Div',
    })
  })
  detectAbsorption(candles, k.deltas)
    .slice(-24)
    .forEach((a) => {
      const bull = a.kind === 'bullish'
      out.push({
        time: t(a.i),
        position: bull ? 'belowBar' : 'aboveBar',
        shape: 'circle',
        color: bull ? 'rgba(0,230,118,.9)' : 'rgba(255,23,68,.9)',
        text: 'Abs',
      })
    })
  return out.sort((a, b) => a.time - b.time)
}

function setMarkers(list: Any[]): void {
  if (!series) return
  try {
    if (!markersApi) markersApi = createSeriesMarkers(series, [])
    markersApi.setMarkers(list)
  } catch {
    /* markers plugin unavailable */
  }
}

/** Last full computation, so a trade only re-derives the forming bar. */
let last: Computed | null = null

function publish(k: Computed, s: DeltaSettings): void {
  const n = k.values.length
  if (!n) return
  const cvd = s.mode === 'cvd' ? k.values[n - 1] : cvdSeries(k.times, k.deltas, s.reset, { barMs: barMs(lastCandles), visibleFrom: visibleFrom() })[n - 1]
  const div = latestDivergence(k.divs, n)
  snapshot = {
    cvd,
    delta: k.deltas[n - 1],
    settings: s,
    divergence: div ? div.kind : null,
    unit: state.symbol.replace(/USDT$|USDC$|USD$/, '') || '',
    klineBars: k.klineBars,
    bars: n,
    partialFrom:
      s.reset === 'session' && sessionStart(k.times[n - 1], barMs(lastCandles)) < k.times[0] ? k.times[0] : null,
  }
  snapListeners.forEach((fn) => fn())
  renderLegend()
}

/**
 * `otherPaneCount` is kept for the callers' signature (indicator panes stack
 * above this one; the pane index is read from the chart itself).
 */
export function renderDeltaPane(candles: CandleFlat[], otherPaneCount = 0): void {
  lastCandles = candles
  lastOther = otherPaneCount
  if (!chart) return
  if (!getShowDelta() || !candles.length) {
    removeSeries()
    hideLegend()
    return
  }
  ensureSeries()
  const s = getDeltaSettings()
  const k = compute(candles, s)
  last = k
  series.setData(points(k, s))
  setMarkers(s.markers ? markersFor(k, candles) : [])
  drawn = { first: candles[0].t, last: candles[candles.length - 1].t }
  layout()
  publish(k, s)
}

/** Empty the series but keep the pane, so a new dataset lands on a clean time scale. */
export function blankDeltaPane(): void {
  series?.setData([])
  setMarkers([])
  // The next draw is a full one: updateDeltaLast must not append to nothing.
  drawn = { first: 0, last: 0 }
}

/** The first and last bar times the pane last drew in full. */
let drawn = { first: 0, last: 0 }

/**
 * A trade only moves the delta of the bar still forming: update that one bar
 * instead of re-sending up to 5000 with setData on every animation frame.
 * Anything else (a new dataset, a new bar, history paged in) takes the full
 * redraw, which also re-runs the divergence / absorption scan.
 */
export function updateDeltaLast(candles: CandleFlat[], otherPaneCount = 0): void {
  const n = candles.length
  const k = last
  if (
    !series ||
    !n ||
    !k ||
    !getShowDelta() ||
    candles[0].t !== drawn.first ||
    candles[n - 1].t !== drawn.last ||
    k.times.length !== n
  ) {
    renderDeltaPane(candles, otherPaneCount)
    return
  }
  lastCandles = candles
  const s = getDeltaSettings()
  const c = candles[n - 1]
  const tb = tapeBar(getDeltaBars(), c.t)
  const d = barDelta(c, tb, true).d
  const prevCum = s.mode === 'cvd' ? k.values[n - 1] - k.deltas[n - 1] : 0
  k.deltas[n - 1] = d
  k.intra[n - 1] = tb?.complete ? { lo: tb.lo, hi: tb.hi } : undefined
  k.values[n - 1] = s.mode === 'cvd' ? prevCum + d : d
  const t = Math.floor(c.t / 1000)
  if (s.mode === 'delta') series.update(histPoint(c.t, d))
  else if (s.style === 'line') series.update({ time: t, value: k.values[n - 1] })
  else series.update({ time: t, ...cvdCandles([k.values[n - 1]], [d], [k.intra[n - 1]])[0] })
  publish(k, s)
}

export function clearDeltaPane(): void {
  removeSeries()
  hideLegend()
}

// ---- pane label + settings ------------------------------------------------------

function hideLegend(): void {
  if (legend) legend.style.display = 'none'
  if (pop) pop.style.display = 'none'
}

function wrapEl(): HTMLElement | null {
  try {
    return (chart?.chartElement?.() as HTMLElement | undefined)?.parentElement ?? null
  } catch {
    return null
  }
}

/** Clicks on the label / popover belong to them, not to the chart's tools underneath. */
function stopChartEvents(el: HTMLElement): void {
  ;['pointerdown', 'mousedown', 'touchstart', 'wheel'].forEach((ev) =>
    el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }),
  )
}

function ensureLegend(): HTMLDivElement | null {
  const wrap = wrapEl()
  if (!wrap) return null
  if (legend && legend.parentElement === wrap) return legend
  legend?.remove()
  legend = document.createElement('div')
  legend.className = 'delta-legend'
  legend.innerHTML =
    '<span class="dl-name"></span><span class="dl-val"></span>' +
    '<button type="button" class="dl-gear" aria-label="Delta / CVD settings" title="Delta / CVD settings" aria-expanded="false">' +
    '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><circle cx="12" cy="12" r="3.1" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
    '</button>'
  wrap.appendChild(legend)
  stopChartEvents(legend)
  legend.querySelector('.dl-gear')!.addEventListener('click', (e) => {
    e.stopPropagation()
    togglePop()
  })
  return legend
}

function togglePop(): void {
  const wrap = wrapEl()
  if (!wrap || !legend) return
  if (pop && pop.style.display !== 'none' && pop.parentElement === wrap) {
    pop.style.display = 'none'
    legend.querySelector('.dl-gear')?.setAttribute('aria-expanded', 'false')
    return
  }
  if (!pop || pop.parentElement !== wrap) {
    pop?.remove()
    pop = document.createElement('div')
    pop.className = 'delta-pop'
    pop.setAttribute('role', 'dialog')
    pop.setAttribute('aria-label', 'Delta / CVD settings')
    wrap.appendChild(pop)
    stopChartEvents(pop)
    pop.addEventListener('change', (e) => {
      const el = e.target as HTMLInputElement | HTMLSelectElement
      const name = el.getAttribute('name')
      if (name === 'markers') setDeltaSettings({ markers: (el as HTMLInputElement).checked })
      else if (name === 'view') {
        const v = el.value
        setDeltaSettings(v === 'delta' ? { mode: 'delta' } : { mode: 'cvd', style: v === 'candles' ? 'candles' : 'line' })
      } else if (name === 'reset') setDeltaSettings({ reset: el.value as DeltaSettings['reset'] })
      fillPop()
    })
    document.addEventListener('pointerdown', (e) => {
      if (!pop || pop.style.display === 'none') return
      const t = e.target as Node
      if (pop.contains(t) || legend?.contains(t)) return
      pop.style.display = 'none'
      legend?.querySelector('.dl-gear')?.setAttribute('aria-expanded', 'false')
    })
  }
  fillPop()
  pop.style.display = ''
  legend.querySelector('.dl-gear')?.setAttribute('aria-expanded', 'true')
  placeLegend()
}

function fillPop(): void {
  if (!pop) return
  const s = getDeltaSettings()
  const view = s.mode === 'delta' ? 'delta' : s.style === 'candles' ? 'candles' : 'cvd'
  const opt = (v: string, label: string, cur: string) =>
    '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + label + '</option>'
  pop.innerHTML =
    '<label><span>Show</span><select name="view">' +
    opt('cvd', 'CVD line', view) +
    opt('candles', 'CVD candles', view) +
    opt('delta', 'Delta per bar', view) +
    '</select></label>' +
    '<label><span>CVD reset</span><select name="reset"' +
    (s.mode === 'delta' ? ' disabled' : '') +
    '>' +
    opt('session', 'Session (UTC day)', s.reset) +
    opt('visible', 'Visible range', s.reset) +
    opt('loaded', 'All loaded (no reset)', s.reset) +
    '</select></label>' +
    '<label class="dl-check"><input type="checkbox" name="markers"' +
    (s.markers ? ' checked' : '') +
    '> Divergence + absorption marks</label>' +
    '<small>Delta = taker buy − taker sell volume (Binance kline taker volume; the forming bar from the live trade tape).</small>'
}

function renderLegend(): void {
  const el = ensureLegend()
  if (!el || !snapshot) return
  const s = snapshot.settings
  const name =
    s.mode === 'delta'
      ? 'Delta per bar'
      : 'CVD' +
        (s.style === 'candles' ? ' candles' : '') +
        ' · ' +
        RESET_LABEL[s.reset] +
        (snapshot.partialFrom != null
          ? ' from ' + fmtChartDate(snapshot.partialFrom, { hour: '2-digit', minute: '2-digit' })
          : '')
  const v = s.mode === 'delta' ? snapshot.delta : snapshot.cvd
  const val = (v >= 0 ? '+' : '') + nfmt(v) + (snapshot.unit ? ' ' + snapshot.unit : '')
  const nameEl = el.querySelector('.dl-name') as HTMLElement
  const valEl = el.querySelector('.dl-val') as HTMLElement
  if (nameEl.textContent !== name) nameEl.textContent = name
  if (valEl.textContent !== val) valEl.textContent = val
  const cls = 'dl-val ' + (v > 0 ? 'up' : v < 0 ? 'dn' : '')
  if (valEl.className !== cls) valEl.className = cls
  el.title =
    (snapshot.partialFrom != null && s.mode === 'cvd'
      ? 'Loaded history starts after the session began, so this CVD runs from the first loaded bar. '
      : '') +
    (s.mode === 'delta'
      ? 'Taker buy minus taker sell volume of each bar'
      : 'Cumulative taker delta since the ' +
        (s.reset === 'session' ? 'session start (UTC day on intraday charts)' : s.reset === 'visible' ? 'first bar on screen' : 'first loaded bar'))
  if (el.style.display === 'none') el.style.display = ''
  // The newest bar's open time and the value one bar earlier (closed, so
  // exactly the klines' figure): checks compare them with the exchange's REST.
  const k = last
  if (k && k.times.length > 1) {
    const n = k.times.length
    el.dataset.t = String(k.times[n - 1])
    el.dataset.from = String(snapshot.partialFrom ?? '')
    el.dataset.prev = String(k.values[n - 2])
  }
  placeLegend()
}

/** Keep the label at the top-left of the pane (panes resize by drag). */
function placeLegend(): void {
  if (!legend || !series || !chart) return
  let top = 0
  try {
    const idx = series.getPane().paneIndex()
    const panes = chart.panes()
    for (let i = 0; i < idx; i++) top += panes[i].getHeight() + 1
  } catch {
    return
  }
  const px = top + 4 + 'px'
  if (legend.style.top !== px) legend.style.top = px
  if (pop && pop.style.display !== 'none') pop.style.top = top + 26 + 'px'
}
