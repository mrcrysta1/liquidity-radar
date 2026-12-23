// Cross-sectional ranking research: ranking and portfolio math (src/research/xs.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DAY,
  beta,
  betaNeutralLong,
  drift,
  factorAt,
  fitRidge,
  legWeights,
  maxDrawdown,
  quarterly,
  rankScores,
  ridgePredict,
  sharpe,
  simulate,
  turnover,
  weeklyBootstrap,
  weekKey,
} from '../src/research/xs.ts'
import type { CoinSeries } from '../src/research/xs.ts'

const close = (a: number[]) => Math.abs(a.reduce((x, y) => x + y, 0)) < 1e-12

test('rank scores: uniform, centred, ties averaged, nulls kept', () => {
  const a = rankScores([3, 1, 2])
  ;[1 / 3, -1 / 3, 0].forEach((v, i) => assert.ok(Math.abs(a[i]! - v) < 1e-12))
  const r = rankScores([5, null, 5, 1])
  assert.equal(r[1], null)
  assert.equal(r[0], r[2])
  assert.ok(r[3]! < r[0]!)
  assert.ok(close([r[0]!, r[2]!, r[3]!]), 'scores sum to zero')
  assert.deepEqual(rankScores([NaN, 2]), [null, 0])
})

test('leg weights: top q long, bottom q short, equal dollar, gross 1', () => {
  const s = [0.1, 0.5, -0.4, 0.3, -0.2, 0, -0.1, 0.2, 0.4, -0.3]
  const w = legWeights(s, 0.2)
  // 10 coins × 20% = 2 per side: longs 0.5 and 0.4 (idx 1, 8), shorts −0.4 and −0.3 (idx 2, 9).
  assert.deepEqual(
    w.map((x, i) => [i, x]).filter(([, x]) => x !== 0),
    [[1, 0.25], [2, -0.25], [8, 0.25], [9, -0.25]],
  )
  assert.ok(close(w), 'dollar neutral')
  assert.equal(w.reduce((a, x) => a + Math.abs(x), 0), 1)
  // Beta-scaled legs: long gross 0.6, short 0.4.
  const b = legWeights(s, 0.2, 0.6)
  assert.ok(Math.abs(b[1] - 0.3) < 1e-12 && Math.abs(b[2] + 0.2) < 1e-12)
  // Too few scored coins (minimum 2 per side): flat.
  assert.ok(legWeights([1, null, 2, 3], 0.2).every((x) => x === 0))
  // Nulls are never selected.
  assert.equal(legWeights([null, 1, 2, 3, 4], 0.2)[0], 0)
})

test('beta-neutral leg size cancels the legs’ betas, clipped', () => {
  const g = betaNeutralLong(1.5, 1.0)
  assert.ok(Math.abs(g * 1.5 - (1 - g) * 1.0) < 1e-12)
  assert.equal(betaNeutralLong(5, 0.5), 0.3)
  assert.equal(betaNeutralLong(0.5, 5), 0.7)
  assert.equal(betaNeutralLong(NaN, 1), 0.5)
})

test('drift and turnover', () => {
  const w = drift([0.5, -0.5], [0.1, 0.1], 0)
  assert.deepEqual(w, [0.55, -0.55])
  assert.ok(Math.abs(turnover([0.55, -0.55], [0.5, -0.5]) - 0.1) < 1e-12)
})

test('simulate: return, funding, cost and per-coin P&L add up', () => {
  // Two coins, 4 days. Long A / short B from close 0.
  const ret = [Float64Array.from([NaN, 0.1, -0.05, 0.02]), Float64Array.from([NaN, 0.02, 0.01, 0.0])]
  const fund = [Float64Array.from([0, 0.001, 0, 0]), Float64Array.from([0, 0.001, 0, 0])]
  const sim = simulate({ ret, fund, cost: 0.001, from: 0, to: 3, target: (d) => (d === 0 ? [0.5, -0.5] : null) })
  // Day 0: trade 1.0 notional → −0.1%.
  assert.ok(Math.abs(sim.daily[0] + 0.001) < 1e-12)
  // Day 1: 0.5×0.1 − 0.5×0.02 = 0.04 gross; funding: long pays 0.0005, short receives 0.0005 → net 0.
  assert.ok(Math.abs(sim.daily[1] - 0.04) < 1e-12)
  assert.ok(Math.abs(sim.fundPaid[1]) < 1e-12)
  // Day 2 uses drifted weights: A 0.55/1.04, B −0.51/1.04.
  const wa = 0.55 / 1.04
  const wb = -0.51 / 1.04
  assert.ok(Math.abs(sim.daily[2] - (wa * -0.05 + wb * 0.01)) < 1e-12)
  const sumDaily = [...sim.daily].reduce((a, x) => a + x, 0)
  const sumCoins = [...sim.byCoin].reduce((a, x) => a + x, 0)
  assert.ok(Math.abs(sumDaily - sumCoins) < 1e-12, 'per-coin P&L sums to the portfolio')
  assert.equal(sim.active[0], 0)
  assert.equal(sim.active[1], 1)
})

test('simulate: a short pays negative funding, receives positive', () => {
  const ret = [Float64Array.from([NaN, 0])]
  const fund = [Float64Array.from([0, 0.01])]
  const sim = simulate({ ret, fund, cost: 0, from: 0, to: 1, target: (d) => (d === 0 ? [-1] : null) })
  assert.ok(Math.abs(sim.daily[1] - 0.01) < 1e-12)
})

test('beta, Sharpe, drawdown', () => {
  const x = [0.01, -0.02, 0.03, 0.0, -0.01]
  assert.ok(Math.abs(beta(x.map((v) => 2 * v + 0.001), x)! - 2) < 1e-9)
  assert.equal(beta([1, 2], [1, 2]), null)
  assert.equal(sharpe([0.01, 0.01]), null)
  assert.ok(sharpe([0.01, 0.02, 0.0])! > 0)
  assert.ok(Math.abs(maxDrawdown([0.1, -0.5, 0.2]) - 0.5) < 1e-12)
})

test('weekly bootstrap: Monday weeks, range around the mean, deterministic', () => {
  const mon = Date.UTC(2025, 0, 6)
  assert.equal(weekKey(mon), weekKey(mon + 6 * DAY))
  assert.notEqual(weekKey(mon), weekKey(mon + 7 * DAY))
  const r = Array.from({ length: 200 }, (_, k) => 0.001 + 0.01 * Math.sin(k * 1.7))
  const t = r.map((_, k) => mon + k * DAY)
  const a = weeklyBootstrap(r, t, 500)
  const b = weeklyBootstrap(r, t, 500)
  assert.deepEqual(a, b)
  assert.ok(a.lo < a.mean && a.mean < a.hi)
  assert.equal(a.weeks, Math.ceil(200 / 7))
})

test('quarterly compounding', () => {
  const t = [Date.UTC(2025, 2, 31), Date.UTC(2025, 3, 1), Date.UTC(2025, 3, 2)]
  const q = quarterly([0.1, 0.1, -0.1], t)
  assert.deepEqual(q.map((x) => x.q), ['2025Q1', '2025Q2'])
  assert.ok(Math.abs(q[1].ret - (1.1 * 0.9 - 1)) < 1e-12)
})

test('ridge recovers a linear relation; a large penalty shrinks to the mean', () => {
  const X = Array.from({ length: 200 }, (_, k) => [Math.sin(k), Math.cos(k * 0.7)])
  const y = X.map((x) => 0.3 + 2 * x[0] - x[1])
  const m = fitRidge(X, y, 1e-6)
  assert.ok(Math.abs(ridgePredict(m, [0.5, 0.2]) - (0.3 + 1 - 0.2)) < 1e-6)
  const s = fitRidge(X, y, 1e9)
  const my = y.reduce((a, v) => a + v, 0) / y.length
  assert.ok(Math.abs(ridgePredict(s, [0.5, 0.2]) - my) < 1e-3)
})

test('factors use data up to day d only', () => {
  const n = 120
  const c = Float64Array.from({ length: n }, (_, k) => 100 * 1.01 ** k)
  const s: CoinSeries = { close: c, qvol: Float64Array.from({ length: n }, (_, k) => (k >= 113 ? 2 : 1)), fundSum: new Float64Array(n).fill(0.0003), fundN: new Float64Array(n).fill(3) }
  assert.ok(Math.abs(factorAt('mom7', s, 100)! - 7 * Math.log(1.01)) < 1e-12)
  assert.equal(factorAt('mom90', s, 89), null)
  assert.ok(Math.abs(factorAt('rev1', s, 50)! - Math.log(1.01)) < 1e-12)
  assert.ok(factorAt('vol30', s, 100)! < 1e-9)
  assert.ok(Math.abs(factorAt('fund3', s, 100)! - 0.0003) < 1e-12)
  // Volume doubled on the last 7 days up to 119: 7d avg 2, 30d avg (23 + 14) / 30.
  assert.ok(Math.abs(factorAt('vchg', s, 119)! - Math.log(2 / (37 / 30))) < 1e-12)
  // Changing a later close does not change the value at d.
  const before = factorAt('mom30', s, 100)
  c[101] = 1
  assert.equal(factorAt('mom30', s, 100), before)
})
