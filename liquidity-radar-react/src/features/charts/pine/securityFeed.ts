// request.security() bars on the page: fetched through the app's market
// services (loadCandleWindow — Binance pairs and Yahoo instruments, any
// interval the app can build), cached per key, and refreshed every half
// minute while a script keeps asking, so a higher-timeframe value follows
// the market. Two more sources answer the symbols TradingView scripts use:
//   CRYPTOCAP:BTC.D / TOTAL…  CoinGecko /global — one bar, the current value
//   ECONOMICS:USGDP / FRED:ID  FRED CSV (./economic), an hour's cache
//
// The services are imported on first use only: the engine tests load
// ./indicator under Node, where there is no network and no Vite.
import type { PineBar } from './runtime.ts'
import { COINGECKO_GLOBAL, appTf, cryptocapValue, failedBars, tfMs } from './security.ts'
import type { CoinGeckoGlobal } from './security.ts'
import { ECONOMIC_TTL_MS } from './economic.ts'

interface Entry {
  bars: PineBar[]
  /** When the last fetch landed (or failed). */
  at: number
  loading: boolean
  /** How many bars the last fetch asked for. */
  want: number
  symbol: string
  tf: string
  /** Why the last fetch failed, until one succeeds (the runtime warns instead of waiting). */
  error?: string
}
const cache = new Map<string, Entry>()
const listeners: Array<(key: string) => void> = []
const REFRESH_MS = 30000
const CRYPTOCAP_MS = 60000
const RETRY_MS = 60000
const MAX_BARS = 5000

/** Called with a key whenever new bars for it land. */
export function onSecurityData(fn: (key: string) => void): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

/** Bars enough to cover the chart's span, plus warm-up for the script's maths. */
function barsFor(tf: string, from: number, to: number): number {
  const step = tfMs(tf) || 60000
  return Math.max(200, Math.min(MAX_BARS, Math.ceil((to - from) / step) + 300))
}

type Source = 'market' | 'cryptocap' | 'economic'
const sourceOf = (symbol: string): Source =>
  /^CRYPTOCAP:/.test(symbol) ? 'cryptocap' : /^(ECONOMICS|FRED):/.test(symbol) ? 'economic' : 'market'
/** How long bars of a source stay fresh. */
const ttlOf = (symbol: string): number => {
  const s = sourceOf(symbol)
  return s === 'economic' ? ECONOMIC_TTL_MS : s === 'cryptocap' ? CRYPTOCAP_MS : REFRESH_MS
}

/** Text through the same-origin /api/fetch proxy (FRED sends no CORS headers), else straight. */
async function fetchText(url: string): Promise<string> {
  const { proxied } = await import('../../../api/client')
  try {
    const r = await fetch(proxied(url), { signal: AbortSignal.timeout(15000) })
    if (r.ok) return await r.text()
  } catch {
    // fall through to a direct request (plain `vite dev` has no proxy)
  }
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!r.ok) throw new Error('HTTP ' + r.status)
  return r.text()
}

/** One fetch for a key, by its source. `to` is the chart's last bar time (the one bar a global figure gets). */
async function fetchBars(symbol: string, tf: string, want: number, to: number): Promise<PineBar[]> {
  switch (sourceOf(symbol)) {
    case 'cryptocap': {
      const { jget } = await import('../../../api/client')
      const v = cryptocapValue(symbol, (await jget(COINGECKO_GLOBAL, 15000)) as CoinGeckoGlobal)
      if (!Number.isFinite(v)) throw new Error('CoinGecko global has no ' + symbol)
      return [{ t: to, o: v, h: v, l: v, c: v, v: 0 }]
    }
    case 'economic': {
      const { fetchEconomicBars } = await import('./economic.ts')
      return fetchEconomicBars(symbol, fetchText)
    }
    default: {
      const m = await import('../../../services/marketData')
      const rows = await m.loadCandleWindow(symbol, appTf(tf), want)
      return rows.map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }))
    }
  }
}

function load(key: string, symbol: string, tf: string, want: number, to: number): void {
  let e = cache.get(key)
  if (!e) {
    e = { bars: [], at: 0, loading: false, want, symbol, tf }
    cache.set(key, e)
  }
  if (e.loading) return
  e.loading = true
  e.want = want
  const entry = e
  // Load the module, then fetch, as separate steps: a `.then` chained straight
  // onto `import()` is folded into Vite's chunk-preload wrapper, where a failed
  // request would be reported as a failed chunk (vite:preloadError).
  const run = async () => fetchBars(symbol, tf, want, to)
  run()
    .then((bars) => {
      entry.bars = bars
      entry.at = Date.now()
      entry.loading = false
      entry.error = bars.length ? undefined : 'no bars returned'
      if (entry.bars.length) listeners.slice().forEach((fn) => fn(key))
    })
    .catch((err) => {
      entry.at = Date.now()
      entry.loading = false
      entry.error = err instanceof Error ? err.message : String(err)
      // The run that is waiting on this key reruns to show the warning.
      listeners.slice().forEach((fn) => fn(key))
    })
}

/** Fetch what a run reported missing. */
export function requestSecurity(
  needs: Array<{ key: string; symbol: string; tf: string }>,
  from: number,
  to: number,
): void {
  for (const nd of needs) {
    const e = cache.get(nd.key)
    // Failed a moment ago: no hammering.
    if (e && (e.loading || Date.now() - e.at < RETRY_MS)) continue
    load(nd.key, nd.symbol, nd.tf, barsFor(nd.tf, from, to), to)
  }
}

/**
 * The cached bars for `keys` (a chart spanning from…to). Stale or too-short
 * entries are refetched in the background; the run gets what is there now.
 * A key whose last fetch failed comes back as an empty list carrying the
 * reason (security.ts failedBars), so the script can say so instead of
 * waiting for bars that will not come.
 */
export function securityData(keys: string[], from: number, to: number): Record<string, PineBar[]> | undefined {
  let out: Record<string, PineBar[]> | undefined
  for (const key of keys) {
    const e = cache.get(key)
    if (!e) continue
    const want = barsFor(e.tf, from, to)
    const short = e.bars.length > 0 && e.bars[0].t > from && want > e.want && sourceOf(e.symbol) === 'market'
    const age = Date.now() - e.at
    if (!e.loading && (age > (e.error ? RETRY_MS : ttlOf(e.symbol)) || short)) load(key, e.symbol, e.tf, Math.max(want, e.want), to)
    if (e.bars.length) (out ??= {})[key] = e.bars
    else if (e.error) (out ??= {})[key] = failedBars(e.error)
  }
  return out
}

/** Test hook: forget every cached key. */
export function resetSecurityFeed(): void {
  cache.clear()
}
