// Fetcher for the Pro Desk Perp Screener. Every source is a free, keyless,
// all-symbols endpoint, so one refresh is six calls however many perps
// Binance lists: Binance premiumIndex + 24h tickers (+ exchangeInfo and
// fundingInfo, cached for hours), Bybit linear tickers, Hyperliquid
// metaAndAssetCtxs. Binance/Bybit go through jget (Binance rate limiter).
import { jget } from '../../../api/client'
import { cryptoPerpSet } from '../heatmaps/rsiMath'
import {
  addSnapshot,
  mergeRows,
  parseBybit,
  parseFundingInfo,
  parseHl,
  parsePremium,
  parseTicker24,
  pickBaseline,
  snapshotOf,
} from './perpMath'
import type { OiSnapshot, PerpRow } from './perpMath'

const FAPI = 'https://fapi.binance.com/fapi/v1'
const BYBIT = 'https://api.bybit.com/v5/market/tickers?category=linear'
const HL_INFO = 'https://api.hyperliquid.xyz/info'

async function hlPost(body: object, to = 15000): Promise<unknown> {
  const c = new AbortController()
  const h = setTimeout(() => c.abort(), to)
  try {
    const r = await fetch(HL_INFO, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: c.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.json()
  } finally {
    clearTimeout(h)
  }
}

// Listings and funding intervals change rarely; read them every 6 hours and
// keep the last good answer when a refresh fails.
const SLOW_MS = 6 * 3_600_000
type Cached<T> = { at: number; value: T }
let universe: Cached<Set<string> | null> | null = null
let intervals: Cached<Map<string, number>> | null = null

async function slow<T>(c: Cached<T> | null, load: () => Promise<T>, fallback: T): Promise<Cached<T>> {
  if (c && Date.now() - c.at < SLOW_MS) return c
  try {
    return { at: Date.now(), value: await load() }
  } catch {
    // Retry sooner than 6h after a failure.
    return { at: Date.now() - SLOW_MS + 5 * 60_000, value: c?.value ?? fallback }
  }
}

// ---------------------------------------------------------------------------
// OI snapshots in localStorage (this browser only).

const SNAP_KEY = 'lr.pro.perps.oiSnaps.v1'

function readSnaps(): OiSnapshot[] {
  try {
    const v = JSON.parse(localStorage.getItem(SNAP_KEY) || '[]')
    return Array.isArray(v) ? v.filter((s) => s && typeof s.t === 'number' && s.oi && typeof s.oi === 'object') : []
  } catch {
    return []
  }
}

function writeSnaps(snaps: OiSnapshot[]): void {
  // On a full quota drop the oldest half and try once more; failing that, skip.
  for (let list = snaps, i = 0; i < 2 && list.length; i++, list = list.slice(Math.ceil(list.length / 2))) {
    try {
      localStorage.setItem(SNAP_KEY, JSON.stringify(list))
      return
    } catch {
      /* try smaller */
    }
  }
}

export type Screener = {
  rows: PerpRow[]
  /** When the OI-change baseline was saved (ms epoch), null while none is an hour old yet. */
  baselineAt: number | null
  /** False when exchangeInfo failed and non-crypto USDT perps may be listed. */
  cryptoOnly: boolean
  /** Venues whose call failed this round (their columns show —). */
  failed: string[]
}

export async function fetchScreener(): Promise<Screener> {
  ;[universe, intervals] = await Promise.all([
    slow(universe, async () => cryptoPerpSet(await jget(FAPI + '/exchangeInfo', { to: 20_000 })), null),
    slow(intervals, async () => parseFundingInfo(await jget(FAPI + '/fundingInfo')), new Map<string, number>()),
  ])
  const [prem, tick, by, hl] = await Promise.allSettled([
    jget(FAPI + '/premiumIndex'),
    jget(FAPI + '/ticker/24hr', { to: 20_000 }),
    jget(BYBIT, { to: 20_000 }),
    hlPost({ type: 'metaAndAssetCtxs' }),
  ])
  // The 24h ticker is the row list itself; without it there is nothing to show.
  if (tick.status !== 'fulfilled') throw new Error('Binance 24h tickers failed')
  const ticker = parseTicker24(tick.value)
  if (!ticker.size) throw new Error('empty tickers')
  const failed: string[] = []
  const val = <T>(r: PromiseSettledResult<unknown>, name: string, parse: (v: unknown) => Map<string, T>) => {
    if (r.status === 'fulfilled') {
      const m = parse(r.value)
      if (m.size) return m
    }
    failed.push(name)
    return new Map<string, T>()
  }
  const sources = {
    universe: universe.value,
    premium: val(prem, 'Binance premiumIndex', parsePremium),
    ticker,
    intervals: intervals.value,
    bybit: val(by, 'Bybit', parseBybit),
    hl: val(hl, 'Hyperliquid', parseHl),
  }
  const now = Date.now()
  const snaps = readSnaps()
  const base = pickBaseline(snaps, now)
  const rows = mergeRows(sources, base ? new Map(Object.entries(base.oi)) : null)
  if (!failed.includes('Bybit')) writeSnaps(addSnapshot(snaps, snapshotOf(rows, now)))
  return { rows, baselineAt: base ? base.t : null, cryptoOnly: universe.value != null, failed }
}
