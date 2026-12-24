// Fetchers for the Pro Desk Liquidation Map. Free, keyless public APIs only:
// Binance USDⓈ-M futures (through jget's rate limiter), Bybit v5 tickers and
// OKX's public instrument list (for contract sizes).
import { jget } from '../../../api/client'
import { venueSymbols } from '../derivatives/symbols'
import { MARKET_TTL_MS } from '../shared/binance'
import { cachedGet } from '../shared/cache'
import { parseOkxInstruments, type OkxSpec } from './liveMath'
import { shareFromRatio, type MapCandle, type MapOi } from './mapMath'

const FAPI = 'https://fapi.binance.com'
const BYBIT = 'https://api.bybit.com'
// www.okx.com is blocked on some networks; openapi.okx.com serves the same API.
const OKX_HOSTS = ['https://openapi.okx.com', 'https://www.okx.com']

export type Period = '5m' | '15m'
/** openInterestHist's maximum page. */
const LIMIT = 500

export type MapData = {
  candles: MapCandle[]
  oi: MapOi[]
  longShare: Map<number, number>
  /** Which series split long/short: taker volume, account ratio, or neither (50/50). */
  split: 'taker' | 'accounts' | 'none'
  price: number
  /** Latest OI in USD, for scale. */
  oiUsd: number
}

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

const val = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)

function ratioMap(raw: unknown, field: string): Map<number, number> {
  const m = new Map<number, number>()
  if (!Array.isArray(raw)) return m
  for (const r of raw as Record<string, unknown>[]) {
    const t = num(r?.timestamp)
    const v = num(r?.[field])
    if (Number.isFinite(t) && v > 0) m.set(t, shareFromRatio(v))
  }
  return m
}

/** OI history, candles and the long/short split for one coin over the last 500 periods. */
export async function fetchMapData(coin: string, period: Period): Promise<MapData> {
  // 1000-unit contracts (1000PEPEUSDT) are rescaled to one coin: prices
  // divide by the multiplier, coin counts multiply, so USD sizes stay put.
  const { sym, mult } = venueSymbols(coin).binance
  const q = `symbol=${sym}&period=${period}&limit=${LIMIT}`
  const [oiR, kR, tkR, acR] = await Promise.allSettled([
    jget(`${FAPI}/futures/data/openInterestHist?${q}`),
    // +1 so the still-forming candle (current price) is included.
    jget(`${FAPI}/fapi/v1/klines?symbol=${sym}&interval=${period}&limit=${LIMIT + 1}`),
    jget(`${FAPI}/futures/data/takerlongshortRatio?${q}`),
    jget(`${FAPI}/futures/data/globalLongShortAccountRatio?${q}`),
  ])
  const oiRaw = val(oiR)
  const kRaw = val(kR)
  if (!Array.isArray(oiRaw) || !Array.isArray(kRaw)) throw new Error('no OI or klines for ' + sym)
  let oiUsd = Number.NaN
  const oi: MapOi[] = []
  for (const r of oiRaw as Record<string, unknown>[]) {
    const t = num(r?.timestamp)
    const coins = num(r?.sumOpenInterest)
    if (Number.isFinite(t) && coins > 0) oi.push({ t, coins: coins * mult })
    oiUsd = num(r?.sumOpenInterestValue)
  }
  const candles: MapCandle[] = []
  for (const k of kRaw as unknown[][]) {
    const c = { t: num(k?.[0]), h: num(k?.[2]) / mult, l: num(k?.[3]) / mult, c: num(k?.[4]) / mult }
    if (Number.isFinite(c.t) && c.h > 0 && c.l > 0 && c.c > 0) candles.push(c)
  }
  if (oi.length < 10 || candles.length < 10) throw new Error('too little history for ' + sym)
  oi.sort((a, b) => a.t - b.t)
  candles.sort((a, b) => a.t - b.t)
  const taker = ratioMap(val(tkR), 'buySellRatio')
  const accounts = ratioMap(val(acR), 'longShortRatio')
  // Taker volume per period is the closer read of who opened; the account
  // ratio fills any period taker data is missing for.
  const longShare = new Map(accounts)
  for (const [t, s] of taker) longShare.set(t, s)
  const split = taker.size ? 'taker' : accounts.size ? 'accounts' : 'none'
  return { candles, oi, longShare, split, price: candles[candles.length - 1].c, oiUsd }
}

const FALLBACK_TOP = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'BNBUSDT', 'SUIUSDT', 'ADAUSDT', 'LINKUSDT', 'AVAXUSDT']

/**
 * Bybit linear USDT perps to follow: the five majors always, then the top by
 * 24h turnover up to `n` (Bybit lists gold and stock perps too, which can
 * crowd majors out of a pure turnover ranking). Falls back to a fixed list.
 */
export async function fetchBybitTop(n = 12): Promise<string[]> {
  try {
    // The Perp Screener reads the same all-symbols list; share it for 30 s.
    const raw = (await cachedGet(`${BYBIT}/v5/market/tickers?category=linear`, MARKET_TTL_MS, { to: 20_000 })) as {
      result?: { list?: { symbol?: string; turnover24h?: string }[] }
    }
    const ranked = (raw?.result?.list ?? [])
      .filter((r) => typeof r.symbol === 'string' && r.symbol.endsWith('USDT'))
      .sort((a, b) => num(b.turnover24h) - num(a.turnover24h))
      .map((r) => r.symbol as string)
    if (!ranked.length) return FALLBACK_TOP
    const out = FALLBACK_TOP.slice(0, 5).filter((s) => ranked.includes(s))
    for (const s of ranked) {
      if (out.length >= n) break
      if (!out.includes(s)) out.push(s)
    }
    return out
  } catch {
    return FALLBACK_TOP
  }
}

/** OKX swap contract sizes; empty if both hosts fail (OKX then shows unavailable). */
export async function fetchOkxSpecs(): Promise<Map<string, OkxSpec>> {
  for (const host of OKX_HOSTS) {
    try {
      const specs = parseOkxInstruments(await jget(`${host}/api/v5/public/instruments?instType=SWAP`, 10000))
      if (specs.size) return specs
    } catch {
      /* next host */
    }
  }
  return new Map()
}
