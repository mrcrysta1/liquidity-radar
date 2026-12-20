// Strategy allocation (BOT_ALLOCATION, OFF by default): splits the risk budget
// between rule strategies by inverse volatility, the allocator that passed the
// pre-registered test (docs/research/strategy-allocation-2026-12-20.md).
//
//   off      (default) every live strategy risks RISK_PER_TRADE, as before.
//   invvol   once per UTC day, from each strategy's closed real + shadow trades
//            (R after costs, closed before that day's 00:00 UTC), w_s ∝ 1 / the
//            std of its daily R over the trailing 180 days, each at most 50%,
//            Σ w = 1 over the strategies in ALLOCATION.ids that BOT_STRATEGIES
//            lists. A live strategy's risk per trade is RISK_PER_TRADE × w_s
//            (× 0.5 more on probation). The budget is shared with strategies
//            that are only paper: with F1 the only live one, F1 gets its share
//            (≈15–20% in the test), not 100% — the research's like-for-like
//            portfolio. Strategies outside the set (the model, F1F) keep ×1.
//            The heat caps (BOT_MAX_SIDE_RISK / BOT_MAX_TOTAL_RISK) still apply.
//
// The weights are stored in bot_state 'allocation' (website / audit).
import { DAY, invVol } from '../research/allocation.ts'
import type { Outcome } from './health.ts'
import type { StrategySlot } from './strategies.ts'
import type { BotStore } from './store.ts'

export type AllocationMode = 'off' | 'invvol'

/** The research's settings: trailing 180 days, 0–50% each, the six strategies it tested. */
export const ALLOCATION = { windowDays: 180, cap: 0.5, ids: ['f1', 'f1x', 'c2', 'x1', 'x2', 'c6'] }

export interface AllocationRecord {
  mode: AllocationMode
  /** The UTC day (00:00, ms) the weights are for; only trades closed before it count. */
  day: number
  weights: Record<string, number>
  updated: number
}

export function parseAllocation(v: string | undefined): AllocationMode {
  const s = (v ?? '').trim().toLowerCase()
  if (s === '' || s === 'off' || s === '0') return 'off'
  if (s === 'invvol') return 'invvol'
  throw new Error(`BOT_ALLOCATION: unknown value "${v}" (off | invvol)`)
}

/** Inverse-volatility weights for `now`'s UTC day from each strategy's closed trades (only those closed before 00:00 count). */
export function allocationWeights(outcomes: Record<string, Outcome[]>, now: number): { day: number; weights: Record<string, number> } {
  const ids = Object.keys(outcomes)
  const day = Math.floor(now / DAY) * DAY
  if (!ids.length) return { day, weights: {} }
  const a = invVol({ k: ids.length, windowDays: ALLOCATION.windowDays, hi: Math.max(ALLOCATION.cap, 1 / ids.length) })
  ids.forEach((id, s) => {
    for (const o of outcomes[id]) if (o.t < day && Number.isFinite(o.r)) a.observe({ s, t: o.t, tExit: o.t, r: o.r })
  })
  const w = a.weights(day)
  return { day, weights: Object.fromEntries(ids.map((id, s) => [id, w[s]])) }
}

/** Recomputes and stores the day's weights (once per UTC day) for the configured strategies in the set. */
export async function refreshAllocation(store: BotStore, slots: StrategySlot[], mode: AllocationMode, now: number): Promise<AllocationRecord | null> {
  if (mode === 'off') return null
  const day = Math.floor(now / DAY) * DAY
  const prev = await store.getState<AllocationRecord | null>('allocation', null)
  const ids = slots.map((s) => s.id).filter((id) => ALLOCATION.ids.includes(id))
  if (prev && prev.mode === mode && prev.day === day && Object.keys(prev.weights).sort().join() === [...ids].sort().join()) return prev
  const outcomes: Record<string, Outcome[]> = {}
  for (const id of ids) outcomes[id] = await store.strategyOutcomes(id)
  const rec: AllocationRecord = { mode, ...allocationWeights(outcomes, now), updated: now }
  await store.setState('allocation', rec)
  await store.event('info', null, `strategy allocation (${mode}) for ${new Date(day).toISOString().slice(0, 10)}: ${ids.map((id) => `${id} ${Math.round(rec.weights[id] * 100)}%`).join(', ')}`)
  return rec
}

/** A strategy's risk multiplier from the stored allocation: its weight if in the set, 1 otherwise or when off / not computed yet. */
export function allocationScale(rec: AllocationRecord | null, mode: AllocationMode, id: string): number {
  if (mode === 'off' || !rec || rec.mode !== mode) return 1
  const w = rec.weights[id]
  return w == null || !Number.isFinite(w) ? 1 : w
}
