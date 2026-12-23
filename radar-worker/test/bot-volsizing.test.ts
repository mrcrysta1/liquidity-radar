// BOT_VOL_SIZING (src/bot/volsizing.ts): the frozen model and the size on the latest bar.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Bar } from '../src/bot/features.ts'
import { VOL_BARS, loadVolModel, volSize } from '../src/bot/volsizing.ts'
import { VOL_INPUTS, predictRidge, volSeries } from '../src/research/volsizing.ts'
import { rng } from '../src/bot/models/common.ts'

const STEP = 14_400_000
function walk(n: number, seed: number, vol: number, t0 = Date.UTC(2024, 0, 1)): Bar[] {
  const r = rng(seed)
  let c = 100
  return Array.from({ length: n }, (_, i) => {
    const o = c
    c = o * Math.exp(vol * (r() + r() + r() + r() - 2) * Math.sqrt(3))
    return { t: t0 + i * STEP, o, h: Math.max(o, c) * (1 + vol * 0.3), l: Math.min(o, c) * (1 - vol * 0.3), c, v: 1000 + 100 * r(), tb: 500 }
  })
}

test('vol-model.json: the inputs match the code, a positive target, the [0.5, 1.5] clip', () => {
  const m = loadVolModel()
  assert.deepEqual(m.inputs, [...VOL_INPUTS])
  assert.equal(m.beta.length, VOL_INPUTS.length)
  assert.ok(m.target > 0.003 && m.target < 0.1, 'a 4h vol: ' + m.target)
  assert.deepEqual(m.clip, [0.5, 1.5])
})

test('volSize: the latest bar of a long history equals the research series on the same bars', () => {
  const m = loadVolModel()
  const btc = walk(800, 1, 0.012)
  const b = walk(800, 2, 0.02)
  const fund = [{ t: btc[790].t, rate: 0.0003 }]
  const v = volSize(m, b, btc, fund, STEP)!
  const s = volSeries('X', b, btc, fund, STEP)
  assert.ok(Math.abs(Math.log(v.forecast) - predictRidge(m, s.x[799]!)) < 1e-12)
  assert.ok(v.scale >= 0.5 && v.scale <= 1.5)
})

test('volSize: calmer coin → larger size; too little history → null', () => {
  const m = loadVolModel()
  const btc = walk(VOL_BARS, 1, 0.012)
  const calm = volSize(m, walk(VOL_BARS, 3, 0.006), btc, [], STEP)!
  const wild = volSize(m, walk(VOL_BARS, 3, 0.05), btc, [], STEP)!
  assert.ok(calm.forecast < wild.forecast)
  assert.ok(calm.scale > wild.scale)
  assert.equal(wild.scale, 0.5)
  assert.equal(volSize(m, walk(100, 3, 0.02), btc, [], STEP), null)
})
