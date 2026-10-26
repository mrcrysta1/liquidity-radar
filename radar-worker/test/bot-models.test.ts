import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CONTEXT_FEATURES, FEATURES_V2, WARMUP, contextSeries, featureAtV2, indicators } from '../src/bot/features.ts'
import type { Bar } from '../src/bot/features.ts'
import { fitGbdt, gbdtProb } from '../src/bot/models/gbdt.ts'
import { fitLogReg, logRegProb } from '../src/bot/models/logreg.ts'
import { applyCalibrator, fitIsotonic, fitPlatt } from '../src/bot/models/calibration.ts'
import { expectedR } from '../src/bot/models/common.ts'
import { createPredictor, loadPredictor } from '../src/bot/predictor.ts'
import { runSpec, tradeAt } from '../src/bot/models/wf.ts'
import { DEFAULT_WF, walkForward } from '../src/bot/walkforward.ts'

function rng(seed: number) {
  let s = seed
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
}

function walk(n: number, seed = 3, t0 = 0, step = 3_600_000): Bar[] {
  const r = rng(seed)
  const out: Bar[] = []
  let p = 100
  for (let i = 0; i < n; i++) {
    const o = p
    const c = o * (1 + (r() - 0.5) * 0.02)
    const h = Math.max(o, c) * (1 + r() * 0.004)
    const l = Math.min(o, c) * (1 - r() * 0.004)
    const v = 100 + r() * 50
    out.push({ t: t0 + i * step, o, h, l, c, v, tb: v * r() })
    p = c
  }
  return out
}

const COSTS = DEFAULT_WF.costs

test('gbdt fits a known non-linear function', () => {
  const r = rng(5)
  const X: number[][] = []
  const y: number[] = []
  for (let i = 0; i < 4000; i++) {
    const x = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1, r() * 2 - 1]
    X.push(x)
    // Interaction + threshold, noiseless; x[2], x[3] are irrelevant.
    y.push((x[0] > 0.2 && x[1] < 0.3) || x[0] < -0.6 ? 1 : 0)
  }
  const m = fitGbdt(X.slice(0, 3000), y.slice(0, 3000), { trees: 300, lr: 0.2, maxDepth: 3, minLeaf: 5, lambda: 1, rowFrac: 1, colFrac: 1 })
  const test = X.slice(3000)
  const acc = test.filter((x, i) => (gbdtProb(m, x) > 0.5 ? 1 : 0) === y[3000 + i]).length / test.length
  assert.ok(acc > 0.95, 'held-out accuracy ' + acc)
  // Unused features must not be split on much.
  const used = new Set(m.trees.flatMap((t) => t.feat.filter((f) => f >= 0)))
  assert.ok(used.has(0) && used.has(1))
})

test('gbdt is deterministic and serialisable', () => {
  const r = rng(8)
  const X = Array.from({ length: 800 }, () => [r(), r(), r()])
  const y = X.map((x) => (x[0] + 0.3 * r() > 0.6 ? 1 : 0))
  const a = fitGbdt(X, y, { seed: 3 })
  const b = fitGbdt(X, y, { seed: 3 })
  assert.deepEqual(a, b)
  const c = JSON.parse(JSON.stringify(a))
  assert.equal(gbdtProb(c, [0.9, 0.1, 0.1]), gbdtProb(a, [0.9, 0.1, 0.1]))
})

test('logistic regression recovers a linear rule and its sign', () => {
  const r = rng(11)
  const X = Array.from({ length: 3000 }, () => [r() * 2 - 1, r() * 2 - 1])
  const y = X.map((x) => (r() < 1 / (1 + Math.exp(-(3 * x[0] - 2 * x[1]))) ? 1 : 0))
  const m = fitLogReg(X, y)
  assert.ok(m.w[0] > 0 && m.w[1] < 0, JSON.stringify(m.w))
  assert.ok(logRegProb(m, [1, -1]) > 0.9)
  assert.ok(logRegProb(m, [-1, 1]) < 0.1)
})

test('calibration is monotonic and fixes a distorted probability', () => {
  const r = rng(13)
  const p: number[] = []
  const y: number[] = []
  for (let i = 0; i < 3000; i++) {
    const q = r()
    p.push(q)
    // True probability is qÂ², so raw q is over-confident.
    y.push(r() < q * q ? 1 : 0)
  }
  for (const c of [fitIsotonic(p, y), fitPlatt(p, y)]) {
    let prev = -1
    for (let k = 0; k <= 200; k++) {
      const v = applyCalibrator(c, k / 200)
      assert.ok(v >= prev - 1e-12, `${c.kind} not monotonic at ${k / 200}`)
      assert.ok(v > 0 && v < 1)
      prev = v
    }
  }
  const iso = fitIsotonic(p, y)
  assert.ok(Math.abs(applyCalibrator(iso, 0.5) - 0.25) < 0.08, 'iso(0.5) = ' + applyCalibrator(iso, 0.5))
  assert.ok(Math.abs(applyCalibrator(iso, 0.9) - 0.81) < 0.08, 'iso(0.9) = ' + applyCalibrator(iso, 0.9))
})

test('v2 features never look ahead (bars or context)', () => {
  const step = 4 * 3_600_000
  const b = walk(700, 4, 1_700_000_000_000, step)
  const btc = walk(720, 9, 1_700_000_000_000 - 10 * step, step)
  const funding = Array.from({ length: 300 }, (_, k) => ({ t: 1_700_000_000_000 + k * 8 * 3_600_000, rate: Math.sin(k) * 1e-4 }))
  const full = contextSeries(b, indicators(b), { btc, funding, stepMs: step })
  const cut = b.slice(0, 450)
  const indCut = indicators(cut)
  // Full future context handed to the truncated series: it must be ignored.
  const part = contextSeries(cut, indCut, { btc, funding, stepMs: step })
  // And context cut at the last close: same rows.
  const T = cut[cut.length - 1].t + step
  const part2 = contextSeries(cut, indCut, { btc: btc.filter((x) => x.t + step <= T), funding: funding.filter((x) => x.t <= T), stepMs: step })
  const indFull = indicators(b)
  for (const i of [WARMUP, 300, 449]) {
    const want = featureAtV2(b, indFull, full, i)
    assert.ok(want && want.length === FEATURES_V2.length && want.every((v) => isFinite(v)))
    assert.deepEqual(featureAtV2(cut, indCut, part, i), want, 'bar ' + i)
    assert.deepEqual(featureAtV2(cut, indCut, part2, i), want, 'bar ' + i + ' (cut context)')
  }
  // Context actually used: BTC and funding columns are not all zero.
  const col = (name: string) => CONTEXT_FEATURES.indexOf(name as (typeof CONTEXT_FEATURES)[number])
  const rows = full.rows.filter((x) => x) as number[][]
  assert.ok(rows.some((x) => x[col('btc_ret_6_z')] !== 0))
  assert.ok(rows.some((x) => x[col('funding_bps')] !== 0))
})

test('expectedR matches the walk-forward cost formula', () => {
  const pay = { winR: 1.8, lossR: 1 }
  const f = new Array(18).fill(0)
  f[10] = 0.8 // atr_pct
  const c = 100
  const atr = 0.8
  const dist = 1.5 * atr
  const winCost = ((COSTS.taker + COSTS.slip + COSTS.maker) * c) / dist
  const lossCost = (2 * (COSTS.taker + COSTS.slip) * c) / dist
  const want = 0.4 * (1.8 - winCost) - 0.6 * (1 + lossCost)
  assert.ok(Math.abs(expectedR(0.4, pay, f, { costs: COSTS, slAtr: 1.5, atrPctIndex: 10 }) - want) < 1e-12)
})

test('every predictor fits, predicts in (0,1) and round-trips through JSON', () => {
  const r = rng(17)
  const rows = Array.from({ length: 900 }, () => {
    const x = Array.from({ length: 18 }, () => r() * 2 - 1)
    x[10] = 0.5 + r()
    return { x, r: x[0] + 0.5 * (r() - 0.5) > 0 ? 2 : -1 }
  })
  for (const kind of ['mlp', 'logreg', 'gbdt', 'ensemble'] as const) {
    const p = createPredictor(kind, { costs: COSTS, slAtr: 1.5, atrPctIndex: 10, purge: 12, seed: 3 })
    p.fit(rows)
    const a = p.predict(rows[5].x)
    assert.ok(a.pWin > 0 && a.pWin < 1, kind)
    assert.ok(isFinite(a.expectedR), kind)
    const q = loadPredictor(JSON.parse(JSON.stringify(p.toJSON())))
    assert.deepEqual(q.predict(rows[5].x), a, kind + ' round trip')
    // Learns the signal in x[0].
    const hi = p.predict([0.9, ...rows[5].x.slice(1)]).pWin
    const lo = p.predict([-0.9, ...rows[5].x.slice(1)]).pWin
    assert.ok(hi > lo, `${kind}: ${hi} <= ${lo}`)
  }
})

test('harness with the MLP reproduces walkForward exactly', () => {
  const b = walk(3200, 21)
  const cfg = { ...DEFAULT_WF, minEvR: -0.2, trainBars: 1500, testBars: 400, mlp: { ...DEFAULT_WF.mlp, epochs: 8 } }
  const ref = walkForward(b, cfg).metrics
  const res = runSpec(b, cfg, { label: 'mlp', kind: 'mlp', features: 'v1' })
  const got = tradeAt(res, cfg.minEvR)
  assert.ok(ref.trades > 20, 'reference made too few trades to compare: ' + ref.trades)
  assert.equal(got.trades, ref.trades)
  assert.ok(Math.abs(got.totalR - ref.totalR) < 1e-9, `${got.totalR} vs ${ref.totalR}`)
  assert.equal(got.folds, ref.folds)
})
