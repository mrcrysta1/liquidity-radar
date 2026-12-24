// Binance USDⓈ-M futures answers that more than one Pro Desk section needs,
// read once app-wide through the shared cache (see cache.ts).
import { jget } from '../../../api/client'
import type { JgetOptions } from '../../../api/client'
import { cryptoPerpSet } from '../heatmaps/rsiMath'
import { cached, cachedGet } from './cache'

export const FAPI = 'https://fapi.binance.com/fapi/v1'

/** Listings change rarely: 6 h, and after a failure the next try waits 5 min. */
export const INFO_TTL_MS = 6 * 3_600_000
const INFO_FAIL_MS = 5 * 60_000

/** Whole-market calls (weight 40 and 10 on Binance's schedule): never twice within this. */
export const MARKET_TTL_MS = 30_000

let lastCryptoSet: Set<string> | null = null

/**
 * The crypto-only USDT perp set from /exchangeInfo (Heatmaps and the Perp
 * Screener both filter by it). Null when it has never been read: callers then
 * run unfiltered rather than empty. A failed refresh keeps the last good set.
 */
export async function loadCryptoPerpSet(): Promise<Set<string> | null> {
  try {
    // Cached parsed (a Set), not raw: exchangeInfo is ~1 MB of JSON. No
    // isStale: one call per 6 h is worth finishing even if its caller left.
    lastCryptoSet = await cached(
      'fapi:cryptoPerpSet',
      INFO_TTL_MS,
      async () => cryptoPerpSet(await jget(FAPI + '/exchangeInfo', { to: 20_000 })),
      { failTtlMs: INFO_FAIL_MS },
    )
  } catch {
    /* keep the last good set */
  }
  return lastCryptoSet
}

/** All USDⓈ-M 24h tickers (Binance weight 40): one answer per 30 s for everyone. */
export const loadTicker24h = (opts?: JgetOptions): Promise<unknown> =>
  cachedGet(FAPI + '/ticker/24hr', MARKET_TTL_MS, { to: 20_000, ...opts })

/** All USDⓈ-M premium indexes (mark, index, funding; weight 10): one answer per 30 s. */
export const loadPremiumIndexAll = (opts?: JgetOptions): Promise<unknown> =>
  cachedGet(FAPI + '/premiumIndex', MARKET_TTL_MS, opts)
