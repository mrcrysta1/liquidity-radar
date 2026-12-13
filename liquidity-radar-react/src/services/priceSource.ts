// The main chart's price source (chart setting "Price source": Spot / Perp)
// and the list of perpetuals Binance lists, which decides whether a coin can
// follow the setting. services/priceRoute does the routing itself.
//
// The route used by the streams and the candle loads is read from here, so it
// only ever changes in one place: when the setting changes, or when the list
// of perpetuals first arrives. Either fires onPriceRouteChange, and the engine
// reloads the chart through the same path a timeframe switch takes — candles
// reset, history reloaded, streams reconnected — so spot and perp bars never
// meet on one chart.
import { chartSettings, subscribeChartSettings } from '../features/charts/chartSettings'
import { routeFor, perpSymbolsFrom } from './priceRoute'
import type { PriceRoute, PriceSource } from './priceRoute'
import { tfDef } from './timeframe'
import { state } from './store'
import { mdSym, mdTf } from './market'

/** Every USDⓈ-M symbol with its last price: ~600 rows, weight 2 — a cheap way to learn which perpetuals exist. */
const LIST_URLS = [
  'https://fapi.binance.com/fapi/v1/ticker/price',
  'https://testnet.binancefuture.com/fapi/v1/ticker/price',
]
const LS_KEY = 'lr-perp-list'
/** New listings are rare; a day-old list is good enough to route by. */
const LIST_TTL_MS = 24 * 3600_000

let want: PriceSource | null = null
let listed: Set<string> | null = null
let listLoading: Promise<void> | null = null
const listeners = new Set<() => void>()

function readCachedList(now = Date.now()): Set<string> | null {
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY) || 'null') as { at?: number; s?: string[] } | null
    if (!v || typeof v.at !== 'number' || now - v.at > LIST_TTL_MS || !Array.isArray(v.s)) return null
    const set = perpSymbolsFrom(v.s.map((symbol) => ({ symbol })))
    return set.size ? set : null
  } catch {
    return null
  }
}

/** What the routing currently follows (the saved setting, once read). */
function currentWant(): PriceSource {
  if (!want) {
    want = chartSettings().priceSource
    listed ??= readCachedList()
  }
  return want
}

async function fetchList(): Promise<Set<string> | null> {
  for (const url of LIST_URLS) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) })
      if (!r.ok) continue
      const set = perpSymbolsFrom(await r.json())
      if (set.size) return set
    } catch {
      /* the next host, then spot */
    }
  }
  return null
}

/**
 * Apply a change to what the routing reads, and tell the listeners when the
 * charted market's route moved because of it.
 */
function change(mutate: () => void): void {
  const before = chartRoute()
  mutate()
  const after = chartRoute()
  if (before.source !== after.source || before.sym !== after.sym) listeners.forEach((fn) => fn())
}

/** Fetch the perpetual list (once a session; cached on the device for a day). */
function loadList(): Promise<void> {
  return (listLoading ??= fetchList().then((set) => {
    if (!set) {
      // Unreachable (fapi geo-blocked, offline): coins stay on spot; try again later.
      listLoading = null
      return
    }
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ at: Date.now(), s: Array.from(set) }))
    } catch {
      /* quota / private mode: the session copy still works */
    }
    change(() => {
      listed = set
    })
  }))
}

/** The route for `sym` on interval `tf` under the current setting. */
export function routeOf(sym: string, tf: string): PriceRoute {
  return routeFor(String(mdSym(sym) ?? ''), tfDef(mdTf(tf)).base, currentWant(), listed)
}

/** The route of the main chart's market right now. */
export function chartRoute(): PriceRoute {
  return routeOf(state.symbol, state.tf)
}

/**
 * Whether Binance lists `perpSym` as a USDⓈ-M perpetual: true / false from the
 * list (this session's or the device's day-old copy), null while unknown.
 */
export function perpListed(perpSym: string): boolean | null {
  listed ??= readCachedList()
  if (!listed) void loadList()
  return listed ? listed.has(perpSym) : null
}

/** Called when the main chart's route changes (setting flipped, perpetual list arrived). */
export function onPriceRouteChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

let started = false
/**
 * Follow the chart setting. On "Perp" the perpetual list is fetched first, so
 * a switch moves the chart once, straight onto the perpetual, rather than
 * reloading spot and then perp. Idempotent.
 */
export function startPriceSource(): void {
  if (started) return
  started = true
  if (currentWant() === 'perp') void loadList()
  subscribeChartSettings(() => {
    const next = chartSettings().priceSource
    if (next === want) return
    const apply = (): void => {
      // A newer flip may have landed while the list loaded.
      if (chartSettings().priceSource !== next) return
      change(() => {
        want = next
      })
    }
    if (next === 'perp' && !listed) void loadList().finally(apply)
    else apply()
  })
}

/** Tests only. */
export function __resetPriceSource(): void {
  want = null
  listed = null
  listLoading = null
  started = false
  listeners.clear()
}
