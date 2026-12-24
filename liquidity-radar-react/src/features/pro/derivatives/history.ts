// Fetchers for the Derivatives history cards: funding-settlement heatmap,
// per-venue open-interest history and long/short history. Free, keyless
// APIs only (Binance USDⓈ-M, Bybit v5, Hyperliquid info). Binance/Bybit GETs
// go through jget (Binance rate limiter); the heatmap's 25 per-symbol calls
// run one after another at 'low' priority so they never queue ahead of the
// chart, and each answer is kept 15 minutes in the shared cache.
import { jget } from '../../../api/client'
import type { JgetOptions } from '../../../api/client'
import { loadUniverse } from '../heatmaps/rsiScan'
import { normBase, parseFundingInfo } from '../perps/perpMath'
import { FAPI, INFO_TTL_MS, MARKET_TTL_MS } from '../shared/binance'
import { cachedGet } from '../shared/cache'
import { binanceSeries, fetchOi, fetchOiHist } from './api'
import type { Point } from './api'
import { heatRow, mergeOi, parseBinanceFunding, parseBybitFunding, parseBybitOi } from './historyMath'
import type { FundingHeatRow, OiMerged } from './historyMath'
import { venueSymbols } from './symbols'

const BYBIT = 'https://api.bybit.com/v5/market'
const FUTURES_DATA = 'https://fapi.binance.com/futures/data'

/** Settled funding changes only at settlement: 15 minutes is plenty. */
export const HEAT_TTL_MS = 15 * 60_000
export const HEAT_ROWS = 25
export const HEAT_COLS = 30

export type HeatVenue = 'binance' | 'bybit'

export type HeatTarget = { coin: string; sym: string }

/** The top 25 Binance USDT perps by 24h quote volume, mapped to `venue`'s contract names. */
export async function loadHeatTargets(venue: HeatVenue, isStale?: () => boolean): Promise<HeatTarget[]> {
  // The Heatmaps section's universe: the shared all-tickers answer, crypto-only, top 40.
  const { rows } = await loadUniverse(isStale)
  const out: HeatTarget[] = []
  for (const r of rows) {
    const coin = normBase(r.symbol)
    const v = venueSymbols(coin)
    const sym = venue === 'binance' ? v.binance.sym : v.bybit?.sym
    if (!sym) continue
    out.push({ coin, sym })
    if (out.length >= HEAT_ROWS) break
  }
  if (!out.length) throw new Error('empty universe')
  return out
}

// Per-symbol funding intervals: Binance fundingInfo lists only non-8h
// symbols (so a miss means 8h); Bybit's tickers carry fundingIntervalHour.
// Both change rarely and are shared with the Perp Screener's cache entries.
async function binanceIntervals(): Promise<Map<string, number>> {
  try {
    return parseFundingInfo(await cachedGet(FAPI + '/fundingInfo', INFO_TTL_MS, undefined, { failTtlMs: 5 * 60_000 }))
  } catch {
    return new Map()
  }
}

async function bybitIntervals(): Promise<Map<string, number>> {
  try {
    const raw = (await cachedGet(`${BYBIT}/tickers?category=linear`, MARKET_TTL_MS, { to: 20_000 })) as {
      result?: { list?: { symbol?: unknown; fundingIntervalHour?: unknown }[] }
    }
    const out = new Map<string, number>()
    for (const r of raw?.result?.list ?? []) {
      const h = Number(r.fundingIntervalHour)
      if (typeof r.symbol === 'string' && h > 0) out.set(r.symbol, h)
    }
    return out
  } catch {
    return new Map()
  }
}

/** Known settlement intervals (hours) per contract on `venue`; empty when the lookup failed. */
export function loadIntervals(venue: HeatVenue): Promise<Map<string, number>> {
  return venue === 'binance' ? binanceIntervals() : bybitIntervals()
}

/**
 * The last 30 settlements for one contract, as a heatmap row. Cached 15 min
 * per URL app-wide; `isStale` lets a queued Binance call be dropped once the
 * card has moved on.
 */
export async function loadHeatRow(
  venue: HeatVenue,
  target: HeatTarget,
  intervals: Map<string, number>,
  isStale?: () => boolean,
): Promise<FundingHeatRow | null> {
  const opts: JgetOptions = { priority: 'low', isStale }
  const url =
    venue === 'binance'
      ? `${FAPI}/fundingRate?symbol=${target.sym}&limit=${HEAT_COLS}`
      : `${BYBIT}/funding/history?category=linear&symbol=${target.sym}&limit=${HEAT_COLS}`
  const raw = await cachedGet(url, HEAT_TTL_MS, opts)
  const cells = venue === 'binance' ? parseBinanceFunding(raw) : parseBybitFunding(raw)
  // Binance fundingInfo lists only the symbols that differ from 8h.
  const known = intervals.get(target.sym) ?? (venue === 'binance' && intervals.size ? 8 : null)
  return heatRow(target.coin, target.sym, cells, known, HEAT_COLS)
}

// ---------------------------------------------------------------------------

export type OiTf = '1h' | '4h'

export const OI_HIST_LIMIT = 200

export type OiHistory = OiMerged & {
  tf: OiTf
  /** Hyperliquid has no free OI history: its current USD OI only, NaN when unavailable. */
  hlNowUsd: number
  /** Venues whose history call failed this round. */
  failed: string[]
}

const BYBIT_KLINE: Record<OiTf, string> = { '1h': '60', '4h': '240' }
const STEP_MS: Record<OiTf, number> = { '1h': 3_600_000, '4h': 4 * 3_600_000 }

/**
 * Binance + Bybit open-interest history aligned on `tf` buckets (200 points),
 * plus Hyperliquid's current OI. Bybit's OI is in coins, so its klines on the
 * same interval give the USD value at each bar.
 */
export async function fetchOiHistory(coin: string, tf: OiTf): Promise<OiHistory> {
  const v = venueSymbols(coin)
  const by = v.bybit
  const [bin, byOi, byKl, now] = await Promise.allSettled([
    fetchOiHist(coin, tf, OI_HIST_LIMIT),
    by
      ? jget(`${BYBIT}/open-interest?category=linear&symbol=${by.sym}&intervalTime=${tf}&limit=${OI_HIST_LIMIT}`)
      : Promise.reject(new Error('not on Bybit')),
    by
      ? jget(`${BYBIT}/kline?category=linear&symbol=${by.sym}&interval=${BYBIT_KLINE[tf]}&limit=${OI_HIST_LIMIT}`)
      : Promise.reject(new Error('not on Bybit')),
    // Same cached calls the "Open interest" card makes; only the HL value is read.
    fetchOi(coin),
  ])
  const failed: string[] = []
  const binance = bin.status === 'fulfilled' ? bin.value : (failed.push('Binance'), [])
  const bybit =
    byOi.status === 'fulfilled' && byKl.status === 'fulfilled'
      ? parseBybitOi(byOi.value, byKl.value, by?.mult ?? 1)
      : (by && failed.push('Bybit'), [])
  const merged = mergeOi(binance, bybit, STEP_MS[tf])
  if (merged.rows.length < 2) throw new Error('no OI history')
  const hlNowUsd = now.status === 'fulfilled' ? now.value.hyperliquid : Number.NaN
  return { ...merged, tf, hlNowUsd, failed }
}

// ---------------------------------------------------------------------------

export type LsHistory = {
  /** Binance global long/short account ratio, 1h, oldest first. */
  accounts: Point[]
  /** Binance top-trader long/short position ratio, 1h, oldest first. */
  positions: Point[]
}

export const LS_LIMIT = 200

/** 200 hours of Binance's all-accounts ratio vs its top traders' position ratio. */
export async function fetchLsHistory(coin: string): Promise<LsHistory> {
  const q = `symbol=${venueSymbols(coin).binance.sym}&period=1h&limit=${LS_LIMIT}`
  const [a, p] = await Promise.allSettled([
    jget(`${FUTURES_DATA}/globalLongShortAccountRatio?${q}`),
    jget(`${FUTURES_DATA}/topLongShortPositionRatio?${q}`),
  ])
  const out: LsHistory = {
    accounts: a.status === 'fulfilled' ? binanceSeries(a.value, 'longShortRatio') : [],
    positions: p.status === 'fulfilled' ? binanceSeries(p.value, 'longShortRatio') : [],
  }
  if (out.accounts.length < 2 && out.positions.length < 2) throw new Error('no long/short history')
  return out
}
