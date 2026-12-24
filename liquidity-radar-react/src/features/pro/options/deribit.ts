// Deribit public API (free, no key, CORS open) for the Options section.
// Everything goes through jget so calls show up in the data-source monitor.
// The book summary (~0.5 MB) is also read by the dashboard's Pro tile, so it
// goes through the shared TTL cache.
import { jget } from '../../../api/client'
import { cachedGet } from '../shared/cache'
import { parseBookSummary, parseSeries, type OptionRow } from './optionsMath'

export type OptCurrency = 'BTC' | 'ETH'

export const BASE = 'https://www.deribit.com/api/v2/public/'
/** Half the section's 60 s poll: a caller never gets an answer older than its own clock. */
export const BOOK_TTL_MS = 30_000

/** The raw get_book_summary_by_currency answer for one currency, once per 30 s app-wide. */
export const fetchBookSummaryRaw = (currency: OptCurrency): Promise<unknown> =>
  cachedGet(BASE + 'get_book_summary_by_currency?currency=' + currency + '&kind=option', BOOK_TTL_MS, 15000)

// Deribit wraps every answer as { result }; an error answer has { error }.
function result(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && 'result' in raw) return (raw as { result: unknown }).result
  throw new Error('Deribit returned no result')
}

export type OptionsSnapshot = {
  currency: OptCurrency
  rows: OptionRow[]
  spot: number // Deribit index price, USD
  fetchedAt: number
}

// The option book (~1k rows for BTC) plus the index price. Heavy: poll >= 60s.
export async function fetchOptionsSnapshot(currency: OptCurrency): Promise<OptionsSnapshot> {
  const [book, idx] = await Promise.all([
    fetchBookSummaryRaw(currency),
    jget(BASE + 'get_index_price?index_name=' + currency.toLowerCase() + '_usd'),
  ])
  const rows = parseBookSummary(result(book))
  const spot = (result(idx) as { index_price?: unknown } | null)?.index_price
  if (!rows.length) throw new Error('empty option book')
  if (typeof spot !== 'number' || !(spot > 0)) throw new Error('bad index price')
  return { currency, rows, spot, fetchedAt: Date.now() }
}

export type VolSnapshot = {
  dvol: { t: number; v: number }[] // DVOL hourly close, annualised %
  hv: { t: number; v: number }[] // Deribit realised volatility, annualised %
  fetchedAt: number
}

const WEEK_MS = 7 * 24 * 3600 * 1000

// DVOL (Deribit's 30-day implied vol index) and realised vol, last 7 days.
export async function fetchVolSnapshot(currency: OptCurrency): Promise<VolSnapshot> {
  const now = Date.now()
  const start = now - WEEK_MS
  const [dv, hv] = await Promise.all([
    jget(
      BASE + 'get_volatility_index_data?currency=' + currency + '&resolution=3600&start_timestamp=' + start + '&end_timestamp=' + now,
    ),
    jget(BASE + 'get_historical_volatility?currency=' + currency),
  ])
  const dvData = (result(dv) as { data?: unknown } | null)?.data
  const dvol = parseSeries(dvData, 4)
  const hvAll = parseSeries(result(hv), 1)
  if (!dvol.length) throw new Error('empty DVOL series')
  return { dvol, hv: hvAll.filter((p) => p.t >= start), fetchedAt: now }
}
