// features/pro/liqmap/mapMath: liquidation prices, OI-delta replay, sweeps
// and bucketing for the Pro Desk Liquidation Map estimate.
import { describe, expect, it } from 'vitest'
import { DEFAULT_TIERS, bucketize, buildLevels, fmtPx, liqPrice, normTiers, shareFromRatio } from './mapMath'
import type { MapCandle, MapOi } from './mapMath'

const P = 900_000 // 15m in ms
const flat = (t: number, c: number, spread = 1): MapCandle => ({ t, h: c + spread, l: c - spread, c })

describe('liqPrice', () => {
  it('uses entry × (1 − 1/lev + 0.5%) for longs and (1 + 1/lev − 0.5%) for shorts', () => {
    expect(liqPrice(100, 10, 'long')).toBeCloseTo(90.5, 10)
    expect(liqPrice(100, 10, 'short')).toBeCloseTo(109.5, 10)
    expect(liqPrice(100, 100, 'long')).toBeCloseTo(99.5, 10)
    expect(liqPrice(100, 100, 'short')).toBeCloseTo(100.5, 10)
  })
})

describe('shareFromRatio / normTiers', () => {
  it('turns buy/sell ratio into a bounded long share', () => {
    expect(shareFromRatio(1)).toBe(0.5)
    expect(shareFromRatio(3)).toBe(0.75)
    expect(shareFromRatio(100)).toBe(0.8)
    expect(shareFromRatio(0.01)).toBe(0.2)
    expect(shareFromRatio(Number.NaN)).toBe(0.5)
  })
  it('scales weights to 1 and drops zero tiers', () => {
    const t = normTiers([
      { lev: 10, weight: 30 },
      { lev: 25, weight: 0 },
      { lev: 50, weight: 10 },
    ])
    expect(t.map((x) => x.lev)).toEqual([10, 50])
    expect(t[0].weight).toBeCloseTo(0.75)
    expect(normTiers([{ lev: 10, weight: 0 }])).toEqual([])
  })
})

describe('buildLevels', () => {
  const one = [{ lev: 10, weight: 1 }]

  it('turns a rise in OI into long and short levels at the typical price, split by the ratio', () => {
    const candles = [flat(0, 100), flat(P, 100)]
    const oi: MapOi[] = [
      { t: 0, coins: 1000 },
      { t: P, coins: 1010 },
    ]
    const lv = buildLevels({ candles, oi, longShare: new Map([[0, 0.75]]), tiers: one, price: 100 })
    const long = lv.find((l) => l.side === 'long')!
    const short = lv.find((l) => l.side === 'short')!
    // 10 new coins × typical 100 = $1000, 75% long.
    expect(long.usd).toBeCloseTo(750)
    expect(short.usd).toBeCloseTo(250)
    expect(long.liq).toBeCloseTo(90.5)
    expect(short.liq).toBeCloseTo(109.5)
  })

  it('removes levels a later candle traded through, but not ones it never reached', () => {
    const candles = [flat(0, 100), { t: P, h: 101, l: 90, c: 95 }]
    const oi: MapOi[] = [
      { t: 0, coins: 1000 },
      { t: P, coins: 1010 },
    ]
    const lv = buildLevels({ candles, oi, longShare: new Map(), tiers: one, price: 95 })
    expect(lv.map((l) => l.side)).toEqual(['short'])
  })

  it('does not let the opening candle sweep its own levels', () => {
    const candles = [{ t: 0, h: 120, l: 80, c: 100 }]
    const oi: MapOi[] = [
      { t: 0, coins: 1000 },
      { t: P, coins: 1010 },
    ]
    const lv = buildLevels({ candles, oi, longShare: new Map(), tiers: one, price: 100 })
    expect(lv).toHaveLength(2)
  })

  it('shrinks every level by the fraction OI fell', () => {
    const candles = [flat(0, 100), flat(P, 100), flat(2 * P, 100)]
    const oi: MapOi[] = [
      { t: 0, coins: 1000 },
      { t: P, coins: 1100 },
      { t: 2 * P, coins: 990 },
    ]
    const lv = buildLevels({ candles, oi, longShare: new Map(), tiers: one, price: 100 })
    const total = lv.reduce((s, l) => s + l.usd, 0)
    // 100 coins × $100 = $10,000, then OI × 0.9.
    expect(total).toBeCloseTo(9000)
  })

  it('drops levels already on the wrong side of the current price', () => {
    const candles = [flat(0, 100)]
    const oi: MapOi[] = [
      { t: 0, coins: 1000 },
      { t: P, coins: 1010 },
    ]
    expect(buildLevels({ candles, oi, longShare: new Map(), tiers: one, price: 89 }).map((l) => l.side)).toEqual(['short'])
  })

  it('splits across the default tiers by weight', () => {
    const candles = [flat(0, 100)]
    const oi: MapOi[] = [
      { t: 0, coins: 1000 },
      { t: P, coins: 1100 },
    ]
    const lv = buildLevels({ candles, oi, longShare: new Map(), tiers: DEFAULT_TIERS, price: 100 })
    expect(lv).toHaveLength(8)
    const l100 = lv.find((l) => l.side === 'long' && l.tier === 100)!
    expect(l100.usd).toBeCloseTo(10_000 * 0.15 * 0.5)
  })
})

describe('bucketize', () => {
  const levels = [
    { side: 'long' as const, tier: 10, entry: 100, liq: 95.2, usd: 100, t: 0 },
    { side: 'long' as const, tier: 25, entry: 100, liq: 98.1, usd: 300, t: 0 },
    { side: 'short' as const, tier: 10, entry: 100, liq: 103.4, usd: 200, t: 0 },
    { side: 'short' as const, tier: 10, entry: 100, liq: 150, usd: 999, t: 0 },
  ]

  it('buckets within range, longs left of price and shorts right, with cumulative curves', () => {
    const v = bucketize(levels, 100, 5, 10, [10, 25])
    expect(v.buckets).toHaveLength(10)
    expect(v.buckets.slice(0, 5).every((b) => b.side === 'long')).toBe(true)
    expect(v.totalLong).toBeCloseTo(400)
    // The $999 short at 150 is out of the ±5% range.
    expect(v.totalShort).toBeCloseTo(200)
    // Cumulative long rises leftwards: the far-left bucket holds everything.
    expect(v.cumLong[0]).toBeCloseTo(400)
    expect(v.cumLong[4]).toBe(0)
    expect(v.cumLong[3]).toBeCloseTo(300)
    expect(v.cumShort[9]).toBeCloseTo(200)
    expect(v.maxBucket).toBeCloseTo(300)
  })

  it('reports the biggest cluster on each side with its distance', () => {
    const v = bucketize(levels, 100, 5, 10, [10, 25])
    expect(v.below!.usd).toBeCloseTo(300)
    expect(v.below!.distPct).toBeCloseTo(-1.5)
    expect(v.above!.usd).toBeCloseTo(200)
    expect(v.above!.distPct).toBeCloseTo(3.5)
  })

  it('forces an even bucket count so price is an edge', () => {
    expect(bucketize([], 100, 10, 7, [10]).buckets).toHaveLength(8)
    expect(bucketize([], 100, 10, 7, [10]).above).toBeNull()
  })
})

describe('fmtPx', () => {
  it('formats by magnitude', () => {
    expect(fmtPx(47_775.5)).toBe('47,776')
    expect(fmtPx(12.345)).toBe('12.35')
    expect(fmtPx(0.0038652)).toBe('0.003865')
    expect(fmtPx(Number.NaN)).toBe('—')
  })
})
