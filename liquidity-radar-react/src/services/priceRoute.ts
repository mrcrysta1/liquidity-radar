// Which market the main chart's prices come from: Binance spot, or the coin's
// USDⓈ-M perpetual (the chart setting "Price source"). Most users trade the
// perpetual, which sits at a basis to spot, so with "Perp" the chart, the hero
// and the live tape show the price their exchange shows.
//
// Pure: no DOM, no network, no state. services/priceSource holds the setting
// and the list of listed perpetuals and asks this module for the route.
import { futuresSymbolOf } from './symbolScope.ts'
import { isInstrument } from '../constants/instruments.ts'
import { isSynthetic } from './syntheticSymbol.ts'

export type PriceSource = 'spot' | 'perp'

export interface PriceRoute {
  /** Where the bars and streams come from. */
  source: PriceSource
  /** The exchange symbol to ask for: the perpetual's (BTCUSDT on fapi) or the spot pair's. */
  sym: string
  /** Legend tag: 'PERP', 'SPOT', or '' for markets the setting does not apply to (gold, FX, ratios). */
  tag: '' | 'SPOT' | 'PERP'
}

/**
 * Native intervals the USDⓈ-M market serves (fapi klines, fstream kline
 * streams, Bybit linear, OKX swap). Seconds are spot-only: a 1s-based chart
 * stays on spot whatever the setting says.
 */
const PERP_BASES = new Set(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '8h', '12h', '1d', '3d', '1w', '1M'])

/** True when the perpetual market serves `base` natively. */
export function perpServesBase(base: string): boolean {
  return PERP_BASES.has(base)
}

/**
 * The route for `sym` (an app symbol: BTCUSDT, XAUUSD, BTCUSDT/ETHUSDT) on
 * base interval `base`, given what the user asked for and which perpetuals
 * Binance lists (null while that list is unknown).
 *
 * Falls back to spot, silently, when: spot was asked for; the symbol is an
 * instrument or a ratio (they have their own feeds); the coin trades on
 * futures only as a 1000-unit contract (1000PEPEUSDT: a different price unit
 * from the chart's); Binance lists no such perpetual, or the list is not known
 * yet; or the interval is one futures does not serve (seconds).
 */
export function routeFor(
  sym: string,
  base: string,
  want: PriceSource,
  listed: ReadonlySet<string> | null,
): PriceRoute {
  const s = String(sym || '').toUpperCase()
  if (!s || isInstrument(s) || isSynthetic(s)) return { source: 'spot', sym: s, tag: '' }
  const spot: PriceRoute = { source: 'spot', sym: s, tag: 'SPOT' }
  if (want !== 'perp' || !listed || !perpServesBase(base)) return spot
  const fut = futuresSymbolOf(s)
  if (!fut || fut.mult !== 1 || !listed.has(fut.sym)) return spot
  return { source: 'perp', sym: fut.sym, tag: 'PERP' }
}

/**
 * Suffix that keeps a series' cached and stored bars apart by source:
 * '' for spot (so existing spot keys stay valid), '|perp' for the perpetual.
 */
export function sourceSuffix(source: PriceSource): string {
  return source === 'perp' ? '|perp' : ''
}

/**
 * The perpetual symbols out of fapi's /fapi/v1/ticker/price (all symbols)
 * answer: USDT-margined, perpetual-looking names only (quarterly contracts
 * carry an _YYMMDD suffix and are left out). Empty for anything malformed.
 */
export function perpSymbolsFrom(body: unknown): Set<string> {
  const out = new Set<string>()
  if (!Array.isArray(body)) return out
  for (const r of body) {
    const s = r && typeof r === 'object' ? (r as { symbol?: unknown }).symbol : null
    if (typeof s === 'string' && /^[A-Z0-9]{2,30}USDT$/.test(s)) out.add(s)
  }
  return out
}
