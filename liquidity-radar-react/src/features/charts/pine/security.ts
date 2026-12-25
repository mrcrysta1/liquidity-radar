// request.security() support — the pure half (Node runs it in the tests).
//
// How a call is served:
//  1. The runtime meets `request.security(sym, tf, expr)` and, when that
//     symbol/interval is not the chart's own and no bars were supplied for
//     it, returns na and reports the key (securityNeeds).
//  2. The page (./indicator, main thread) fetches those bars through the
//     app's market services (./securityFeed) and runs the script again with them.
//  3. The runtime then runs the same script once more over the requested
//     bars, capturing `expr` at every call site, and lines those values up
//     with the chart's bars by time — without lookahead by default: a
//     higher-timeframe value appears on the chart bar where its bar closes,
//     and only the last (live) chart bar sees the still-forming one.
//
// Symbols: TradingView spellings resolve through constants/instruments
// resolveTvSymbol — Binance pairs (any crypto exchange prefix), Yahoo
// instruments (OANDA:XAUUSD, TVC:DXY, SP:SPX, FX pairs, listed stocks),
// CoinGecko globals (CRYPTOCAP:BTC.D, current value only) and FRED economic
// series (ECONOMICS:USGDP, see ./economic). A ticker.* tag ("@ha:BINANCE:BTCUSDT")
// asks for derived bars built from the base candles (deriveTicker).
//
// Limits: bars come from one fetch of at most 5000, so a much lower
// timeframe than the chart's covers only the recent part of it. Nested
// request.security inside the requested expression returns na.
import { resolveTvSymbol } from '../../../constants/instruments.ts'
import { heikinAshi } from '../series/heikinAshi.ts'
import { buildRenko } from '../series/renko.ts'
import { buildLineBreak } from '../series/lineBreak.ts'
import { buildKagi } from '../series/kagi.ts'
import { buildPointFigure } from '../series/pointFigure.ts'
import { atrSeries } from '../../../utils/indicators.ts'

export interface SecBar {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
}

/** Bars a feed could not load: an empty list carrying the reason (the runtime warns instead of waiting). */
export interface SecBars extends Array<SecBar> {
  failed?: string
}
export function failedBars(reason: string): SecBars {
  const out: SecBars = []
  out.failed = reason
  return out
}

// ---- ticker.* tags -------------------------------------------------------
export type TickerKind = 'ha' | 'renko' | 'lb' | 'kagi' | 'pnf'
export interface TickerTag {
  kind: TickerKind
  params: string[]
}
/** How many ':'-separated parameters follow the base symbol for each kind. */
const TAG_PARAMS: Record<TickerKind, number> = { ha: 0, renko: 2, lb: 1, kagi: 1, pnf: 4 }

/** "@renko:BINANCE:BTCUSDT:ATR:14" — ticker.renko(...) and friends return these. */
export function tagTicker(kind: TickerKind, base: string, params: string[] = []): string {
  const want = TAG_PARAMS[kind]
  const p = params.slice(0, want)
  while (p.length < want) p.push('')
  return '@' + kind + ':' + stripTag(base) + (want ? ':' + p.join(':') : '')
}

/** The tag and the base tickerid of a (possibly tagged) symbol string. */
export function parseTicker(s: string): { tag: TickerTag | null; base: string } {
  const str = String(s ?? '')
  const m = /^@(ha|renko|lb|kagi|pnf):(.*)$/.exec(str)
  if (!m) return { tag: null, base: str }
  const kind = m[1] as TickerKind
  const want = TAG_PARAMS[kind]
  const parts = m[2].split(':')
  const params = want ? parts.splice(Math.max(1, parts.length - want), want) : []
  return { tag: { kind, params }, base: parts.join(':') }
}
export const stripTag = (s: string): string => parseTicker(s).base
/** The tag as a key fragment ("renko:ATR:14"), '' for an untagged symbol. */
export const tagKey = (tag: TickerTag | null): string => (tag ? [tag.kind, ...tag.params].join(':') : '')

/**
 * "BINANCE:ethusdt" → "ETHUSDT", "TVC:GOLD" → "XAUUSD", "BTCUSDT.P" →
 * "BTCUSDT". A tag is dropped first. Spellings no source carries come back
 * as their bare upper-case text (the runtime reports those as an error).
 */
export function normSymbol(s: string): string {
  const base = stripTag(String(s || '')).trim()
  const r = resolveTvSymbol(base)
  if (r) return r.sym
  return base.split(':').pop()!.trim().toUpperCase()
}

/**
 * A Pine timeframe in canonical spelling: minutes as a number ("60"), then
 * "30S", "D" / "3D", "W", "M" / "3M". null when it cannot be read.
 */
export function normTf(tf: string): string | null {
  const s = String(tf || '').trim()
  const m = /^(\d*)([SDWMH]?)$/i.exec(s)
  if (!m || (!m[1] && !m[2])) return null
  const n = m[1] ? Number(m[1]) : 1
  if (!(n >= 1)) return null
  const u = m[2].toUpperCase()
  if (!u) return String(n)
  if (u === 'H') return String(n * 60)
  if (u === 'S') return n + 'S'
  return n === 1 ? u : n + u
}

/** Milliseconds per bar of a canonical timeframe (months nominal, 30 days). */
export function tfMs(tf: string): number {
  const m = /^(\d*)([SDWM]?)$/.exec(tf)
  if (!m) return 0
  const n = m[1] ? Number(m[1]) : 1
  switch (m[2]) {
    case 'S':
      return n * 1000
    case 'D':
      return n * 86400000
    case 'W':
      return n * 7 * 86400000
    case 'M':
      return n * 30 * 86400000
    default:
      return n * 60000
  }
}

/** The app's interval id for a canonical Pine timeframe ("240" → "4h"). */
export function appTf(tf: string): string {
  const m = /^(\d*)([SDWM]?)$/.exec(tf)
  if (!m) return ''
  const n = m[1] ? Number(m[1]) : 1
  switch (m[2]) {
    case 'S':
      return n + 's'
    case 'D':
      return n + 'd'
    case 'W':
      return n + 'w'
    case 'M':
      return n + 'M'
  }
  if (n % 1440 === 0) return n / 1440 + 'd'
  if (n % 60 === 0) return n / 60 + 'h'
  return n + 'm'
}

/**
 * The feed key of the base bars a symbol/interval needs ("ETHUSDT|240"):
 * a ticker.* tag does not change what is fetched, only what is derived.
 */
export const securityKey = (symbol: string, tf: string) => normSymbol(symbol) + '|' + tf

/**
 * For each chart bar, the index of the requested bar whose value it shows
 * (-1: none yet).
 *
 * - lookahead off (default): the newest requested bar that has closed by
 *   the chart bar's close; on the last chart bar, the requested bar it sits
 *   in (the live, still-forming value — what TradingView shows in realtime).
 * - lookahead on: the requested bar the chart bar opens in.
 * - gaps on: a value only on the chart bar where it first appears.
 *
 * Economic series (request.economic) arrive here already re-dated to their
 * release (./economic lagEconomicBars, one period after the date FRED
 * prints) and take the lookahead branch: "the observation released on or
 * before this bar's open", so no unreleased figure is reachable.
 */
export function alignSecurity(
  chart: Array<{ t: number }>,
  req: Array<{ t: number }>,
  reqStepMs: number,
  lookahead = false,
  gaps = false,
): Int32Array {
  const n = chart.length
  const m = req.length
  const out = new Int32Array(n).fill(-1)
  if (!n || !m) return out
  const chartStep = n > 1 ? chart[n - 1].t - chart[n - 2].t : reqStepMs
  const closeOf = (j: number) => (j + 1 < m ? req[j + 1].t : req[j].t + reqStepMs)
  let j = -1
  let prev = -1
  for (let i = 0; i < n; i++) {
    const t = chart[i].t
    let k: number
    if (lookahead) {
      while (j + 1 < m && req[j + 1].t <= t) j++
      k = j
    } else {
      const close = i + 1 < n ? chart[i + 1].t : t + chartStep
      while (j + 1 < m && closeOf(j + 1) <= close) j++
      k = j
      if (i === n - 1 && j + 1 < m && req[j + 1].t <= t) k = j + 1
    }
    if (gaps && k === prev) out[i] = -1
    else out[i] = k
    prev = k
  }
  return out
}

// ---- CRYPTOCAP:* from CoinGecko's /global payload --------------------------
export const COINGECKO_GLOBAL = 'https://api.coingecko.com/api/v3/global'
export interface CoinGeckoGlobal {
  data?: { total_market_cap?: { usd?: number }; market_cap_percentage?: Record<string, number> }
}
/** The CRYPTOCAP figure (dominance in %, TOTAL* in $) from CoinGecko's /global payload; NaN when it is not there. */
export function cryptocapValue(symbol: string, g: CoinGeckoGlobal | null | undefined): number {
  const d = g?.data
  const total = Number(d?.total_market_cap?.usd)
  const pct = (k: string) => Number(d?.market_cap_percentage?.[k])
  switch (symbol.replace(/^CRYPTOCAP:/, '')) {
    case 'TOTAL':
      return total
    case 'TOTAL2':
      return total * (1 - pct('btc') / 100)
    case 'TOTAL3':
      return total * (1 - (pct('btc') + pct('eth')) / 100)
    case 'BTC.D':
      return pct('btc')
    case 'ETH.D':
      return pct('eth')
    case 'USDT.D':
      return pct('usdt')
  }
  return NaN
}

// ---- request.security_lower_tf: intrabars per chart bar --------------------
/**
 * Bounds of the intrabars inside each chart bar: intrabars [b[i], b[i+1])
 * open at or after chart bar i and before bar i+1 (the last bar runs to its
 * own close). Both lists oldest first. A chart bar with no intrabar data
 * (the feed's window does not reach that far back) has an empty range.
 */
export function groupIntrabars(chart: Array<{ t: number }>, intra: Array<{ t: number }>, chartStepMs?: number): Int32Array {
  const n = chart.length
  const b = new Int32Array(n + 1)
  if (!n) return b
  const step = chartStepMs || (n > 1 ? chart[n - 1].t - chart[n - 2].t : 60000)
  let j = 0
  const m = intra.length
  for (let i = 0; i < n; i++) {
    // Intrabars older than this chart bar (before the first one) are skipped.
    while (j < m && intra[j].t < chart[i].t) j++
    b[i] = j
    const end = i + 1 < n ? chart[i + 1].t : chart[i].t + step
    while (j < m && intra[j].t < end) j++
  }
  b[n] = j
  return b
}
/** The intrabars of chart bar `i` as [from, to) over the lower-timeframe list. */
export const intrabarRange = (bounds: Int32Array, i: number): [number, number] => [bounds[i] ?? 0, bounds[i + 1] ?? bounds[i] ?? 0]

// ---- ticker.* derived bars ---------------------------------------------------
/** ATR(len) of the closed bars, for ticker.renko(…, "ATR", len) / pointfigure. */
function atrBox(bars: SecBar[], len: number): number {
  const closed = bars.length > 1 ? bars.slice(Math.max(0, bars.length - 301), -1) : bars
  const a = atrSeries(closed, Math.max(1, Math.round(len) || 14))
  const v = a[a.length - 1]
  return v != null && v > 0 ? v : (bars[bars.length - 1]?.c ?? 0) * 0.002
}
/**
 * The bars a tagged ticker stands for, built from the base candles with the
 * chart's own series builders. Renko / P&F sizes: "ATR" → ATR(param) of the
 * closed bars, "Traditional" → the fixed box param.
 */
export function deriveTicker(tag: TickerTag, base: SecBar[]): SecBar[] {
  const p = tag.params
  const n = (i: number, def: number) => {
    const v = Number(p[i])
    return Number.isFinite(v) && v > 0 ? v : def
  }
  const box = (styleAt: number, paramAt: number) =>
    /^trad/i.test(p[styleAt] || '') ? n(paramAt, atrBox(base, 14)) : atrBox(base, n(paramAt, 14))
  switch (tag.kind) {
    case 'ha':
      return heikinAshi(base)
    case 'renko':
      return buildRenko(base, box(0, 1))
    case 'lb':
      return buildLineBreak(base, n(0, 3))
    case 'kagi':
      // TradingView's reversal is a price amount (not a percentage).
      return buildKagi(base, n(0, atrBox(base, 14)), false).map(({ t, o, h, l, c, v }) => ({ t, o, h, l, c, v }))
    case 'pnf':
      // params: source, style, param, reversal — the source is always hl here.
      return buildPointFigure(base, box(1, 2), n(3, 3)).map(({ t, o, h, l, c, v }) => ({ t, o, h, l, c, v }))
  }
}
