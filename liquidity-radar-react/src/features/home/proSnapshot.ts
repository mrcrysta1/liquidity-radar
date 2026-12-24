// Data for the dashboard's Pro snapshot tile: a handful of headline numbers
// from the Pro Desk sections. Free, keyless public APIs only (Binance futures,
// Hyperliquid, Deribit, Coinbase). The Pro Desk modules that parse them are
// pulled in with dynamic import() at the first fetch, so none of them weighs
// on the dashboard's first paint.
import { jget } from '../../api/client'
import { binanceInterval, extremeFunding, latestLongShort, nearestWeekly, oiChange } from './proSnapshotMath'
import type { ExtremeFunding, LongShort, OiChange } from './proSnapshotMath'

const FAPI = 'https://fapi.binance.com'

export type BtcFunding = { rate8h: number; apr: number; intervalH: number }
export type MaxPainRow = { expiry: string; strike: number; pcOi: number | null }

export type ProSnapshot = {
  btcFunding: BtcFunding | null
  extreme: ExtremeFunding | null
  oi: OiChange | null
  ls: LongShort | null
  maxPain: MaxPainRow | null
  premium: number | null
  at: number
}

// The option book is ~1k rows (~0.5 MB raw) and max pain moves only as OI
// does, so it is re-read at most every 10 minutes even though the tile
// refreshes every 2.
const OPTIONS_TTL = 10 * 60_000
let optionsCache: { at: number; row: MaxPainRow } | null = null

async function loadFunding(): Promise<{ btc: BtcFunding | null; extreme: ExtremeFunding | null }> {
  const [api, math] = await Promise.all([
    import('../pro/derivatives/api'),
    import('../pro/derivatives/derivMath'),
  ])
  // Both answers are shared with the Derivatives section through the Pro
  // Desk cache (features/pro/shared), so an open desk costs the tile nothing.
  const { cachedGet } = await import('../pro/shared/cache')
  const [hl, prem] = await Promise.allSettled([
    api.fetchFundings(),
    cachedGet(`${FAPI}/fapi/v1/premiumIndex?symbol=BTCUSDT`, 30_000),
  ])
  const rows = hl.status === 'fulfilled' ? hl.value : []
  let btc: BtcFunding | null = null
  if (prem.status === 'fulfilled') {
    const rate = Number((prem.value as { lastFundingRate?: unknown }).lastFundingRate)
    // Binance's answer has no interval; Hyperliquid's predictedFundings lists
    // it per coin. BTCUSDT has always settled every 8 h, the fallback.
    const h = binanceInterval(rows, 'BTC') ?? 8
    if (Number.isFinite(rate)) btc = { rate8h: math.to8hPct(rate, h), apr: math.toAprPct(rate, h), intervalH: h }
  }
  return { btc, extreme: extremeFunding(rows) }
}

async function loadMaxPain(): Promise<MaxPainRow> {
  if (optionsCache && Date.now() - optionsCache.at < OPTIONS_TTL) return optionsCache.row
  const [m, d] = await Promise.all([import('../pro/options/optionsMath'), import('../pro/options/deribit')])
  // Same cached read as the Options section's, so an open Options tab makes this free.
  const raw = (await d.fetchBookSummaryRaw('BTC')) as { result?: unknown }
  const rows = m.parseBookSummary(raw?.result)
  const exp = nearestWeekly(m.listExpiries(rows, Date.now()))
  const mp = exp ? m.maxPain(m.oiByStrike(rows.filter((r) => r.expiryCode === exp.code))) : null
  if (!exp || !mp) throw new Error('no option book')
  const row = { expiry: exp.code, strike: mp.strike, pcOi: m.putCallRatios(rows).oiRatio }
  optionsCache = { at: Date.now(), row }
  return row
}

async function loadPremium(): Promise<number> {
  // Shares the Macro section's fetcher, so its sparkline gains a point too.
  const { loadPremium: load } = await import('../pro/macro/macroData')
  const hist = await load()
  return hist[hist.length - 1].pct
}

const val = <T>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null)

/** Every row fails on its own; throws only when nothing at all came back. */
export async function loadProSnapshot(): Promise<ProSnapshot> {
  const q = 'symbol=BTCUSDT&period=1h'
  const [f, oi, ls, mp, pr] = await Promise.allSettled([
    loadFunding(),
    jget(`${FAPI}/futures/data/openInterestHist?${q}&limit=25`),
    jget(`${FAPI}/futures/data/globalLongShortAccountRatio?${q}&limit=1`),
    loadMaxPain(),
    loadPremium(),
  ])
  const fund = val(f)
  const snap: ProSnapshot = {
    btcFunding: fund?.btc ?? null,
    extreme: fund?.extreme ?? null,
    oi: oiChange(val(oi)),
    ls: latestLongShort(val(ls)),
    maxPain: val(mp),
    premium: val(pr),
    at: Date.now(),
  }
  const rows = [snap.btcFunding, snap.extreme, snap.oi, snap.ls, snap.maxPain, snap.premium]
  if (rows.every((v) => v == null)) throw new Error('pro snapshot: no source answered')
  return snap
}
