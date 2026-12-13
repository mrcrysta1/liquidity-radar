// What the direction model's headline may say: gating on holdout evidence,
// the no-trade zone, and the calibration / Brier helpers behind it.
import { describe, expect, it } from 'vitest'
import {
  NO_TRADE_ZONE,
  brierScore,
  brierSkill,
  directionCall,
  expectedCalibrationError,
  plattApply,
  plattFit,
  reliabilityBins,
} from './edge'
import { moreHistory } from './store'

describe('directionCall', () => {
  const strong = { accuracy: 0.66, baseline: 0.52, n: 200, brier: 0.22, baseRateBrier: 0.25 }
  it('says No edge when the holdout does not beat always-guessing (the audited 47.1% vs 65.5% case)', () => {
    const c = directionCall({ accuracy: 0.471, baseline: 0.655, n: 119, brier: 0.26, baseRateBrier: 0.24, pUp: 0.8 })
    expect(c.kind).toBe('no-edge')
    if (c.kind === 'no-edge') expect(c.reason).toMatch(/does not beat always-guessing/)
  })
  it('says No edge when the lead is within chance', () => {
    const c = directionCall({ accuracy: 0.55, baseline: 0.52, n: 100, pUp: 0.7 })
    expect(c.kind).toBe('no-edge')
    if (c.kind === 'no-edge') expect(c.reason).toMatch(/within chance/)
  })
  it('says No edge when the probabilities lose to the base rate on Brier', () => {
    const c = directionCall({ ...strong, brier: 0.26, pUp: 0.7 })
    expect(c.kind).toBe('no-edge')
    if (c.kind === 'no-edge') expect(c.reason).toMatch(/Brier/)
  })
  it('says No edge inside the no-trade zone even with a proven edge', () => {
    expect(NO_TRADE_ZONE).toEqual([0.45, 0.55])
    const c = directionCall({ ...strong, pUp: 0.53 })
    expect(c.kind).toBe('no-edge')
    if (c.kind === 'no-edge') expect(c.reason).toMatch(/no-trade zone/)
  })
  it('makes a call only with an edge and a probability outside the zone', () => {
    expect(directionCall({ ...strong, pUp: 0.62 })).toEqual({ kind: 'edge', pUp: 0.62, side: 'up' })
    expect(directionCall({ ...strong, pUp: 0.3 })).toEqual({ kind: 'edge', pUp: 0.3, side: 'down' })
  })
  it('has nothing to say without a live prediction', () => {
    expect(directionCall({ ...strong, pUp: null }).kind).toBe('no-edge')
  })
})

describe('calibration helpers', () => {
  it('Brier score and skill', () => {
    expect(brierScore([0.5, 0.5], [1, 0])).toBeCloseTo(0.25)
    expect(brierScore([1, 0], [1, 0])).toBe(0)
    expect(brierScore([], [])).toBeNull()
    expect(brierSkill(0.2, 0.25)).toBeCloseTo(0.2)
    expect(brierSkill(0.3, 0.25)).toBeLessThan(0)
  })
  it('reliability bins put each prediction in its bucket', () => {
    const b = reliabilityBins([0.1, 0.15, 0.9, 0.95, 1], [0, 1, 1, 1, 1], 5)
    expect(b[0]).toMatchObject({ n: 2, observed: 0.5 })
    expect(b[0].meanP).toBeCloseTo(0.125)
    expect(b[4]).toMatchObject({ n: 3, observed: 1 })
    expect(b[2].n).toBe(0)
  })
  it('ECE is zero for perfectly calibrated buckets and large for overconfident ones', () => {
    const p = Array.from({ length: 100 }, (_, i) => (i < 50 ? 0.3 : 0.7))
    const yCal = p.map((v, i) => (v === 0.3 ? (i % 10 < 3 ? 1 : 0) : i % 10 < 7 ? 1 : 0))
    expect(expectedCalibrationError(p, yCal)).toBeCloseTo(0, 5)
    const over = Array.from({ length: 100 }, () => 0.9)
    const coin = over.map((_, i) => i % 2)
    expect(expectedCalibrationError(over, coin)).toBeCloseTo(0.4, 5)
  })
  it('Platt scaling pulls an overconfident model back toward what happened', () => {
    // says 80% up, is right half the time
    const p = Array.from({ length: 200 }, (_, i) => (i % 2 ? 0.8 : 0.2))
    const y = p.map((_, i) => (i % 4 < 2 ? 1 : 0))
    const cal = plattFit(p, y)!
    expect(cal).not.toBeNull()
    expect(plattApply(cal, 0.8)).toBeLessThan(0.6)
    expect(plattApply(cal, 0.8)).toBeGreaterThan(0.4)
    expect(plattApply(null, 0.8)).toBe(0.8)
    expect(plattFit([0.5], [1])).toBeNull()
  })
  it('Platt scaling leaves a well-calibrated model roughly alone', () => {
    const p: number[] = []
    const y: number[] = []
    for (let i = 0; i < 400; i++) {
      const q = 0.2 + 0.6 * ((i * 37) % 100) / 100
      p.push(q)
      y.push(((i * 61) % 100) / 100 < q ? 1 : 0)
    }
    const cal = plattFit(p, y)!
    expect(Math.abs(plattApply(cal, 0.7) - 0.7)).toBeLessThan(0.08)
  })
})

describe('moreHistory (retrain once the full history replaces the stored copy)', () => {
  it('retrains when the history grows by a quarter and at least 40 bars', () => {
    expect(moreHistory(500, 300)).toBe(true)
    expect(moreHistory(320, 300)).toBe(false)
    expect(moreHistory(60, 40)).toBe(false) // +50% but only 20 bars
    expect(moreHistory(500, 0)).toBe(false) // nothing trained yet
  })
})
