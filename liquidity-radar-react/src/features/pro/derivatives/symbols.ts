// Per-venue contract names for one coin. Low-priced coins trade as multi-unit
// contracts: PEPE is 1000PEPEUSDT on Binance and Bybit, kPEPE on Hyperliquid,
// SHIB is SHIB1000USDT on Bybit. Asking for PEPEUSDT just fails, so the
// section maps the coin first and restates prices per single coin. USD
// notionals and ratios (funding, long/short, basis %) need no scaling.
// Pure helpers only, unit-tested. The import carries its extension so Node's
// type stripping can load this file too (the push evaluator maps venue
// symbols with it: radar-worker/src/push/deriv.ts).
import { FUTURES_1000X, futuresSymbolOf } from '../../../services/symbolScope.ts'

export type Contract = { sym: string; mult: number }

export type VenueSymbols = {
  coin: string
  binance: Contract
  /** null when Bybit lists no linear contract for the coin under any known name. */
  bybit: Contract | null
  hl: Contract
}

/**
 * Hyperliquid's 1000-unit perps ("k" prefix). Checked against POST
 * {"type":"meta"} on api.hyperliquid.xyz/info in December 2026 (kDOGS is
 * delisted and left out).
 */
export const HL_K: ReadonlySet<string> = new Set(['PEPE', 'SHIB', 'BONK', 'FLOKI', 'LUNC', 'NEIRO'])

/**
 * Bybit names that differ from Binance's. From v5/market/instruments-info
 * (linear) in December 2026: SHIB is suffixed, SATS is a 10000-unit contract,
 * CHEEMS has no Bybit perp.
 */
const BYBIT_OVERRIDE: Record<string, Contract | null> = {
  SHIB: { sym: 'SHIB1000USDT', mult: 1000 },
  SATS: { sym: '10000SATSUSDT', mult: 10000 },
  CHEEMS: null,
}

/** Contract names and unit multipliers for `coin` (a plain ticker such as PEPE). */
export function venueSymbols(coin: string): VenueSymbols {
  const c = coin.toUpperCase()
  const f = futuresSymbolOf(c + 'USDT')
  const binance: Contract = f ? { sym: f.sym, mult: f.mult } : { sym: c + 'USDT', mult: 1 }
  const bybit = c in BYBIT_OVERRIDE ? BYBIT_OVERRIDE[c] : binance
  const hl: Contract = HL_K.has(c) ? { sym: 'k' + c, mult: 1000 } : { sym: c, mult: 1 }
  return { coin: c, binance, bybit, hl }
}

/** A Hyperliquid coin name back to its plain ticker: kPEPE → PEPE. */
export function coinFromHl(name: string): string {
  const m = /^k([A-Z0-9]+)$/.exec(name)
  return m && HL_K.has(m[1]) ? m[1] : name
}

const isMultiUnit = (c: string): boolean => HL_K.has(c) || c in BYBIT_OVERRIDE || FUTURES_1000X.has(c)

/**
 * What the user typed, as a plain ticker. "1000PEPE", "kPEPE", "SHIB1000"
 * and "PEPEUSDT" all mean the coin. Prefixes are only stripped for known
 * multi-unit coins, so KAVA, KSM or 1INCH stay what they are.
 */
export function normalizeCoin(input: string): string {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/(.)USDT$/, '$1')
  const m = /^(?:10000|1000|K)([A-Z0-9]+)$/.exec(s) ?? /^([A-Z0-9]+)1000$/.exec(s)
  return m && isMultiUnit(m[1]) ? m[1] : s
}

/** A per-contract price restated per single coin (1000PEPE price ÷ 1000). */
export const perCoin = (price: number, mult: number): number => price / mult

/** A price with enough digits to read: 0.000003897 stays visible, 87,431.2 does not grow decimals. */
export function fmtPrice(v: number): string {
  if (!Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 1 })
  if (a >= 1) return v.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return v.toLocaleString('en-US', { maximumSignificantDigits: 4 })
}

/** One line naming the multi-unit contracts in use, or '' when every venue trades the plain coin. */
export function contractNote(v: VenueSymbols): string {
  const parts: string[] = []
  if (v.binance.mult !== 1) parts.push(`Binance ${v.binance.sym}`)
  if (v.bybit && v.bybit.mult !== 1) parts.push(`Bybit ${v.bybit.sym}`)
  if (v.hl.mult !== 1) parts.push(`Hyperliquid ${v.hl.sym}`)
  if (!v.bybit) parts.push('no Bybit perp')
  if (!parts.length) return ''
  return `${v.coin} trades as ${parts.join(' · ')}; prices are shown per 1 ${v.coin}.`
}
