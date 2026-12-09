// alternative.me's Fear & Greed index, fetched once for everyone who reads it.
//
// The Radar header wants today's reading (marketData.fetchFG, every 5 min) and
// the Home dashboard wants the last 30 days (homeData.refreshFgHistory). Both
// used to call api.alternative.me separately; one ?limit=30 answer carries
// both — today is data[0] — so that is the only request made. The index
// updates once a day, so a reading younger than FNG_TTL_MS is simply reused.

export interface FngRow {
  value: string
  value_classification?: string
  timestamp: string
  time_until_update?: string
}

export const FNG_URL = 'https://api.alternative.me/fng/?limit=30'
/** Reuse window — the fastest reader (the header) asks every 5 minutes. */
export const FNG_TTL_MS = 5 * 60_000

let cache: { at: number; rows: FngRow[] } | null = null
let inflight: Promise<FngRow[]> | null = null
// The app's REST adapter, loaded when first needed so this module stays
// importable by the Node unit tests (which inject a getter via resetFearGreed).
// Two statements on purpose: `import(x).then(m => m.jget(url))` gets folded
// into Vite's chunk-preload wrapper, so a failed request would be reported
// as a failed chunk (vite:preloadError) and reload the page.
const viaClient = async (url: string): Promise<unknown> => {
  const m = await import('../api/client.ts')
  return m.jget(url, 12000)
}
let fetchJson: (url: string) => Promise<unknown> = viaClient

/** The rows of an alternative.me answer, newest first; [] for anything else. */
export function parseFng(raw: unknown): FngRow[] {
  const d = (raw as { data?: unknown } | null)?.data
  return Array.isArray(d) ? (d as FngRow[]).filter((x) => x && typeof x === 'object') : []
}

/**
 * The last 30 daily readings, newest first (so [0] is today). A fresh cached
 * answer is reused and one request in flight is shared. An empty answer is
 * returned but not cached, so the next reader asks again. Rejects on a
 * network failure.
 */
export function fearGreed(maxAge = FNG_TTL_MS): Promise<FngRow[]> {
  if (cache && Date.now() - cache.at < maxAge) return Promise.resolve(cache.rows)
  if (!inflight) {
    inflight = fetchJson(FNG_URL)
      .then((raw) => {
        const rows = parseFng(raw)
        if (rows.length) cache = { at: Date.now(), rows }
        return rows
      })
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}

/** Test seam: forget the cached answer and, given one, swap the JSON getter. */
export function resetFearGreed(getter?: (url: string) => Promise<unknown>): void {
  cache = null
  inflight = null
  fetchJson = getter ?? viaClient
}
