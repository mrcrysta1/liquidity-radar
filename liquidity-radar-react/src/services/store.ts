import type { CandleFlat } from './market'
import type { CrossExRow, DeepOb, LongShortRow, OiPoint } from '../features/advanced/advancedData'
import type { Liq } from '../features/advanced/liquidations'
import type { MarketCapEntry } from './coingecko'
import type { FuturesEntry } from './futures'
import { defaultSymbol } from '../features/favorites/favorites'

export interface AppState {
  symbol: string
  tab: string
  tf: string
  tickers: Record<string, { last: number; pct: number; qvol: number; high?: number; low?: number }>
  candles: CandleFlat[]
  /**
   * Which `symbol|tf` state.candles belong to (symbolScope.candlesTag), set
   * when a load lands; '' while a switch is loading. Readers that must not
   * mix markets (technical alerts, the live kline patcher) check it.
   */
  candlesKey: string
  ob: { bids: Array<Array<number | string>>; asks: Array<Array<number | string>> }
  fr: unknown
  oi: unknown
  fg: unknown
  whales: unknown[]
  wsOpen: number
  /** No usable socket: the charted symbol is being polled over REST (services/streams). */
  wsPolling: boolean
  klineTick: number
  ctxCache: Record<string, unknown>
  mem: { lastCoin: string | null; topics: unknown[] }
  deepOb: DeepOb | null
  oiHist: OiPoint[] | null
  ls: LongShortRow[] | null
  crossEx: CrossExRow[]
  liqs: Liq[]
  liqWs: string
  marketCaps: Record<string, MarketCapEntry>
  futures: Record<string, FuturesEntry>
  [key: string]: unknown
}

// Single shared application state object. The engine's imperative code
// mutates it directly; typed modules only read the documented fields.
export const state: AppState = {
  // The pinned coin from the Market tab's wishlist, else BTC.
  symbol: defaultSymbol(),
  tab: 'radar',
  tf: '15m',
  tickers: {},
  candles: [],
  candlesKey: '',
  ob: { bids: [], asks: [] },
  fr: null,
  oi: null,
  fg: null,
  whales: [],
  wsOpen: 0,
  wsPolling: false,
  klineTick: 0,
  ctxCache: {},
  mem: { lastCoin: null, topics: [] },
  deepOb: null,
  oiHist: null,
  ls: null,
  crossEx: [],
  liqs: [],
  liqWs: 'closed',
  marketCaps: {},
  futures: {},
}
