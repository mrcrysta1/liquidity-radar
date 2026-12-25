// The strategies' side of a scanner sweep: run them on one market's candles
// (with the derivatives inputs fetched once per coin), and grade what they
// called. Loaded by signals.ts on demand so the indicator library the
// strategies use stays out of the scanner's own chunk.
//
// Grading reuses outcomes.ts: each strategy's call opens with its own plan
// (target first = win, stop first = loss, neither in 72 h = expired), one at
// a time per market and strategy, with the same cool-down as the composite.
// The record is kept apart from the composite's so the composite's learned
// weights never see a strategy's calls, and the Signal Trust panel can show a
// hit rate per strategy.
import { CALL_TTL, advanceCall, canOpenCall, winRate } from '../outcomes.ts'
import type { GradedCall, HourCandle, SigCall, WinRate } from '../outcomes.ts'
import { storageGet, storageSet } from '../../../services/storage.ts'
import { isStrategyEnabled } from './meta.ts'
import { STRATEGIES, bestHit, runStrategies } from './index.ts'
import type { DerivInputs, StratCandle, StrategyHit } from './index.ts'
import { derivInputsFor } from './derivInputs.ts'

export type { StrategyHit } from './index.ts'
export { derivInputsFor } from './derivInputs.ts'

export interface StrategyScan {
  /** Every strategy that fired, loudest first (one line per strategy). */
  hits: StrategyHit[]
  best: StrategyHit | null
}

/** Does any enabled strategy read open interest, funding or liquidations? (No: the fetch is skipped.) */
export function needsDeriv(enabled: (id: string) => boolean = isStrategyEnabled): boolean {
  return STRATEGIES.some((s) => enabled(s.id) && s.needs.some((n) => n !== 'klines' && n !== 'cvd'))
}

/**
 * The derivatives inputs for one market, started by the scanner alongside the
 * kline fetches so they add no round trip of their own. Resolves to nothing
 * for gold and FX (no futures), when no enabled strategy wants them, or when
 * the fetch fails — the flow strategies then simply say nothing.
 */
export function prefetchDeriv(sym: string, crypto: boolean): Promise<DerivInputs | undefined> {
  if (!crypto || !needsDeriv()) return Promise.resolve(undefined)
  return derivInputsFor(sym).catch(() => undefined)
}

/** Run the enabled strategies on one market. `crypto` markets get derivatives inputs; gold and FX have none. */
export async function scanStrategies(
  sym: string,
  byTf: Record<string, StratCandle[] | undefined>,
  crypto: boolean,
  deriv?: DerivInputs | Promise<DerivInputs | undefined>,
): Promise<StrategyScan> {
  const d = (await deriv) ?? (crypto ? await prefetchDeriv(sym, crypto) : undefined)
  const hits = runStrategies(sym, byTf, d, isStrategyEnabled, (id, e) => console.warn('strategy', id, sym, e))
  return { hits, best: bestHit(hits) }
}

// ---- grading ----------------------------------------------------------------

export interface StratCall extends SigCall {
  strategy: string
}
export interface StratGraded extends GradedCall {
  strategy: string
}
export interface StratCalls {
  open: StratCall[]
  done: StratGraded[]
}

export interface SweptMarket {
  sym: string
  hits: StrategyHit[]
  /** Closed hourly candles from the same sweep, for advancing open calls. */
  hourly?: HourCandle[]
}

const KEY = 'lr-sigStratCalls-v1'
/** Decided calls kept (12 strategies × 18 markets: a few weeks of record). */
const KEEP_DONE = 1500

/**
 * Advance the open calls on fresh hourly candles, then open a call for each
 * strategy hit that has a plan, where that strategy has no open call on the
 * market and its cool-down is over. Pure: returns the new state.
 */
export function gradeCalls(state: StratCalls, swept: SweptMarket[], now: number): StratCalls {
  const bySym = new Map(swept.map((m) => [m.sym, m]))
  const open: StratCall[] = []
  const done = state.done.slice()
  for (const c of state.open) {
    const hourly = bySym.get(c.sym)?.hourly
    const res = hourly ? advanceCall(c, hourly, now) : now >= c.expiresAt ? 'expired' : null
    if (res) done.push({ ...c, result: res, closedAt: now })
    else open.push(c)
  }
  for (const m of swept) {
    for (const h of m.hits) {
      const p = h.plan
      if (!p) continue
      const mine = (x: { strategy: string }) => x.strategy === h.id
      if (!canOpenCall(m.sym, open.filter(mine), done.filter(mine), now)) continue
      open.push({
        id: m.sym + ':' + h.id + ':' + now,
        sym: m.sym,
        strategy: h.id,
        dir: h.dir === 'long' ? 'BUY' : 'SELL',
        entry: p.entry,
        stop: p.stop,
        t1: p.target,
        openedAt: now,
        expiresAt: now + CALL_TTL,
        checkedUntil: 0,
        terms: { [h.id]: h.dir === 'long' ? h.score : -h.score },
        tier: h.tf,
      })
    }
  }
  return { open, done: done.slice(-KEEP_DONE) }
}

/** Each strategy's record: wins / losses / expired and how many calls are still open. */
export function recordsOf(state: StratCalls): Record<string, WinRate & { open: number }> {
  const out: Record<string, WinRate & { open: number }> = {}
  const ids = new Set<string>([...state.done.map((c) => c.strategy), ...state.open.map((c) => c.strategy)])
  for (const id of ids) {
    out[id] = { ...winRate(state.done.filter((c) => c.strategy === id)), open: state.open.filter((c) => c.strategy === id).length }
  }
  return out
}

let calls: StratCalls | null = null
function loadCalls(): StratCalls {
  if (calls) return calls
  const d = storageGet<Partial<StratCalls> | null>(KEY, null)
  calls = d && Array.isArray(d.open) && Array.isArray(d.done) ? { open: d.open, done: d.done } : { open: [], done: [] }
  return calls
}

/** Grade and store: called by the scanner after every sweep. */
export function gradeStrategyCalls(swept: SweptMarket[], now = Date.now()): void {
  calls = gradeCalls(loadCalls(), swept, now)
  storageSet(KEY, calls)
}

export function strategyRecords(): Record<string, WinRate & { open: number }> {
  return recordsOf(loadCalls())
}
