// Correlation-aware heat (src/bot/correlation.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Bar } from '../src/bot/features.ts'
import { corrCheck, effectiveRisk, returnCorr } from '../src/bot/correlation.ts'

const STEP = 4 * 3_600_000
const T0 = Date.UTC(2024, 0, 1)

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32 - 0.5
  }
}
/** Bars from a list of log returns (closes only matter). */
function fromReturns(rs: number[], start = T0): Bar[] {
  let c = 100
  const out: Bar[] = [{ t: start, o: c, h: c, l: c, c, v: 1, tb: 0.5 }]
  rs.forEach((r, k) => {
    c *= Math.exp(r)
    out.push({ t: start + (k + 1) * STEP, o: c, h: c, l: c, c, v: 1, tb: 0.5 })
  })
  return out
}
const noise = (n: number, seed: number) => {
  const r = rng(seed)
  return Array.from({ length: n }, () => r() * 0.04)
}

test('returnCorr: identical returns 1, negated -1, independent near 0', () => {
  const a = noise(400, 1)
  const A = fromReturns(a)
  const last = A[A.length - 1].t
  assert.ok(Math.abs(returnCorr(A, fromReturns(a), last)! - 1) < 1e-12)
  assert.ok(Math.abs(returnCorr(A, fromReturns(a.map((x) => -x)), last)! + 1) < 1e-12)
  assert.ok(Math.abs(returnCorr(A, fromReturns(noise(400, 99)), last)!) < 0.2)
})

test('returnCorr: reads only bars up to lastT, the last `window` shared returns', () => {
  // Same moves for the first 300 returns, unrelated after.
  const a = noise(400, 3)
  const b = [...a.slice(0, 300), ...noise(100, 4)]
  const A = fromReturns(a)
  const B = fromReturns(b)
  assert.ok(Math.abs(returnCorr(A, B, A[300].t, 180)! - 1) < 1e-12, 'decided at bar 300: only the shared stretch')
  assert.ok(returnCorr(A, B, A[400].t, 100)! < 0.5, 'decided at bar 400: the unrelated last 100')
})

test('returnCorr: aligns by time; too little overlap or a flat market → null', () => {
  const a = noise(300, 5)
  const A = fromReturns(a)
  // B starts 200 bars later with A's moves over that stretch: 100 shared returns.
  const B = fromReturns(a.slice(200), A[200].t)
  assert.ok(Math.abs(returnCorr(A, B, A[300].t)! - 1) < 1e-12)
  assert.equal(returnCorr(A, fromReturns(a.slice(260), A[260].t), A[300].t), null, '40 shared < 60')
  assert.equal(returnCorr(A, fromReturns(new Array(300).fill(0)), A[300].t), null, 'no variance')
})

test('effectiveRisk: correlation 1 adds up, 0 adds like sqrt, unknown counts as 1, negatives clipped', () => {
  const w = [1, 1, 1]
  assert.ok(Math.abs(effectiveRisk(w, () => 1) - 3) < 1e-12)
  assert.ok(Math.abs(effectiveRisk(w, () => 0) - Math.sqrt(3)) < 1e-12)
  assert.ok(Math.abs(effectiveRisk(w, () => null) - 3) < 1e-12)
  assert.ok(Math.abs(effectiveRisk([1, 1], () => -0.9) - Math.sqrt(2)) < 1e-12, 'a hedge makes no room')
  assert.ok(Math.abs(effectiveRisk([2, 1], () => 0.5) - Math.sqrt(4 + 1 + 2)) < 1e-12)
  assert.equal(effectiveRisk([], () => 1), 0)
})

test('corrCheck: off when unset; refuses a correlated add, allows an unrelated one; other side ignored', () => {
  const a = noise(400, 7)
  const bars: Record<string, Bar[]> = {
    BTCUSDT: fromReturns(a),
    ETHUSDT: fromReturns(a.map((x) => x * 1.3)),
    SOLUSDT: fromReturns(a),
    TRXUSDT: fromReturns(noise(400, 8)),
  }
  const get = (s: string) => bars[s]
  const last = bars.BTCUSDT[400].t
  const eq = 10_000
  const open = [
    { symbol: 'BTCUSDT', side: 1 as const, riskUsd: 75 },
    { symbol: 'ETHUSDT', side: 1 as const, riskUsd: 75 },
    { symbol: 'DOGEUSDT', side: -1 as const, riskUsd: 75 },
  ]
  assert.equal(corrCheck(open, { symbol: 'SOLUSDT', side: 1, riskUsd: 75 }, get, last, eq, undefined), null, 'off')
  const why = corrCheck(open, { symbol: 'SOLUSDT', side: 1, riskUsd: 75 }, get, last, eq, 0.02)
  assert.match(why!, /^correlated risk: long book 1\.50% effective \+ SOLUSDT → 2\.25% > 2\.00% cap$/)
  // TRX is unrelated: sqrt(150² + 75² + 2·75·75·ρ≈0) ≈ 1.68%.
  assert.equal(corrCheck(open, { symbol: 'TRXUSDT', side: 1, riskUsd: 75 }, get, last, eq, 0.02), null)
  // The short side has only DOGE open: no correlation to count.
  assert.equal(corrCheck(open, { symbol: 'SOLUSDT', side: -1, riskUsd: 75 }, get, last, eq, 0.016), null, 'only DOGE short counts (1.50%), not the longs')
  // Unknown bars count as correlation 1.
  assert.match(corrCheck(open, { symbol: 'XRPUSDT', side: 1, riskUsd: 75 }, get, last, eq, 0.02)!, /2\.25%/)
  assert.match(corrCheck(open, { symbol: 'SOLUSDT', side: 1, riskUsd: 75 }, get, last, 0, 0.02)!, /equity unknown/)
})
