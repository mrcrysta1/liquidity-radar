// Which alerts the background evaluator (radar-worker/src/push/engine.ts,
// whyAppOnly / serverJudged) also judges while no tab is open: price,
// technical and chart-condition rules on a Binance market (spot pairs,
// instruments through their perpetual) — conditions include Pine
// alertcondition()s, "any alert() call" and strategy order fills, all judged
// on the last closed bar there —, derivatives rules on a Binance
// futures symbol (all but liquidation cascades, which need the live stream),
// and watchlist rules. Kept in step with the worker by its test
// (push-web.test.ts compares the two on the same rules); the worker imports
// the app's code, not the other way round, so this is a mirror, not an import.
import { binancePerpOf, isInstrument } from '../../constants/instruments.ts'
import { isSynthetic } from '../../services/syntheticSymbol.ts'
import type { AlertRule } from './rules.ts'

type RuleLike = Pick<AlertRule, 'kind' | 'sym'> & { condition?: string }

const SYM = /^[A-Z0-9]{2,20}$/

function binanceMarket(sym: string): boolean {
  if (!sym || isSynthetic(sym)) return false
  if (isInstrument(sym)) return !!binancePerpOf(sym)
  return SYM.test(sym)
}

/** Why the server leaves a rule to the app, or null when it judges it (same rules as the worker). */
export function whyAppOnly(r: RuleLike): string | null {
  const sym = r.sym || ''
  switch (r.kind) {
    case 'price':
    case 'technical':
    case 'cond':
      if (!sym) return 'no symbol'
      if (!binanceMarket(sym)) return sym + ' is not a Binance market'
      return null
    case 'deriv':
      if (r.condition === 'liq_total') return 'liquidation cascades need the live stream (app only)'
      if (!sym || !SYM.test(sym)) return 'not a Binance futures symbol'
      return null
    case 'watchlist':
      return null
    default:
      return 'unknown rule kind'
  }
}

/** True when the server judges this rule from public market data. */
export const serverJudged = (r: RuleLike): boolean => whyAppOnly(r) === null
