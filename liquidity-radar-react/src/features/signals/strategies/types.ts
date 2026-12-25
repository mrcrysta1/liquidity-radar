// The shape every signal strategy shares. A strategy is a pure function of
// closed candles (plus, for the derivatives ones, open interest, funding and
// liquidation prints): it says which way it leans, how loudly (0-100), why,
// and where it would enter, stop and take profit. No strategy fetches or
// stores anything — strategies/scan.ts feeds them and grades them.

export type StratDir = 'long' | 'short'

/** Levels a reader can act on. `rr` is reward over risk at the target. */
export interface StratPlan {
  entry: number
  stop: number
  target: number
  rr: number
}

export interface StratResult {
  dir: StratDir | null
  /** 0-100; 0 when there is no setup. */
  score: number
  reasons: string[]
  plan: StratPlan | null
}

export type StratNeed = 'klines' | 'oi' | 'funding' | 'liqs' | 'cvd'

export interface StratCandle {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
  /** Taker-buy volume (Binance klines only): per-bar delta = 2 × tb − v. */
  tb?: number
}

export interface OiSample {
  t: number
  v: number
}

export interface LiqPrint {
  price: number
  /** The liquidated position. */
  side: 'long' | 'short'
  usd: number
  t: number
}

/** Derivatives inputs, each absent when the market has none (gold, FX) or the fetch failed. */
export interface DerivInputs {
  /** Hourly open-interest samples, oldest first. */
  oi?: OiSample[]
  /** Current funding, % per 8 h. */
  funding?: number
  liqs?: LiqPrint[]
}

export interface StratCtx {
  sym: string
  tf: string
  /** Closed candles, oldest first. */
  candles: StratCandle[]
  deriv?: DerivInputs
}

export type StratGroup = 'trend' | 'breakout' | 'momentum' | 'reversal' | 'flow' | 'blend'

export interface StrategyMeta {
  id: string
  name: string
  group: StratGroup
  /** Timeframes it is run on. */
  tfs: string[]
  needs: StratNeed[]
}

export interface Strategy extends StrategyMeta {
  run(ctx: StratCtx): StratResult
}
