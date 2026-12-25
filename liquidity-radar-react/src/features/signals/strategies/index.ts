// The signal strategies, in the order the Signals page lists them, and the
// pure runner that applies them to one market's candles. Strategy #0 is the
// scanner's own composite (scoring.ts): it is listed in meta.ts so it can be
// filtered on like the others, but it is not run from here.
import { donchianBreakout, emaRibbon, ichimokuCross, macdHistTurn, supertrendAdx } from './trend.ts'
import { bbSqueeze, vwapReclaim } from './volatility.ts'
import { cvdDivergence, liqSweep, oiFunding } from './flow.ts'
import { rsiDivStrategy, smcOrderBlock } from './reversal.ts'
import type { DerivInputs, StratCandle, StratPlan, StratDir, Strategy } from './types.ts'

export type { DerivInputs, StratCandle, StratCtx, StratPlan, StratResult, Strategy, StrategyMeta } from './types.ts'
export { rsiDivergence } from './rsiDiv.ts'

export const STRATEGIES: Strategy[] = [
  emaRibbon,
  donchianBreakout,
  supertrendAdx,
  bbSqueeze,
  vwapReclaim,
  oiFunding,
  liqSweep,
  cvdDivergence,
  ichimokuCross,
  macdHistTurn,
  rsiDivStrategy,
  smcOrderBlock,
]

/** One strategy's call on one market: what it said and on which timeframe. */
export interface StrategyHit {
  id: string
  name: string
  tf: string
  dir: StratDir
  score: number
  reasons: string[]
  plan: StratPlan | null
}

/** Timeframe order for ties: a higher-timeframe call outranks a lower one at the same score. */
const TF_RANK: Record<string, number> = { '1h': 0, '4h': 1, '1d': 2 }

/**
 * Run every enabled strategy on each timeframe it covers. A strategy that
 * fires on several timeframes is reported once, on the one it is loudest on,
 * so the breakdown has one line per strategy. Hits come back loudest first.
 * A strategy that throws is skipped (and reported through `onError`) rather
 * than taking the whole market down.
 */
export function runStrategies(
  sym: string,
  byTf: Record<string, StratCandle[] | undefined>,
  deriv: DerivInputs | undefined,
  enabled: (id: string) => boolean,
  onError?: (id: string, e: unknown) => void,
): StrategyHit[] {
  const best = new Map<string, StrategyHit>()
  for (const s of STRATEGIES) {
    if (!enabled(s.id)) continue
    for (const tf of s.tfs) {
      const candles = byTf[tf]
      if (!candles || candles.length < 2) continue
      let r
      try {
        r = s.run({ sym, tf, candles, deriv })
      } catch (e) {
        onError?.(s.id, e)
        continue
      }
      if (!r.dir || r.score <= 0) continue
      const hit: StrategyHit = { id: s.id, name: s.name, tf, dir: r.dir, score: r.score, reasons: r.reasons, plan: r.plan }
      const prev = best.get(s.id)
      if (!prev || hit.score > prev.score || (hit.score === prev.score && (TF_RANK[tf] ?? 0) > (TF_RANK[prev.tf] ?? 0))) best.set(s.id, hit)
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score || (TF_RANK[b.tf] ?? 0) - (TF_RANK[a.tf] ?? 0))
}

/** The winning strategy: loudest hit that comes with a plan (a call without levels cannot be graded). */
export function bestHit(hits: StrategyHit[]): StrategyHit | null {
  return hits.find((h) => h.plan) ?? hits[0] ?? null
}
