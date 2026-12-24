// Fetcher for the Pro Desk Perp Screener. Every source is a free, keyless,
// all-symbols endpoint, so one refresh is six calls however many perps
// Binance lists: Binance premiumIndex + 24h tickers (+ exchangeInfo and
// fundingInfo, cached for hours), Bybit linear tickers, Hyperliquid
// metaAndAssetCtxs. Binance/Bybit go through jget (Binance rate limiter), and
// the calls other sections also make go through the shared TTL cache
// (features/pro/shared), so switching sub-tabs does not re-spend weight.
import { INFO_TTL_MS, MARKET_TTL_MS, loadCryptoPerpSet, loadPremiumIndexAll, loadTicker24h } from '../shared/binance'
import { cachedGet } from '../shared/cache'
import { hlInfo } from '../shared/hyperliquid'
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

// Funding intervals change rarely: read every 6 hours, retry 5 min after a
// failure, and keep the last good answer meanwhile.
let intervals = new Map<string, number>()
async function loadIntervals(): Promise<Map<string, number>> {
  try {
    intervals = await cachedGet(FAPI + '/fundingInfo', INFO_TTL_MS, undefined, { failTtlMs: 5 * 60_000 }).then(parseFundingInfo)
  } catch {
    /* keep the last good map */
  }
  return intervals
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
  const [universe, intervalMap] = await Promise.all([loadCryptoPerpSet(), loadIntervals()])
  const [prem, tick, by, hl] = await Promise.allSettled([
    loadPremiumIndexAll(),
    loadTicker24h(),
    cachedGet(BYBIT, MARKET_TTL_MS, { to: 20_000 }),
    hlInfo({ type: 'metaAndAssetCtxs' }, { to: 15_000 }),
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
    universe,
    premium: val(prem, 'Binance premiumIndex', parsePremium),
    ticker,
    intervals: intervalMap,
    bybit: val(by, 'Bybit', parseBybit),
    hl: val(hl, 'Hyperliquid', parseHl),
  }
  const now = Date.now()
  const snaps = readSnaps()
  const base = pickBaseline(snaps, now)
  const rows = mergeRows(sources, base ? new Map(Object.entries(base.oi)) : null)
  if (!failed.includes('Bybit')) writeSnaps(addSnapshot(snaps, snapshotOf(rows, now)))
  return { rows, baselineAt: base ? base.t : null, cryptoOnly: universe != null, failed }
}
