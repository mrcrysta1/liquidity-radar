// Countdown to the current candle's close, pinned to the price axis directly
// under the last-price label — where TradingView puts it.
//
// lightweight-charts cannot put custom content on the price scale, so this is a
// small absolutely-positioned element inside #chartWrap that tracks the last
// price's y coordinate and the scale's width.
import { $ } from '../../utils/dom'
import { state } from '../../services/store'
import { bucketEnd, tfDef } from '../../services/timeframe'
import { getTimeframe } from './timeframes'
import { isReplayOn } from './replay'
import { chartPalette, mainPaneHeight } from './chartPalette'
import { chartSettings } from './chartSettings'
import { getChartStyle } from './chartStyle'
import { heikinAshiBar } from './series/heikinAshi'
import { poll } from '../../services/pollScheduler'

type Any = any

const ID = 'closeTimer'
let el: HTMLElement | null = null
/** Unregisters the one-second tick (pollScheduler), or null while not mounted. */
let timer: (() => void) | null = null
/** Set by the chart so the timer can ask where the last price sits. */
let deps: { chart: Any; series: () => Any } | null = null

function format(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  if (d > 0) return d + 'd ' + pad(h) + 'h'
  if (h > 0) return pad(h) + ':' + pad(m) + ':' + pad(sec)
  return pad(m) + ':' + pad(sec)
}

export function mountCloseTimer(chart: Any, series: () => Any): void {
  deps = { chart, series }
  const wrap = $('chartWrap')
  if (!wrap) return
  el = $(ID)
  if (!el) {
    el = document.createElement('div')
    el.id = ID
    el.className = 'close-timer'
    wrap.appendChild(el)
  }
  // Hidden page: no tick (nothing to see); the first tick on return catches up.
  if (!timer) timer = poll(updateCloseTimer, 1000)
  updateCloseTimer()
}

export function updateCloseTimer(): void {
  if (!el || !deps) return
  const s = deps.series()
  const raw = state.candles[state.candles.length - 1]
  // Nothing to count down to while replaying history, or before data arrives.
  if (!s || !raw || isReplayOn() || !chartSettings().countdown) {
    el.style.display = 'none'
    return
  }
  // On Heikin Ashi the series (and the last-price label above this) shows the
  // HA bar, whose close and colour differ from the raw candle's.
  const last = getChartStyle() === 'heikin' ? heikinAshiBar(state.candles, raw) : raw
  let y: number | null
  try {
    y = s.priceToCoordinate(last.c)
  } catch (e) {
    y = null
  }
  if (y == null) {
    el.style.display = 'none'
    return
  }
  let width = 56
  try {
    width = deps.chart.priceScale('right').width() || 56
  } catch (e) {
    /* scale not mounted */
  }
  const wrap = $('chartWrap')
  // The price pane only: below it sit the indicator panes (v5), and a
  // countdown parked over an RSI pane reads as that pane's value.
  const paneH = mainPaneHeight(deps.chart, wrap ? wrap.clientHeight : 400)
  if (y < 0 || y > paneH) {
    el.style.display = 'none'
    return
  }
  const maxY = paneH - 20
  const def = tfDef(getTimeframe())
  const left = bucketEnd(last.t, def) - Date.now()

  el.style.display = 'block'
  // Same colour as the last-price label it hangs under (see tvLastPrice).
  const pal = chartPalette()
  el.style.setProperty('--ct-bg', last.c >= last.o ? pal.up : pal.dn)
  // As wide as the last-price label above it, as on TradingView. That label
  // is sized to its text (lightweight-charts: border 1 + tick 5 + padding
  // 5/12 font each side), so on a wide scale it stopped short of the
  // countdown's right edge.
  const lw = Math.min(width, Math.max(labelWidth(deps.chart, last.c), 40))
  el.style.width = lw + 'px'
  el.style.right = Math.max(0, width - lw) + 'px'
  // Sit just under the price label, which is centred on the price itself.
  el.style.top = Math.max(0, Math.min(maxY, y + 10)) + 'px'
  el.classList.toggle('soon', left > 0 && left < 10000)
  el.classList.toggle('stale', left < -2000)
  el.textContent = left < -2000 ? 'SYNC' : format(left)
}

let measureCtx: CanvasRenderingContext2D | null = null
/** Width of the series' last-price axis label for `price`, in CSS pixels. */
function labelWidth(chart: Any, price: number): number {
  try {
    const o = chart.options()
    const fs: number = o.layout.fontSize || 12
    const fmt = o.localization?.priceFormatter
    const text: string = fmt ? fmt(price) : String(price)
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')
    if (!measureCtx) return Infinity
    measureCtx.font = fs + 'px ' + o.layout.fontFamily
    return Math.ceil(1 + 5 + (fs / 12) * 10 + Math.ceil(measureCtx.measureText(text).width))
  } catch {
    return Infinity
  }
}

export function unmountCloseTimer(): void {
  if (timer) timer()
  timer = null
}
