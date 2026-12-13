import { describe, expect, it } from 'vitest'
import {
  MAX_R_DESKTOP,
  MAX_R_PHONE,
  aggregatePrints,
  fmtUsdShort,
  legendRadius,
  overlapDepth,
  resolveCollisions,
  tierOf,
  tierRadius,
  tierThresholds,
  type PlacedPrint,
} from './whaleDisplay'

const pr = (over: Partial<PlacedPrint> & { p?: number }): PlacedPrint => {
  const p = over.p ?? 100
  const usd = over.usd ?? 100_000
  return {
    bar: 0,
    x: 50,
    y: 100,
    side: 'buy',
    usd,
    q: usd / p,
    n: 1,
    k: 1,
    t0: 1000,
    t1: 1000,
    ...over,
  }
}

describe('tiers', () => {
  it('scales four dollar floors from the coin threshold (BTC spot $50K / $250K / $1M / $5M)', () => {
    expect(tierThresholds(50_000)).toEqual([50_000, 250_000, 1_000_000, 5_000_000])
    expect(tierThresholds(0)).toEqual([50_000, 250_000, 1_000_000, 5_000_000])
  })
  it('assigns a notional to the highest floor it reaches', () => {
    const th = tierThresholds(50_000)
    expect(tierOf(50_000, th)).toBe(0)
    expect(tierOf(249_999, th)).toBe(0)
    expect(tierOf(250_000, th)).toBe(1)
    expect(tierOf(1_200_000, th)).toBe(2)
    expect(tierOf(5_000_000, th)).toBe(3)
    expect(tierOf(1e10, th)).toBe(3)
  })
  it('gives each tier a fixed radius step, scaled by the slider and capped per device', () => {
    const th = tierThresholds(50_000)
    const r = [60_000, 300_000, 2_000_000, 5_000_000].map((u) => tierRadius(u, th))
    expect(r).toEqual([3.5, 6, 9, 13])
    // Same tier, same size: a step, not a continuous scale.
    expect(tierRadius(60_000, th)).toBe(tierRadius(240_000, th))
    expect(tierRadius(300_000, th, 2)).toBe(12)
    expect(tierRadius(1e12, th)).toBeLessThanOrEqual(MAX_R_DESKTOP)
    expect(tierRadius(1e12, th, 2)).toBe(MAX_R_DESKTOP)
    expect(tierRadius(1e12, th, 2, true)).toBe(MAX_R_PHONE)
    expect(tierRadius(300_000, th, 1, true)).toBeLessThan(6)
    expect(legendRadius(3)).toBe(13)
  })
  it('formats short dollar labels', () => {
    expect(fmtUsdShort(50_000)).toBe('$50K')
    expect(fmtUsdShort(250_000)).toBe('$250K')
    expect(fmtUsdShort(1_000_000)).toBe('$1M')
    expect(fmtUsdShort(1_234_000)).toBe('$1.2M')
    expect(fmtUsdShort(12_500)).toBe('$12.5K')
  })
})

describe('aggregatePrints', () => {
  it('merges same-side prints in one bar at nearly the same price with exact totals', () => {
    const list = [
      pr({ p: 100, usd: 100_000, y: 100, t0: 1000, t1: 1000 }),
      pr({ p: 100.05, usd: 200_000, y: 99, t0: 3000, t1: 3000, n: 3, k: 2 }),
      pr({ p: 100.02, usd: 50_000, y: 99.5, t0: 2000, t1: 2000 }),
    ]
    const [b, ...rest] = aggregatePrints(list, { pct: 0.0008, px: 4, maxPerBarSide: 2 })
    expect(rest).toEqual([])
    expect(b.usd).toBe(350_000)
    expect(b.k).toBe(4)
    expect(b.n).toBe(5)
    expect([b.t0, b.t1]).toEqual([1000, 3000])
    const q = list.reduce((t, x) => t + x.q, 0)
    expect(b.q).toBeCloseTo(q)
    expect(b.p).toBeCloseTo(350_000 / q)
  })
  it('never merges across sides or bars', () => {
    const out = aggregatePrints(
      [pr({}), pr({ side: 'sell' }), pr({ bar: 1 }), pr({ bar: 1, side: 'sell' })],
      { pct: 0.01, px: 50, maxPerBarSide: 1 },
    )
    expect(out).toHaveLength(4)
  })
  it('keeps distant prices apart, then caps bubbles per bar and side by merging the closest', () => {
    const list = [100, 101, 101.1, 105].map((p, i) => pr({ p, y: 200 - p * 10, usd: 100_000 + i }))
    const loose = aggregatePrints(list, { pct: 0.0005, px: 0.5, maxPerBarSide: 10 })
    expect(loose).toHaveLength(4)
    const capped = aggregatePrints(list, { pct: 0.0005, px: 0.5, maxPerBarSide: 2 })
    expect(capped).toHaveLength(2)
    expect(capped.reduce((t, b) => t + b.usd, 0)).toBe(list.reduce((t, b) => t + b.usd, 0))
    expect(capped.reduce((t, b) => t + b.k, 0)).toBe(4)
  })
  it('turns a burst of prints at the live price into one bubble', () => {
    const burst = Array.from({ length: 40 }, (_, i) =>
      pr({ p: 100 + (i % 5) * 0.01, y: 100 + (i % 5) * 0.3, usd: 60_000, t0: i, t1: i }),
    )
    const out = aggregatePrints(burst, { pct: 0.0008, px: 4, maxPerBarSide: 2 })
    expect(out).toHaveLength(1)
    expect(out[0].usd).toBe(40 * 60_000)
    expect(out[0].k).toBe(40)
  })
})

describe('collisions', () => {
  it('measures overlap as a share of the smaller diameter', () => {
    expect(overlapDepth({ x: 0, y: 0, r: 5 }, { x: 20, y: 0, r: 5 })).toBe(0)
    expect(overlapDepth({ x: 0, y: 0, r: 5 }, { x: 0, y: 0, r: 5 })).toBe(1)
    expect(overlapDepth({ x: 0, y: 0, r: 10 }, { x: 11, y: 0, r: 5 })).toBeCloseTo(0.4)
  })
  it('merges a same-side bubble buried in a bigger one, keeping the bigger one in place', () => {
    const th = tierThresholds(50_000)
    const rOf = (u: number) => tierRadius(u, th)
    const tOf = (u: number) => tierOf(u, th)
    const big = aggregatePrints([pr({ usd: 2_000_000, x: 50, y: 100 })], { pct: 0, px: 0, maxPerBarSide: 9 })[0]
    const small = aggregatePrints([pr({ bar: 1, usd: 80_000, x: 53, y: 101 })], { pct: 0, px: 0, maxPerBarSide: 9 })[0]
    const far = aggregatePrints([pr({ bar: 2, usd: 80_000, x: 90, y: 100 })], { pct: 0, px: 0, maxPerBarSide: 9 })[0]
    const out = resolveCollisions([small, big, far], rOf, tOf, 0.4)
    expect(out).toHaveLength(2)
    expect(out[0].usd).toBe(2_080_000)
    expect([out[0].x, out[0].y]).toEqual([50, 100])
    expect(out[0].k).toBe(2)
    expect(out[0].r).toBe(rOf(2_080_000))
    expect(out[1].usd).toBe(80_000)
  })
  it('keeps a buy and a sell at the same spot as two bubbles', () => {
    const th = tierThresholds(50_000)
    const a = aggregatePrints([pr({ usd: 300_000 }), pr({ usd: 300_000, side: 'sell' })], {
      pct: 0.01,
      px: 10,
      maxPerBarSide: 2,
    })
    const out = resolveCollisions(a, (u) => tierRadius(u, th), (u) => tierOf(u, th), 0.4)
    expect(out.map((b) => b.side).sort()).toEqual(['buy', 'sell'])
  })
  it('never loses notional: the total drawn equals the total in', () => {
    const th = tierThresholds(50_000)
    const prints = Array.from({ length: 200 }, (_, i) =>
      pr({
        bar: i % 7,
        x: (i % 7) * 6 + (i % 3),
        y: 100 + (i % 11) * 2,
        p: 100 + (i % 11) * 0.02,
        usd: 50_000 + ((i * 7919) % 900_000),
        side: i % 2 ? 'buy' : 'sell',
      }),
    )
    const out = resolveCollisions(
      aggregatePrints(prints, { pct: 0.0008, px: 4, maxPerBarSide: 2 }),
      (u) => tierRadius(u, th),
      (u) => tierOf(u, th),
      0.4,
    )
    expect(out.length).toBeLessThanOrEqual(7 * 2 * 2)
    expect(out.reduce((t, b) => t + b.usd, 0)).toBe(prints.reduce((t, b) => t + b.usd, 0))
    expect(out.reduce((t, b) => t + b.k, 0)).toBe(200)
  })
})
