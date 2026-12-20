// Strategy allocation research (src/research/allocation.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DAY, fixedAllocator, hedge, invVol, passes, periodStats, project, simulate, thompson } from '../src/research/allocation.ts'
import type { AllocTrade, Allocator } from '../src/research/allocation.ts'

const T0 = Date.UTC(2020, 0, 1)
const sum = (w: number[]) => w.reduce((a, x) => a + x, 0)

/** Three strategies over 400 days: 0 wins steadily, 1 loses, 2 is noisy around zero. */
function book(): AllocTrade[] {
  const out: AllocTrade[] = []
  for (let d = 0; d < 400; d++) {
    const t = T0 + d * DAY + 8 * 3_600_000
    out.push({ s: 0, t, tExit: t + 3 * DAY, r: d % 3 ? 0.8 : -0.5 })
    out.push({ s: 1, t, tExit: t + 2 * DAY, r: d % 3 ? -0.6 : 0.3 })
    out.push({ s: 2, t, tExit: t + 5 * DAY, r: d % 2 ? 1.5 : -1.5 })
  }
  return out
}

test('project: sums to 1, respects bounds, keeps proportions of the free weights', () => {
  const w = project([10, 1, 1, 0], 0, 0.5)
  assert.ok(Math.abs(sum(w) - 1) < 1e-12)
  assert.equal(w[0], 0.5)
  assert.ok(Math.abs(w[1] - 0.25) < 1e-12 && Math.abs(w[2] - 0.25) < 1e-12)
  assert.equal(w[3], 0)
  assert.deepEqual(project([0, 0, 0, 0], 0, 0.5), [0.25, 0.25, 0.25, 0.25])
  const f = project([5, 1, 0], 0.1, 0.6)
  assert.ok(Math.abs(sum(f) - 1) < 1e-12)
  for (const x of f) assert.ok(x >= 0.1 - 1e-12 && x <= 0.6 + 1e-12)
  assert.throws(() => project([1, 1], 0, 0.4))
})

test('simulate: an allocator only ever sees trades that exited before the decision time', () => {
  const ts = book()
  let latest = -Infinity
  let seen = 0
  const spy: Allocator = {
    name: 'spy',
    observe(x) {
      latest = Math.max(latest, x.tExit)
      seen++
    },
    weights(now) {
      assert.ok(latest < now, 'observed a trade not yet closed at the decision time')
      // Every trade closed before now has been observed.
      assert.equal(seen, ts.filter((x) => x.tExit < now).length)
      return [1 / 3, 1 / 3, 1 / 3]
    },
  }
  const sim = simulate(ts, spy)
  assert.equal(sim.booked.length, ts.length)
})

test('simulate: each trade uses the weights of its entry day', () => {
  const ts = book()
  const sim = simulate(ts, hedge({ k: 3, eta: 0.2 }))
  for (const x of sim.booked) assert.equal(x.w, sim.days.get(Math.floor(x.t / DAY))![x.s])
})

test('learning allocators: weights sum to 1 within bounds every day, and none look ahead', () => {
  const ts = book()
  const make = [() => thompson({ k: 3, halfLifeDays: 90, draws: 300 }), () => hedge({ k: 3, eta: 0.1 }), () => invVol({ k: 3, windowDays: 90 })]
  for (const m of make) {
    const sim = simulate(ts, m())
    for (const w of sim.days.values()) {
      assert.ok(Math.abs(sum(w) - 1) < 1e-9, 'weights sum to 1')
      for (const x of w) assert.ok(x >= -1e-12 && x <= 0.5 + 1e-12, 'within [0, 0.5]')
    }
    // No look-ahead: changing a trade's result never changes the weights before it closed.
    const cut = T0 + 200 * DAY
    const changed = ts.map((x) => (x.tExit >= cut ? { ...x, r: x.s === 1 ? 50 : -50 } : x))
    const sim2 = simulate(changed, m())
    for (const [d, w] of sim.days) if (d * DAY <= cut) assert.deepEqual(sim2.days.get(d), w, `${m().name} day ${d}`)
  }
})

test('learning allocators move the budget toward the winner and away from the loser', () => {
  const ts = book()
  for (const a of [thompson({ k: 3, halfLifeDays: 90, draws: 500 }), hedge({ k: 3, eta: 0.1 })]) {
    const sim = simulate(ts, a)
    const last = sim.days.get(Math.max(...sim.days.keys()))!
    assert.ok(last[0] > last[1], `${a.name}: ${last}`)
    assert.ok(last[0] >= 0.4, `${a.name}: winner gets most of the budget (${last})`)
  }
  // Inverse volatility: the noisy strategy gets the smallest share.
  const iv = simulate(ts, invVol({ k: 3, windowDays: 90 }))
  const w = iv.days.get(Math.max(...iv.days.keys()))!
  assert.ok(w[2] < w[0] && w[2] < w[1], String(w))
})

test('thompson is reproducible with its seed', () => {
  const ts = book()
  const a = simulate(ts, thompson({ k: 3, halfLifeDays: 180, draws: 200 }))
  const b = simulate(ts, thompson({ k: 3, halfLifeDays: 180, draws: 200 }))
  assert.deepEqual([...a.days.values()], [...b.days.values()])
})

test('periodStats: total, drawdown, best month removed, turnover', () => {
  const ts: AllocTrade[] = [
    { s: 0, t: Date.UTC(2021, 0, 2), tExit: Date.UTC(2021, 0, 5), r: 2 },
    { s: 0, t: Date.UTC(2021, 1, 2), tExit: Date.UTC(2021, 1, 5), r: -3 },
    { s: 0, t: Date.UTC(2021, 2, 2), tExit: Date.UTC(2021, 2, 5), r: 10 },
    { s: 1, t: Date.UTC(2021, 2, 3), tExit: Date.UTC(2021, 2, 6), r: 4 },
  ]
  const st = periodStats(simulate(ts, fixedAllocator('f', [1, 0])), 2, 0, Infinity)
  assert.equal(st.totalR, 9)
  assert.equal(st.maxDdR, 3)
  assert.equal(st.retDd, 3)
  assert.equal(st.bestMonth, '2021-03')
  assert.equal(st.exBest.totalR, -1)
  assert.equal(st.turnover, 0)
  assert.ok(Math.abs(st.avgWeights[0] - 1) < 1e-9 && st.avgWeights[1] === 0)
  assert.equal(st.exposure, 3)
})

test('passes: needs better return/DD than both baselines, F1-only total, robust without the best month, low turnover', () => {
  const ts = book()
  const st = (a: Allocator) => periodStats(simulate(ts, a), 3, 0, Infinity)
  const eq = st(fixedAllocator('eq', [1 / 3, 1 / 3, 1 / 3]))
  const f1 = st(fixedAllocator('f1', [0, 0, 1]))
  const good = st(fixedAllocator('good', [0.5, 0, 0.5]))
  assert.equal(passes(good, eq, f1).pass, good.retDd! > (eq.retDd ?? -Infinity) && good.retDd! > (f1.retDd ?? -Infinity) && good.totalR >= f1.totalR && good.exBest.retDd! > (eq.exBest.retDd ?? -Infinity) && good.exBest.retDd! > (f1.exBest.retDd ?? -Infinity))
  assert.equal(passes(eq, eq, f1).pass, false, 'not better than itself')
  assert.equal(passes({ ...good, turnover: 0.3 }, eq, f1).checks[3][0], false)
})
