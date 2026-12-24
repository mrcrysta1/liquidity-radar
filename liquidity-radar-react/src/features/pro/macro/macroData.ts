// Pro Desk / Macro: fetchers for the macro cards. Every source is free, public
// and keyless. Answers are cached per module for a TTL, so flipping between
// Pro Desk sub-tabs does not refetch (CoinGecko's free tier is tight, and the
// DefiLlama answers are megabytes). The cache is the Pro Desk's shared one
// (features/pro/shared/cache), so the dashboard tile's premium read and the
// Macro card's share one pair of ticker calls.
import { jget } from '../../../api/client'
import { cached as sharedCached } from '../shared/cache'
import { coinbasePremium, mergeKlineCloses, pushRolling } from './macroMath'
import {
  parseDex,
  parseGlobal,
  parsePrice,
  parseSectors,
  parseStableChart,
  parseStables,
  parseTreasuries,
  stableSupply,
} from './macroParse'
import type { DexVol, GlobalMkt, Sector, StableRow, StableSupply, Treasuries } from './macroParse'

const MIN = 60_000

export const URLS = {
  stables: 'https://stablecoins.llama.fi/stablecoins?includePrices=false',
  stableChart: 'https://stablecoins.llama.fi/stablecoincharts/all',
  coinbase: 'https://api.exchange.coinbase.com/products/BTC-USD/ticker',
  binance: 'https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT',
  treasuries: 'https://api.coingecko.com/api/v3/companies/public_treasury/bitcoin',
  global: 'https://api.coingecko.com/api/v3/global',
  categories: 'https://api.coingecko.com/api/v3/coins/categories',
  dex: 'https://api.llama.fi/overview/dexs?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true',
  klines: 'https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000',
} as const

/** How often each card refreshes; the cache TTL matches so a remount reuses it. */
export const EVERY = {
  stables: 10 * MIN,
  treasuries: 30 * MIN, // CoinGecko free limit
  global: 5 * MIN,
  sectors: 10 * MIN,
  dex: 10 * MIN,
  cycle: 15 * MIN, // daily candles: the MAs barely move intraday
  premium: 30_000,
} as const

/** Runs `fn` at most once per `ttl`; a failure is not cached. */
const cached = <T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> => sharedCached('macro:' + key, ttl, fn)

/** Throws instead of returning an empty shape, so the card shows its error state. */
function must<T>(v: T | null, what: string): T {
  if (v == null || (Array.isArray(v) && v.length === 0)) throw new Error('bad ' + what + ' answer')
  return v
}

export type StablesData = { top: StableRow[]; supply: StableSupply }

// The ~1.4 MB chart and the ~0.6 MB asset list are fetched together: the card
// shows both and they refresh on the same clock.
export const loadStables = (): Promise<StablesData> =>
  cached('stables', EVERY.stables, async () => {
    const [list, chart] = await Promise.all([
      jget(URLS.stables, 20000),
      jget(URLS.stableChart, 20000),
    ])
    return {
      top: must(parseStables(list), 'stablecoins'),
      supply: must(stableSupply(parseStableChart(chart)), 'stablecoin chart'),
    }
  })

export const loadTreasuries = (): Promise<Treasuries> =>
  cached('treasuries', EVERY.treasuries, async () =>
    must(parseTreasuries(await jget(URLS.treasuries)), 'treasury'),
  )

export const loadGlobal = (): Promise<GlobalMkt> =>
  cached('global', EVERY.global, async () => must(parseGlobal(await jget(URLS.global)), 'global'))

export const loadSectors = (): Promise<Sector[]> =>
  cached('sectors', EVERY.sectors, async () =>
    must(parseSectors(await jget(URLS.categories, 20000)), 'categories'),
  )

export const loadDex = (): Promise<DexVol> =>
  cached('dex', EVERY.dex, async () => must(parseDex(await jget(URLS.dex, 25000)), 'DEX overview'))

/** BTC daily closes, oldest first: two 1000-candle pages (~2000 days). */
export const loadBtcCloses = (): Promise<number[]> =>
  cached('btcDaily', EVERY.cycle, async () => {
    const recent = await jget(URLS.klines)
    if (!Array.isArray(recent) || !Array.isArray(recent[0])) throw new Error('bad klines answer')
    // The second page ends just before the first page's oldest candle.
    const end = Number(recent[0][0]) - 1
    const older = await jget(URLS.klines + '&endTime=' + end)
    return mergeKlineCloses(Array.isArray(older) ? older : [], recent)
  })

// --- Coinbase premium: live, with an in-memory rolling history ------------------

export type PremiumTick = { t: number; cb: number; bn: number; pct: number }

// Module-level so the sparkline survives switching sub-tabs; it is lost on
// reload by design (nothing is stored). 240 ticks at 30 s = 2 hours.
const HIST_MAX = 240
let premiumHist: PremiumTick[] = []

export const premiumHistory = (): readonly PremiumTick[] => premiumHist

/** Shorter than the 30 s card poll, so every card tick is a real sample; the tile's 2-min read piggybacks. */
const PREMIUM_TTL_MS = 10_000

export const loadPremium = (): Promise<readonly PremiumTick[]> =>
  cached('premium', PREMIUM_TTL_MS, async () => {
    const [cbRaw, bnRaw] = await Promise.all([jget(URLS.coinbase, 8000), jget(URLS.binance, 8000)])
    const cb = parsePrice(cbRaw)
    const bn = parsePrice(bnRaw)
    const pct = cb != null && bn != null ? coinbasePremium(cb, bn) : null
    if (cb == null || bn == null || pct == null) throw new Error('bad ticker answer')
    premiumHist = pushRolling(premiumHist, { t: Date.now(), cb, bn, pct }, HIST_MAX)
    return premiumHist
  })
