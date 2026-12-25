// Extra data the Home dashboard shows that no other section already fetches:
// market-wide stats, the Fear & Greed history, and BTC over longer ranges for
// the Market Overview chart. Each is fetched on demand from the dashboard,
// cached, and never refetched faster than its source actually changes.
import { jget } from '../../api/client'
import { fetchKlineRows } from '../../services/failover'
import { fearGreed } from '../../services/fearGreed'
import type { FngRow } from '../../services/fearGreed'

export interface GlobalStats {
  totalMcapUsd: number
  mcapChg24h: number
  btcDominance: number
  activeCoins: number
}

export interface FgPoint {
  t: number
  v: number
}

export type Range = '1D' | '1W' | '1M' | '3M' | '1Y'
export const RANGES: Range[] = ['1D', '1W', '1M', '3M', '1Y']
/** Binance interval × count for each range. */
const RANGE_SPEC: Record<Range, { interval: string; limit: number }> = {
  '1D': { interval: '15m', limit: 96 },
  '1W': { interval: '1h', limit: 168 },
  '1M': { interval: '4h', limit: 180 },
  '3M': { interval: '1d', limit: 90 },
  '1Y': { interval: '1d', limit: 365 },
}

let global: GlobalStats | null = null
let globalAt = 0
let fgHist: FgPoint[] = []
let fgAt = 0
/** Today's row of the same answer, for the Sentiment tile when the header's own fetch (marketData.fetchFG) has not landed. */
let fgToday: FngRow | null = null
const series = new Map<string, { at: number; pts: Array<[number, number]> }>()
const inflight = new Set<string>()

export const getGlobal = () => global
export const getFgHistory = () => fgHist
export const getFgToday = () => fgToday
export function getSeries(sym: string, r: Range): Array<[number, number]> {
  return series.get(sym + '|' + r)?.pts ?? []
}

// The dashboard asks again on every 2s tick until a fetch succeeds, so a
// failure (CoinGecko 429, offline) would otherwise be retried every 2s.
const failedAt = new Map<string, number>()
const RETRY_AFTER_FAIL_MS = 60_000

async function once(key: string, fn: () => Promise<void>): Promise<void> {
  if (inflight.has(key)) return
  if (Date.now() - (failedAt.get(key) ?? 0) < RETRY_AFTER_FAIL_MS) return
  inflight.add(key)
  try {
    await fn()
    failedAt.delete(key)
  } catch (e) {
    failedAt.set(key, Date.now())
    console.warn('home data ' + key, e)
  } finally {
    inflight.delete(key)
  }
}

/** Total market cap, BTC dominance, active coins — CoinGecko, every 5 minutes. */
export function refreshGlobal(): Promise<void> {
  if (Date.now() - globalAt < 300_000) return Promise.resolve()
  return once('global', async () => {
    const r = (await jget('https://api.coingecko.com/api/v3/global', 12000)) as {
      data?: {
        total_market_cap?: { usd?: number }
        market_cap_percentage?: { btc?: number }
        market_cap_change_percentage_24h_usd?: number
        active_cryptocurrencies?: number
      }
    }
    const d = r?.data
    if (!d) return
    global = {
      totalMcapUsd: d.total_market_cap?.usd ?? 0,
      mcapChg24h: d.market_cap_change_percentage_24h_usd ?? 0,
      btcDominance: d.market_cap_percentage?.btc ?? 0,
      activeCoins: d.active_cryptocurrencies ?? 0,
    }
    globalAt = Date.now()
  })
}

/** The last 30 daily Fear & Greed readings — the index updates once a day.
 *  Shares the header's download (services/fearGreed). */
export function refreshFgHistory(): Promise<void> {
  if (Date.now() - fgAt < 3_600_000) return Promise.resolve()
  return once('fg', async () => {
    const rows = await fearGreed()
    if (!rows.length) return
    fgHist = rows
      .map((x) => ({ t: Number(x.timestamp) * 1000, v: Number(x.value) }))
      .filter((x) => isFinite(x.v))
      .sort((a, b) => a.t - b.t)
    fgToday = rows[0] ?? null
    fgAt = Date.now()
  })
}
/** The last Fear & Greed fetch failed and nothing is cached — the tile shows an error instead of a skeleton. */
export const fgHistoryFailed = (): boolean => !fgHist.length && failedAt.has('fg')
/** The tile's Retry: forget the back-off and ask again at once. */
export function retryFgHistory(): Promise<void> {
  failedAt.delete('fg')
  fgAt = 0
  return refreshFgHistory()
}

/** Close prices for a range; refreshed at most once a minute. */
export function refreshSeries(sym: string, r: Range): Promise<void> {
  const key = sym + '|' + r
  const cached = series.get(key)
  if (cached && Date.now() - cached.at < 60_000) return Promise.resolve()
  return once('series ' + key, async () => {
    const { interval, limit } = RANGE_SPEC[r]
    // Binance → Bybit → OKX (services/failover), same row shape.
    const rows: unknown[][] = await fetchKlineRows(sym, interval, limit)
    if (!Array.isArray(rows) || !rows.length) return
    series.set(key, { at: Date.now(), pts: rows.map((k) => [Number(k[0]), Number(k[4])]) })
  })
}
