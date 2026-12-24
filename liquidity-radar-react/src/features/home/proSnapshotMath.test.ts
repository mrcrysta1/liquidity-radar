import { describe, expect, it } from 'vitest'
import {
  aprPct,
  binanceInterval,
  extremeFunding,
  fundingPct,
  latestLongShort,
  nearestWeekly,
  oiChange,
  signedPct,
  tone,
} from './proSnapshotMath'
import type { FundingLike } from './proSnapshotMath'

const rows: FundingLike[] = [
  { coin: 'BTC', venues: { BinPerp: { rate8h: 0.01, apr: 10.95, intervalH: 8 }, HlPerp: { rate8h: 0.01, apr: 10.95, intervalH: 1 } } },
  { coin: 'INIT', venues: { HlPerp: { rate8h: -4, apr: -4380, intervalH: 1 } } },
  { coin: 'DOGE', venues: { BinPerp: { rate8h: 9, apr: 9855, intervalH: 4 }, HlPerp: { rate8h: 0.5, apr: 547.5, intervalH: 1 } } },
  { coin: 'XYZ', venues: {} },
]

describe('extremeFunding', () => {
  it('picks the largest absolute Binance rate among coins on every venue, sign kept', () => {
    const all = rows.map((r) => (r.coin === 'INIT' ? r : { ...r, venues: { ...r.venues, BybitPerp: { rate8h: 0, apr: 0, intervalH: 8 } } }))
    expect(extremeFunding(all)).toEqual({ coin: 'DOGE', rate8h: 9, apr: 9855 })
  })
  it('skips coins missing a venue (thin markets)', () => {
    expect(extremeFunding(rows)).toBeNull()
    expect(extremeFunding(rows, 'HlPerp', ['HlPerp'])?.coin).toBe('INIT')
  })
  it('null when no row has the venue', () => {
    expect(extremeFunding([{ coin: 'A', venues: {} }])).toBeNull()
    expect(extremeFunding([])).toBeNull()
  })
})

describe('binanceInterval', () => {
  it('reads the Binance interval for the coin, null when unknown', () => {
    expect(binanceInterval(rows, 'BTC')).toBe(8)
    expect(binanceInterval(rows, 'INIT')).toBeNull()
    expect(binanceInterval(rows, 'NOPE')).toBeNull()
  })
})

describe('oiChange', () => {
  it('first-to-last change in contracts, in any input order', () => {
    const raw = [
      { timestamp: 3, sumOpenInterest: '110', sumOpenInterestValue: '5500' },
      { timestamp: 1, sumOpenInterest: '100', sumOpenInterestValue: '4000' },
      { timestamp: 2, sumOpenInterest: '90', sumOpenInterestValue: '4100' },
    ]
    expect(oiChange(raw)).toEqual({ pct: 10, coins: 110, usd: 5500 })
  })
  it('null with fewer than two valid points or a bad answer', () => {
    expect(oiChange([{ timestamp: 1, sumOpenInterest: '100' }])).toBeNull()
    expect(oiChange([{ timestamp: 1, sumOpenInterest: 'x' }, { timestamp: 2, sumOpenInterest: '0' }])).toBeNull()
    expect(oiChange({ code: -1 })).toBeNull()
  })
})

describe('latestLongShort', () => {
  it('newest valid point, long share as a percent', () => {
    const raw = [
      { timestamp: 2, longShortRatio: '2.4771', longAccount: '0.7124' },
      { timestamp: 1, longShortRatio: '1', longAccount: '0.5' },
      { timestamp: 3, longShortRatio: 'NaN', longAccount: '0.6' },
    ]
    const ls = latestLongShort(raw)!
    expect(ls.ratio).toBeCloseTo(2.4771)
    expect(ls.longPct).toBeCloseTo(71.24)
  })
  it('null on garbage', () => {
    expect(latestLongShort([])).toBeNull()
    expect(latestLongShort('x')).toBeNull()
  })
})

describe('nearestWeekly', () => {
  // 24 Dec 2026 is a Thursday.
  const at = (d: number) => ({ code: String(d), expiryMs: Date.UTC(2026, 11, d, 8) })
  it('skips the dailies to the nearest Friday', () => {
    expect(nearestWeekly([at(24), at(25), at(26), at(27)])?.code).toBe('25')
    expect(nearestWeekly([at(26), at(27), { code: '1JAN27', expiryMs: Date.UTC(2027, 0, 1, 8) }])?.code).toBe('1JAN27')
  })
  it('falls back to the nearest expiry, null when none', () => {
    expect(nearestWeekly([at(26), at(27)])?.code).toBe('26')
    expect(nearestWeekly([])).toBeNull()
  })
})

describe('formatting', () => {
  it('signedPct', () => {
    expect(signedPct(1.234)).toBe('+1.23%')
    expect(signedPct(-0.5, 1)).toBe('-0.5%')
    expect(signedPct(-0.001)).toBe('0.00%')
    expect(signedPct(null)).toBe('—')
    expect(signedPct(Number.NaN)).toBe('—')
  })
  it('fundingPct: four decimals for normal rates, two for big ones', () => {
    expect(fundingPct(0.009398)).toBe('+0.0094%')
    expect(fundingPct(-4)).toBe('-4.00%')
    expect(fundingPct(undefined)).toBe('—')
  })
  it('aprPct: one decimal under 100 %, none above', () => {
    expect(aprPct(10.29)).toBe('+10.3%')
    expect(aprPct(-4380)).toBe('-4380%')
    expect(aprPct(null)).toBe('—')
  })
  it('tone with a dead band', () => {
    expect(tone(0.2)).toBe('up')
    expect(tone(-0.2)).toBe('dn')
    expect(tone(0.02, 0.03)).toBe('')
    expect(tone(null)).toBe('')
  })
})
