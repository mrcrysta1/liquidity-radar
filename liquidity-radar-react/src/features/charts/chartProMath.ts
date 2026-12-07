// The pure half of the Price Action chart's MetaTrader / CoinGlass extras
// (./chartPro): the CoinGlass-style derivatives chips in the legend, the MT5
// period separators and when the Bid / Ask lines may carry axis labels.
// No DOM, no chart, no store — scripts/test-engines.mjs runs it as is.
import { cfmt, fmt, priceDecimals } from '../../utils/format.ts'

// ---------------------------------------------------------------- legend chips

/** premiumIndex row (state.fr) — only the fields the legend reads. */
export interface FundingRow {
  lastFundingRate?: string | number
  nextFundingTime?: string | number
}
/** openInterest row (state.oi), in spot units (symbolScope perUnitOi). */
export interface OiRow {
  openInterest?: string | number
}
/** globalLongShortAccountRatio row (state.ls, advancedData). */
export interface LsRow {
  ts: number
  longAccount: number
  shortAccount: number
  ratio: number
}
/** A forced order off Binance's !forceOrder@arr stream (state.liqs). */
export interface LiqRow {
  symbol: string
  side: 'BUY' | 'SELL'
  price: number
  qty: number
  ts: number
}

export interface MetricInputs {
  /** Live price of the charted market, for open interest in dollars. */
  price: number
  fr: FundingRow | null | undefined
  oi: OiRow | null | undefined
  ls: LsRow[] | null | undefined
  /** The liquidation tape and the perpetual it is matched on; null = no tape. */
  liqs: LiqRow[] | null
  liqSym: string | null
  /** When the tape started covering this market (ms), and how many rows it keeps. */
  liqSince: number
  liqCap: number
  /** Best bid / ask of the charted market's book, when there is one. */
  bid: number | null
  ask: number | null
  now: number
}

export type Tone = 'up' | 'dn' | 'flat'
export interface MetricPart {
  text: string
  tone: Tone
}
export interface MetricChip {
  key: 'oi' | 'fr' | 'ls' | 'liq' | 'spr'
  /** Long label (desktop) and short one (phones, multi-chart cells). */
  label: string
  short: string
  parts: MetricPart[]
  /** Small grey trailer: funding countdown, liquidation window. */
  sub?: string
  title: string
}

const num = (v: unknown): number => (v == null || v === '' ? NaN : Number(v))

/** "3h 12m", "12m", "45s" — a short duration for the chips. */
export function shortDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return h + 'h ' + String(m).padStart(2, '0') + 'm'
  if (m > 0) return m + 'm'
  return s + 's'
}

/** Liquidations are summed over at most this window (CoinGlass's 1h column). */
export const LIQ_WINDOW_MS = 3_600_000

/**
 * The window the liquidation totals really cover: never more than an hour,
 * never before the tape started for this market, and — once the shared tape
 * (every perpetual, capped) has rolled over — not before its oldest row.
 */
export function liqWindowStart(inp: Pick<MetricInputs, 'liqs' | 'liqSince' | 'liqCap' | 'now'>): number {
  let from = Math.max(inp.now - LIQ_WINDOW_MS, inp.liqSince)
  const liqs = inp.liqs || []
  if (liqs.length >= inp.liqCap && liqs.length) {
    let oldest = Infinity
    for (const l of liqs) if (l.ts < oldest) oldest = l.ts
    from = Math.max(from, oldest)
  }
  return Math.min(from, inp.now)
}

/**
 * The derivatives metrics CoinGlass prints in its chart legend, from what
 * this app already fetches: open interest (in dollars), the funding rate with
 * the time to the next funding, the global long/short account ratio and the
 * liquidations seen on the live tape — plus the book's spread. A metric with
 * no data is left out rather than shown as a guess.
 */
export function legendMetrics(inp: MetricInputs): MetricChip[] {
  const out: MetricChip[] = []
  const oiCoins = num(inp.oi?.openInterest)
  if (isFinite(oiCoins) && oiCoins > 0 && inp.price > 0) {
    out.push({
      key: 'oi',
      label: 'OI',
      short: 'OI',
      parts: [{ text: cfmt(oiCoins * inp.price), tone: 'flat' }],
      title: 'Open interest, Binance perpetual: ' + fmt(oiCoins, oiCoins >= 1000 ? 0 : 2) + ' coins',
    })
  }
  const rate = num(inp.fr?.lastFundingRate)
  if (isFinite(rate)) {
    const next = num(inp.fr?.nextFundingTime)
    const pct = rate * 100
    out.push({
      key: 'fr',
      label: 'Funding',
      short: 'FR',
      parts: [{ text: (pct > 0 ? '+' : pct < 0 ? '−' : '') + Math.abs(pct).toFixed(4) + '%', tone: pct > 0 ? 'up' : pct < 0 ? 'dn' : 'flat' }],
      sub: isFinite(next) && next > inp.now ? shortDuration(next - inp.now) : undefined,
      title:
        'Funding rate, Binance perpetual' +
        (isFinite(next) && next > inp.now ? ' — next funding in ' + shortDuration(next - inp.now) : '') +
        '. Positive: longs pay shorts.',
    })
  }
  const lsLast = inp.ls && inp.ls.length ? inp.ls[inp.ls.length - 1] : null
  if (lsLast && isFinite(lsLast.ratio) && lsLast.ratio > 0) {
    out.push({
      key: 'ls',
      label: 'L/S',
      short: 'L/S',
      parts: [{ text: lsLast.ratio.toFixed(2), tone: lsLast.ratio > 1 ? 'up' : lsLast.ratio < 1 ? 'dn' : 'flat' }],
      title:
        'Long/short account ratio, Binance (1h): ' +
        (lsLast.longAccount * 100).toFixed(1) +
        '% long, ' +
        (lsLast.shortAccount * 100).toFixed(1) +
        '% short',
    })
  }
  if (inp.liqs && inp.liqSym) {
    const from = liqWindowStart(inp)
    let longs = 0
    let shorts = 0
    for (const l of inp.liqs) {
      if (l.symbol !== inp.liqSym || l.ts < from) continue
      // A SELL forced order closes a long; a BUY closes a short.
      if (l.side === 'SELL') longs += l.price * l.qty
      else shorts += l.price * l.qty
    }
    const span = inp.now - from
    // "L $0 · S $0" says nothing until the tape has seen a forced order.
    if (longs + shorts > 0) out.push({
      key: 'liq',
      label: 'Liq',
      short: 'Liq',
      parts: [
        { text: 'L ' + cfmt(longs), tone: longs > 0 ? 'dn' : 'flat' },
        { text: 'S ' + cfmt(shorts), tone: shorts > 0 ? 'up' : 'flat' },
      ],
      sub: span >= 60_000 ? shortDuration(span) : undefined,
      title:
        'Liquidations on Binance ' +
        inp.liqSym +
        ' in the last ' +
        shortDuration(Math.max(span, 1000)) +
        ' (live tape since the chart opened, up to 1h): longs ' +
        cfmt(longs) +
        ', shorts ' +
        cfmt(shorts),
    })
  }
  if (inp.bid != null && inp.ask != null && inp.bid > 0 && inp.ask >= inp.bid) {
    const d = priceDecimals(inp.ask)
    const spread = inp.ask - inp.bid
    const mid = (inp.ask + inp.bid) / 2
    out.push({
      key: 'spr',
      label: 'Spread',
      short: 'Spr',
      parts: [{ text: fmt(spread, d), tone: 'flat' }],
      title:
        'Best bid ' +
        fmt(inp.bid, d) +
        ' · best ask ' +
        fmt(inp.ask, d) +
        ' (' +
        ((spread / mid) * 1e4).toFixed(2) +
        ' bps)',
    })
  }
  return out
}

/**
 * The best bid and ask of a book, when they are believable for a market
 * trading at `price`: a book left over from the previous coin (the depth
 * stream reconnects after a switch) sits far away and is ignored.
 */
export function bestBidAsk(
  book: { bids: Array<Array<number | string>>; asks: Array<Array<number | string>> } | null | undefined,
  price: number,
): { bid: number; ask: number } | null {
  const bid = Number(book?.bids?.[0]?.[0])
  const ask = Number(book?.asks?.[0]?.[0])
  if (!(bid > 0) || !(ask > 0) || ask < bid || !(price > 0)) return null
  const mid = (bid + ask) / 2
  if (Math.abs(mid - price) / price > 0.02) return null
  return { bid, ask }
}

// ---------------------------------------------------------- period separators

export type PeriodKind = 'day' | 'week' | 'month' | 'year'
const HOUR = 3_600_000
const DAY = 24 * HOUR

/**
 * MetaTrader's period separators: a line at each day on M1–H1, each week on
 * H2–H12, each month on D1 and each year above that.
 */
export function periodKind(barMs: number): PeriodKind | null {
  if (!(barMs > 0)) return null
  if (barMs <= HOUR) return 'day'
  if (barMs < DAY) return 'week'
  if (barMs < 7 * DAY) return 'month'
  return 'year'
}

/**
 * Which period the bar opening at `ms` falls in, on the chart's wall clock
 * (`offsetMin` ahead of UTC). Weeks start on Monday, as MetaTrader's do.
 */
export function periodKey(ms: number, kind: PeriodKind, offsetMin: number): number {
  const d = new Date(ms + offsetMin * 60_000)
  switch (kind) {
    case 'day':
      return Math.floor((ms + offsetMin * 60_000) / DAY)
    case 'week': {
      const day = Math.floor((ms + offsetMin * 60_000) / DAY)
      // 1970-01-01 was a Thursday: shift so weeks roll over on Monday.
      return Math.floor((day + 3) / 7)
    }
    case 'month':
      return d.getUTCFullYear() * 12 + d.getUTCMonth()
    default:
      return d.getUTCFullYear()
  }
}

/** Indices in `times` (ms, ascending) where a new period starts. */
export function periodBreaks(
  times: number[],
  kind: PeriodKind,
  offsetOf: (ms: number) => number,
  from = 1,
  to = times.length - 1,
): number[] {
  const out: number[] = []
  const lo = Math.max(1, from)
  const hi = Math.min(times.length - 1, to)
  if (hi < lo) return out
  let prev = periodKey(times[lo - 1], kind, offsetOf(times[lo - 1]))
  for (let i = lo; i <= hi; i++) {
    const k = periodKey(times[i], kind, offsetOf(times[i]))
    if (k !== prev) out.push(i)
    prev = k
  }
  return out
}

// ------------------------------------------------------------ bid / ask lines

/**
 * Whether a Bid or Ask axis label has room of its own: lightweight-charts
 * stacks colliding labels, which would push the bar countdown (hung under
 * the last-price label) off its price. Closer than this, the dotted line
 * alone marks the level and the legend's Spread chip carries the numbers.
 */
export function sideLabelFits(yLine: number | null, yLast: number | null, labelH: number): boolean {
  if (yLine == null || yLast == null) return false
  return Math.abs(yLine - yLast) >= labelH * 2.2
}

/** Pixels a Bid / Ask line must sit from the last-price line to be drawn. */
export const SIDE_LINE_MIN_PX = 3
/**
 * Whether a Bid or Ask line is drawn at all. A tight book (BTC's 0.01) puts
 * it on the very pixel row of the last-price line, where the two dotted
 * patterns merged into one solid red-green stroke that hid the last-price
 * line's colour. Within a few pixels the last-price line stands for both.
 */
export function sideLineFits(yLine: number | null, yLast: number | null): boolean {
  if (yLine == null) return false
  if (yLast == null) return true
  return Math.abs(yLine - yLast) >= SIDE_LINE_MIN_PX
}
