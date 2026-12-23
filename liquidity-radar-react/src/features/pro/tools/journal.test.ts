// features/pro/tools/journal: trade validation, storage, export and stats.
import { afterEach, describe, expect, it } from 'vitest'
import {
  JOURNAL_KEY,
  exportCsv,
  exportJson,
  journalStats,
  loadTrades,
  mergeTrades,
  sanitizeTrade,
  sanitizeTrades,
  saveTrades,
  tradePnl,
  tradeR,
} from './journal'
import type { Trade } from './journal'

let n = 0
const trade = (p: Partial<Trade>): Trade => ({
  id: 't' + ++n,
  date: '2026-12-01T10:00',
  symbol: 'BTCUSDT',
  side: 'long',
  entry: 100,
  exit: 110,
  size: 1,
  stop: 95,
  fees: 0,
  setup: '',
  notes: '',
  emotion: '',
  ...p,
})

describe('tradePnl / tradeR', () => {
  it('long and short PnL after fees, R against the stop', () => {
    expect(tradePnl(trade({ fees: 1 }))).toBe(9)
    expect(tradeR(trade({}))).toBe(2)
    const s = trade({ side: 'short', entry: 100, exit: 90, stop: 105, size: 2 })
    expect(tradePnl(s)).toBe(20)
    expect(tradeR(s)).toBe(2)
  })

  it('open trades have no PnL; no stop or stop == entry has no R', () => {
    expect(tradePnl(trade({ exit: null }))).toBeNull()
    expect(tradeR(trade({ stop: null }))).toBeNull()
    expect(tradeR(trade({ stop: 100 }))).toBeNull()
  })
})

describe('journalStats', () => {
  it('handles an empty journal', () => {
    const s = journalStats([])
    expect(s).toMatchObject({ closed: 0, open: 0, winRate: 0, net: 0, profitFactor: null, avgR: null, maxDrawdown: 0, expectancy: 0 })
    expect(s.equity).toEqual([])
  })

  it('computes win rate, PF, expectancy, R and drawdown in date order', () => {
    const ts = [
      // Given out of order on purpose: stats sort by date.
      trade({ date: '2026-12-03T09:00', exit: 90, setup: 'breakout' }), // -10, -2R
      trade({ date: '2026-12-01T09:00', exit: 120, setup: 'breakout' }), // +20, +4R
      trade({ date: '2026-12-02T15:00', exit: 95, setup: 'range' }), // -5, -1R
      trade({ date: '2026-12-04T15:00', exit: 105, stop: null, setup: 'range' }), // +5, no R
      trade({ date: '2026-12-05T09:00', exit: null }), // open
    ]
    const s = journalStats(ts)
    expect(s.closed).toBe(4)
    expect(s.open).toBe(1)
    expect(s.wins).toBe(2)
    expect(s.losses).toBe(2)
    expect(s.winRate).toBe(0.5)
    expect(s.net).toBe(10)
    expect(s.profitFactor).toBeCloseTo(25 / 15)
    expect(s.expectancy).toBe(2.5)
    expect(s.avgR).toBeCloseTo(1 / 3)
    expect(s.rCount).toBe(3)
    expect(s.avgWin).toBe(12.5)
    expect(s.avgLoss).toBe(-7.5)
    expect(s.equity.map((e) => e.value)).toEqual([20, 15, 5, 10])
    // Peak 20 then down to 5.
    expect(s.maxDrawdown).toBe(15)
    expect(s.bySetup.map((g) => [g.key, g.count, g.net])).toEqual([
      ['breakout', 2, 10],
      ['range', 2, 0],
    ])
    // 2026-12-01 is a Tuesday.
    expect(s.byWeekday[0]).toMatchObject({ key: 'Tue', count: 1, net: 20 })
    expect(s.byHour.map((g) => g.key)).toEqual(['09:00', '15:00'])
    expect(s.byHour[0]).toMatchObject({ count: 2, wins: 1, net: 10 })
  })

  it('a first losing trade is already a drawdown; all-wins PF is Infinity', () => {
    expect(journalStats([trade({ exit: 90 })]).maxDrawdown).toBe(10)
    expect(journalStats([trade({}), trade({ exit: 130 })]).profitFactor).toBe(Infinity)
  })

  it('break-even trades count as neither win nor loss', () => {
    const s = journalStats([trade({ exit: 100 }), trade({})])
    expect(s.wins).toBe(1)
    expect(s.losses).toBe(0)
    expect(s.winRate).toBe(0.5)
    expect(s.bySetup[0].key).toBe('(untagged)')
  })
})

describe('sanitize / import', () => {
  it('accepts numeric strings and blanks for optional fields', () => {
    const t = sanitizeTrade({ date: '2026-12-01T10:00', symbol: 'ethusdt', side: 'short', entry: '3000', exit: '', size: '0.5', stop: '', fees: '' })
    expect(t).toMatchObject({ symbol: 'ETHUSDT', side: 'short', entry: 3000, exit: null, size: 0.5, stop: null, fees: 0 })
    expect(t?.id).toBeTruthy()
  })

  it('rejects junk', () => {
    expect(sanitizeTrade(null)).toBeNull()
    expect(sanitizeTrade({ date: 'nope', entry: 1, size: 1 })).toBeNull()
    expect(sanitizeTrade({ date: '2026-12-01', entry: 0, size: 1 })).toBeNull()
    expect(sanitizeTrade({ date: '2026-12-01', entry: 1, size: 1, exit: -5 })).toBeNull()
    expect(sanitizeTrade({ date: '2026-12-01', entry: 1, size: 1, fees: -1 })).toBeNull()
  })

  it('reads both a bare array and the export envelope, dropping bad rows', () => {
    const good = trade({})
    expect(sanitizeTrades([good, { junk: 1 }])).toHaveLength(1)
    expect(sanitizeTrades(JSON.parse(exportJson([good])))).toEqual([good])
    expect(sanitizeTrades('x')).toEqual([])
  })

  it('merge replaces by id and keeps date order', () => {
    const a = trade({ id: 'a', date: '2026-12-02T00:00' })
    const b = trade({ id: 'b', date: '2026-12-01T00:00' })
    const a2 = { ...a, notes: 'edited' }
    const m = mergeTrades([a, b], [a2])
    expect(m.map((t) => t.id)).toEqual(['b', 'a'])
    expect(m[1].notes).toBe('edited')
  })
})

describe('exportCsv', () => {
  it('writes a header, PnL/R columns and escapes awkward cells', () => {
    const csv = exportCsv([trade({ notes: 'said "hi", then\nleft', setup: '=SUM(A1)' })])
    const [head, ...rest] = csv.split('\n')
    expect(head).toBe('date,symbol,side,entry,exit,size,stop,fees,pnl,r,setup,emotion,notes')
    const row = rest.join('\n')
    expect(row).toContain(',10,2,')
    expect(row).toContain("'=SUM(A1)")
    expect(row).toContain('"said ""hi"", then\nleft"')
  })
})

describe('storage', () => {
  afterEach(() => localStorage.removeItem(JOURNAL_KEY))

  it('round-trips through localStorage and survives corrupt data', () => {
    const t = trade({})
    expect(saveTrades([t])).toBe(true)
    expect(loadTrades()).toEqual([t])
    localStorage.setItem(JOURNAL_KEY, '{not json')
    expect(loadTrades()).toEqual([])
  })
})
