// The Price Action chart's MetaTrader 5 / CoinGlass extras:
//
// - Bid / Ask lines (MT5): the book's best ask as a red dotted line and the
//   best bid as a green one, either side of the last-price line. Their axis
//   labels show only where they do not collide with the last-price label and
//   its countdown; the legend's Spread chip always has the numbers.
// - Period separators (MT5): faint dashed verticals at each day / week /
//   month / year, depending on the interval, drawn under the bars.
// - The CoinGlass legend chips: open interest, funding, long/short ratio,
//   liquidations and spread, built from data the app already polls.
//
// The decisions are pure and tested (./chartProMath); this file wires them to
// the chart and the store. Each extra has a switch in the chart settings.
import { $ } from '../../utils/dom'
import { state } from '../../services/store'
import { futuresSymbolOf } from '../../services/symbolScope'
import { tfDef, tfMs } from '../../services/timeframe'
import { poll } from '../../services/pollScheduler'
import { chartPalette } from './chartPalette'
import { withAlpha } from './series/lineFamily'
import { chartSettings } from './chartSettings'
import { isReplayOn } from './replay'
import { displayCandles, isRangeMode } from './series/rangeView'
import { getTimeframe } from './timeframes'
import { chartZone, isDailyTf, tzOffsetMinutes } from './timezone'
import { bestBidAsk, legendMetrics, periodBreaks, periodKind, sideLabelFits, sideLineFits } from './chartProMath'
import type { LiqRow, LsRow, MetricChip } from './chartProMath'

type Any = any

/** features/advanced/liquidations keeps the newest 200 forced orders (all perps). */
const LIQ_TAPE_CAP = 200

// ------------------------------------------------------------- legend chips

/** When the liquidation tape started covering the perpetual it is read for. */
let liqFor = ''
let liqSince = 0
/** Last chips, so an unchanged legend is not rebuilt (see renderLegend's cache). */
function currentMetrics(price: number): MetricChip[] {
  const fut = futuresSymbolOf(state.symbol)
  const open = state.liqWs === 'open'
  const liqSym = fut && open ? fut.sym : null
  const now = Date.now()
  if (liqSym !== liqFor) {
    liqFor = liqSym || ''
    liqSince = now
  }
  const ba = bestBidAsk(state.ob, price)
  return legendMetrics({
    price,
    fr: fut ? (state.fr as Any) : null,
    oi: fut ? (state.oi as Any) : null,
    ls: fut ? (state.ls as LsRow[] | null) : null,
    liqs: liqSym ? ((state.liqs as LiqRow[]) ?? []) : null,
    liqSym,
    liqSince,
    liqCap: LIQ_TAPE_CAP,
    bid: ba ? ba.bid : null,
    ask: ba ? ba.ask : null,
    now,
  })
}

/**
 * The CoinGlass row under the OHLC line: small labelled chips with coloured
 * values. '' when the market has none of these (a Yahoo instrument).
 */
export function legendMetricsHtml(price: number | undefined): string {
  if (price == null || !(price > 0)) return ''
  const chips = currentMetrics(price)
  if (!chips.length) return ''
  const pal = chartPalette()
  const color = (t: string) => (t === 'up' ? pal.up : t === 'dn' ? pal.dn : '')
  return (
    '<div class="leg-mx">' +
    chips
      .map(
        (c) =>
          '<span class="leg-mx-c leg-mx-' +
          c.key +
          '" title="' +
          c.title.replace(/"/g, '&quot;') +
          '"><i><span class="mx-l">' +
          c.label +
          '</span><span class="mx-s">' +
          c.short +
          '</span></i>' +
          c.parts
            .map((p) => {
              const col = color(p.tone)
              return '<b' + (col ? ' style="color:' + col + '"' : '') + '>' + p.text + '</b>'
            })
            .join('') +
          (c.sub ? '<small>' + c.sub + '</small>' : '') +
          '</span>',
      )
      .join('') +
    // Phones show OI, funding and long/short; this reveals the rest.
    (chips.some((c) => c.key === 'liq' || c.key === 'spr')
      ? '<button type="button" class="leg-mx-more" aria-label="' +
        (mxOpen ? 'Fewer' : 'More') +
        ' market metrics" aria-expanded="' +
        mxOpen +
        '">' +
        (mxOpen ? '−' : '+') +
        '</button>'
      : '') +
    '</div>'
  )
}

/** Whether the phone legend shows every chip (toggled by .leg-mx-more). */
let mxOpen = false
function wireMetricsToggle(onToggle: () => void): void {
  const el = $('legendOHLC')
  if (!el || el.dataset.mxWired) return
  el.dataset.mxWired = '1'
  const toggle = () => {
    mxOpen = !mxOpen
    el.classList.toggle('mx-open', mxOpen)
    onToggle()
  }
  // The legend is rewritten on every price tick, so the button under a finger
  // is often a new node by the time it lifts and no click follows: act on the
  // press. A click with no pointer press before it is the keyboard's.
  let pressedAt = 0
  el.addEventListener('pointerdown', (e) => {
    if (!(e.target as HTMLElement).closest('.leg-mx-more')) return
    e.stopPropagation()
    pressedAt = Date.now()
    toggle()
  })
  el.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('.leg-mx-more')) return
    e.stopPropagation()
    if (Date.now() - pressedAt > 800) toggle()
  })
}

// --------------------------------------------------------- period separators

let sepChart: Any = null
/** The bars' open times (ms) and their breaks, kept while nothing changes. */
let sepMemo: { key: string; times: number[]; breaks: number[] } = { key: '', times: [], breaks: [] }

function separatorBreaks(): { times: number[]; breaks: number[] } | null {
  if (isRangeMode()) return null
  const bars = displayCandles()
  if (bars.length < 2) return null
  const tf = getTimeframe()
  const kind = periodKind(tfMs(tfDef(tf)))
  if (!kind) return null
  const daily = isDailyTf(tf)
  const zone = daily ? 'UTC' : chartZone()
  const key = tf + '|' + zone + '|' + bars.length + '|' + bars[0].t + '|' + bars[bars.length - 1].t
  if (sepMemo.key !== key) {
    const times = bars.map((b) => b.t)
    sepMemo = { key, times, breaks: periodBreaks(times, kind, (ms) => tzOffsetMinutes(zone, ms)) }
  }
  return sepMemo
}

function drawSeparators(scope: Any): void {
  if (!sepChart || !chartSettings().periodSep) return
  const seps = separatorBreaks()
  if (!seps || !seps.breaks.length) return
  const ts = sepChart.timeScale()
  const { context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr } = scope
  const pal = chartPalette()
  ctx.fillStyle = /^#/.test(pal.txt) ? withAlpha(pal.txt, 0.26) : 'rgba(150,155,170,.26)'
  const lw = Math.max(1, Math.floor(hr))
  const dash = Math.max(1, Math.round(3 * vr))
  const gap = Math.max(1, Math.round(3 * vr))
  const h = bitmapSize.height
  const w = bitmapSize.width
  for (const i of seps.breaks) {
    const x1 = ts.timeToCoordinate(Math.floor(seps.times[i] / 1000))
    if (x1 == null) continue
    const x0 = ts.timeToCoordinate(Math.floor(seps.times[i - 1] / 1000))
    // Between the last bar of one period and the first of the next.
    const x = x0 == null ? x1 - 3 : (x0 + x1) / 2
    const xb = Math.round(x * hr) - Math.floor(lw / 2)
    if (xb < 0 || xb > w) continue
    for (let y = 0; y < h; y += dash + gap) ctx.fillRect(xb, y, lw, dash)
  }
}

const separatorPrimitive = {
  paneViews: () => [separatorView],
  updateAllViews() {},
}
const separatorView = {
  zOrder: () => 'bottom',
  renderer: () => ({
    draw(target: Any) {
      target.useBitmapCoordinateSpace(drawSeparators)
    },
  }),
}

// -------------------------------------------------------------- bid / ask

interface SideLine {
  line: Any
  key: string
}
let lineSeries: Any = null
let askLine: SideLine | null = null
let bidLine: SideLine | null = null

function dropLines(): void {
  for (const l of [askLine, bidLine]) {
    if (!l || !lineSeries) continue
    try {
      lineSeries.removePriceLine(l.line)
    } catch {
      /* series already removed */
    }
  }
  askLine = bidLine = null
}

/** Axis-label height at the chart's font size (lightweight-charts: font + 2 × 2.5/12 font). */
function labelHeight(): number {
  let fs = 12
  try {
    fs = sepChart?.options().layout.fontSize || 12
  } catch {
    /* not laid out */
  }
  return fs * (1 + 5 / 12) + 2
}

function setLine(
  cur: SideLine | null,
  series: Any,
  price: number,
  color: string,
  label: string,
  showLine: boolean,
  showLabel: boolean,
): SideLine {
  const key = price + '|' + color + '|' + showLine + '|' + showLabel
  if (cur && cur.key === key) return cur
  const opts = {
    price,
    color,
    lineWidth: 1,
    lineStyle: 4, // SparseDotted: told apart from the last-price line (Dotted)
    lineVisible: showLine,
    axisLabelVisible: showLabel,
    axisLabelColor: color,
    axisLabelTextColor: '#FFFFFF',
    title: showLabel ? label : '',
  }
  if (cur) {
    cur.line.applyOptions(opts)
    cur.key = key
    return cur
  }
  return { line: series.createPriceLine(opts), key }
}

function syncAskBid(getSeries: () => Any): void {
  const series = getSeries()
  if (series !== lineSeries) {
    dropLines()
    lineSeries = series
  }
  const last = state.candles[state.candles.length - 1]
  const ba = series && last && chartSettings().askBid && !isReplayOn() ? bestBidAsk(state.ob, last.c) : null
  if (!ba) {
    dropLines()
    return
  }
  let yAsk: number | null = null
  let yBid: number | null = null
  let yLast: number | null = null
  try {
    yAsk = series.priceToCoordinate(ba.ask)
    yBid = series.priceToCoordinate(ba.bid)
    yLast = series.priceToCoordinate(last.c)
  } catch {
    /* not laid out yet */
  }
  const lh = labelHeight()
  const pal = chartPalette()
  askLine = setLine(askLine, series, ba.ask, pal.dn, 'Ask', sideLineFits(yAsk, yLast), sideLabelFits(yAsk, yLast, lh))
  bidLine = setLine(bidLine, series, ba.bid, pal.up, 'Bid', sideLineFits(yBid, yLast), sideLabelFits(yBid, yLast, lh))
}

// ------------------------------------------------------------------- mount

let attachedTo: Any = null
let stopPoll: (() => void) | null = null

/**
 * Hook the extras onto the main chart. `getSeries` is the live price series
 * (rebuilt on every style change); `onSeriesChange` reports each new one.
 */
export function attachChartPro(
  chart: Any,
  getSeries: () => Any,
  onSeriesChange: (fn: (s: Any) => void) => () => void,
  redrawLegend: () => void,
): void {
  sepChart = chart
  wireMetricsToggle(redrawLegend)
  const attach = (s: Any) => {
    if (attachedTo === s) return
    try {
      attachedTo?.detachPrimitive(separatorPrimitive)
    } catch {
      /* removed with its series */
    }
    attachedTo = s
    s?.attachPrimitive(separatorPrimitive)
    syncAskBid(getSeries)
  }
  attach(getSeries())
  onSeriesChange(attach)
  // The book streams at 100 ms; the lines follow a few times a second.
  if (!stopPoll) stopPoll = poll(() => syncAskBid(getSeries), 300)
}
