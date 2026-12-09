// One download of Binance's public trade tape per symbol, shared by every
// reader: the Radar whale tape (marketData.fetchWhales), the Analysis / Neural
// "Order Flow" card and the signal scanner's whale-flow term. Each used to
// fetch /api/v3/trades for the same coin on its own clock, so the current
// symbol was downloaded three times every ~10 s. Now a tape younger than
// TAPE_TTL_MS is handed out as is, one request in flight is shared by
// everyone who asks while it runs, and a reader that wants fewer rows gets the
// tail of the same tape (Binance returns the most recent `limit` trades, so
// the last 500 of 1000 are exactly what a limit=500 call would have returned).

export interface TapeTrade {
  id: number
  time: number
  price: number
  qty: number
  isBuyerMaker: boolean
}

/** Rows fetched per request — the endpoint's maximum, so every reader is served. */
export const TAPE_LIMIT = 1000
/** How long a tape is handed out without asking Binance again. */
export const TAPE_TTL_MS = 10_000

const cache = new Map<string, { at: number; rows: TapeTrade[] }>()
const inflight = new Map<string, Promise<TapeTrade[]>>()
// The app's REST adapter (rate limit, Binance slot queue, dedup), loaded when
// first needed so this module stays importable by the Node unit tests, which
// inject their own getter through resetTradeTape.
// Two statements on purpose: `import(x).then(m => m.jget(url))` gets folded
// into Vite's chunk-preload wrapper, so a failed request would be reported
// as a failed chunk (vite:preloadError) and reload the page.
const viaClient = async (url: string): Promise<unknown> => {
  const m = await import('../api/client.ts')
  return m.jget(url)
}
let fetchJson: (url: string) => Promise<unknown> = viaClient

/** Numbers out of Binance's string fields; rows that are not objects are dropped. */
export function parseTrades(raw: unknown): TapeTrade[] {
  if (!Array.isArray(raw)) return []
  const out: TapeTrade[] = []
  for (const t of raw as Array<Record<string, unknown>>) {
    if (!t || typeof t !== 'object') continue
    out.push({
      id: Number(t.id),
      time: Number(t.time),
      price: Number(t.price),
      qty: Number(t.qty),
      isBuyerMaker: !!t.isBuyerMaker,
    })
  }
  return out
}

/** The newest `limit` rows of a tape (Binance orders them oldest → newest). */
export function tapeTail(rows: TapeTrade[], limit: number): TapeTrade[] {
  return rows.length > limit ? rows.slice(rows.length - limit) : rows
}

/**
 * The latest `limit` public trades for `sym`. A fresh cached tape (younger
 * than `maxAge`) is reused; otherwise one request is made and shared with
 * everyone else asking for the same symbol while it runs. Rejects like `jget`
 * on failure (nothing is cached then).
 */
export function tradeTape(sym: string, limit = TAPE_LIMIT, maxAge = TAPE_TTL_MS): Promise<TapeTrade[]> {
  const hit = cache.get(sym)
  if (hit && Date.now() - hit.at < maxAge && hit.rows.length >= Math.min(limit, TAPE_LIMIT)) {
    return Promise.resolve(tapeTail(hit.rows, limit))
  }
  let p = inflight.get(sym)
  if (!p) {
    p = fetchJson('https://api.binance.com/api/v3/trades?symbol=' + sym + '&limit=' + TAPE_LIMIT)
      .then((raw) => {
        const rows = parseTrades(raw)
        cache.set(sym, { at: Date.now(), rows })
        return rows
      })
      .finally(() => {
        if (inflight.get(sym) === p) inflight.delete(sym)
      })
    inflight.set(sym, p)
  }
  return p.then((rows) => tapeTail(rows, limit))
}

/** Test seam: forget every cached tape and, given one, swap the JSON getter. */
export function resetTradeTape(getter?: (url: string) => Promise<unknown>): void {
  cache.clear()
  inflight.clear()
  fetchJson = getter ?? viaClient
}
