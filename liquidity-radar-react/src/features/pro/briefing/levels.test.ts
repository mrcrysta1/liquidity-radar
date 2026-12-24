// features/pro/briefing/levels: cluster picking, heavy strikes, swing levels
// and the merged, sorted key-level list.
import { describe, expect, it } from 'vitest'
import { bucketize, buildLevels, DEFAULT_TIERS } from '../liqmap/mapMath'
import type { Level } from '../liqmap/mapMath'
import { buildKeyLevels, distPct, swingLevels, topClusters, topOiStrikes } from './levels'

const LEVS = DEFAULT_TIERS.map((t) => t.lev)

describe('topClusters', () => {
  it('returns the biggest buckets per side, biggest first, with signed distance', () => {
    const price = 100
    const lvl = (side: Level['side'], liq: number, usd: number): Level => ({ side, tier: 10, entry: price, liq, usd, t: 0 })
    const levels = [lvl('long', 95, 300), lvl('long', 92, 500), lvl('long', 97, 100), lvl('short', 104, 200), lvl('short', 108, 900)]
    const view = bucketize(levels, price, 10, 20, LEVS)
    const c = topClusters(view, 2)
    expect(c.below.map((x) => x.usd)).toEqual([500, 300])
    expect(c.above.map((x) => x.usd)).toEqual([900, 200])
    expect(c.below[0].side).toBe('long')
    expect(c.below[0].distPct).toBeLessThan(0)
    expect(c.above[0].distPct).toBeGreaterThan(0)
    // Bucket mid-point of the 1-wide bucket holding 92 (float edges may shift it one bucket).
    expect(c.below[0].price).toBeGreaterThan(91)
    expect(c.below[0].price).toBeLessThan(93.1)
  })

  it('is empty when nothing is in range', () => {
    const view = bucketize(buildLevels({ candles: [], oi: [], longShare: new Map(), tiers: DEFAULT_TIERS, price: 100 }), 100, 10, 20, LEVS)
    expect(topClusters(view)).toEqual({ below: [], above: [] })
  })
})

describe('topOiStrikes', () => {
  it('keeps the heaviest strikes inside the band', () => {
    const strikes = [
      { strike: 40_000, callOi: 9_000, putOi: 9_000 }, // below 50% of spot
      { strike: 90_000, callOi: 100, putOi: 400 },
      { strike: 100_000, callOi: 800, putOi: 100 },
      { strike: 110_000, callOi: 300, putOi: 0 },
      { strike: 120_000, callOi: 0, putOi: 0 },
      { strike: 200_000, callOi: 5_000, putOi: 0 }, // above 160%
    ]
    expect(topOiStrikes(strikes, 100_000, 2)).toEqual([
      { strike: 100_000, oi: 900 },
      { strike: 90_000, oi: 500 },
    ])
    expect(topOiStrikes(strikes, 100_000, 10)).toHaveLength(3)
  })
})

describe('swingLevels', () => {
  it('finds the latest confirmed pivot high and low, ignoring the unconfirmed tail', () => {
    const highs = [10, 11, 12, 13, 14, 20, 14, 13, 12, 11, 10, 11, 12, 30, 12, 11, 10, 9, 8, 50]
    const lows = [9, 8, 7, 6, 5, 4, 5, 6, 7, 8, 9, 8, 7, 1, 2, 3, 4, 5, 6, 7]
    const s = swingLevels(highs, lows, 3, 3)
    expect(s.high).toBe(30) // the 50 at the end has no bars after it
    expect(s.low).toBe(1)
  })

  it('is null without enough bars', () => {
    expect(swingLevels([1, 2, 3], [1, 2, 3])).toEqual({ high: null, low: null })
  })
})

describe('buildKeyLevels', () => {
  it('merges every source, sorted highest first, with distance from price', () => {
    const levels = buildKeyLevels({
      price: 100,
      liq: {
        below: [{ price: 95, usd: 5e6, distPct: -5, side: 'long' }],
        above: [{ price: 104, usd: 2e6, distPct: 4, side: 'short' }],
      },
      maxPain: 98,
      strikes: [{ strike: 110, oi: 1200 }],
      swing: { high: 107, low: 93 },
    })
    expect(levels.map((l) => l.price)).toEqual([110, 107, 104, 98, 95, 93])
    expect(levels.map((l) => l.kind)).toEqual(['strike', 'swing-high', 'liq-short', 'max-pain', 'liq-long', 'swing-low'])
    expect(levels[0].distPct).toBeCloseTo(10)
    expect(levels[5].distPct).toBeCloseTo(-7)
    expect(levels[2].size).toBe(2e6)
    expect(levels[3].size).toBeNull()
  })

  it('skips missing and broken values', () => {
    const levels = buildKeyLevels({ price: 100, maxPain: null, swing: { high: Number.NaN, low: 0 }, strikes: [] })
    expect(levels).toEqual([])
    expect(buildKeyLevels({ price: 0, maxPain: 98 })).toEqual([])
  })

  it('distPct is signed percent', () => {
    expect(distPct(110, 100)).toBeCloseTo(10)
    expect(distPct(90, 100)).toBeCloseTo(-10)
  })
})
