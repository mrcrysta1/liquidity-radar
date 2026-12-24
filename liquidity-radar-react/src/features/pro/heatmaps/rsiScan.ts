// Data for the Pro Desk RSI heatmap: Binance USDT-M futures, public REST, no
// key. One /ticker/24hr call picks the universe, then one small klines page
// per coin per timeframe. Everything goes through jget, which spaces Binance
// calls and honours its 429/418 cooldowns; pages are cached for 3 minutes so
// reopening the tab or a re-scan does not re-spend weight.
import { jget } from '../../../api/client'
import { rsiSeries } from '../../../utils/indicators'
import { RSI_PERIOD, cryptoPerpSet, findDivergences, pickUniverse } from './rsiMath'
import type { Divergence, TickerRow } from './rsiMath'

export const FAPI = 'https://fapi.binance.com/fapi/v1'
export const TFS = ['15m', '1h', '4h', '1d'] as const
export type Tf = (typeof TFS)[number]
export const UNIVERSE_SIZE = 40
export const KLINE_LIMIT = 150
export const CACHE_MS = 3 * 60_000
/** Divergences are looked for in this many most recent closed bars. */
export const DIV_LOOKBACK = 60

export type TfResult = {
  /** Wilder RSI(14) including the still-forming bar, as a chart's RSI pane shows it. */
  rsi: number
  /** Regular and hidden divergences on closed bars; the panel filters hidden ones. */
  divs: Divergence[]
  /** When these klines were fetched (ms). */
  at: number
}

type CacheEntry<T> = { at: number; value: T }
const tickerCache: { entry: CacheEntry<TickerRow[]> | null } = { entry: null }
const tfCache = new Map<string, CacheEntry<TfResult>>()

// Crypto-only filter, read once per 6 hours; without it (call failed) the
// scan still runs, just unfiltered.
const INFO_MS = 6 * 60 * 60_000
let cryptoSet: { at: number; value: Set<string> | null } | null = null
async function loadCryptoSet(isStale?: () => boolean): Promise<Set<string> | null> {
  if (cryptoSet && Date.now() - cryptoSet.at < INFO_MS) return cryptoSet.value
  try {
    const value = cryptoPerpSet(await jget(FAPI + '/exchangeInfo', { isStale, to: 20_000 }))
    cryptoSet = { at: Date.now(), value }
    return value
  } catch {
    return cryptoSet?.value ?? null
  }
}

export async function loadUniverse(isStale?: () => boolean): Promise<{ rows: TickerRow[]; at: number }> {
  const c = tickerCache.entry
  if (c && Date.now() - c.at < CACHE_MS) return { rows: c.value, at: c.at }
  // The whole-market ticker is Binance's expensive call (weight 40 on Binance's schedule): once per
  // 3 minutes at most.
  const allow = await loadCryptoSet(isStale)
  const raw = await jget(FAPI + '/ticker/24hr', { isStale })
  const rows = pickUniverse(raw, UNIVERSE_SIZE, Date.now(), allow)
  if (!rows.length) throw new Error('empty ticker answer')
  const at = Date.now()
  tickerCache.entry = { at, value: rows }
  return { rows, at }
}

/** Parses a klines answer into aligned arrays, or null if it is not one. */
export function parseKlines(raw: unknown): { highs: number[]; lows: number[]; closes: number[] } | null {
  if (!Array.isArray(raw)) return null
  const highs: number[] = []
  const lows: number[] = []
  const closes: number[] = []
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 5) return null
    const h = Number(k[2])
    const l = Number(k[3])
    const c = Number(k[4])
    if (!Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(c)) return null
    highs.push(h)
    lows.push(l)
    closes.push(c)
  }
  return { highs, lows, closes }
}

/**
 * What the scan already holds, without fetching anything: the universe and
 * a reader for each coin/timeframe RSI still fresh (within 3 cache periods).
 * Null until the Heatmaps section has loaded the universe once. The Briefing
 * uses it to quote market breadth only when the scan has run.
 */
export function peekScan(): { rows: TickerRow[]; rsi: (sym: string, tf: Tf) => number | null } | null {
  const c = tickerCache.entry
  if (!c) return null
  return {
    rows: c.value,
    rsi: (sym, tf) => {
      const e = tfCache.get(sym + '|' + tf)
      return e && Date.now() - e.at < CACHE_MS * 3 ? e.value.rsi : null
    },
  }
}

export async function loadTf(sym: string, tf: Tf, isStale?: () => boolean): Promise<TfResult> {
  const key = sym + '|' + tf
  const c = tfCache.get(key)
  if (c && Date.now() - c.at < CACHE_MS) return c.value
  const raw = await jget(FAPI + '/klines?symbol=' + sym + '&interval=' + tf + '&limit=' + KLINE_LIMIT, { isStale })
  const k = parseKlines(raw)
  if (!k || k.closes.length < RSI_PERIOD + 2) throw new Error('short klines for ' + sym + ' ' + tf)
  const rsi = rsiSeries(k.closes, RSI_PERIOD)
  const last = rsi[rsi.length - 1]
  if (last == null || !Number.isFinite(last)) throw new Error('no RSI for ' + sym + ' ' + tf)
  // Divergence uses closed bars only: the forming bar's low/high still moves,
  // and a pivot confirmed by it could vanish on the next tick.
  const n = k.closes.length - 1
  const divs = findDivergences(k.lows.slice(0, n), k.highs.slice(0, n), rsi.slice(0, n), {
    lookback: DIV_LOOKBACK,
    hidden: true,
  })
  const value: TfResult = { rsi: last, divs, at: Date.now() }
  tfCache.set(key, { at: value.at, value })
  return value
}
