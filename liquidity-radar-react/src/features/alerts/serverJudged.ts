// Which alerts the background evaluator (radar-worker/src/push/engine.ts,
// serverJudges) also judges while no tab is open: price and technical rules
// on a Binance market (spot pairs, instruments through their perpetual).
// Watchlist, chart-condition and derivatives rules keep firing in the app
// only. Kept in step with the worker by its test (push-web.test.ts compares
// the two on the same rules); the worker imports the app's code, not the
// other way round, so this is a mirror rather than an import.
import { binancePerpOf, isInstrument } from '../../constants/instruments.ts'
import { isSynthetic } from '../../services/syntheticSymbol.ts'
import type { AlertRule } from './rules.ts'

/** True when the server can judge this rule from public Binance data. */
export function serverJudged(r: Pick<AlertRule, 'kind' | 'sym'>): boolean {
  const sym = r.sym || ''
  if (!sym || isSynthetic(sym)) return false
  if (r.kind !== 'price' && r.kind !== 'technical') return false
  if (isInstrument(sym)) return !!binancePerpOf(sym)
  return /^[A-Z0-9]{2,20}$/.test(sym)
}
