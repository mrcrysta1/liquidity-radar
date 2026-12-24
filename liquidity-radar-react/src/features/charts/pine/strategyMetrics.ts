// Performance figures for the Strategy Tester, derived from a broker report
// (strategy.ts). Pure functions, so they are unit-tested with hand-checked
// numbers (strategyMetrics.test.ts) and never touch the DOM.
//
// Method: Sharpe and Sortino come from the per-bar returns of the equity
// curve (equity[i] / equity[i-1] - 1), less the risk-free rate per bar, and
// are annualised with sqrt(bars per year) for the chart's timeframe — crypto
// trades every day, so a year is 365.25 days. Sortino divides by the downside
// deviation (root mean square of the negative excess returns). Long / Short
// columns use an equity curve built from that side's trades alone.
import type { StrategyReport, StrategyTrade } from './strategy'

export const YEAR_MS = 365.25 * 86400000

export interface PerfSide {
  netProfit: number
  netProfitPct: number
  grossProfit: number
  grossProfitPct: number
  grossLoss: number
  grossLossPct: number
  commission: number
  maxDrawdown: number
  maxDrawdownPct: number
  maxRunup: number
  maxRunupPct: number
  /** Only for all trades (a side has no buy & hold). */
  buyHoldPct: number | null
  sharpe: number | null
  sortino: number | null
  /** null with no losing trade. */
  profitFactor: number | null
  totalTrades: number
  openTrades: number
  wins: number
  losses: number
  winRate: number
  avgTrade: number
  avgTradePct: number
  avgWin: number
  avgWinPct: number
  avgLoss: number
  avgLossPct: number
  /** avg win / avg loss; null with no losing trade. */
  ratioWinLoss: number | null
  largestWin: number
  largestWinPct: number
  largestLoss: number
  largestLossPct: number
  avgBars: number
  avgBarsWin: number
  avgBarsLoss: number
  marginCalls: number
}
export interface Performance {
  all: PerfSide
  long: PerfSide
  short: PerfSide
  barsPerYear: number
}

export const barsPerYear = (barMs: number): number => (barMs > 0 ? YEAR_MS / barMs : 0)

const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0)

/** Annualised Sharpe and Sortino of an equity curve; null when undefined (flat curve, < 3 points). */
export function sharpeSortino(
  equity: Array<number | null>,
  barMs: number,
  riskFreePct = 0,
): { sharpe: number | null; sortino: number | null } {
  const rets: number[] = []
  let prev: number | null = null
  for (const v of equity) {
    if (v == null || !isFinite(v)) continue
    if (prev != null && prev !== 0) rets.push(v / prev - 1)
    prev = v
  }
  const bpy = barsPerYear(barMs)
  if (rets.length < 2 || !bpy) return { sharpe: null, sortino: null }
  const rf = riskFreePct / 100 / bpy
  const ex = rets.map((r) => r - rf)
  const m = mean(ex)
  const sd = Math.sqrt(ex.reduce((s, v) => s + (v - m) ** 2, 0) / (ex.length - 1))
  const down = Math.sqrt(ex.reduce((s, v) => s + Math.min(0, v) ** 2, 0) / ex.length)
  const k = Math.sqrt(bpy)
  return {
    sharpe: sd > 0 ? (m / sd) * k : null,
    sortino: down > 0 ? (m / down) * k : null,
  }
}

/** Peak-to-trough drawdown and trough-to-peak run-up of a curve, in money and % of the peak / trough. */
export function excursions(equity: Array<number | null>, base: number) {
  let peak = base
  let trough = base
  let dd = 0
  let ddPct = 0
  let ru = 0
  let ruPct = 0
  for (const v of equity) {
    if (v == null || !isFinite(v)) continue
    peak = Math.max(peak, v)
    trough = Math.min(trough, v)
    dd = Math.max(dd, peak - v)
    if (peak > 0) ddPct = Math.max(ddPct, ((peak - v) / peak) * 100)
    ru = Math.max(ru, v - trough)
    if (trough > 0) ruPct = Math.max(ruPct, ((v - trough) / trough) * 100)
  }
  return { maxDrawdown: dd, maxDrawdownPct: ddPct, maxRunup: ru, maxRunupPct: ruPct }
}

/**
 * Equity of one side's trades alone: closed profits land on their exit bar,
 * open trades' marked profit on the last bar.
 */
export function sideEquity(trades: StrategyTrade[], bars: number, initial: number): Array<number | null> {
  const delta = new Array<number>(bars).fill(0)
  for (const t of trades) {
    const at = t.open ? bars - 1 : (t.exitBar ?? bars - 1)
    if (at >= 0 && at < bars) delta[at] += t.profit
  }
  let eq = initial
  return delta.map((d) => (eq += d))
}

const barsIn = (t: StrategyTrade, lastBar: number) => (t.open ? lastBar : (t.exitBar ?? lastBar)) - t.entryBar

export function perfSide(rep: StrategyReport, side: 'all' | 'long' | 'short'): PerfSide {
  const all = side === 'all'
  const trades = all ? rep.trades : rep.trades.filter((t) => t.dir === side)
  const closed = trades.filter((t) => !t.open)
  const wins = closed.filter((t) => t.profit > 0)
  const losses = closed.filter((t) => t.profit < 0)
  const cap = rep.summary.initialCapital || 1
  const pct = (v: number) => (v / cap) * 100
  const net = closed.reduce((s, t) => s + t.profit, 0)
  const gp = wins.reduce((s, t) => s + t.profit, 0)
  const gl = -losses.reduce((s, t) => s + t.profit, 0) || 0
  const lastBar = rep.equity.length - 1
  const equity = all ? rep.equity : sideEquity(trades, rep.equity.length, rep.summary.initialCapital)
  const ex = all
    ? {
        maxDrawdown: rep.summary.maxDrawdown,
        maxDrawdownPct: rep.summary.maxDrawdownPct,
        maxRunup: rep.summary.maxRunup,
        maxRunupPct: rep.summary.maxRunupPct,
      }
    : excursions(equity, rep.summary.initialCapital)
  const avgWin = mean(wins.map((t) => t.profit))
  // `|| 0` keeps an empty side at +0, not -0.
  const avgLoss = -mean(losses.map((t) => t.profit)) || 0
  const big = (a: StrategyTrade[], pickMax: boolean) =>
    a.length ? a.reduce((b, t) => (pickMax ? t.profit > b.profit : t.profit < b.profit) ? t : b) : null
  const lw = big(wins, true)
  const ll = big(losses, false)
  return {
    netProfit: net,
    netProfitPct: pct(net),
    grossProfit: gp,
    grossProfitPct: pct(gp),
    grossLoss: gl,
    grossLossPct: pct(gl),
    commission: trades.reduce((s, t) => s + t.commission, 0),
    ...ex,
    buyHoldPct: all ? rep.summary.buyHoldPct : null,
    ...sharpeSortino(equity, rep.barMs, rep.cfg.riskFreeRate),
    profitFactor: gl > 0 ? gp / gl : null,
    totalTrades: closed.length,
    openTrades: trades.length - closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    avgTrade: closed.length ? net / closed.length : 0,
    avgTradePct: mean(closed.map((t) => t.profitPct)),
    avgWin,
    avgWinPct: mean(wins.map((t) => t.profitPct)),
    avgLoss,
    avgLossPct: -mean(losses.map((t) => t.profitPct)) || 0,
    ratioWinLoss: avgLoss > 0 ? avgWin / avgLoss : null,
    largestWin: lw?.profit ?? 0,
    largestWinPct: lw?.profitPct ?? 0,
    largestLoss: ll?.profit ?? 0,
    largestLossPct: ll?.profitPct ?? 0,
    avgBars: mean(closed.map((t) => barsIn(t, lastBar))),
    avgBarsWin: mean(wins.map((t) => barsIn(t, lastBar))),
    avgBarsLoss: mean(losses.map((t) => barsIn(t, lastBar))),
    marginCalls: all ? rep.summary.marginCalls : trades.filter((t) => t.exitId === 'Margin call').length,
  }
}

export function performance(rep: StrategyReport): Performance {
  return {
    all: perfSide(rep, 'all'),
    long: perfSide(rep, 'long'),
    short: perfSide(rep, 'short'),
    barsPerYear: barsPerYear(rep.barMs),
  }
}

export interface TradeRow extends StrategyTrade {
  /** 1-based, in order of entry. */
  n: number
  /** Running net profit after this trade (open trades: marked). */
  cum: number
  bars: number
}

/** The trade list in chronological order with running profit. */
export function tradeRows(rep: StrategyReport): TradeRow[] {
  const lastBar = rep.equity.length - 1
  const sorted = rep.trades
    .map((t, i) => ({ t, i }))
    .sort((a, b) => a.t.entryBar - b.t.entryBar || a.i - b.i)
  let cum = 0
  return sorted.map(({ t }, k) => {
    cum += t.profit
    return { ...t, n: k + 1, cum, bars: barsIn(t, lastBar) }
  })
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}
const iso = (t?: number) => (t == null ? '' : new Date(t).toISOString())

/** List of trades as CSV (TradingView's export columns, one row per trade). */
export function tradesCsv(rep: StrategyReport): string {
  const head = [
    'Trade #',
    'Type',
    'Entry signal',
    'Entry time',
    'Entry price',
    'Exit signal',
    'Exit time',
    'Exit price',
    'Contracts',
    'Profit',
    'Profit %',
    'Cum. profit',
    'Run-up',
    'Drawdown',
    'Commission',
    'Bars',
  ]
  const rows = tradeRows(rep).map((r) =>
    [
      r.n,
      (r.dir === 'long' ? 'Long' : 'Short') + (r.open ? ' (open)' : ''),
      r.entryId,
      iso(r.entryTime),
      r.entryPrice,
      r.exitId ?? '',
      iso(r.exitTime),
      r.exitPrice ?? '',
      r.qty,
      r.profit,
      r.profitPct,
      r.cum,
      r.runup,
      r.drawdown,
      r.commission,
      r.bars,
    ]
      .map(csvCell)
      .join(','),
  )
  return [head.join(','), ...rows].join('\n')
}

/** A bar length as a timeframe label ("15m", "4h", "1D"). */
export function tfLabel(barMs: number): string {
  if (!barMs || !isFinite(barMs)) return '—'
  const m = Math.round(barMs / 60000)
  if (m < 60) return m + 'm'
  if (m < 1440) return Math.round(m / 60) + 'h'
  if (m < 10080) return Math.round(m / 1440) + 'D'
  if (m < 43200) return Math.round(m / 10080) + 'W'
  return Math.round(m / 43200) + 'M'
}
