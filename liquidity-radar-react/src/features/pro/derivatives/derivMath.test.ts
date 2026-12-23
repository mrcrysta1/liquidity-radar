// features/pro/derivatives/derivMath: funding normalisation, arb spread,
// OI shares, the price × OI regime line and sparkline paths.
import { describe, expect, it } from 'vitest'
import {
  fmtPct,
  fmtUsd,
  fundingArb,
  isExtreme,
  oiRegime,
  oiShares,
  parsePredictedFundings,
  pctChange,
  sparkPath,
  to8hPct,
  toAprPct,
} from './derivMath'

// Shape copied from a real POST {"type":"predictedFundings"} answer.
const sample = [
  [
    'BTC',
    [
      ['BinPerp', { fundingRate: '0.0001', nextFundingTime: 1, fundingIntervalHours: 8 }],
      ['HlPerp', { fundingRate: '0.0000125', nextFundingTime: 1, fundingIntervalHours: 1 }],
      ['BybitPerp', { fundingRate: '0.00005', nextFundingTime: 1, fundingIntervalHours: 4 }],
    ],
  ],
  ['APEX', [['BinPerp', null], ['HlPerp', { fundingRate: '-0.00002', fundingIntervalHours: 1 }]]],
  ['DEAD', [['BinPerp', { fundingRate: '0.0', nextFundingTime: 1 }]]],
  'junk',
]

describe('derivMath', () => {
  it('normalises any interval to % per 8h and simple APR', () => {
    expect(to8hPct(0.0001, 8)).toBeCloseTo(0.01)
    expect(to8hPct(0.0000125, 1)).toBeCloseTo(0.01)
    expect(to8hPct(0.00005, 4)).toBeCloseTo(0.01)
    expect(toAprPct(0.0001, 8)).toBeCloseTo(10.95)
    expect(toAprPct(0.0000125, 1)).toBeCloseTo(10.95)
  })

  it('parses predictedFundings and drops venues with no interval', () => {
    const rows = parsePredictedFundings(sample)
    expect(rows.map((r) => r.coin)).toEqual(['BTC', 'APEX'])
    expect(rows[0].venues.HlPerp?.rate8h).toBeCloseTo(0.01)
    expect(rows[0].venues.BybitPerp?.intervalH).toBe(4)
    expect(rows[1].venues.BinPerp).toBeUndefined()
    expect(parsePredictedFundings(null)).toEqual([])
  })

  it('finds the arb: long the lowest funding, short the highest', () => {
    const row = {
      coin: 'X',
      venues: {
        BinPerp: { rate8h: 0.03, apr: 32.85, intervalH: 8 },
        BybitPerp: { rate8h: 0.01, apr: 10.95, intervalH: 8 },
        HlPerp: { rate8h: -0.01, apr: -10.95, intervalH: 1 },
      },
    }
    const a = fundingArb(row)
    expect(a?.longVenue).toBe('HlPerp')
    expect(a?.shortVenue).toBe('BinPerp')
    expect(a?.spreadApr).toBeCloseTo(43.8)
    expect(fundingArb({ coin: 'Y', venues: { BinPerp: row.venues.BinPerp } })).toBeNull()
  })

  it('flags extreme funding by magnitude', () => {
    expect(isExtreme(0.05)).toBe(true)
    expect(isExtreme(-0.08)).toBe(true)
    expect(isExtreme(0.01)).toBe(false)
  })

  it('computes OI shares and skips missing or bad values', () => {
    const { total, share } = oiShares<'a' | 'b' | 'c'>({ a: 300, b: 100, c: Number.NaN })
    expect(total).toBe(400)
    expect(share.a).toBeCloseTo(0.75)
    expect(share.c).toBeUndefined()
    expect(oiShares<'a'>({}).total).toBe(0)
  })

  it('pctChange is first-to-last and null when undefined', () => {
    expect(pctChange([100, 90, 110])).toBeCloseTo(10)
    expect(pctChange([5])).toBeNull()
    expect(pctChange([0, 5])).toBeNull()
  })

  it('reads the price × OI regime', () => {
    expect(oiRegime(2, 3).key).toBe('new-longs')
    expect(oiRegime(2, -3).key).toBe('short-covering')
    expect(oiRegime(-2, 3).key).toBe('new-shorts')
    expect(oiRegime(-2, -3).key).toBe('long-unwind')
    expect(oiRegime(2, 0.1).key).toBe('flat-oi')
    expect(oiRegime(0.1, 3).key).toBe('flat-oi')
    expect(oiRegime(null, 3).key).toBe('unknown')
  })

  it('builds a sparkline path spanning the box', () => {
    const d = sparkPath([1, 3, 2], 100, 20)
    expect(d.startsWith('M0.0 19.0')).toBe(true)
    expect(d).toContain('L50.0 1.0')
    expect(d.endsWith('L100.0 10.0')).toBe(true)
    expect(sparkPath([1], 100, 20)).toBe('')
    // A flat series still draws (no divide by zero).
    expect(sparkPath([2, 2], 10, 10)).not.toContain('NaN')
  })

  it('formats USD and signed percentages', () => {
    expect(fmtUsd(5_474_314_855)).toBe('$5.47B')
    expect(fmtUsd(812_300_000)).toBe('$812.3M')
    expect(fmtPct(0.01, 4)).toBe('+0.0100%')
    expect(fmtPct(-1.234)).toBe('-1.23%')
    expect(fmtPct(Number.NaN)).toBe('—')
  })
})
