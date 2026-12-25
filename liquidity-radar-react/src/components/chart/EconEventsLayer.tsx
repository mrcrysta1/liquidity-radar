// Economic events on the price chart (TradingView's calendar flags): a thin
// strip along the bottom of the price pane with one flag per bar that has a
// release, coloured by impact; hovering a flag (tapping it on a phone) shows
// the card — name, country, time in the chart zone and UTC, impact, actual /
// forecast / previous — and a dotted guide up through the candles.
//
// Drawn as a series primitive on the price series, like the whale bubbles
// and journal trades, so it follows every pan, zoom and style change for
// free. Loaded only once the switch is on (OverlayTogglePicker
// bootEconEvents): the calendar module, this file and the fetch stay out of
// the first screen, and nothing is fetched while it is off.
import { useEffect, useState } from 'react'
import { getPriceSeries, onPriceSeriesChange } from '../../features/charts/chartRender'
import { chartPalette } from '../../features/charts/chartPalette'
import { chartSettings, setChartSetting, subscribeChartSettings } from '../../features/charts/chartSettings'
import type { EconCurrencySetting, EconImpactSetting } from '../../features/charts/chartSettingsMath'
import {
  cachedEconEvents,
  chartCurrencies,
  econHiddenFor,
  econMarks,
  filterEconEvents,
  loadEconEvents,
} from '../../features/charts/econEvents'
import type { CalendarEvent, EconMark } from '../../features/charts/econEvents'
import { displayCandles } from '../../features/charts/series/rangeView'
import { withAlpha } from '../../features/charts/series/lineFamily'
import { getTimeframe } from '../../features/charts/timeframes'
import { fmtChartDate } from '../../features/charts/timezone'
import { tfDef, tfMs } from '../../services/timeframe'
import { state } from '../../services/store'

type Any = any

/** The strip's height at the bottom of the price pane, in CSS pixels. */
const STRIP_H = 16
/** A pointer this close to a flag (x) is on it. */
const HIT_PX = 7
const AMBER = '#F0A04B'
const COUNTRY: Record<string, string> = {
  USD: 'United States',
  EUR: 'Euro area',
  GBP: 'United Kingdom',
  JPY: 'Japan',
  AUD: 'Australia',
  CAD: 'Canada',
  CHF: 'Switzerland',
  NZD: 'New Zealand',
  CNY: 'China',
}

let chart: Any = null
let series: Any = null
let requestUpdate: (() => void) | null = null
/** Flags as last drawn: x in pane pixels, for hit testing. */
let flags: Array<{ x: number; m: EconMark }> = []
let paneH = 0
let hover: EconMark | null = null
/** A phone tap pins the card until the next tap (hovering never pins). */
let pinned = false
const hoverListeners = new Set<() => void>()
function setHover(m: EconMark | null, pin = false): void {
  if (m === hover && pin === pinned) return
  hover = m
  pinned = pin && !!m
  hoverListeners.forEach((fn) => fn())
  requestUpdate?.()
}

// The filtered rows, redone only when the calendar, symbol or settings change.
let filtKey = ''
let filtSrc: CalendarEvent[] | null = null
let filtered: CalendarEvent[] = []
function currentEvents(): CalendarEvent[] {
  const src = cachedEconEvents()
  const st = chartSettings()
  const key = state.symbol + '|' + st.econImpact + '|' + st.econCurrency
  if (src !== filtSrc || key !== filtKey) {
    filtSrc = src
    filtKey = key
    filtered = filterEconEvents(src, { impact: st.econImpact, currency: st.econCurrency, symbol: state.symbol })
  }
  return filtered
}

function impactColor(impact: CalendarEvent['impact']): string {
  const pal = chartPalette()
  return impact === 'High' ? pal.dn : impact === 'Medium' ? AMBER : pal.txt
}

function draw(target: Any): void {
  flags = []
  if (!chart || !series || !chartSettings().econEvents) return
  const candles = displayCandles()
  if (candles.length < 2) return
  const barMs = tfMs(tfDef(getTimeframe()))
  if (econHiddenFor(barMs)) return
  const marks = econMarks(
    currentEvents(),
    candles.map((c) => c.t),
    barMs,
  )
  if (hover && !marks.some((m) => m.bar === hover!.bar)) setHover(null)
  const ts = chart.timeScale()
  target.useMediaCoordinateSpace((scope: Any) => {
    const { context: ctx, mediaSize } = scope
    const W: number = mediaSize.width
    const H: number = mediaSize.height
    paneH = H
    const top = H - STRIP_H
    const pal = chartPalette()
    ctx.save()
    // The strip itself: a faint band so the flags read as one row.
    ctx.fillStyle = withAlpha(pal.txt, 0.05)
    ctx.fillRect(0, top, W, STRIP_H)
    ctx.font = '600 9px "JetBrains Mono", monospace'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    for (const m of marks) {
      // logicalToCoordinate takes whole indexes only (a fraction gives 0):
      // the bar's x, plus how far into it the release falls at the bar spacing.
      const x0 = ts.logicalToCoordinate(m.bar)
      if (x0 == null) continue
      const x1 = ts.logicalToCoordinate(m.bar + 1)
      const spacing = x1 != null && x1 > x0 ? x1 - x0 : Number(ts.options?.().barSpacing) || 6
      const xr = x0 + (m.pos - m.bar) * spacing
      if (xr < -4 || xr > W + 4) continue
      const x = Math.round(xr) + 0.5
      const color = impactColor(m.impact)
      const on = hover?.bar === m.bar
      if (on) {
        // The guide up through the candles, dotted so it never reads as a drawing.
        ctx.strokeStyle = withAlpha(color, 0.7)
        ctx.lineWidth = 1
        ctx.setLineDash([2, 3])
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, top)
        ctx.stroke()
        ctx.setLineDash([])
      }
      // Pole, then the pennant to its right.
      ctx.strokeStyle = on ? color : withAlpha(color, 0.85)
      ctx.lineWidth = on ? 1.6 : 1.2
      ctx.beginPath()
      ctx.moveTo(x, top + 2)
      ctx.lineTo(x, H - 2)
      ctx.stroke()
      ctx.fillStyle = on ? color : withAlpha(color, 0.9)
      ctx.beginPath()
      ctx.moveTo(x, top + 2)
      ctx.lineTo(x + 8, top + 5)
      ctx.lineTo(x, top + 8)
      ctx.closePath()
      ctx.fill()
      if (m.events.length > 1) {
        ctx.fillStyle = withAlpha(pal.txt, 0.9)
        ctx.fillText(String(m.events.length), x + 10, top + 5)
      }
      flags.push({ x, m })
    }
    ctx.restore()
  })
  // The card sits over its flag: a pan moves the flag, so it follows.
  if (hover) hoverListeners.forEach((fn) => fn())
  // Readable from the page for checks (like whaleBubbles): pane height, then each flag's x.
  const host: HTMLElement | null = chart?.chartElement?.()?.parentElement ?? null
  if (host) host.dataset.econFlags = [paneH, ...flags.map((f) => Math.round(f.x))].join(',')
}

// 'normal' (the pane's main canvas, over the candles): the 'top' canvas is
// left out of chart.takeScreenshot, so the strip would be missing from a
// saved or copied image.
const view = { zOrder: () => 'normal' as const, renderer: () => ({ draw }) }
const primitive = {
  attached(p: Any) {
    chart = p.chart
    requestUpdate = p.requestUpdate
  },
  detached() {
    requestUpdate = null
  },
  updateAllViews() {},
  paneViews: () => (chartSettings().econEvents ? [view] : []),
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
function render(): void {
  attach()
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    requestUpdate?.()
  })
}

/** The flag under a pane point, if any (x, y in price-pane pixels). */
function flagAt(x: number, y: number): EconMark | null {
  if (!paneH || y < paneH - STRIP_H - 6 || y > paneH + 2) return null
  let best: { x: number; m: EconMark } | null = null
  for (const f of flags) if (Math.abs(f.x - x) <= HIT_PX && (!best || Math.abs(f.x - x) < Math.abs(best.x - x))) best = f
  return best ? best.m : null
}

let wired = false
function wire(): void {
  if (wired) return
  wired = true
  attach()
  onPriceSeriesChange(render)
  subscribeChartSettings(render)
  // Mouse: the crosshair tells where the pointer is over the pane.
  const hookCrosshair = () => {
    if (!chart) return false
    chart.subscribeCrosshairMove((param: Any) => {
      if (pinned) return
      if (!param.point || (param.paneIndex ?? 0) !== 0) {
        if (hover) setHover(null)
        return
      }
      setHover(flagAt(param.point.x, param.point.y))
    })
    return true
  }
  if (!hookCrosshair()) {
    const stop = onPriceSeriesChange(() => {
      if (hookCrosshair()) stop()
    })
  }
  // Finger / pen: a tap on a flag pins its card, a second tap (anywhere)
  // lets it go. On the window's capture phase so it runs before the radial
  // menu's document-level tap detector and the chart's own handlers: a tap
  // that lands on a flag is this layer's.
  let claimed: { id: number; m: EconMark } | null = null
  const panePoint = (e: PointerEvent): { x: number; y: number } | null => {
    const el: HTMLElement | null = chart?.chartElement?.() ?? null
    if (!el || !(e.target instanceof Node) || !el.contains(e.target)) return null
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  window.addEventListener(
    'pointerdown',
    (e) => {
      claimed = null
      if (e.pointerType === 'mouse' || !chartSettings().econEvents) return
      const p = panePoint(e)
      const m = p ? flagAt(p.x, p.y) : null
      if (m) {
        claimed = { id: e.pointerId, m }
        e.stopPropagation()
      } else if (pinned) setHover(null)
    },
    { capture: true },
  )
  window.addEventListener(
    'pointerup',
    (e) => {
      if (!claimed || claimed.id !== e.pointerId) return
      const m = claimed.m
      claimed = null
      e.stopPropagation()
      setHover(pinned && hover?.bar === m.bar ? null : m, true)
    },
    { capture: true },
  )
}

/** "14:30" in the chart zone, and in UTC. */
function timeLabels(ts: number): { chart: string; utc: string; day: string } {
  const d = new Date(ts)
  return {
    day: fmtChartDate(ts, { weekday: 'short', month: 'short', day: 'numeric' }),
    chart: fmtChartDate(ts, { hour: '2-digit', minute: '2-digit' }),
    utc: String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'),
  }
}

function EconCard({ m }: { m: EconMark }) {
  const first = m.events[0]
  const t = timeLabels(first.ts)
  const el: HTMLElement | null = chart?.chartElement?.() ?? null
  const host = el?.parentElement
  const f = flags.find((x) => x.m.bar === m.bar)
  if (!el || !host || !f) return null
  // Centred over the flag, kept inside the wrap; just above the strip.
  const hostW = host.clientWidth || 400
  const left = Math.max(118, Math.min(hostW - 118, el.offsetLeft + f.x))
  const top = el.offsetTop + paneH - STRIP_H - 6
  return (
    <div className="econ-card" style={{ left, top }} role="tooltip">
      <div className="econ-card-head">
        <span className={'econ-imp ' + m.impact.toLowerCase()}>{m.impact}</span>
        <b>{COUNTRY[first.currency.toUpperCase()] || first.currency}</b>
        <small>{first.currency}</small>
      </div>
      <div className="econ-card-time">
        {t.day} · {t.chart} <small>· {t.utc} UTC</small>
      </div>
      {m.events.slice(0, 4).map((e) => (
        <div className="econ-ev" key={e.id}>
          <b>{e.title}</b>
          {(e.actual || e.forecast || e.previous) && (
            <span>
              {e.actual ? <i>Act {e.actual}</i> : null}
              {e.forecast ? <i>Fcst {e.forecast}</i> : null}
              {e.previous ? <i>Prev {e.previous}</i> : null}
            </span>
          )}
        </div>
      ))}
      {m.events.length > 4 ? <small className="econ-more">+{m.events.length - 4} more in this bar</small> : null}
    </div>
  )
}

/** Keeps the calendar loaded while the switch is on, and shows the hover card. */
export function EconEventsLayer() {
  const [, force] = useState(0)
  useEffect(() => {
    wire()
    const bump = () => force((n) => n + 1)
    hoverListeners.add(bump)
    const off = subscribeChartSettings(bump)
    return () => {
      hoverListeners.delete(bump)
      off()
    }
  }, [])
  const on = chartSettings().econEvents
  useEffect(() => {
    if (!on) return
    let live = true
    const load = () => void loadEconEvents().then(() => live && render())
    load()
    // The weekly file gains actuals as releases land: refresh on the hour.
    const id = setInterval(load, 31 * 60_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [on])
  return on && hover ? <EconCard m={hover} /> : null
}

/** The row's settings in the Panes menu: impact and currency. */
export function EconEventsSettings() {
  const [, force] = useState(0)
  useEffect(() => subscribeChartSettings(() => force((n) => n + 1)), [])
  const st = chartSettings()
  const ccy = chartCurrencies(state.symbol).join(', ')
  return (
    <div className="ind-settings vp-settings econ-settings">
      <label>
        <span>Impact</span>
        <select
          aria-label="Economic events impact"
          value={st.econImpact}
          onChange={(e) => setChartSetting('econImpact', e.target.value as EconImpactSetting)}
        >
          <option value="high">High only</option>
          <option value="highmed">High + medium</option>
          <option value="all">All</option>
        </select>
      </label>
      <label>
        <span>Currency</span>
        <select
          aria-label="Economic events currency"
          value={st.econCurrency}
          onChange={(e) => setChartSetting('econCurrency', e.target.value as EconCurrencySetting)}
        >
          <option value="chart">{ccy}</option>
          <option value="all">All currencies</option>
        </select>
      </label>
      <small className="vp-note">
        Forex Factory calendar, this and next week. Hover (tap on a phone) a flag for the release; hidden from 1W up.
      </small>
    </div>
  )
}
