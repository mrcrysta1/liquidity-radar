// Volatility-forecast sizing research helpers (src/research/volsizing.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Bar } from '../src/bot/features.ts'
import { VOL_H, VOL_WARMUP, accuracy, ewmaVol, fitRidge, halfYearStarts, logReturns, passes, predictRidge, quantile, realisedVol, replay, stats, volScale, volSeries, walkRidge } from '../src/research/volsizing.ts'
import type { Cand } from '../src/research/volsizing.ts'
import { rng } from '../src/bot/models/common.ts'

const STEP = 14_400_000

function walk(n: number, seed: number, volAt: (i: number) => number): Bar[] {
  const r = rng(seed)
  let c = 100
  const out: Bar[] = []
  for (let i = 0; i < n; i++) {
    const o = c
    // Normal-ish return from the sum of uniforms.
    const z = (r() + r() + r() + r() - 2) * Math.sqrt(3)
    c = o * Math.exp(volAt(i) * z)
    out.push({ t: Date.UTC(2019, 0, 1) + i * STEP, o, h: Math.max(o, c) * (1 + volAt(i) * 0.3), l: Math.min(o, c) * (1 - volAt(i) * 0.3), c, v: 1000 + 100 * r(), tb: 500 })
  }
  return out
}

test('realisedVol: root mean square of the last n returns, NaN before enough history', () => {
  const r = [0, 0.01, -0.02, 0.03, 0.01]
  const v = realisedVol(r, 2)
  assert.ok(Number.isNaN(v[1]))
  assert.ok(Math.abs(v[2] - Math.sqrt((0.01 ** 2 + 0.02 ** 2) / 2)) < 1e-12)
  assert.ok(Math.abs(v[4] - Math.sqrt((0.03 ** 2 + 0.01 ** 2) / 2)) < 1e-12)
})

test('ewmaVol: constant returns give that vol; a shock decays by half each half-life (in variance)', () => {
  const r = new Array(200).fill(0.01)
  const v = ewmaVol(r, 10, 42)
  assert.ok(Math.abs(v[150] - 0.01) < 1e-12)
  const s = [...new Array(100).fill(0)]
  s[60] = 0.1
  const e = ewmaVol(s, 10, 42)
  const after = e[60] ** 2
  assert.ok(Math.abs(e[70] ** 2 / after - 0.5) < 1e-9)
})

test('volSeries: target is the forward 42-bar log vol and is known only after its last bar', () => {
  const b = walk(400, 3, () => 0.01)
  const s = volSeries('X', b, b, [], STEP)
  const r = logReturns(b)
  const i = 250
  const want = 0.5 * Math.log(r.slice(i + 1, i + 1 + VOL_H).reduce((a, x) => a + x * x, 0) / VOL_H)
  assert.ok(Math.abs(s.y[i] - want) < 1e-12)
  assert.equal(s.yKnown[i], b[i + VOL_H].t + STEP)
  assert.ok(Number.isNaN(s.y[400 - VOL_H]), 'no target without 42 future bars')
  assert.equal(s.x[VOL_WARMUP - 2], null)
  assert.ok(s.x[VOL_WARMUP - 1])
})

test('volSeries: inputs at bar i do not change when later bars change', () => {
  const b = walk(400, 5, () => 0.01)
  const b2 = b.map((x, k) => (k > 300 ? { ...x, c: x.c * 3, h: x.h * 3, l: x.l * 3 } : x))
  const s1 = volSeries('X', b, b, [], STEP)
  const s2 = volSeries('X', b2, b2, [], STEP)
  assert.deepEqual(s1.x[300], s2.x[300])
  assert.equal(s1.ewma[300], s2.ewma[300])
})

test('fitRidge: recovers a linear relation', () => {
  const r = rng(9)
  const X: number[][] = []
  const y: number[] = []
  for (let k = 0; k < 3000; k++) {
    const x = [r() * 2 - 1, r() * 4, r()]
    X.push(x)
    y.push(1.5 + 2 * x[0] - 0.5 * x[1])
  }
  const m = fitRidge(X, y, 1e-6)
  for (const x of [[0, 0, 0], [0.5, 2, 0.3], [-0.9, 3.5, 0.9]]) assert.ok(Math.abs(predictRidge(m, x) - (1.5 + 2 * x[0] - 0.5 * x[1])) < 1e-3)
})

test('walkRidge: a fold trains only on rows whose target was known before it, and forecasts vol clusters', () => {
  // Vol regime switches every 300 bars; forecasts should follow the current regime.
  const volAt = (i: number) => (Math.floor(i / 300) % 2 ? 0.03 : 0.01)
  const a = walk(4000, 11, volAt)
  const s = volSeries('A', a, a, [], STEP)
  const folds = halfYearStarts(Date.UTC(2020, 0, 1), a.at(-1)!.t)
  const [fc] = walkRidge([s], [s], folds)
  const firstFc = fc.findIndex(Number.isFinite)
  assert.ok(firstFc >= 0 && a[firstFc].t >= folds[0])
  // Forecast correlates with the target out of sample.
  const ix = fc.map((_, i) => i).filter((i) => Number.isFinite(fc[i]) && Number.isFinite(s.y[i]))
  const acc = accuracy(ix.map((i) => fc[i]), ix.map((i) => s.y[i]))
  const naive = accuracy(ix.map(() => s.y.slice(0, firstFc).filter(Number.isFinite).reduce((p, v, _, arr) => p + v / arr.length, 0)), ix.map((i) => s.y[i]))
  assert.ok(acc.mse < naive.mse * 0.6, `ridge ${acc.mse} vs flat ${naive.mse}`)
})

test('accuracy: a perfect forecast has zero MSE and zero QLIKE', () => {
  const a = accuracy([-4, -3.5, NaN], [-4, -3.5, -3])
  assert.equal(a.n, 2)
  assert.equal(a.mse, 0)
  assert.ok(Math.abs(a.qlike) < 1e-12)
  const b = accuracy([-4], [-3.5])
  assert.ok(b.qlike > 0)
})

test('volScale: target over forecast, clipped, unknown forecast is 1 unit', () => {
  assert.equal(volScale(0.02, 0.02), 1)
  assert.equal(volScale(0.02, 0.04), 0.5)
  assert.equal(volScale(0.02, 0.1), 0.5)
  assert.equal(volScale(0.02, 0.016), 1.25)
  assert.equal(volScale(0.02, 0.001), 1.5)
  assert.equal(volScale(0.02, NaN), 1)
  assert.equal(quantile([3, 1, 2, NaN], 0.5), 2)
})

test('halfYearStarts: 1 Jan and 1 Jul', () => {
  assert.deepEqual(halfYearStarts(Date.UTC(2020, 0, 1), Date.UTC(2021, 2, 1)).map((t) => new Date(t).toISOString().slice(0, 10)), ['2020-01-01', '2020-07-01', '2021-01-01'])
})

test('replay: heat cap refuses a trade that does not fit, smaller sizes fit more trades', () => {
  const H = 3_600_000
  const cands: Cand[] = ['A', 'B', 'C', 'D'].map((sym) => ({ sym, t: 0, T: H, tExit: 10 * H, r: 1 }))
  const full = replay(cands, () => 1)
  assert.deepEqual(full.map((x) => x.sym), ['A', 'B', 'C'], '3 units of 3.2')
  const half = replay(cands, () => 0.5)
  assert.equal(half.length, 4, 'four half-size trades fit; max open 4')
  const big = replay(cands, () => 1.5)
  assert.deepEqual(big.map((x) => x.sym), ['A', 'B'])
  assert.equal(stats(big).totalR, 3)
})

test('stats + passes: drawdown, worst month and the plan’s pass rule', () => {
  const M = 40 * 86_400_000
  const t = [
    { sym: 'A', T: 0, tExit: 1, w: 1, r: 2 },
    { sym: 'A', T: 0, tExit: M + 1, w: 1, r: -3 },
    { sym: 'A', T: 0, tExit: 2 * M + 1, w: 1, r: 4 },
  ]
  const s = stats(t)
  assert.equal(s.totalR, 3)
  assert.equal(s.maxDd, 3)
  assert.equal(s.worstMonthR, -3)
  const base = { ...s, totalR: -10, retDd: -0.5, worstMonthR: -5 }
  assert.deepEqual(passes({ ...s, totalR: -10.9, retDd: -0.4, worstMonthR: -5 }, base), { retDd: true, totalR: true, worstMonth: true })
  assert.equal(passes({ ...s, totalR: -11.1, retDd: -0.4, worstMonthR: -5 }, base).totalR, false)
})
