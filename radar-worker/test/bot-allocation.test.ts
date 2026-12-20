// Strategy allocation in the bot (src/bot/allocation.ts; BOT_ALLOCATION, off by default).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALLOCATION, allocationScale, allocationWeights, parseAllocation, refreshAllocation } from '../src/bot/allocation.ts'
import type { AllocationRecord } from '../src/bot/allocation.ts'
import type { Outcome } from '../src/bot/health.ts'
import type { BotStore } from '../src/bot/store.ts'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 20, 13)
const TODAY = Date.UTC(2026, 11, 20)

/** One trade a day for `days` days before today, alternating ±amp (daily std = amp). */
const series = (amp: number, days = 100): Outcome[] => Array.from({ length: days }, (_, k) => ({ t: TODAY - (days - k) * DAY + 3_600_000, r: k % 2 ? amp : -amp, kind: 'shadow' as const }))

test('parseAllocation: off by default, invvol, anything else refused', () => {
  assert.equal(parseAllocation(undefined), 'off')
  assert.equal(parseAllocation(''), 'off')
  assert.equal(parseAllocation('off'), 'off')
  assert.equal(parseAllocation('InvVol'), 'invvol')
  assert.throws(() => parseAllocation('thompson'))
})

test('allocationWeights: inverse volatility, capped at 50%, summing to 1', () => {
  const { day, weights } = allocationWeights({ f1: series(1), f1x: series(2), c2: series(4) }, NOW)
  assert.equal(day, TODAY)
  const sum = Object.values(weights).reduce((a, x) => a + x, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9)
  assert.ok(weights.f1 <= ALLOCATION.cap + 1e-12 && weights.f1 > weights.f1x && weights.f1x > weights.c2, JSON.stringify(weights))
})

test('allocationWeights: trades closed today (after 00:00 UTC) do not count yet', () => {
  const base = { f1: series(1), f1x: series(1) }
  const a = allocationWeights(base, NOW).weights
  const b = allocationWeights({ f1: [...base.f1, { t: TODAY + 3_600_000, r: 40, kind: 'real' as const }], f1x: base.f1x }, NOW).weights
  assert.deepEqual(a, b)
  assert.ok(Math.abs(a.f1 - 0.5) < 1e-9)
})

test('allocationWeights: one strategy gets everything; no history gives equal weights', () => {
  assert.deepEqual(allocationWeights({ f1: series(1) }, NOW).weights, { f1: 1 })
  assert.deepEqual(allocationWeights({ f1: [], c2: [] }, NOW).weights, { f1: 0.5, c2: 0.5 })
})

test('allocationScale: the weight when on; 1 when off, not computed yet, or outside the set', () => {
  const rec: AllocationRecord = { mode: 'invvol', day: TODAY, weights: { f1: 0.2 }, updated: NOW }
  assert.equal(allocationScale(rec, 'invvol', 'f1'), 0.2)
  assert.equal(allocationScale(rec, 'off', 'f1'), 1)
  assert.equal(allocationScale(null, 'invvol', 'f1'), 1)
  assert.equal(allocationScale(rec, 'invvol', 'ml'), 1)
})

test("refreshAllocation: off does nothing; on stores the set's weights once per day", async () => {
  const state = new Map<string, unknown>()
  const reads: string[] = []
  const store = {
    getState: async (k: string, d: unknown) => (state.has(k) ? state.get(k) : d),
    setState: async (k: string, v: unknown) => void state.set(k, v),
    event: async () => {},
    strategyOutcomes: async (id: string) => (reads.push(id), id === 'f1' ? series(1) : series(2)),
  } as unknown as BotStore
  const slots = [
    { id: 'f1', state: 'live' as const },
    { id: 'ml', state: 'shadow' as const },
    { id: 'x2', state: 'shadow' as const },
  ]
  assert.equal(await refreshAllocation(store, slots, 'off', NOW), null)
  assert.equal(state.size, 0)
  const rec = (await refreshAllocation(store, slots, 'invvol', NOW))!
  assert.deepEqual(Object.keys(rec.weights).sort(), ['f1', 'x2'], 'the model is outside the set')
  assert.ok(Math.abs(rec.weights.f1 - 0.5) < 1e-9 && Math.abs(rec.weights.x2 - 0.5) < 1e-9)
  assert.deepEqual(state.get('allocation'), rec)
  await refreshAllocation(store, slots, 'invvol', NOW + 3_600_000)
  assert.equal(reads.length, 2, 'same day: not recomputed')
  await refreshAllocation(store, slots, 'invvol', NOW + DAY)
  assert.equal(reads.length, 4, 'next day: recomputed')
})
