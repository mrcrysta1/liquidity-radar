// Shapes the Briefing section works with. api.ts fills them from the other
// Pro Desk sections' fetchers; score.ts, momentum.ts, levels.ts and
// template.ts only read them, so each rule can be unit-tested with a literal.
import type { Regime } from '../derivatives/derivMath'
import type { Divergence } from '../heatmaps/rsiMath'

export type VenueRate = { venue: string; rate8h: number; apr: number }

export type FundingInfo = {
  venues: VenueRate[]
  /** Mean across the venues that quote the coin, % per 8h and simple APR. */
  avgRate8h: number
  avgApr: number
}

export type OiInfo = {
  /** Binance USD open interest change over the last 24 hourly snapshots. */
  pct24h: number
  /** Binance mark change over the same window. */
  pricePct24h: number
  oiUsd: number
  regime: Regime
}

export type SentimentInfo = {
  /** Longs ÷ shorts, Binance all accounts. */
  globalRatio: number | null
  /** Longs ÷ shorts, Binance top traders by position size. */
  topPosRatio: number | null
  topAccRatio: number | null
  /** Taker buy volume ÷ sell volume, last hour. */
  takerRatio: number | null
}

export type BasisInfo = {
  perpPct: number | null
  quarterAnnPct: number | null
}

export type Cluster = {
  price: number
  /** Estimated USD that would be liquidated in that bucket. */
  usd: number
  distPct: number
  side: 'long' | 'short'
}

export type LiqInfo = {
  /** Biggest clusters per side, biggest first (longs sit below price, shorts above). */
  below: Cluster[]
  above: Cluster[]
  totalLong: number
  totalShort: number
  rangePct: number
}

export type Strike = { strike: number; oi: number }

export type OptionsInfo = {
  expiry: string
  days: number
  spot: number
  maxPain: number | null
  pcOi: number | null
  atmIv: number | null
  dvol: number | null
  /** Net dealer gamma within ±5% of spot for the expiry, USD per 1% move (estimate). */
  gexNearSpot: number | null
  /** Strikes of the expiry with the most open interest, biggest first. */
  topStrikes: Strike[]
}

export type BriefTf = '1h' | '4h' | '1d'

export type RsiInfo = { tf: BriefTf; rsi: number; divs: Divergence[] }

export type Breadth = { tf: BriefTf; obPct: number; osPct: number; total: number }

export type Swing = { high: number | null; low: number | null }

export type FearGreed = { value: number; label: string }

export type Briefing = {
  coin: string
  /** Latest Binance futures 1h close, per single coin. */
  price: number
  at: number
  funding: FundingInfo | null
  oi: OiInfo | null
  sentiment: SentimentInfo | null
  basis: BasisInfo | null
  liq: LiqInfo | null
  /** BTC and ETH only (Deribit). */
  options: OptionsInfo | null
  rsi: RsiInfo[]
  /** Only when the Heatmaps scan has already run; never fetched for this. */
  breadth: Breadth[]
  swing: Swing | null
  /** BTC Coinbase premium vs Binance, %. */
  premium: number | null
  fearGreed: FearGreed | null
  /** Sources that did not answer this round. */
  failed: string[]
}
