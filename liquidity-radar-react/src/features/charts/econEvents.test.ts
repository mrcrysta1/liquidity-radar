// econEvents: the chart's calendar flags — which rows show, and where on the bars.
import { describe, expect, it } from 'vitest'
import {
  ECON_FUTURE_BARS,
  chartCurrencies,
  econHiddenFor,
  econMarks,
  filterEconEvents,
  impactPasses,
  logicalOf,
} from './econEvents'
import type { CalendarEvent } from './econEvents'

const H = 3600e3
const T0 = Date.UTC(2026, 11, 21, 0, 0) // Mon 2026-12-21 00:00 UTC
/** Ten hourly bars from T0. */
const times = Array.from({ length: 10 }, (_, i) => T0 + i * H)

function ev(p: Partial<CalendarEvent> & { ts: number }): CalendarEvent {
  return {
    id: 'e' + p.ts + (p.title || ''),
    title: 'CPI m/m',
    currency: 'USD',
    impact: 'High',
    allDay: false,
    ...p,
  }
}

describe('chartCurrencies', () => {
  it('is USD for dollar and stablecoin quotes', () => {
    expect(chartCurrencies('BTCUSDT')).toEqual(['USD'])
    expect(chartCurrencies('XAUUSD')).toEqual(['USD'])
    expect(chartCurrencies('BTCFDUSD')).toEqual(['USD'])
  })
  it('adds the fiat base or quote of the symbol', () => {
    expect(chartCurrencies('BTCEUR')).toEqual(['USD', 'EUR'])
    expect(chartCurrencies('EURUSD')).toEqual(['USD', 'EUR'])
    expect(chartCurrencies('USDJPY')).toEqual(['USD', 'JPY'])
    expect(chartCurrencies('gbpusd')).toEqual(['USD', 'GBP'])
  })
  it('never matches a bare code or an empty symbol', () => {
    expect(chartCurrencies('EUR')).toEqual(['USD'])
    expect(chartCurrencies('')).toEqual(['USD'])
  })
})

describe('impactPasses / filterEconEvents', () => {
  it('high + medium is the default band; low needs "all"; holidays never flag', () => {
    expect(impactPasses('High', 'high')).toBe(true)
    expect(impactPasses('Medium', 'high')).toBe(false)
    expect(impactPasses('Medium', 'highmed')).toBe(true)
    expect(impactPasses('Low', 'highmed')).toBe(false)
    expect(impactPasses('Low', 'all')).toBe(true)
    expect(impactPasses('Holiday', 'all')).toBe(false)
    expect(impactPasses('Non-Economic', 'all')).toBe(false)
  })
  it('keeps USD plus the chart currency, sorted by time', () => {
    const list = [
      ev({ ts: T0 + 3 * H, currency: 'EUR', title: 'ECB' }),
      ev({ ts: T0 + 1 * H, currency: 'USD', title: 'NFP' }),
      ev({ ts: T0 + 2 * H, currency: 'GBP', title: 'BoE' }),
      ev({ ts: T0 + 2 * H, currency: 'USD', impact: 'Low', title: 'Low' }),
    ]
    expect(filterEconEvents(list, { impact: 'highmed', currency: 'chart', symbol: 'BTCUSDT' }).map((e) => e.title)).toEqual(['NFP'])
    expect(filterEconEvents(list, { impact: 'highmed', currency: 'chart', symbol: 'BTCEUR' }).map((e) => e.title)).toEqual(['NFP', 'ECB'])
    expect(filterEconEvents(list, { impact: 'all', currency: 'all', symbol: 'BTCUSDT' }).map((e) => e.title)).toEqual(['NFP', 'BoE', 'Low', 'ECB'])
  })
})

describe('econHiddenFor', () => {
  it('hides the layer from weekly bars up, and on an unknown bar size', () => {
    expect(econHiddenFor(15 * 60e3)).toBe(false)
    expect(econHiddenFor(86400e3)).toBe(false)
    expect(econHiddenFor(7 * 86400e3)).toBe(true)
    expect(econHiddenFor(30 * 86400e3)).toBe(true)
    expect(econHiddenFor(0)).toBe(true)
  })
})

describe('logicalOf', () => {
  it('places an instant a fraction into its bar', () => {
    expect(logicalOf(T0, times, H)).toBe(0)
    expect(logicalOf(T0 + 3 * H + 15 * 60e3, times, H)).toBeCloseTo(3.25)
    expect(logicalOf(T0 + 9 * H + 30 * 60e3, times, H)).toBeCloseTo(9.5)
  })
  it('extends past the last bar at the bar size, up to the future limit', () => {
    expect(logicalOf(T0 + 12 * H, times, H)).toBeCloseTo(12)
    expect(logicalOf(T0 + (9 + ECON_FUTURE_BARS + 1) * H, times, H)).toBeNull()
  })
  it('drops an instant before the first bar, and handles no bars', () => {
    expect(logicalOf(T0 - 1, times, H)).toBeNull()
    expect(logicalOf(T0, [], H)).toBeNull()
  })
  it('follows uneven bar spacing (a gap in the data)', () => {
    const gappy = [T0, T0 + H, T0 + 4 * H] // bar 1 spans three hours
    expect(logicalOf(T0 + 2.5 * H, gappy, H)).toBeCloseTo(1.5)
  })
})

describe('econMarks', () => {
  it('makes one flag per bar, strongest impact first, in bar order', () => {
    const list = [
      ev({ ts: T0 + 5 * H + 30 * 60e3, title: 'Late', impact: 'Medium' }),
      ev({ ts: T0 + 2 * H + 10 * 60e3, title: 'A', impact: 'Medium' }),
      ev({ ts: T0 + 2 * H + 40 * 60e3, title: 'B', impact: 'High' }),
      ev({ ts: T0 - H, title: 'Before the chart' }),
    ]
    const marks = econMarks(list, times, H)
    expect(marks.map((m) => m.bar)).toEqual([2, 5])
    expect(marks[0].impact).toBe('High')
    expect(marks[0].events.map((e) => e.title)).toEqual(['B', 'A'])
    expect(marks[0].pos).toBeCloseTo(2 + 10 / 60)
    expect(marks[1].impact).toBe('Medium')
  })
  it('places tomorrow’s release in the blank margin after the last bar', () => {
    const marks = econMarks([ev({ ts: T0 + 11 * H })], times, H)
    expect(marks).toHaveLength(1)
    expect(marks[0].bar).toBe(11)
  })
  it('is empty without events or bars', () => {
    expect(econMarks([], times, H)).toEqual([])
    expect(econMarks([ev({ ts: T0 })], [], H)).toEqual([])
  })
})
