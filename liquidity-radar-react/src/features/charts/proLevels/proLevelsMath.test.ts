// features/charts/proLevels/proLevelsMath: symbol support, liquidation
// cluster picking and labels, option levels (max pain / top OI / GEX flip)
// and label thinning for the Pro-Desk-fed chart overlays.
import { describe, expect, it } from 'vitest'
import { bucketize, type Level } from '../../pro/liqmap/mapMath'
import type { OptionRow } from '../../pro/options/optionsMath'
import {
  LIQ_TOP_DEFAULT,
  clampLiqTop,
  liqClusterLabel,
  liqClusters,
  liqCoinOf,
  optLevelColorKind,
  optionsCoinOf,
  optionsLevels,
  pickExpiry,
  thinLabels,
  topOiStrikes,
} from './proLevelsMath'

describe('symbol support', () => {
  it('options exist for BTC and ETH only, whatever the quote', () => {
    expect(optionsCoinOf('BTCUSDT')).toBe('BTC')
    expect(optionsCoinOf('ETHUSDC')).toBe('ETH')
    expect(optionsCoinOf('btcusd')).toBe('BTC')
    expect(optionsCoinOf('SOLUSDT')).toBeNull()
    expect(optionsCoinOf('BTCETH')).toBeNull()
    expect(optionsCoinOf('')).toBeNull()
  })
  it('strips the quote for the map fetcher', () => {
    expect(liqCoinOf('PEPEUSDT')).toBe('PEPE')
    expect(liqCoinOf('BTCUSDC')).toBe('BTC')
    expect(liqCoinOf('XAUUSD')).toBe('XAUUSD')
  })
  it('clamps the cluster count', () => {
    expect(clampLiqTop(0)).toBe(1)
    expect(clampLiqTop(99)).toBe(12)
    expect(clampLiqTop(6.4)).toBe(6)
    expect(clampLiqTop(Number.NaN)).toBe(LIQ_TOP_DEFAULT)
  })
})

const LEVS = [10, 25, 50, 100]
const lvl = (side: 'long' | 'short', liq: number, usd: number, tier = 25): Level => ({ side, tier, entry: 100, liq, usd, t: 0 })

describe('liqClusters', () => {
  // ±10 % of 100 in 20 buckets → 1.0 wide: longs 90..100, shorts 100..110.
  const view = bucketize(
    [
      lvl('long', 95.5, 1000, 50),
      lvl('long', 95.6, 500, 100),
      lvl('long', 92.5, 300),
      lvl('long', 98.5, 100, 10),
      lvl('short', 104.5, 2000, 25),
      lvl('short', 107.5, 50, 10),
    ],
    100,
    10,
    20,
    LEVS,
  )

  it('keeps the top N per side, biggest first, with price at the bucket middle', () => {
    const c = liqClusters(view, 2, LEVS)
    expect(c.map((x) => [x.side, Math.round(x.price * 100) / 100, Math.round(x.usd)])).toEqual([
      ['long', 95.5, 1500],
      ['long', 92.5, 300],
      ['short', 104.5, 2000],
      ['short', 107.5, 50],
    ])
  })
  it('sizes against the biggest bucket and reports the leverage mix biggest first', () => {
    const c = liqClusters(view, 6, LEVS)
    const at = (p: number) => c.find((x) => Math.abs(x.price - p) < 1e-6)!
    const big = at(95.5)
    expect(big.share).toBeCloseTo(1500 / 2000)
    expect(big.mix).toEqual([
      { lev: 50, pct: expect.closeTo(66.67, 1) },
      { lev: 100, pct: expect.closeTo(33.33, 1) },
    ])
    expect(at(104.5).share).toBe(1)
    expect(c).toHaveLength(5) // only buckets with size
  })
  it('labels size and the tiers holding at least 15 %, two at most', () => {
    const c = liqClusters(view, 6, LEVS)
    const at = (p: number) => c.find((x) => Math.abs(x.price - p) < 1e-6)!
    expect(liqClusterLabel(at(95.5))).toBe('$1.5K · 50x 67% · 100x 33%')
    expect(liqClusterLabel(at(104.5))).toBe('$2.0K · 25x 100%')
    expect(
      liqClusterLabel({ side: 'long', lo: 0, hi: 1, price: 0.5, usd: 12_300_000, share: 1, mix: [{ lev: 10, pct: 40 }, { lev: 25, pct: 30 }, { lev: 50, pct: 30 }] }),
    ).toBe('$12.3M · 10x 40% · 25x 30%')
    expect(liqClusterLabel(at(95.5), 1)).toBe('$1.5K · 50x 67%')
    expect(liqClusterLabel(at(95.5), 0)).toBe('$1.5K')
  })
})

// A month out, so far strikes still carry gamma (a 20-hour expiry would put all of it at the money).
const NOW = Date.UTC(2026, 10, 21, 12)
const E1 = Date.UTC(2026, 11, 21, 8) // Monday daily — nearest
const E2 = Date.UTC(2026, 11, 25, 8) // last Friday of December — monthly
const E3 = Date.UTC(2027, 0, 29, 8) // last Friday of January
const row = (expiryMs: number, strike: number, type: 'C' | 'P', oi: number, iv: number | null = 50): OptionRow => ({
  currency: 'BTC',
  expiryCode: new Date(expiryMs).toISOString().slice(0, 10),
  expiryMs,
  strike,
  type,
  oi,
  volume: 0,
  markIv: iv,
  underlying: 100,
})

describe('pickExpiry / topOiStrikes', () => {
  const ex = [E1, E2, E3].map((expiryMs) => ({ code: String(expiryMs), expiryMs }))
  it('nearest, nearest monthly, or none for all', () => {
    expect(pickExpiry(ex, 'nearest')?.expiryMs).toBe(E1)
    expect(pickExpiry(ex, 'monthly')?.expiryMs).toBe(E2)
    expect(pickExpiry(ex, 'all')).toBeNull()
    expect(pickExpiry([], 'nearest')).toBeNull()
  })
  it('falls back to the nearest expiry when no monthly is listed', () => {
    expect(pickExpiry([ex[0]], 'monthly')?.expiryMs).toBe(E1)
  })
  it('ranks strikes by OI on one side and skips empty ones', () => {
    const s = [
      { strike: 90, callOi: 0, putOi: 5 },
      { strike: 100, callOi: 3, putOi: 1 },
      { strike: 110, callOi: 8, putOi: 0 },
    ]
    expect(topOiStrikes(s, 'C', 3).map((x) => x.strike)).toEqual([110, 100])
    expect(topOiStrikes(s, 'P', 1).map((x) => x.strike)).toEqual([90])
  })
})

describe('optionsLevels', () => {
  const rows = [
    // Nearest expiry: puts heavy below, calls heavy above.
    row(E1, 80, 'P', 10),
    row(E1, 90, 'P', 30),
    row(E1, 95, 'P', 5),
    row(E1, 100, 'C', 1),
    row(E1, 100, 'P', 1),
    row(E1, 110, 'C', 40),
    row(E1, 120, 'C', 15),
    row(E1, 130, 'C', 2),
    // Out of band, must be ignored.
    row(E1, 300, 'C', 500),
    row(E1, 10, 'P', 500),
    // A later expiry with a different shape.
    row(E2, 105, 'C', 100),
    // Already expired.
    row(NOW - 1, 50, 'P', 999),
  ]

  it('returns max pain, three call and three put strikes and a flip for the nearest expiry', () => {
    const out = optionsLevels(rows, 100, NOW, 'nearest')!
    expect(out.expiry).toBe(new Date(E1).toISOString().slice(0, 10))
    const kinds = (k: string) => out.levels.filter((l) => l.kinds.includes(k as never)).map((l) => l.price)
    expect(kinds('call')).toEqual([110, 120, 130].sort((a, b) => a - b))
    expect(kinds('put')).toEqual([80, 90, 95].sort((a, b) => a - b))
    expect(out.maxPain).not.toBeNull()
    expect(kinds('maxpain')).toEqual([out.maxPain])
    // Calls positive above, puts negative below: the cumulative must cross.
    expect(out.flip).not.toBeNull()
    expect(out.levels.map((l) => l.price)).toEqual([...out.levels.map((l) => l.price)].sort((a, b) => a - b))
    expect(out.levels.every((l) => l.price >= 50 && l.price <= 160)).toBe(true)
  })
  it('ranks call / put strikes in the label and merges roles at one strike', () => {
    const out = optionsLevels(rows, 100, NOW, 'nearest')!
    expect(out.levels.find((l) => l.price === 110)!.label).toMatch(/^Call OI #1/)
    expect(out.levels.find((l) => l.price === 90)!.label).toMatch(/Put OI #1/)
    const merged = out.levels.find((l) => l.kinds.length > 1)
    if (merged) expect(merged.label.split(' · ')).toHaveLength(merged.kinds.length)
    expect(optLevelColorKind({ price: 1, kinds: ['call', 'maxpain'], label: '', rank: 1 })).toBe('maxpain')
    expect(optLevelColorKind({ price: 1, kinds: ['put', 'flip'], label: '', rank: 1 })).toBe('flip')
    expect(optLevelColorKind({ price: 1, kinds: ['put'], label: '', rank: 2 })).toBe('put')
  })
  it('selects the monthly expiry or pools all expiries', () => {
    const monthly = optionsLevels(rows, 100, NOW, 'monthly')!
    expect(monthly.expiry).toBe(new Date(E2).toISOString().slice(0, 10))
    expect(monthly.levels.map((l) => l.price)).toEqual([105])
    const all = optionsLevels(rows, 100, NOW, 'all')!
    expect(all.expiry).toBe('all')
    expect(all.levels.find((l) => l.price === 105 && l.kinds.includes('call'))!.label).toMatch(/Call OI #1/)
  })
  it('is null without live rows or a price', () => {
    expect(optionsLevels([row(NOW - 1, 100, 'C', 1)], 100, NOW, 'nearest')).toBeNull()
    expect(optionsLevels(rows, 0, NOW, 'nearest')).toBeNull()
  })
})

describe('thinLabels', () => {
  it('drops labels closer than the gap to the one kept above, in input order', () => {
    expect(thinLabels([100, 105, 130, 20, 28], 12)).toEqual([0, 2, 3])
    expect(thinLabels([], 12)).toEqual([])
    expect(thinLabels([5], 12)).toEqual([0])
  })
})
