// Countdown to the current candle's close, pinned to the price axis directly
// under the last-price label — where TradingView puts it.
//
// lightweight-charts cannot put custom content on the price scale, so this is a
// small absolutely-positioned element inside #chartWrap that tracks the last
// price's y coordinate and the scale's width.
import { $ } from '../../utils/dom'
import { state } from '../../services/store'
import { bucketEnd, tfDef } from '../../services/timeframe'
import { exchangeNow } from '../../services/exchangeClock'
import { getTimeframe } from './timeframes'
import { isReplayOn, replayNow, subscribeReplay, visibleCandles } from './replay'
import { chartPalette, mainPaneHeight } from './chartPalette'
import { chartSettings } from './chartSettings'
import { getChartStyle } from './chartStyle'
import { heikinAshiBar } from './series/heikinAshi'
import { poll } from '../../services/pollScheduler'
import { wrapSize } from './wrapSize'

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
  if (!timer) {
    timer = poll(updateCloseTimer, 1000)
    // Bar replay: every step, play tick or speed change moves the replay clock.
    subscribeReplay(updateCloseTimer)
  }
  updateCloseTimer()
}

// The chart calls this from every crosshair move and every visible-range
// change — several times per frame while panning — and each call reads layout
// (clientHeight, scale width) and the chart's options. One pass per frame is
// all a 1s countdown can show; the one-second tick still lands directly.
let frame = 0
export function updateCloseTimer(): void {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    paintCloseTimer()
  })
}

function paintCloseTimer(): void {
  if (!el || !deps) return
  const s = deps.series()
  // Bar replay counts down the replayed bar on the replay clock (replayNow):
  // with an update interval the bar forms sub-bar by sub-bar and the timer
  // shows what is left of it; stepping whole bars has nothing left to show.
  const replaying = isReplayOn()
  const bars = replaying ? visibleCandles() : state.candles
  const raw = bars[bars.length - 1]
  const now = replaying ? replayNow() : exchangeNow()
  // Nothing to count down to before data arrives, or while the start bar is picked.
  if (!s || !raw || now == null || !chartSettings().countdown) {
    el.style.display = 'none'
    return
  }
  // On Heikin Ashi the series (and the last-price label above this) shows the
  // HA bar, whose close and colour differ from the raw candle's.
  const last = getChartStyle() === 'heikin' ? heikinAshiBar(bars, raw) : raw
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
  // The price pane only: below it sit the indicator panes (v5), and a
  // countdown parked over an RSI pane reads as that pane's value.
  // Observed wrap height (./wrapSize): no layout read per frame.
  const paneH = mainPaneHeight(deps.chart, wrapSize().h || 400)
  if (y < 0 || y > paneH) {
    el.style.display = 'none'
    return
  }
  const maxY = paneH - 20
  const def = tfDef(getTimeframe())
  // The exchange's clock: a phone a few seconds off read SYNC or a wrong
  // countdown while the bars themselves were fine.
  const left = bucketEnd(last.t, def) - now
  // Replay by whole bars: the shown bar is complete (replayNow sits 1 ms
  // before its end), so there is no countdown; the live chart shows SYNC instead.
  if (replaying && left <= 1000) {
    el.style.display = 'none'
    return
  }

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
// chart.options() clones the whole options tree; a second is plenty for the
// font and formatter, which change only with the theme or a settings edit.
let optsCache: { at: number; fs: number; family: string; fmt: ((p: number) => string) | null } | null = null
function chartTextOptions(chart: Any): { fs: number; family: string; fmt: ((p: number) => string) | null } {
  const now = Date.now()
  if (optsCache && now - optsCache.at < 1000) return optsCache
  const o = chart.options()
  optsCache = {
    at: now,
    fs: o.layout.fontSize || 12,
    family: o.layout.fontFamily,
    fmt: o.localization?.priceFormatter || null,
  }
  return optsCache
}
/** Width of the series' last-price axis label for `price`, in CSS pixels. */
function labelWidth(chart: Any, price: number): number {
  try {
    const { fs, family, fmt } = chartTextOptions(chart)
    const text: string = fmt ? fmt(price) : String(price)
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')
    if (!measureCtx) return Infinity
    measureCtx.font = fs + 'px ' + family
    return Math.ceil(1 + 5 + (fs / 12) * 10 + Math.ceil(measureCtx.measureText(text).width))
  } catch {
    return Infinity
  }
}

export function unmountCloseTimer(): void {
  if (timer) timer()
  timer = null
}
