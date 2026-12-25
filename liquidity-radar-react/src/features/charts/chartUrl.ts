// The chart's address: /c/<coin>?tf=<interval>, also /chart/<coin>.
//
// Pure — no DOM, no store — so the website (./chartRoute reads location),
// the Android app (an App Link handed to native.ts) and the tests all parse
// one way. A coin is resolved against the app's own catalogue (constants/
// market COINS plus the Yahoo instruments); anything else is left out so the
// app simply keeps the coin it was on. The interval must be an id the
// timeframe catalogue knows (services/timeframe), '1M' month and '1m' minute
// being different ids.
import { COINS } from '../../constants/market'
import { isInstrument } from '../../constants/instruments'
import { isTf } from '../../services/timeframe'
import { baseOf } from '../../utils/coins'
import { CHART_STYLES } from './chartStyle'

export interface ChartRoute {
  /** The app symbol (BTCUSDT, XAUUSD…); absent when the slug is not a known coin. */
  symbol?: string
  /** A catalogue interval id; absent when `tf` is missing or unknown. */
  tf?: string
  /** A chart style id (candle, heikin…) from ?style=; absent when missing or unknown. */
  style?: string
}

/** What the parser resolves against — injected so the parser stays pure. */
export interface ChartUrlKnown {
  /** A slug from the path (btc, BTCUSDT, xau-usd) → the app symbol, or null. */
  symbolOf(slug: string): string | null
  /** True for an interval id the app can chart. */
  isTf(id: string): boolean
  /** True for a chart style id (chartStyle CHART_STYLES); a parser without it ignores ?style=. */
  isStyle?(id: string): boolean
}

/** The app's catalogue: COINS by base or full pair, and the Yahoo instruments. */
export const appKnown: ChartUrlKnown = {
  symbolOf(slug) {
    const s = slug.trim().toUpperCase().replace(/-/g, '')
    if (!s) return null
    if (COINS[s]) return COINS[s].sym
    for (const k in COINS) if (COINS[k].sym === s) return s
    if (isInstrument(s)) return s
    return null
  },
  isTf,
  isStyle: (id) => CHART_STYLES.some((s) => s.id === id),
}

// /c/BTC, /c/BTC/, /chart/eth; anything after the slug is ignored.
const CHART_PATH = /^\/(?:c|chart)(?:\/([^/]*).*)?$/i

/** True for a path the chart owns (/c/…, /chart/…). */
export function isChartPath(pathname: string): boolean {
  return CHART_PATH.test(pathname)
}

/**
 * The coin and interval a chart URL asks for, or null when the path is not a
 * chart address at all. A chart address with an unknown coin or interval
 * returns the route without that field: the app keeps its current one.
 */
export function parseChartUrl(pathname: string, search: string, known: ChartUrlKnown): ChartRoute | null {
  const m = CHART_PATH.exec(pathname)
  if (!m) return null
  const out: ChartRoute = {}
  let slug = m[1] || ''
  try {
    slug = decodeURIComponent(slug)
  } catch {
    /* a malformed escape: taken as written */
  }
  const symbol = slug ? known.symbolOf(slug) : null
  if (symbol) out.symbol = symbol
  let q: URLSearchParams
  try {
    q = new URLSearchParams(search)
  } catch {
    return out
  }
  const raw = (q.get('tf') || '').trim()
  if (raw) {
    // Exact ids first: '1M' is the month, so case is only folded as a fallback ('15M' → '15m').
    if (known.isTf(raw)) out.tf = raw
    else if (known.isTf(raw.toLowerCase())) out.tf = raw.toLowerCase()
  }
  // Share links carry the chart style too (the camera menu's "Copy link").
  const style = (q.get('style') || '').trim().toLowerCase()
  if (style && known.isStyle?.(style)) out.style = style
  return out
}

/**
 * The shareable address of a chart: /c/BTC?tf=15m, plus &style=heikin when
 * a known style is given. A coin outside the catalogue has no address the
 * parser could read back, so it gets the home path — the address bar then
 * shows nothing that would open the wrong chart.
 */
export function chartUrlFor(symbol: string, tf: string, known: ChartUrlKnown = appKnown, style?: string): string {
  const base = symbol ? baseOf(symbol) : ''
  if (!base || known.symbolOf(base) !== symbol) return '/'
  const q: string[] = []
  if (tf && known.isTf(tf)) q.push('tf=' + encodeURIComponent(tf))
  if (style && known.isStyle?.(style)) q.push('style=' + encodeURIComponent(style))
  return '/c/' + encodeURIComponent(base) + (q.length ? '?' + q.join('&') : '')
}
