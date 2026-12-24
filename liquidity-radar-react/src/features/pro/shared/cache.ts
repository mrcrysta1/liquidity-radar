// One small TTL + in-flight cache shared by every Pro Desk fetcher.
//
// Several sections and the dashboard tile ask the same free endpoint on their
// own clocks (Hyperliquid predictedFundings, Binance exchangeInfo and the
// whole-market 24h ticker, Deribit's option book, the Coinbase/Binance spot
// prices). jget already merges *concurrent* identical GETs; this adds a short
// time window on top and covers POST bodies too, so the same answer within its
// TTL is fetched once app-wide. A rejection is not kept (or only briefly, see
// `failTtlMs`), so a blip never pins an error for the whole TTL.
import { jget } from '../../../api/client'
import type { JgetOptions } from '../../../api/client'

type Entry = { at: number; p: Promise<unknown>; failed: boolean }

const store = new Map<string, Entry>()
const stats = { hits: 0, misses: 0 }

export type CachedOptions = {
  /** How long a rejection is served before the next real attempt. Default 0 (never). */
  failTtlMs?: number
}

/**
 * Runs `load` at most once per `ttlMs` for `key`; callers inside the window
 * (and concurrent ones) share the same promise.
 */
export function cached<T>(key: string, ttlMs: number, load: () => Promise<T>, opts: CachedOptions = {}): Promise<T> {
  const now = Date.now()
  const hit = store.get(key)
  if (hit && now - hit.at < (hit.failed ? (opts.failTtlMs ?? 0) : ttlMs)) {
    stats.hits++
    return hit.p as Promise<T>
  }
  stats.misses++
  // `load` throwing synchronously counts as a rejection, not an uncaught error.
  const p = Promise.resolve().then(load)
  const entry: Entry = { at: now, p, failed: false }
  store.set(key, entry)
  p.then(
    () => {
      // The TTL counts from the answer, and a newer load may own the key by now.
      if (store.get(key) === entry) entry.at = Date.now()
    },
    () => {
      if (store.get(key) !== entry) return
      if (opts.failTtlMs && opts.failTtlMs > 0) {
        entry.failed = true
        entry.at = Date.now()
      } else store.delete(key)
    },
  )
  return p
}

/** jget through the cache: the same URL within `ttlMs` is fetched once app-wide. */
export function cachedGet(url: string, ttlMs: number, opts?: number | JgetOptions, cacheOpts?: CachedOptions): Promise<unknown> {
  return cached(url, ttlMs, () => jget(url, opts), cacheOpts)
}

/** Hits/misses since load (or the last reset): the request audit reads these. */
export function cacheStats(): { hits: number; misses: number; keys: number } {
  return { ...stats, keys: store.size }
}

/** Forgets everything (tests). */
export function clearCache(): void {
  store.clear()
  stats.hits = 0
  stats.misses = 0
}
