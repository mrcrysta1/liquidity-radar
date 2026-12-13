// Multi-timeframe confluence: fetches native-interval candles for the charted
// coin across a ladder of timeframes and scores each with a few explainable
// indicator reads, so a trader can see whether timeframes agree without
// switching between them one at a time.
//
// The layout follows the usual MTF dashboard: indicators down the side,
// timeframes across, each cell +1 / 0 / −1, then a weighted consensus row in
// which higher timeframes count for more. Three rules keep it honest:
//  - CLOSED BARS ONLY. A still-forming bar (above all a 4h or 1D one) repaints
//    until it closes; its read is kept apart as `forming`, never scored.
//  - It follows the chart. The coin and interval are read from the same
//    source of truth the chart uses (state.symbol, the timeframe store) every
//    time it starts or refreshes, so a deep link (/c/ETH?tf=15m), the coin
//    picker or a reload can never leave another coin's rows on screen.
//  - The indicators are correlated (all of them are built from the same
//    closes), so five green cells are one opinion said five ways, not five
//    confirmations. The UI says so.
import { fetchKlineRows } from '../../services/failover'
import { isInstrument } from '../../constants/instruments'
import { atrSeries, calcMACD, calcRSI, emaArr } from '../../utils/indicators'
import { state } from '../../services/store'
import { BASE_MS, tfDef } from '../../services/timeframe'
import { exchangeNow } from '../../services/exchangeClock'
import { getTimeframe, subscribeTimeframe } from '../charts/timeframes'
import { poll } from '../../services/pollScheduler'

export type Verdict = 'bull' | 'bear' | 'neutral'
/** One indicator's vote on one timeframe. */
export type Vote = 1 | 0 | -1

export const INDICATORS = ['ema', 'price', 'macd', 'rsi', 'st'] as const
export type IndicatorId = (typeof INDICATORS)[number]
export const INDICATOR_LABEL: Record<IndicatorId, string> = {
  ema: 'EMA 20/50',
  price: 'Price vs EMA20',
  macd: 'MACD hist',
  rsi: 'RSI 14',
  st: 'SuperTrend',
}

/** The raw numbers behind one timeframe's votes (shown in the cell tooltips). */
export interface TfScore {
  verdict: Verdict
  /** Net vote, −1…+1 (sum of the votes ÷ number of indicators). */
  score: number
  votes: Record<IndicatorId, Vote>
  rsi: number
  macdHist: number
  /** Last close vs EMA20, in percent. */
  trendPct: number
  /** EMA20 vs EMA50, in percent. */
  emaGapPct: number
  /** SuperTrend(10, 3) direction: 1 up, −1 down. */
  stDir: 1 | -1
  close: number
}

export interface ConfluenceRow extends TfScore {
  tf: string
  loading: boolean
  /** Open time of the last CLOSED bar scored. */
  barTime: number
  /** The still-forming bar's read, for reference only (it can still flip). */
  forming: Verdict | null
}

// Native REST intervals only — the app's custom resampled timeframes (5s,
// 45m, 3h…) don't exist server-side.
const NATIVE_TFS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w']
const FETCH_BARS = 200
const MIN_BARS = 60

const msOf = (tf: string) => BASE_MS[tf] || 0

/**
 * The timeframe ladder for a chart interval: the chart's own (or the next
 * native one up), the next two higher, then 4h and 1D as the anchors every
 * intraday read should be checked against — deduplicated and in order. An
 * intraday chart therefore always sees up to 4h/1D (15m → 15m 30m 1h 4h 1d).
 */
export function timeframesFor(chartTf: string): string[] {
  const def = tfDef(chartTf)
  if (!BASE_MS[def.base]) return ['1d', '3d', '1w'] // a calendar month: nothing native is longer
  const chartMs = (BASE_MS[def.base] || 60000) * def.factor
  const start = NATIVE_TFS.findIndex((tf) => msOf(tf) >= chartMs)
  if (start === -1) return ['1d', '3d', '1w']
  const picked = NATIVE_TFS.slice(start, start + 3)
  for (const anchor of ['4h', '1d']) if (msOf(anchor) >= chartMs) picked.push(anchor)
  // From 1D up there are no anchors above: fill to three with the next ones.
  for (let i = start + 3; picked.length < 3 && i < NATIVE_TFS.length; i++) picked.push(NATIVE_TFS[i])
  return [...new Set(picked)].sort((a, b) => msOf(a) - msOf(b))
}

/** SuperTrend(period, mult) direction of the last bar: 1 up, −1 down. */
export function superTrendDir(
  bars: Array<{ h: number; l: number; c: number }>,
  period = 10,
  mult = 3,
): 1 | -1 {
  const atr = atrSeries(bars, period)
  let dir: 1 | -1 = 1
  let upper = Infinity
  let lower = -Infinity
  for (let i = 0; i < bars.length; i++) {
    const a = atr[i]
    if (a == null) continue
    const mid = (bars[i].h + bars[i].l) / 2
    const bu = mid + mult * a
    const bl = mid - mult * a
    const prevC = i ? bars[i - 1].c : bars[i].c
    upper = bu < upper || prevC > upper ? bu : upper
    lower = bl > lower || prevC < lower ? bl : lower
    if (dir === 1 && bars[i].c < lower) dir = -1
    else if (dir === -1 && bars[i].c > upper) dir = 1
  }
  return dir
}

/**
 * Scores one timeframe's closed bars. Each indicator casts one vote:
 *  - EMA 20/50: EMA20 above / below EMA50 (dead band 0.05%)
 *  - Price vs EMA20: last close above / below EMA20 (dead band 0.05%)
 *  - MACD(12,26,9) histogram above / below zero
 *  - RSI 14: above 55 bullish, below 45 bearish, between neutral
 *  - SuperTrend(10, 3) direction
 * The timeframe reads bullish / bearish when the net vote is at least two.
 */
export function scoreBars(bars: Array<{ h: number; l: number; c: number }>): TfScore {
  const closes = bars.map((b) => b.c)
  const rsi = calcRSI(closes)
  const macd = calcMACD(closes)
  const e20 = emaArr(closes, 20)
  const e50 = emaArr(closes, 50)
  const close = closes[closes.length - 1]
  const ema20 = e20[e20.length - 1]
  const ema50 = e50[e50.length - 1]
  const trendPct = (close / ema20 - 1) * 100 || 0
  const emaGapPct = (ema20 / ema50 - 1) * 100 || 0
  const stDir = superTrendDir(bars)
  const band = (v: number, dead: number): Vote => (v > dead ? 1 : v < -dead ? -1 : 0)
  const votes: Record<IndicatorId, Vote> = {
    ema: band(emaGapPct, 0.05),
    price: band(trendPct, 0.05),
    macd: macd.hist > 0 ? 1 : macd.hist < 0 ? -1 : 0,
    rsi: rsi > 55 ? 1 : rsi < 45 ? -1 : 0,
    st: stDir,
  }
  const net = INDICATORS.reduce((s, k) => s + votes[k], 0)
  const verdict: Verdict = net >= 2 ? 'bull' : net <= -2 ? 'bear' : 'neutral'
  return { verdict, score: net / INDICATORS.length, votes, rsi, macdHist: macd.hist, trendPct, emaGapPct, stDir, close }
}

/** Drops the still-forming last row ([openTime, o, h, l, c, v]) by the exchange's clock. */
export function closedRows(rows: number[][], tf: string, now = exchangeNow()): { closed: number[][]; forming: number[] | null } {
  const ms = msOf(tf)
  const last = rows[rows.length - 1]
  if (!last || !ms) return { closed: rows, forming: null }
  return Number(last[0]) + ms > now ? { closed: rows.slice(0, -1), forming: last } : { closed: rows, forming: null }
}

export interface Consensus {
  /** Weighted net vote, −100…+100 (higher timeframes weigh more). */
  pct: number
  verdict: Verdict
  bulls: number
  bears: number
  loaded: number
  /** Agreement needed for a signal: three of four, or ¾ of the ladder. */
  need: number
  /** Set only when enough timeframes agree; otherwise no signal. */
  signal: Verdict | null
  /** Each loaded timeframe's weight (sums to 1). */
  weights: Record<string, number>
}

/**
 * Weighted consensus across loaded timeframes. Weights rise with the
 * timeframe (1, 2, 3… normalised: on four columns 0.1 / 0.2 / 0.3 / 0.4), and
 * a long/short signal needs at least ¾ of the timeframes (minimum three)
 * pointing the same way.
 */
export function consensus(rows: Array<Pick<ConfluenceRow, 'tf' | 'loading' | 'verdict' | 'score'>>): Consensus {
  const loaded = rows.filter((r) => !r.loading).sort((a, b) => msOf(a.tf) - msOf(b.tf))
  const total = (loaded.length * (loaded.length + 1)) / 2
  const weights: Record<string, number> = {}
  let pct = 0
  loaded.forEach((r, i) => {
    weights[r.tf] = (i + 1) / total
    pct += weights[r.tf] * r.score * 100
  })
  const bulls = loaded.filter((r) => r.verdict === 'bull').length
  const bears = loaded.filter((r) => r.verdict === 'bear').length
  const need = Math.max(3, Math.ceil(loaded.length * 0.75))
  const signal: Verdict | null =
    loaded.length >= 3 && bulls >= need ? 'bull' : loaded.length >= 3 && bears >= need ? 'bear' : null
  const verdict: Verdict = pct >= 20 ? 'bull' : pct <= -20 ? 'bear' : 'neutral'
  return { pct: loaded.length ? pct : 0, verdict, bulls, bears, loaded: loaded.length, need, signal, weights }
}

// ---- live store ----------------------------------------------------------

let symbol = ''
let chartTf = ''
let TFS: string[] = []
let rows: ConfluenceRow[] = []

function blankRow(tf: string): ConfluenceRow {
  return {
    tf,
    loading: true,
    verdict: 'neutral',
    score: 0,
    votes: { ema: 0, price: 0, macd: 0, rsi: 0, st: 1 },
    rsi: 50,
    macdHist: 0,
    trendPct: 0,
    emaGapPct: 0,
    stDir: 1,
    close: 0,
    barTime: 0,
    forming: null,
  }
}

type Listener = () => void
const listeners: Listener[] = []
function emit(): void {
  listeners.slice().forEach((fn) => fn())
}
export function onConfluenceChange(fn: Listener): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

export function getConfluenceRows(): ConfluenceRow[] {
  return rows
}
/** The coin the rows belong to ('' before the first start). */
export function getConfluenceSymbol(): string {
  return symbol
}

async function loadOne(sym: string, tf: string): Promise<void> {
  // Yahoo-priced instruments are on no kline venue: bail rather than 400
  // once per timeframe on every symbol switch.
  if (isInstrument(sym)) return
  try {
    const data = await fetchKlineRows(sym, tf, FETCH_BARS)
    if (sym !== symbol || !TFS.includes(tf)) return // superseded mid-flight
    const { closed, forming } = closedRows(data, tf)
    if (closed.length < MIN_BARS) return
    const bars = (rs: number[][]) => rs.map((k) => ({ h: Number(k[2]), l: Number(k[3]), c: Number(k[4]) }))
    const s = scoreBars(bars(closed))
    const i = rows.findIndex((r) => r.tf === tf)
    if (i === -1) return
    rows = rows.slice()
    rows[i] = {
      ...s,
      tf,
      loading: false,
      barTime: Number(closed[closed.length - 1][0]),
      forming: forming ? scoreBars(bars(closed.concat([forming]))).verdict : null,
    }
    emit()
  } catch (e) {
    console.warn('confluence', tf, e)
  }
}

let started = false
const REFRESH_MS = 30_000

function reset(sym: string, tf: string): void {
  symbol = sym
  chartTf = tf
  TFS = timeframesFor(tf)
  rows = TFS.map(blankRow)
  emit()
}

/**
 * Re-reads the chart's coin and interval and resets the rows if either moved
 * (whatever moved them: a deep link applied before boot, the picker, a
 * popout); then refreshes. Runs on start and on every poll.
 */
export function syncConfluence(): void {
  const sym = state.symbol
  const tf = getTimeframe()
  if (sym !== symbol || tf !== chartTf) reset(sym, tf)
  refreshAll()
}

export function startConfluence(): void {
  if (started) return
  started = true
  syncConfluence()
  poll(syncConfluence, REFRESH_MS)
  subscribeTimeframe(() => {
    if (getTimeframe() !== chartTf) syncConfluence()
  })
}

/** Called by setSymbol: the new coin's rows start empty at once. */
export function resetConfluence(sym: string): void {
  if (!started) return // startConfluence reads the coin itself
  reset(sym, getTimeframe())
  refreshAll()
}

function refreshAll(): void {
  const sym = symbol
  TFS.forEach((tf) => void loadOne(sym, tf))
}

/** Overall read: the weighted consensus across the rows that have loaded. */
export function confluenceSummary(): Verdict {
  return consensus(rows).verdict
}

/** Test hook: forget everything, as on a fresh page. */
export function _resetConfluenceForTest(): void {
  started = false
  symbol = ''
  chartTf = ''
  TFS = []
  rows = []
}
