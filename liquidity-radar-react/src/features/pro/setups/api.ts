// Fetcher for the Pro Desk Setups section. Free, keyless public APIs only,
// and nearly all of it is data other sections already pull, read through
// the shared caches so switching tabs never re-spends Binance weight:
//
//   universe + funding + price/volume  Perp Screener fetch (Binance premiumIndex,
//                                      24h tickers, Bybit, Hyperliquid — all cached)
//   venue funding spread               Derivatives fetchFundings (one HL POST, cached)
//   RSI(14) 1h / 4h                    Heatmaps klines cache (loadTf; only misses fetch, 'low')
//
// Then, for the ~20 most interesting coins only, three small weight-1 calls
// each at 'low' priority: Binance openInterestHist (24h OI change), daily
// klines limit 8 (7-day volume average) and the last settled funding rate.
// Coins outside that set fall back to the Screener's Bybit OI snapshot for
// OI change when this browser has one, and simply cannot match the scans
// that need the missing inputs — the panel says so.
import { jget } from '../../../api/client'
import { fundingArb } from '../derivatives/derivMath'
import { fetchFundings } from '../derivatives/api'
import { pickUniverse } from '../heatmaps/rsiMath'
import { loadTf } from '../heatmaps/rsiScan'
import { fetchScreener } from '../perps/api'
import { aprPct, normBase } from '../perps/perpMath'
import { FAPI, loadCryptoPerpSet, loadTicker24h } from '../shared/binance'
import { cachedGet } from '../shared/cache'
import { emptyStats, avgDailyQuoteVolume, oiHistChange, pickCandidates, runScans } from './rules'
import type { CoinStats, Match } from './rules'
import { dueResolutions, firstOpen, logFirstSeen, readTrack, resolve, summarize, writeTrack } from './track'
import type { ScanRecord } from './track'

export const UNIVERSE_SIZE = 60
export const CANDIDATES = 20
/** Per-coin answers are kept this long, same as the Heatmaps klines cache. */
export const CACHE_MS = 3 * 60_000
/** Coins per RSI batch: 6 coins × 2 timeframes = 12 klines calls in flight. */
const RSI_BATCH = 6
const FDATA = 'https://fapi.binance.com/futures/data'

export type Coverage = {
  /** Coins in the universe. */
  universe: number
  /** Coins with both RSI timeframes. */
  rsi: number
  /** Coins whose 24h OI change is known (Binance history or Bybit snapshot). */
  oi: number
  /** Coins given the per-coin calls (OI history, volume average, settled funding). */
  candidates: number
}

export type SetupsData = {
  matches: Match[]
  coverage: Coverage
  /** Sources that failed this round (their inputs are unknown, not zero). */
  failed: string[]
  record: ScanRecord[]
}

const low = (isStale?: () => boolean) => ({ priority: 'low' as const, isStale })

async function loadRsi(stats: CoinStats[], isStale?: () => boolean): Promise<void> {
  for (let i = 0; i < stats.length; i += RSI_BATCH) {
    if (isStale?.()) return
    const batch = stats.slice(i, i + RSI_BATCH)
    const settled = await Promise.allSettled(
      batch.flatMap((c) => [loadTf(c.symbol, '1h', isStale), loadTf(c.symbol, '4h', isStale)]),
    )
    batch.forEach((c, k) => {
      const h1 = settled[2 * k]
      const h4 = settled[2 * k + 1]
      if (h1.status === 'fulfilled') {
        c.rsi1h = h1.value.rsi
        c.rsi1hPrev = h1.value.rsiPrev
      }
      if (h4.status === 'fulfilled') c.rsi4h = h4.value.rsi
    })
  }
}

async function loadPerCoin(c: CoinStats, intervalH: number, isStale?: () => boolean): Promise<void> {
  const sym = c.symbol
  const [oi, days, settled] = await Promise.allSettled([
    cachedGet(`${FDATA}/openInterestHist?symbol=${sym}&period=1h&limit=25`, CACHE_MS, low(isStale)),
    cachedGet(`${FAPI}/klines?symbol=${sym}&interval=1d&limit=8`, CACHE_MS, low(isStale)),
    cachedGet(`${FAPI}/fundingRate?symbol=${sym}&limit=1`, CACHE_MS, low(isStale)),
  ])
  if (oi.status === 'fulfilled') {
    const chg = oiHistChange(oi.value)
    if (Number.isFinite(chg)) {
      c.oiChg24 = chg
      c.oiSource = 'Binance OI history'
    }
  }
  if (days.status === 'fulfilled') c.vol7dAvg = avgDailyQuoteVolume(days.value)
  if (settled.status === 'fulfilled' && Array.isArray(settled.value) && settled.value[0]) {
    const rate = Number((settled.value[0] as { fundingRate?: unknown }).fundingRate)
    if (Number.isFinite(rate)) c.settledApr = aprPct(rate, intervalH)
  }
}

/** Fills in due 4h / 24h returns from one 1h kline each (open of the first bar at or after t + horizon). */
async function resolveTrack(isStale?: () => boolean): Promise<ScanRecord[]> {
  let entries = readTrack()
  const due = dueResolutions(entries, Date.now())
  if (due.length) {
    const settled = await Promise.allSettled(
      due.map((d) => {
        const e = entries[d.index]
        const start = e.t + d.horizon * 3_600_000
        return jget(`${FAPI}/klines?symbol=${e.symbol}&interval=1h&startTime=${start}&limit=1`, low(isStale))
      }),
    )
    settled.forEach((s, i) => {
      if (s.status === 'fulfilled') entries = resolve(entries, due[i], firstOpen(s.value))
    })
    writeTrack(entries)
  }
  return summarize(entries)
}

export async function fetchSetups(isStale?: () => boolean): Promise<SetupsData> {
  const failed: string[] = []
  const [scr, fund, tick, allow] = await Promise.allSettled([
    fetchScreener(),
    fetchFundings(),
    loadTicker24h({ isStale }),
    loadCryptoPerpSet(),
  ])
  if (scr.status !== 'fulfilled') throw new Error('Binance market data failed')
  const rows = new Map(scr.value.rows.map((r) => [r.symbol, r]))
  // The Heatmaps universe pick drops stablecoins, dated contracts and frozen rows.
  const picked = tick.status === 'fulfilled' ? pickUniverse(tick.value, UNIVERSE_SIZE, Date.now(), allow.status === 'fulfilled' ? allow.value : null) : []
  const symbols = picked.length ? picked.map((p) => p.symbol).filter((s) => rows.has(s)) : [...rows.keys()].sort((a, b) => rows.get(b)!.vol24 - rows.get(a)!.vol24).slice(0, UNIVERSE_SIZE)
  if (!symbols.length) throw new Error('empty universe')
  if (scr.value.failed.length) failed.push(...scr.value.failed)

  const stats: CoinStats[] = symbols.map((s) => {
    const r = rows.get(s)!
    const c = emptyStats(s, r.price, r.chg24, r.vol24, r.apr)
    if (Number.isFinite(r.oiChg)) {
      c.oiChg24 = r.oiChg
      c.oiSource = 'Bybit snapshot'
    }
    return c
  })

  // Venue spread from the Hyperliquid predictedFundings answer, matched by coin name.
  if (fund.status === 'fulfilled') {
    const spread = new Map<string, number>()
    for (const row of fund.value) {
      const arb = fundingArb(row)
      if (arb) spread.set(row.coin, arb.spreadApr)
    }
    for (const c of stats) {
      const v = spread.get(normBase(c.symbol))
      if (v != null) c.venueSpreadApr = v
    }
  } else failed.push('Hyperliquid predictedFundings')

  await loadRsi(stats, isStale)
  if (isStale?.()) throw new Error('stale')

  const candidates = pickCandidates(stats, CANDIDATES)
  await Promise.all(candidates.map((c) => loadPerCoin(c, rows.get(c.symbol)!.intervalH, isStale)))
  if (isStale?.()) throw new Error('stale')

  const matches = runScans(stats)
  const now = Date.now()
  writeTrack(logFirstSeen(readTrack(), matches, now))
  const record = await resolveTrack(isStale)

  return {
    matches,
    coverage: {
      universe: stats.length,
      rsi: stats.filter((c) => Number.isFinite(c.rsi1h) && Number.isFinite(c.rsi4h)).length,
      oi: stats.filter((c) => Number.isFinite(c.oiChg24)).length,
      candidates: candidates.length,
    },
    failed,
    record,
  }
}
