// Fetchers for the Pro Desk Derivatives section. Free, keyless public APIs
// only: Binance USDⓈ-M futures, Bybit v5 and the Hyperliquid info endpoint.
// Binance/Bybit GETs go through jget (Binance is rate-limited there);
// Hyperliquid is a POST (shared/hyperliquid). Answers that the dashboard tile
// and the Perp Screener also ask for go through the shared TTL cache, so the
// same call within 30 s is made once app-wide.
import { jget } from '../../../api/client'
import { MARKET_TTL_MS } from '../shared/binance'
import { cachedGet } from '../shared/cache'
import { hlInfo } from '../shared/hyperliquid'
import { parsePredictedFundings } from './derivMath'
import type { FundingRow } from './derivMath'
import { coinFromHl, perCoin, venueSymbols } from './symbols'

const FAPI = 'https://fapi.binance.com'
const BYBIT = 'https://api.bybit.com'

const hlPost = (body: object): Promise<unknown> => hlInfo(body)

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

// The Binance contract for a coin (1000PEPEUSDT for PEPE); see symbols.ts.
const binanceContract = (coin: string) => venueSymbols(coin).binance

/** One POST gives predicted funding on Binance, Bybit and Hyperliquid for every HL coin. */
export async function fetchFundings(): Promise<FundingRow[]> {
  // HL names its 1000-unit perps kPEPE etc.; rates are ratios, so only the name changes.
  const rows = parsePredictedFundings(await hlPost({ type: 'predictedFundings' })).map((r) => ({
    ...r,
    coin: coinFromHl(r.coin),
  }))
  if (!rows.length) throw new Error('empty predictedFundings')
  return rows
}

export type OiByVenue = { binance: number; bybit: number; hyperliquid: number }

/** USD open interest per venue; a venue that fails or lacks the coin is NaN. */
export async function fetchOi(coin: string): Promise<OiByVenue> {
  const v = venueSymbols(coin)
  const sym = v.binance.sym
  const [bOi, bMark, by, hl] = await Promise.allSettled([
    jget(`${FAPI}/fapi/v1/openInterest?symbol=${sym}`),
    // The dashboard tile reads the same BTCUSDT premium index.
    cachedGet(`${FAPI}/fapi/v1/premiumIndex?symbol=${sym}`, MARKET_TTL_MS),
    v.bybit
      ? jget(`${BYBIT}/v5/market/tickers?category=linear&symbol=${v.bybit.sym}`)
      : Promise.reject(new Error('not on Bybit')),
    hlPost({ type: 'metaAndAssetCtxs' }),
  ])
  // Binance reports OI in contracts; × the per-contract mark gives USD, so a
  // 1000PEPE contract needs no extra scaling here.
  let binance = Number.NaN
  if (bOi.status === 'fulfilled' && bMark.status === 'fulfilled') {
    binance =
      num((bOi.value as { openInterest?: unknown }).openInterest) *
      num((bMark.value as { markPrice?: unknown }).markPrice)
  }
  let bybit = Number.NaN
  if (by.status === 'fulfilled') {
    const list = (by.value as { result?: { list?: { openInterestValue?: unknown; singleOpenInterestValue?: unknown }[] } }).result?.list
    // openInterestValue counts both sides; Binance and Hyperliquid report one.
    if (list?.[0]) {
      bybit = num(list[0].singleOpenInterestValue)
      if (!Number.isFinite(bybit)) bybit = num(list[0].openInterestValue)
    }
  }
  // Hyperliquid: meta.universe[i].name lines up with assetCtxs[i]; OI is in coins.
  let hyperliquid = Number.NaN
  if (hl.status === 'fulfilled' && Array.isArray(hl.value)) {
    const [meta, ctxs] = hl.value as [{ universe?: { name: string }[] }, { openInterest?: unknown; markPx?: unknown }[]]
    const i = meta?.universe?.findIndex((u) => u.name === v.hl.sym) ?? -1
    const ctx = i >= 0 ? ctxs?.[i] : undefined
    // OI and markPx are both per kPEPE contract, so their product is already USD.
    if (ctx) hyperliquid = num(ctx.openInterest) * num(ctx.markPx)
  }
  if (![binance, bybit, hyperliquid].some(Number.isFinite)) throw new Error('no venue answered')
  return { binance, bybit, hyperliquid }
}

export type Point = { t: number; v: number }

export type Sentiment = {
  /** Long/short ratios (longs ÷ shorts), oldest first, 1h points. */
  global: Point[]
  topAccounts: Point[]
  topPositions: Point[]
  bybit: Point[]
  /** Binance taker buy volume ÷ sell volume, 1h. */
  taker: Point[]
}

const LIMIT = 48

/** A Binance futures/data answer ([{timestamp, <field>}]) as points, oldest first. */
export function binanceSeries(raw: unknown, field: string): Point[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((r: Record<string, unknown>) => ({ t: num(r.timestamp), v: num(r[field]) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, b) => a.t - b.t)
}

/** Long/short and taker series; each fails on its own and comes back empty. */
export async function fetchSentiment(coin: string): Promise<Sentiment> {
  const v = venueSymbols(coin)
  const tail = `&period=1h&limit=${LIMIT}`
  const q = `symbol=${v.binance.sym}${tail}`
  const res = await Promise.allSettled([
    jget(`${FAPI}/futures/data/globalLongShortAccountRatio?${q}`),
    jget(`${FAPI}/futures/data/topLongShortAccountRatio?${q}`),
    jget(`${FAPI}/futures/data/topLongShortPositionRatio?${q}`),
    v.bybit
      ? jget(`${BYBIT}/v5/market/account-ratio?category=linear&symbol=${v.bybit.sym}${tail}`)
      : Promise.reject(new Error('not on Bybit')),
    jget(`${FAPI}/futures/data/takerlongshortRatio?${q}`),
  ])
  const val = (i: number): unknown => (res[i].status === 'fulfilled' ? (res[i] as PromiseFulfilledResult<unknown>).value : null)
  // Bybit gives the share of accounts long/short; their ratio matches Binance's longShortRatio.
  const byList = (val(3) as { result?: { list?: { buyRatio?: unknown; sellRatio?: unknown; timestamp?: unknown }[] } } | null)
    ?.result?.list
  const bybit: Point[] = (byList ?? [])
    .map((r) => ({ t: num(r.timestamp), v: num(r.buyRatio) / num(r.sellRatio) }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, b) => a.t - b.t)
  const out: Sentiment = {
    global: binanceSeries(val(0), 'longShortRatio'),
    topAccounts: binanceSeries(val(1), 'longShortRatio'),
    topPositions: binanceSeries(val(2), 'longShortRatio'),
    bybit,
    taker: binanceSeries(val(4), 'buySellRatio'),
  }
  if (!Object.values(out).some((s) => s.length)) throw new Error('no series answered')
  return out
}

export type BasisRow = { basisPct: number; annPct: number | null; futures: number; index: number; t: number }

export type Basis = { perp: BasisRow | null; quarter: BasisRow | null }

function lastBasis(raw: unknown, mult: number): BasisRow | null {
  if (!Array.isArray(raw) || !raw.length) return null
  const r = raw[raw.length - 1] as Record<string, unknown>
  const basisPct = num(r.basisRate) * 100
  if (!Number.isFinite(basisPct)) return null
  const ann = num(r.annualizedBasisRate)
  return {
    basisPct,
    // Binance leaves annualizedBasisRate empty for perpetuals (no expiry).
    annPct: Number.isFinite(ann) && r.annualizedBasisRate !== '' ? ann * 100 : null,
    // Prices are per contract (1000PEPE); show them per coin. basisRate is a ratio.
    futures: perCoin(num(r.futuresPrice), mult),
    index: perCoin(num(r.indexPrice), mult),
    t: num(r.timestamp),
  }
}

/** Latest 1h basis for the perpetual and, where Binance lists one, the current quarterly. */
export async function fetchBasis(coin: string): Promise<Basis> {
  const { sym, mult } = binanceContract(coin)
  const url = (ct: string) => `${FAPI}/futures/data/basis?pair=${sym}&contractType=${ct}&period=1h&limit=1`
  const [p, q] = await Promise.allSettled([jget(url('PERPETUAL')), jget(url('CURRENT_QUARTER'))])
  const perp = p.status === 'fulfilled' ? lastBasis(p.value, mult) : null
  // Most coins have no quarterly contract (Binance answers "Invalid contract type").
  const quarter = q.status === 'fulfilled' ? lastBasis(q.value, mult) : null
  if (!perp && !quarter) throw new Error('no basis')
  return { perp, quarter }
}

// `coins` is open interest in coins (contracts x multiplier). Use it for
// "did positions grow?": oiUsd moves with price even when no one opens.
export type OiHist = { t: number; oiUsd: number; coins: number; price: number }[]

/**
 * Open interest history (1h × 48 by default; the history card asks for 1h or
 * 4h × 200). The price is implied as OI value ÷ OI contracts (Binance's mark
 * at each snapshot), which saves a separate klines call. For a 1000-unit
 * contract that is the per-contract mark, restated per coin.
 */
export async function fetchOiHist(coin: string, period: '1h' | '4h' = '1h', limit = LIMIT): Promise<OiHist> {
  const { sym, mult } = binanceContract(coin)
  const raw = await jget(`${FAPI}/futures/data/openInterestHist?symbol=${sym}&period=${period}&limit=${limit}`)
  if (!Array.isArray(raw)) throw new Error('bad openInterestHist')
  const out = raw
    .map((r: Record<string, unknown>) => {
      const oi = num(r.sumOpenInterest)
      const oiUsd = num(r.sumOpenInterestValue)
      return { t: num(r.timestamp), oiUsd, coins: oi * mult, price: oi > 0 ? perCoin(oiUsd / oi, mult) : Number.NaN }
    })
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.oiUsd) && p.coins > 0 && Number.isFinite(p.price))
    .sort((a, b) => a.t - b.t)
  if (out.length < 2) throw new Error('no OI history')
  return out
}
