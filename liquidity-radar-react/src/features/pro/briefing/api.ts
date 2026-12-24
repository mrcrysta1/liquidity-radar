// Gathers one Briefing from the other Pro Desk sections' fetchers. Nothing is
// fetched twice: funding, OI, long/short, basis and the liquidation map come
// from features/pro/derivatives and liqmap; options from features/pro/options;
// RSI from the Heatmaps scan (its 3-minute cache); Coinbase premium from the
// Macro section; Fear & Greed from services/fearGreed. Every source fails on
// its own and is listed in `failed`; only a missing price is fatal.
import { jget } from '../../../api/client'
import { nearestWeekly } from '../../home/proSnapshotMath'
import { fetchBasis, fetchFundings, fetchOiHist, fetchSentiment } from '../derivatives/api'
import { VENUES, VENUE_LABEL, oiRegime, pctChange } from '../derivatives/derivMath'
import { venueSymbols } from '../derivatives/symbols'
import { lastRsi, findDivergences } from '../heatmaps/rsiMath'
import { DIV_LOOKBACK, FAPI, KLINE_LIMIT, loadTf, parseKlines, peekScan } from '../heatmaps/rsiScan'
import { fetchMapData } from '../liqmap/api'
import { DEFAULT_TIERS, bucketize, buildLevels } from '../liqmap/mapMath'
import { loadPremium } from '../macro/macroData'
import { fetchOptionsSnapshot, fetchVolSnapshot, type OptCurrency } from '../options/deribit'
import { atmIv, forwardOf, gexByStrike, listExpiries, maxPain, oiByStrike, putCallRatios } from '../options/optionsMath'
import { fearGreed } from '../../../services/fearGreed'
import { rsiSeries } from '../../../utils/indicators'
import { swingLevels, topClusters, topOiStrikes } from './levels'
import { BRIEF_TFS, breadthFrom } from './momentum'
import type { Breadth, Briefing, BriefTf, FundingInfo, LiqInfo, OiInfo, OptionsInfo, RsiInfo, Swing } from './types'

/** Liquidation clusters are read within this band, like the map's default. */
export const LIQ_RANGE_PCT = 10
const LIQ_BUCKETS = 80
const LEVS = DEFAULT_TIERS.map((t) => t.lev)
/** GEX sign is judged on strikes this close to spot. */
const GEX_BAND = 0.05
/** Deribit's book is ~0.5 MB; max pain and IV move slowly, so it is re-read every 5 minutes. */
const OPTIONS_TTL = 5 * 60_000

type OptCache = { at: number; value: OptionsInfo }
const optionsCache = new Map<OptCurrency, OptCache>()

const isOptCurrency = (c: string): c is OptCurrency => c === 'BTC' || c === 'ETH'

const val = <T>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)

async function loadFunding(coin: string): Promise<FundingInfo> {
  const row = (await fetchFundings()).find((r) => r.coin === coin)
  if (!row) throw new Error('no funding for ' + coin)
  const venues = VENUES.filter((v) => row.venues[v]).map((v) => ({ venue: VENUE_LABEL[v], rate8h: row.venues[v]!.rate8h, apr: row.venues[v]!.apr }))
  const n = venues.length
  return {
    venues,
    avgRate8h: venues.reduce((s, v) => s + v.rate8h, 0) / n,
    avgApr: venues.reduce((s, v) => s + v.apr, 0) / n,
  }
}

async function loadOi(coin: string): Promise<OiInfo> {
  const h = await fetchOiHist(coin)
  // 48 hourly points come back; the last 25 span 24 hours.
  const day = h.slice(-25)
  // Contracts, not USD: USD OI rises with price even when nobody opens.
  const pct24h = pctChange(day.map((p) => p.coins))
  const pricePct24h = pctChange(day.map((p) => p.price))
  if (pct24h == null || pricePct24h == null) throw new Error('short OI history')
  return { pct24h, pricePct24h, oiUsd: h[h.length - 1].oiUsd, regime: oiRegime(pricePct24h, pct24h) }
}

const last = (pts: { v: number }[]): number | null => (pts.length ? pts[pts.length - 1].v : null)

async function loadLiq(coin: string): Promise<LiqInfo> {
  const data = await fetchMapData(coin, '15m')
  const view = bucketize(buildLevels({ ...data, tiers: DEFAULT_TIERS }), data.price, LIQ_RANGE_PCT, LIQ_BUCKETS, LEVS)
  return { ...topClusters(view, 2), totalLong: view.totalLong, totalShort: view.totalShort, rangePct: LIQ_RANGE_PCT }
}

async function loadOptions(cur: OptCurrency): Promise<OptionsInfo> {
  const hit = optionsCache.get(cur)
  if (hit && Date.now() - hit.at < OPTIONS_TTL) return hit.value
  const [snapR, volR] = await Promise.allSettled([fetchOptionsSnapshot(cur), fetchVolSnapshot(cur)])
  const snap = val(snapR)
  if (!snap) throw new Error('no option book')
  const live = snap.rows.filter((r) => r.expiryMs > snap.fetchedAt)
  // Nearest Friday expiry: dailies in between hold little OI (see proSnapshotMath).
  const exp = nearestWeekly(listExpiries(live, snap.fetchedAt))
  if (!exp) throw new Error('no expiry')
  const rows = live.filter((r) => r.expiryCode === exp.code)
  const strikes = oiByStrike(rows)
  const fwd = forwardOf(rows) ?? snap.spot
  const gex = gexByStrike(rows, snap.spot, snap.fetchedAt).filter((g) => Math.abs(g.strike - snap.spot) <= snap.spot * GEX_BAND)
  const dvol = val(volR)?.dvol ?? []
  const value: OptionsInfo = {
    expiry: exp.code,
    days: Math.max(0, (exp.expiryMs - snap.fetchedAt) / 86_400_000),
    spot: snap.spot,
    maxPain: maxPain(strikes)?.strike ?? null,
    pcOi: putCallRatios(live).oiRatio,
    atmIv: atmIv(rows, fwd),
    dvol: last(dvol),
    gexNearSpot: gex.length ? gex.reduce((s, g) => s + g.net, 0) : null,
    topStrikes: topOiStrikes(strikes, snap.spot, 3),
  }
  optionsCache.set(cur, { at: Date.now(), value })
  return value
}

type Klines1h = { price: number; rsi: RsiInfo; swing: Swing }

/** One 1h klines page gives the price, RSI(14) 1h with divergences, and the swing levels. */
async function load1h(sym: string, mult: number): Promise<Klines1h> {
  const k = parseKlines(await jget(`${FAPI}/klines?symbol=${sym}&interval=1h&limit=${KLINE_LIMIT}`))
  if (!k || k.closes.length < 20) throw new Error('short 1h klines')
  const rsi = lastRsi(k.closes)
  if (rsi == null) throw new Error('no RSI')
  // Per-contract prices (1000PEPE) restated per coin; RSI is scale-free.
  const highs = k.highs.map((v) => v / mult)
  const lows = k.lows.map((v) => v / mult)
  const n = k.closes.length - 1 // closed bars only, as the scanner does
  const divs = findDivergences(lows.slice(0, n), highs.slice(0, n), rsiSeries(k.closes).slice(0, n), { lookback: DIV_LOOKBACK, hidden: true })
  return { price: k.closes[n] / mult, rsi: { tf: '1h', rsi, divs }, swing: swingLevels(highs.slice(0, n), lows.slice(0, n)) }
}

/** Breadth from the Heatmaps cache only; [] when that section has not run. */
function breadthNow(): Breadth[] {
  const scan = peekScan()
  if (!scan) return []
  const values: Partial<Record<BriefTf, Array<number | null>>> = {}
  for (const tf of BRIEF_TFS) values[tf] = scan.rows.map((r) => scan.rsi(r.symbol, tf))
  return breadthFrom(values)
}

async function loadFearGreed() {
  const rows = await fearGreed()
  const v = Number(rows[0]?.value)
  if (!Number.isFinite(v)) throw new Error('no F&G')
  return { value: v, label: rows[0].value_classification ?? '' }
}

/** Everything the Briefing shows for `coin`, with partial answers allowed. */
export async function fetchBriefing(coin: string): Promise<Briefing> {
  const v = venueSymbols(coin)
  const { sym, mult } = v.binance
  const tasks = {
    k1h: load1h(sym, mult),
    funding: loadFunding(coin),
    oi: loadOi(coin),
    sentiment: fetchSentiment(coin),
    basis: fetchBasis(coin),
    liq: loadLiq(coin),
    rsi4h: loadTf(sym, '4h'),
    rsi1d: loadTf(sym, '1d'),
    options: isOptCurrency(coin) ? loadOptions(coin) : Promise.reject(new Error('BTC/ETH only')),
    premium: loadPremium(),
    fg: loadFearGreed(),
  }
  const names = Object.keys(tasks) as (keyof typeof tasks)[]
  const settled = await Promise.allSettled(Object.values(tasks))
  const got = Object.fromEntries(names.map((n, i) => [n, val(settled[i])])) as { [K in keyof typeof tasks]: Awaited<(typeof tasks)[K]> | null }
  const failed = names.filter((n, i) => settled[i].status === 'rejected' && !(n === 'options' && !isOptCurrency(coin)))

  const k = got.k1h
  const price = k?.price ?? got.liq?.below[0]?.price ?? Number.NaN
  if (!Number.isFinite(price) || price <= 0) throw new Error('no price for ' + coin)

  const rsi: RsiInfo[] = []
  if (k) rsi.push(k.rsi)
  if (got.rsi4h) rsi.push({ tf: '4h', rsi: got.rsi4h.rsi, divs: got.rsi4h.divs })
  if (got.rsi1d) rsi.push({ tf: '1d', rsi: got.rsi1d.rsi, divs: got.rsi1d.divs })

  const s = got.sentiment
  const premium = got.premium
  return {
    coin,
    price,
    at: Date.now(),
    funding: got.funding,
    oi: got.oi,
    sentiment: s ? { globalRatio: last(s.global), topPosRatio: last(s.topPositions), topAccRatio: last(s.topAccounts), takerRatio: last(s.taker) } : null,
    basis: got.basis ? { perpPct: got.basis.perp?.basisPct ?? null, quarterAnnPct: got.basis.quarter?.annPct ?? null } : null,
    liq: got.liq,
    options: got.options,
    rsi,
    breadth: breadthNow(),
    swing: k?.swing ?? null,
    premium: premium && premium.length ? premium[premium.length - 1].pct : null,
    fearGreed: got.fg,
    failed,
  }
}
