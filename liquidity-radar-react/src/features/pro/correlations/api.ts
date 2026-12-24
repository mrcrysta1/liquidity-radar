// Data for the Pro Desk Correlations section: Binance USDT-M futures public
// REST, no key. The universe comes from the shared whole-market ticker (one
// answer per 30 s app-wide); klines are one page per coin per timeframe,
// cached 10 minutes, fetched at 'low' priority so a 21-coin sweep never
// queues ahead of the chart's own history. Callers walk the coins one at a
// time (see the panel) to keep the Binance weight budget flat.
import { jget } from '../../../api/client'
import { pickUniverse } from '../heatmaps/rsiMath'
import { FAPI, loadCryptoPerpSet, loadTicker24h } from '../shared/binance'
import { cached } from '../shared/cache'
import type { Series } from './corrMath'

export const BTC = 'BTCUSDT'
export const ETH = 'ETHUSDT'
/** Top-N by 24h quote volume for the default universe. */
export const UNIVERSE_N = 20
/** Custom lists are capped here (plus BTC). */
export const MAX_CUSTOM = 25
/** Klines are reused for this long before a sweep refetches them. */
export const KLINE_TTL_MS = 10 * 60_000
/** Binance fapi klines hand out at most this many bars per call. */
const PAGE_MAX = 1500

export type Tf = '1h' | '4h' | '1d'

export type TfSpec = {
  id: Tf
  /** Bars per page = the window the matrix is computed on. */
  limit: number
  /** For the annualised volatility. */
  barsPerYear: number
  label: string
}

export const TFS: readonly TfSpec[] = [
  { id: '1h', limit: 720, barsPerYear: 24 * 365, label: '1h · 30d' },
  { id: '4h', limit: 540, barsPerYear: 6 * 365, label: '4h · 90d' },
  { id: '1d', limit: 365, barsPerYear: 365, label: '1d · 1y' },
]

/** Seasonality looks at this many 1h bars (~90 days). */
export const SEASON_BARS = 90 * 24

/** `[openTime, open, high, low, close, ...]` rows → aligned arrays, or null if the answer is not klines. */
export function parseKlineSeries(raw: unknown): Series | null {
  if (!Array.isArray(raw)) return null
  const times: number[] = []
  const closes: number[] = []
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 5) return null
    const t = Number(k[0])
    const c = Number(k[4])
    if (!Number.isFinite(t) || !Number.isFinite(c)) return null
    times.push(t)
    closes.push(c)
  }
  return { times, closes }
}

/**
 * The default universe: the top `n` crypto USDT perps by 24h quote volume,
 * BTC always first. Stablecoins, dated quarterlies and TradFi perps are
 * filtered by the Heatmaps' pickUniverse.
 */
export async function loadUniverse(n = UNIVERSE_N, isStale?: () => boolean): Promise<string[]> {
  const allow = await loadCryptoPerpSet()
  const raw = await loadTicker24h({ isStale })
  const rows = pickUniverse(raw, n + 1, Date.now(), allow)
  if (!rows.length) throw new Error('empty ticker answer')
  const syms = rows.map((r) => r.symbol).filter((s) => s !== BTC)
  return [BTC, ...syms.slice(0, n)]
}

/**
 * Turns a typed list ("sol, doge avax") into perp symbols, BTC first, capped
 * at MAX_CUSTOM. With `allow` (the crypto perp set) unknown names are dropped
 * and returned so the panel can say so.
 */
export function parseCustomList(text: string, allow?: ReadonlySet<string> | null): { syms: string[]; unknown: string[] } {
  const seen = new Set<string>([BTC])
  const syms = [BTC]
  const unknown: string[] = []
  for (const tok of text.toUpperCase().split(/[\s,;]+/)) {
    if (!tok) continue
    const sym = /USDT$/.test(tok) ? tok : tok + 'USDT'
    if (!/^[A-Z0-9]+USDT$/.test(sym)) {
      unknown.push(tok)
      continue
    }
    if (seen.has(sym)) continue
    if (allow && !allow.has(sym)) {
      unknown.push(tok)
      continue
    }
    if (syms.length >= MAX_CUSTOM + 1) break
    seen.add(sym)
    syms.push(sym)
  }
  return { syms, unknown }
}

async function page(sym: string, tf: Tf, limit: number, endTime?: number, isStale?: () => boolean): Promise<Series> {
  const url = FAPI + '/klines?symbol=' + sym + '&interval=' + tf + '&limit=' + limit + (endTime ? '&endTime=' + endTime : '')
  const s = parseKlineSeries(await jget(url, { isStale, priority: 'low', to: 20_000 }))
  if (!s) throw new Error('bad klines for ' + sym + ' ' + tf)
  return s
}

/** One page of closes for the matrix: `limit` bars of `tf`, shared app-wide for 10 minutes. */
export function loadKlines(sym: string, tf: Tf, limit: number, isStale?: () => boolean): Promise<Series> {
  return cached('corr:' + sym + '|' + tf + '|' + limit, KLINE_TTL_MS, () => page(sym, tf, limit, undefined, isStale))
}

/** ~90 days of 1h bars for the seasonality grid: two pages, oldest first, cached 10 minutes. */
export function loadSeasonKlines(sym: string, isStale?: () => boolean): Promise<Series> {
  return cached('corr:season:' + sym, KLINE_TTL_MS, async () => {
    const first = await page(sym, '1h', PAGE_MAX, undefined, isStale)
    const rest = SEASON_BARS - first.times.length
    // A young listing has fewer bars than asked: that is all there is.
    if (rest <= 0 || first.times.length < PAGE_MAX) return first
    const older = await page(sym, '1h', rest, first.times[0] - 1, isStale)
    return { times: [...older.times, ...first.times], closes: [...older.closes, ...first.closes] }
  })
}
