// Hand-checked numbers for the Strategy Tester's performance summary.
import { describe, expect, it } from 'vitest'
import { DEFAULT_STRATEGY } from './strategy'
import type { StrategyReport, StrategyTrade } from './strategy'
import { excursions, perfSide, sharpeSortino, sideEquity, tfLabel, tradeRows, tradesCsv, YEAR_MS } from './strategyMetrics'

const trade = (o: Partial<StrategyTrade> & Pick<StrategyTrade, 'dir' | 'profit' | 'entryBar'>): StrategyTrade => ({
  entryId: o.dir === 'long' ? 'L' : 'S',
  qty: 1,
  entryTime: o.entryBar * 60000,
  entryPrice: 100,
  exitId: 'X',
  exitTime: (o.exitBar ?? o.entryBar) * 60000,
  exitPrice: 100 + o.profit,
  profitPct: o.profit,
  commission: 0,
  runup: Math.max(0, o.profit),
  runupPct: Math.max(0, o.profit),
  drawdown: Math.max(0, -o.profit),
  drawdownPct: Math.max(0, -o.profit),
  ...o,
})

// Three trades: long +10 over 3 bars, long -5 over 2 bars, short +20 over 5 bars.
const trades = [
  trade({ dir: 'long', profit: 10, entryBar: 0, exitBar: 3 }),
  trade({ dir: 'long', profit: -5, entryBar: 4, exitBar: 6 }),
  trade({ dir: 'short', profit: 20, entryBar: 7, exitBar: 12 }),
]
const report = (equity: Array<number | null>, extra: Partial<StrategyReport> = {}): StrategyReport => ({
  trades,
  equity,
  cfg: { ...DEFAULT_STRATEGY, initialCapital: 1000, riskFreeRate: 0 },
  barMs: YEAR_MS / 4,
  range: [0, 12 * 60000],
  bars: equity.length,
  summary: {
    initialCapital: 1000,
    netProfit: 25,
    netProfitPct: 2.5,
    grossProfit: 30,
    grossLoss: 5,
    totalTrades: 3,
    wins: 2,
    losses: 1,
    winRate: 200 / 3,
    profitFactor: 6,
    maxDrawdown: 5,
    maxDrawdownPct: 0.5,
    maxRunup: 25,
    maxRunupPct: 2.5,
    avgTrade: 25 / 3,
    avgTradePct: 25 / 3,
    openPL: 0,
    commission: 0,
    buyHoldPct: 12,
    marginCalls: 0,
    maxContractsHeld: 1,
  },
  ...extra,
})

describe('sharpeSortino', () => {
  it('annualises per-bar returns by the bar length', () => {
    // Returns +10 %, -10 %, +10 % on quarterly bars: mean 1/30, sample sd 0.11547,
    // Sharpe = 0.288675 × √4 = 1/√3; downside deviation √(0.01/3), Sortino = 2/√3.
    const r = sharpeSortino([100, 110, 99, 108.9], YEAR_MS / 4)
    expect(r.sharpe).toBeCloseTo(1 / Math.sqrt(3), 6)
    expect(r.sortino).toBeCloseTo(2 / Math.sqrt(3), 6)
  })
  it('subtracts the risk-free rate per bar', () => {
    // 4 % a year on quarterly bars = 1 % a bar: every excess return is zero.
    const r = sharpeSortino([100, 101, 102.01, 103.0301], YEAR_MS / 4, 4)
    expect(r.sharpe).toBeCloseTo(0, 6)
  })
  it('is undefined on a flat curve, with gaps skipped', () => {
    expect(sharpeSortino([100, null, 100, 100], 60000)).toEqual({ sharpe: null, sortino: null })
    expect(sharpeSortino([100, 110], 60000).sharpe).toBeNull()
  })
})

describe('excursions and side equity', () => {
  it('measures drawdown from the peak and run-up from the trough', () => {
    const e = excursions([100, 120, 90, 110], 100)
    expect(e.maxDrawdown).toBe(30)
    expect(e.maxDrawdownPct).toBeCloseTo(25)
    expect(e.maxRunup).toBe(20)
    expect(e.maxRunupPct).toBeCloseTo((20 / 90) * 100)
  })
  it('lands a side’s profits on their exit bars and open trades on the last bar', () => {
    const eq = sideEquity([trades[0], { ...trades[2], open: true, exitBar: undefined }], 14, 1000)
    expect(eq[2]).toBe(1000)
    expect(eq[3]).toBe(1010)
    expect(eq[12]).toBe(1010)
    expect(eq[13]).toBe(1030)
  })
})

describe('perfSide', () => {
  const eq = [1000, 1000, 1000, 1010, 1010, 1010, 1005, 1005, 1005, 1005, 1005, 1005, 1025]
  it('all trades', () => {
    const p = perfSide(report(eq), 'all')
    expect(p.netProfit).toBe(25)
    expect(p.netProfitPct).toBeCloseTo(2.5)
    expect(p.grossProfit).toBe(30)
    expect(p.grossLoss).toBe(5)
    expect(p.profitFactor).toBe(6)
    expect(p.winRate).toBeCloseTo(200 / 3)
    expect(p.avgTrade).toBeCloseTo(25 / 3)
    expect(p.avgWin).toBe(15)
    expect(p.avgLoss).toBe(5)
    expect(p.ratioWinLoss).toBe(3)
    expect(p.largestWin).toBe(20)
    expect(p.largestLoss).toBe(-5)
    expect(p.avgBars).toBeCloseTo(10 / 3)
    expect(p.avgBarsWin).toBe(4)
    expect(p.avgBarsLoss).toBe(2)
    expect(p.buyHoldPct).toBe(12)
    expect(p.maxDrawdown).toBe(5)
    expect(p.sharpe).not.toBeNull()
  })
  it('one side only, with its own drawdown', () => {
    const p = perfSide(report(eq), 'long')
    expect(p.totalTrades).toBe(2)
    expect(p.netProfit).toBe(5)
    expect(p.profitFactor).toBe(2)
    expect(p.maxDrawdown).toBe(5)
    expect(p.buyHoldPct).toBeNull()
    const s = perfSide(report(eq), 'short')
    expect(s.losses).toBe(0)
    expect(s.profitFactor).toBeNull()
    expect(s.ratioWinLoss).toBeNull()
    expect(s.avgLoss).toBe(0)
  })
})

describe('trade rows and CSV', () => {
  it('numbers trades in entry order with the running profit', () => {
    const rows = tradeRows(report([1000]))
    expect(rows.map((r) => [r.n, r.cum, r.bars])).toEqual([
      [1, 10, 3],
      [2, 5, 2],
      [3, 25, 5],
    ])
  })
  it('exports one CSV row per trade with quoted text', () => {
    const rep = report([1000])
    rep.trades = [{ ...trades[0], entryId: 'Buy, "now"' }]
    const csv = tradesCsv(rep).split('\n')
    expect(csv[0].startsWith('Trade #,Type,Entry signal,Entry time')).toBe(true)
    expect(csv[1]).toBe('1,Long,"Buy, ""now""",1970-01-01T00:00:00.000Z,100,X,1970-01-01T00:03:00.000Z,110,1,10,10,10,10,0,0,3')
  })
  it('labels bar lengths as timeframes', () => {
    expect([60000, 15 * 60000, 4 * 3600000, 86400000, 7 * 86400000].map(tfLabel)).toEqual(['1m', '15m', '4h', '1D', '1W'])
  })
})
