// features/charts/journalTrades/journalTradesMath: symbol matching, bar lookup, labels.
import { describe, expect, it } from 'vitest'
import type { Trade } from '../../pro/tools/journal'
import { barIndexAt, journalMarks, markLabel, withinBar } from './journalTradesMath'

let n = 0
const trade = (p: Partial<Trade>): Trade => ({
  id: 't' + ++n,
  date: '2026-12-01T10:00',
  symbol: 'BTCUSDT',
  side: 'long',
  entry: 100,
  exit: 110,
  exitDate: '2026-12-01T12:00',
  size: 1,
  stop: 95,
  fees: 0,
  setup: '',
  notes: '',
  emotion: '',
  ...p,
})

describe('journalMarks', () => {
  it('keeps only the charted market, in time order, with outcome and label', () => {
    const marks = journalMarks(
      [
        trade({ date: '2026-12-02T10:00', exit: 90 }),
        trade({ symbol: 'ETHUSDT' }),
        trade({ date: '2026-12-01T10:00' }),
        trade({ date: '2026-12-03T10:00', exit: null, exitDate: null }),
        trade({ date: 'junk' }),
        trade({ symbol: '' }),
      ],
      'BINANCE:BTCUSDT.P',
    )
    expect(marks.map((m) => [m.win, m.open, m.label])).toEqual([
      [true, false, '+2.00R · +$10.00'],
      [false, false, '−2.00R · −$10.00'],
      [null, true, 'open'],
    ])
    expect(marks[0].exitT).toBe(new Date('2026-12-01T12:00').getTime())
    expect(marks[2].exitT).toBeNull()
  })

  it('a closed trade without an exit time has exitT null but is not open', () => {
    const [m] = journalMarks([trade({ exitDate: null })], 'BTCUSDT')
    expect(m.open).toBe(false)
    expect(m.exitT).toBeNull()
    expect(m.exit).toBe(110)
  })

  it('break-even is neither a win nor a loss; no stop means a dollar-only label', () => {
    expect(journalMarks([trade({ exit: 100 })], 'BTCUSDT')[0].win).toBeNull()
    expect(markLabel(-35, null)).toBe('−$35.00')
    expect(markLabel(0, 0)).toBe('+0.00R · +$0.00')
  })
})

describe('barIndexAt / withinBar', () => {
  const times = [0, 60, 120, 180]
  it('finds the containing bar and clamps at both ends', () => {
    expect(barIndexAt(times, 0)).toBe(0)
    expect(barIndexAt(times, 59)).toBe(0)
    expect(barIndexAt(times, 60)).toBe(1)
    expect(barIndexAt(times, 1000)).toBe(3)
    expect(barIndexAt(times, -5)).toBe(0)
    expect(barIndexAt([], 5)).toBe(-1)
  })
  it('places an event inside its bar', () => {
    expect(withinBar(60, 60, 60)).toBe(-0.5)
    expect(withinBar(60, 60, 90)).toBe(0)
    expect(withinBar(60, 60, 119)).toBeCloseTo(0.483, 2)
    expect(withinBar(60, 60, 500)).toBe(0.5)
    expect(withinBar(60, 60, null)).toBe(0)
    expect(withinBar(60, 0, 70)).toBe(0)
  })
})
