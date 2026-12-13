// Multi-timeframe confluence: the timeframe ladder, the per-timeframe score,
// closed-bar filtering, the weighted consensus, and that the rows always
// belong to the charted coin and interval.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fetchKlineRows = vi.fn<(sym: string, tf: string, limit: number) => Promise<number[][]>>()
vi.mock('../../services/failover', () => ({ fetchKlineRows: (s: string, t: string, l: number) => fetchKlineRows(s, t, l) }))
vi.mock('../../services/pollScheduler', () => ({ poll: () => () => {} }))

import { state } from '../../services/store'
import { BASE_MS } from '../../services/timeframe'
import { getTimeframe, setTimeframe } from '../charts/timeframes'
import {
  _resetConfluenceForTest,
  closedRows,
  consensus,
  getConfluenceRows,
  getConfluenceSymbol,
  resetConfluence,
  scoreBars,
  startConfluence,
  syncConfluence,
  timeframesFor,
} from './confluence'

/** n closed rows on `tf` ending before now, closes from `f(i)`. */
function rowsOf(tf: string, n: number, f: (i: number) => number, now = Date.now()): number[][] {
  const ms = BASE_MS[tf]
  const first = Math.floor(now / ms) * ms - n * ms
  return Array.from({ length: n }, (_, i) => {
    const c = f(i)
    return [first + i * ms, c, c * 1.002, c * 0.998, c, 1]
  })
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('timeframesFor', () => {
  it('spans up to 4h and 1D for intraday charts', () => {
    expect(timeframesFor('15m')).toEqual(['15m', '30m', '1h', '4h', '1d'])
    expect(timeframesFor('1h')).toEqual(['1h', '2h', '4h', '1d'])
    expect(timeframesFor('1m')).toEqual(['1m', '3m', '5m', '4h', '1d'])
    expect(timeframesFor('4h')).toEqual(['4h', '6h', '8h', '1d'])
  })
  it('maps a custom interval to the next native one up', () => {
    expect(timeframesFor('45m')[0]).toBe('1h')
    expect(timeframesFor('5s')[0]).toBe('1m')
  })
  it('goes past 1D on a daily chart', () => {
    expect(timeframesFor('1d')).toEqual(['1d', '3d', '1w'])
  })
})

describe('scoreBars', () => {
  const bars = (f: (i: number) => number, n = 150) =>
    Array.from({ length: n }, (_, i) => ({ h: f(i) * 1.002, l: f(i) * 0.998, c: f(i) }))
  it('reads a steady rise as bullish on every indicator', () => {
    const s = scoreBars(bars((i) => 100 * 1.003 ** i))
    expect(s.verdict).toBe('bull')
    expect(s.votes).toEqual({ ema: 1, price: 1, macd: 1, rsi: 1, st: 1 })
    expect(s.score).toBe(1)
    expect(s.rsi).toBeGreaterThan(55)
    expect(s.trendPct).toBeGreaterThan(0)
  })
  it('reads a steady fall as bearish', () => {
    const s = scoreBars(bars((i) => 100 * 0.997 ** i))
    expect(s.verdict).toBe('bear')
    // (a geometric fall shrinks the MACD line toward zero, so its histogram
    // can sit just above zero: the other four carry the read)
    expect(s.score).toBeLessThanOrEqual(-0.6)
    expect(s.votes.rsi).toBe(-1)
    expect(s.stDir).toBe(-1)
  })
  it('a flat market is neutral', () => {
    const s = scoreBars(bars(() => 100))
    expect(s.verdict).toBe('neutral')
    expect(s.votes.rsi).toBe(0)
    expect(s.votes.price).toBe(0)
  })
})

describe('closedRows', () => {
  it('drops the forming bar and keeps it apart', () => {
    const now = Date.UTC(2026, 0, 1, 10, 7)
    const ms = BASE_MS['15m']
    const rows = [
      [now - 2 * ms - 7 * 60000, 1, 1, 1, 1, 1],
      [now - ms - 7 * 60000, 1, 1, 1, 2, 1],
      [now - 7 * 60000, 1, 1, 1, 3, 1], // opened 10:00, closes 10:15
    ]
    const { closed, forming } = closedRows(rows, '15m', now)
    expect(closed).toHaveLength(2)
    expect(forming?.[4]).toBe(3)
    expect(closedRows(rows, '15m', now + 8 * 60000).forming).toBeNull()
  })
})

describe('consensus', () => {
  const row = (tf: string, verdict: 'bull' | 'bear' | 'neutral', score: number) => ({ tf, loading: false, verdict, score })
  it('weighs higher timeframes more (0.1 / 0.2 / 0.3 / 0.4 on four)', () => {
    const c = consensus([row('15m', 'bear', -1), row('1h', 'bull', 1), row('4h', 'bull', 1), row('1d', 'bull', 1)])
    expect(c.weights['15m']).toBeCloseTo(0.1)
    expect(c.weights['1d']).toBeCloseTo(0.4)
    expect(c.pct).toBeCloseTo(80)
    expect(c.signal).toBe('bull') // three of four agree
  })
  it('needs three of four (or ¾ of five) to agree before it signals', () => {
    expect(consensus([row('15m', 'bull', 1), row('1h', 'bull', 1), row('4h', 'bear', -1), row('1d', 'neutral', 0)]).signal).toBeNull()
    const five = [row('15m', 'bull', 1), row('30m', 'bull', 1), row('1h', 'bull', 1), row('4h', 'bear', -1), row('1d', 'neutral', 0)]
    expect(consensus(five).need).toBe(4)
    expect(consensus(five).signal).toBeNull()
  })
  it('ignores rows still loading', () => {
    const c = consensus([{ tf: '15m', loading: true, verdict: 'bull' as const, score: 1 }, row('1h', 'bear', -1)])
    expect(c.loaded).toBe(1)
    expect(c.signal).toBeNull()
  })
})

describe('live rows follow the chart', () => {
  beforeEach(() => {
    _resetConfluenceForTest()
    fetchKlineRows.mockReset()
    fetchKlineRows.mockImplementation(async (sym, tf) => rowsOf(tf, 200, (i) => (sym === 'ETHUSDT' ? 3000 : 90000) * 1.001 ** i))
  })
  afterEach(() => {
    state.symbol = 'BTCUSDT'
    setTimeframe('15m', { reload: false })
  })

  it('a deep link applied before start (state written directly) shows that coin and interval', async () => {
    state.symbol = 'ETHUSDT' // what chartRoute does before boot
    setTimeframe('1h', { reload: false })
    startConfluence()
    expect(getConfluenceSymbol()).toBe('ETHUSDT')
    expect(getConfluenceRows().map((r) => r.tf)).toEqual(['1h', '2h', '4h', '1d'])
    await flush()
    expect(fetchKlineRows.mock.calls.every((c) => c[0] === 'ETHUSDT')).toBe(true)
    expect(getConfluenceRows().every((r) => !r.loading && r.close > 1000 && r.close < 10000)).toBe(true)
  })

  it('a symbol change resets the rows to the new coin', async () => {
    state.symbol = 'BTCUSDT'
    setTimeframe('15m', { reload: false })
    startConfluence()
    await flush()
    expect(getConfluenceRows().every((r) => !r.loading)).toBe(true)
    state.symbol = 'ETHUSDT'
    resetConfluence('ETHUSDT')
    expect(getConfluenceRows().every((r) => r.loading)).toBe(true)
    await flush()
    expect(getConfluenceSymbol()).toBe('ETHUSDT')
    expect(getConfluenceRows().every((r) => r.close < 10000)).toBe(true)
  })

  it('a coin changed behind its back is picked up on the next refresh', async () => {
    state.symbol = 'BTCUSDT'
    startConfluence()
    state.symbol = 'ETHUSDT'
    syncConfluence()
    expect(getConfluenceSymbol()).toBe('ETHUSDT')
  })

  it('an interval change rebuilds the ladder', () => {
    state.symbol = 'BTCUSDT'
    setTimeframe('15m', { reload: false })
    startConfluence()
    setTimeframe('4h', { reload: false })
    expect(getTimeframe()).toBe('4h')
    expect(getConfluenceRows().map((r) => r.tf)).toEqual(['4h', '6h', '8h', '1d'])
  })

  it('scores closed bars only and keeps the forming bar apart', async () => {
    const tfMs = BASE_MS['15m']
    fetchKlineRows.mockImplementation(async (_s, tf) => {
      const r = rowsOf(tf, 199, (i) => 100 * 1.003 ** i)
      const last = r[r.length - 1]
      // a forming bar that collapses: would flip the read if it were scored
      r.push([last[0] + (BASE_MS[tf] || tfMs), 50, 50, 1, 1, 1])
      return r
    })
    state.symbol = 'BTCUSDT'
    setTimeframe('15m', { reload: false })
    startConfluence()
    await flush()
    const r15 = getConfluenceRows().find((r) => r.tf === '15m')!
    expect(r15.verdict).toBe('bull')
    expect(r15.forming).toBe('bear')
  })
})
