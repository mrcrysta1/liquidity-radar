// The maker-entry simulation (src/research/maker.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { simulateMaker, summarizeMaker } from '../src/research/maker.ts'

const FEES = { taker: 0.0005, maker: 0.0002, slip: 0.0002 }
const bar = (o: number, h: number, l: number, t = 0) => ({ t, o, h, l })

test('a buy limit fills only when price trades through it, at the maker fee', () => {
  // limit 99 (k = 1, tick 1); minute 0 low 99 is only a touch, minute 1 trades through.
  const r = simulateMaker(1, 10, 1, [bar(100, 101, 99), bar(100, 100, 98.5), bar(100, 100, 100)], 1, 2, FEES)!
  assert.equal(r.filled, true)
  assert.equal(r.waited, 2)
  assert.equal(r.price, 99)
  // base: 100.02 + 0.05% of it; maker: 99 + 0.02% of 99.
  const base = 100 * 1.0002
  const want = (base + 0.0005 * base - (99 + 0.0002 * 99)) / 10
  assert.ok(Math.abs(r.savingR - want) < 1e-12)
})

test('a missed buy falls back to market at minute N and pays the run-up', () => {
  const r = simulateMaker(1, 10, 1, [bar(100, 102, 100), bar(101, 103, 101), bar(103, 104, 102)], 0, 2, FEES)!
  assert.equal(r.filled, false)
  assert.equal(r.waited, 2)
  assert.ok(r.savingR < 0)
  assert.ok(Math.abs(r.price - 103 * 1.0002) < 1e-12)
})

test('a sell mirrors it; too few bars give null', () => {
  assert.equal(simulateMaker(-1, 10, 1, [bar(100, 100.5, 99)], 1, 1, FEES), null)
  // 100.5 high is not through 101: missed, market at minute 1's open (a sell gets less).
  const r = simulateMaker(-1, 10, 1, [bar(100, 100.5, 99), bar(100, 101.5, 100)], 1, 1, FEES)!
  assert.equal(r.filled, false)
  assert.ok(Math.abs(r.savingR) < 1e-12)
  const s = simulateMaker(-1, 10, 1, [bar(100, 101.5, 99), bar(100, 100, 100)], 1, 1, FEES)!
  assert.equal(s.filled, true)
  assert.equal(s.price, 101)
  assert.ok(s.savingR > 0)
})

test('summarizeMaker splits filled and missed', () => {
  const s = summarizeMaker([
    { filled: true, waited: 1, price: 1, savingR: 0.01 },
    { filled: false, waited: 5, price: 1, savingR: -0.03 },
  ])
  assert.equal(s.fillRate, 0.5)
  assert.ok(Math.abs(s.meanR + 0.01) < 1e-12)
  assert.equal(s.filledR, 0.01)
  assert.equal(s.missedR, -0.03)
})
