// Economic events on the price chart — TradingView's calendar flags under
// the candles. The rows are the Forex Factory weekly JSON the News tab's
// calendar already reads (features/news/pro/forexFactory, through the
// /api/fetch proxy); this module keeps one copy for the chart, filters it by
// impact and currency (chartSettings: econImpact / econCurrency) and places
// each event on the bar it falls in. The drawing and the hover card live in
// components/chart/EconEventsLayer, which loads only once the switch is on
// (chartSettings().econEvents), so nothing here reaches the first screen
// and nothing is fetched while the layer is off.
//
// The functions above `loadEconEvents` are pure (no DOM, no store): the
// vitest file beside this one runs them on synthetic events and bars.
import { FF_URLS, mergeCalendar, parseFF } from '../news/pro/forexFactory'
import type { CalendarEvent } from '../news/pro/forexFactory'
import { fetchText } from '../news/pro/fetchText'
import type { EconCurrencySetting, EconImpactSetting } from './chartSettingsMath'

export type { CalendarEvent } from '../news/pro/forexFactory'

/** The calendar currencies a chart symbol can be quoted in or made of. */
const FIAT = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'CNY']

/**
 * The currencies whose events a chart shows: USD always (every market here
 * is priced in dollars or a dollar stablecoin), plus the fiat base or quote
 * of the symbol itself — EUR for BTCEUR, EUR and USD for EURUSD, JPY for
 * USDJPY. A USDT / FDUSD quote is a dollar quote.
 */
export function chartCurrencies(symbol: string): string[] {
  const s = (symbol || '').toUpperCase()
  const out = ['USD']
  for (const f of FIAT) {
    if (f === 'USD') continue
    if ((s.endsWith(f) && s.length > f.length) || (s.startsWith(f) && s.length > f.length)) out.push(f)
  }
  return out
}

/** Whether a calendar row's impact passes the setting (holidays never flag). */
export function impactPasses(impact: CalendarEvent['impact'], setting: EconImpactSetting): boolean {
  if (impact === 'High') return true
  if (impact === 'Medium') return setting !== 'high'
  if (impact === 'Low') return setting === 'all'
  return false
}

export interface EconFilter {
  impact: EconImpactSetting
  currency: EconCurrencySetting
  /** The chart's symbol (see chartCurrencies); ignored when currency is 'all'. */
  symbol: string
}

/** The calendar rows the chart should flag, in time order. */
export function filterEconEvents(events: CalendarEvent[], f: EconFilter): CalendarEvent[] {
  const ccy = f.currency === 'all' ? null : new Set(chartCurrencies(f.symbol))
  return events
    .filter((e) => impactPasses(e.impact, f.impact) && (!ccy || ccy.has(e.currency.toUpperCase())))
    .sort((a, b) => a.ts - b.ts)
}

/** Weekly and monthly bars: the flags would pile up on one bar, so none are shown. */
export const ECON_HIDE_FROM_MS = 7 * 86400e3
export function econHiddenFor(barMs: number): boolean {
  return !(barMs > 0) || barMs >= ECON_HIDE_FROM_MS
}

/** Events further right of the last bar than this many bars are not placed. */
export const ECON_FUTURE_BARS = 400

/** Index of the last bar starting at or before `t` (-1 before the first). */
function barAt(times: number[], t: number): number {
  let lo = 0
  let hi = times.length - 1
  if (hi < 0 || t < times[0]) return -1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid] <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * Where an instant sits on the bar axis, as a fractional logical index:
 * 3.25 is a quarter into bar 3 (the layer places the whole bar with
 * logicalToCoordinate and adds the fraction at the bar spacing, since that
 * call gives 0 for a fraction). Past the last bar the axis is extended by `barMs` per bar, so
 * tomorrow's release shows in the blank right margin, as on TradingView.
 * Null before the first bar or beyond ECON_FUTURE_BARS.
 */
export function logicalOf(t: number, times: number[], barMs: number): number | null {
  const n = times.length
  if (!n || !(barMs > 0)) return null
  const i = barAt(times, t)
  if (i < 0) return null
  if (i === n - 1) {
    const ahead = (t - times[n - 1]) / barMs
    return ahead > ECON_FUTURE_BARS ? null : n - 1 + ahead
  }
  return i + (t - times[i]) / (times[i + 1] - times[i] || barMs)
}

/** One flag: the bar it sits on and the events in that bar, strongest impact first. */
export interface EconMark {
  /** The bar index the flag is drawn at (events in the same bar share one flag). */
  bar: number
  /** Fractional position of the first event (bar + how far into it). */
  pos: number
  events: CalendarEvent[]
  impact: CalendarEvent['impact']
}

const IMPACT_RANK: Record<string, number> = { High: 3, Medium: 2, Low: 1 }

/** Flags for `events` (already filtered) on bars `times`: one per bar, in bar order. */
export function econMarks(events: CalendarEvent[], times: number[], barMs: number): EconMark[] {
  const byBar = new Map<number, EconMark>()
  for (const e of events) {
    const pos = logicalOf(e.ts, times, barMs)
    if (pos == null) continue
    const bar = Math.floor(pos)
    let m = byBar.get(bar)
    if (!m) {
      m = { bar, pos, events: [], impact: e.impact }
      byBar.set(bar, m)
    }
    m.events.push(e)
    if ((IMPACT_RANK[e.impact] || 0) > (IMPACT_RANK[m.impact] || 0)) m.impact = e.impact
  }
  const out = [...byBar.values()].sort((a, b) => a.bar - b.bar)
  for (const m of out) m.events.sort((a, b) => (IMPACT_RANK[b.impact] || 0) - (IMPACT_RANK[a.impact] || 0) || a.ts - b.ts)
  return out
}

// ---- loading ----

/** How long one download serves the chart; the weekly file changes little. */
const TTL_MS = 30 * 60_000
const RETRY_MS = 60_000
let cache: { at: number; events: CalendarEvent[] } | null = null
let inflight: Promise<CalendarEvent[]> | null = null

/**
 * This week's and next week's calendar, one download per half hour, shared
 * by every chart. Last week's file is gone upstream (it 404s), the same
 * reason the News tab stopped asking for it. A failed download keeps the
 * previous copy; with none it resolves to [] and the next call tries again.
 */
export function loadEconEvents(force = false): Promise<CalendarEvent[]> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return Promise.resolve(cache.events)
  if (inflight) return inflight
  inflight = Promise.allSettled([FF_URLS.thisWeek, FF_URLS.nextWeek].map((u) => fetchText(u)))
    .then((weeks) => {
      const parsed = weeks.flatMap((r) => {
        if (r.status !== 'fulfilled') return []
        try {
          return parseFF(r.value)
        } catch {
          return []
        }
      })
      const events = mergeCalendar(parsed)
      if (events.length) cache = { at: Date.now(), events }
      // Nothing came back: keep what there is and try again in a minute.
      else cache = { at: Date.now() - TTL_MS + RETRY_MS, events: cache?.events || [] }
      return cache.events
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** The copy in memory, without fetching (the layer draws from this). */
export function cachedEconEvents(): CalendarEvent[] {
  return cache?.events || []
}
