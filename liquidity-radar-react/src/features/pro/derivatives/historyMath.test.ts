import { describe, expect, it } from 'vitest'
import {
  alignSeries,
  bandPath,
  domain,
  heatRow,
  heatTint,
  indexAt,
  inferIntervalH,
  linePath,
  mergeOi,
  oiStack,
  parseBinanceFunding,
  parseBybitFunding,
  parseBybitOi,
} from './historyMath'

const H = 3_600_000
const T0 = 1_798_070_400_000 // a whole hour

describe('funding settlements', () => {
  it('parses Binance fundingRate newest-last whatever the input order', () => {
    const s = parseBinanceFunding([
      { fundingTime: T0 + 8 * H + 1, fundingRate: '0.00009560' },
      { fundingTime: T0 + 2, fundingRate: '0.00010000' },
      { fundingTime: 'x', fundingRate: '1' },
    ])
    expect(s.map((x) => x.rate)).toEqual([0.0001, 0.0000956])
    expect(s[0].t).toBe(T0 + 2)
  })

  it('parses Bybit funding/history from result.list', () => {
    const s = parseBybitFunding({ result: { list: [{ fundingRateTimestamp: String(T0 + 8 * H), fundingRate: '0.0001' }, { fundingRateTimestamp: String(T0), fundingRate: '-0.0002' }] } })
    expect(s).toEqual([{ t: T0, rate: -0.0002 }, { t: T0 + 8 * H, rate: 0.0001 }])
    expect(parseBybitFunding(null)).toEqual([])
  })

  it('infers the settlement interval from the median gap, ignoring ms jitter', () => {
    expect(inferIntervalH([T0, T0 + 8 * H + 2, T0 + 16 * H + 1])).toBe(8)
    expect(inferIntervalH([T0, T0 + 4 * H, T0 + 8 * H, T0 + 9 * H])).toBe(4)
    expect(inferIntervalH([T0])).toBeNull()
  })

  it('heatRow keeps the last N cells and annualises the mean', () => {
    const cells = Array.from({ length: 40 }, (_, i) => ({ t: T0 + i * 8 * H, rate: 0.0001 }))
    const r = heatRow('BTC', 'BTCUSDT', cells, null)!
    expect(r.cells).toHaveLength(30)
    expect(r.intervalH).toBe(8)
    expect(r.avgApr).toBeCloseTo(10.95, 2)
    expect(r.avg8h).toBeCloseTo(0.01, 6)
    // The exchange's own interval wins over the inferred one.
    expect(heatRow('X', 'XUSDT', cells, 4)!.avgApr).toBeCloseTo(21.9, 2)
    expect(heatRow('X', 'XUSDT', [], 8)).toBeNull()
  })

  it('heatTint diverges by sign and saturates at the cap', () => {
    expect(heatTint(0, 8)).toEqual({ sign: 0, strength: 0 })
    expect(heatTint(0.0005, 8)).toEqual({ sign: 1, strength: 0.5 })
    expect(heatTint(-0.005, 8)).toEqual({ sign: -1, strength: 1 })
    // A 1h rate of 0.0001 is 0.08 % / 8h.
    expect(heatTint(0.0001, 1).strength).toBeCloseTo(0.8, 6)
  })
})

describe('open interest history', () => {
  const oiRaw = {
    result: {
      list: [
        { openInterest: '70653.867', singleOpenInterest: '35326.934', timestamp: String(T0 + H) },
        { openInterest: '70000', timestamp: String(T0) },
        { openInterest: '1', singleOpenInterest: '1', timestamp: String(T0 + 5 * H) }, // no kline
      ],
    },
  }
  const klRaw = { result: { list: [[String(T0 + H), '1', '2', '0', '100', 'v', 'q'], [String(T0), '1', '2', '0', '90', 'v', 'q']] } }

  it('parseBybitOi joins one-side OI with the bar close, halving the two-sided field', () => {
    const pts = parseBybitOi(oiRaw, klRaw)
    expect(pts).toEqual([
      { t: T0, oiUsd: 35000 * 90, price: 90 },
      { t: T0 + H, oiUsd: 35326.934 * 100, price: 100 },
    ])
    // 1000-unit contract: price per coin is the per-contract close ÷ 1000.
    expect(parseBybitOi(oiRaw, klRaw, 1000)[0].price).toBeCloseTo(0.09)
    expect(parseBybitOi(null, klRaw)).toEqual([])
  })

  it('mergeOi aligns buckets, forward-fills gaps and reports window change', () => {
    const bin = [
      { t: T0, oiUsd: 100, price: 10 },
      { t: T0 + H, oiUsd: 110, price: 11 },
      { t: T0 + 2 * H, oiUsd: 120, price: 12 },
    ]
    const by = [
      { t: T0 + H + 5, oiUsd: 50, price: 11 }, // Bybit starts an hour later, with jitter
      { t: T0 + 2 * H, oiUsd: 40, price: 12 },
    ]
    const m = mergeOi(bin, by, H)
    expect(m.rows.map((r) => r.t)).toEqual([T0 + H, T0 + 2 * H])
    expect(m.rows[0]).toEqual({ t: T0 + H, binance: 110, bybit: 50, price: 11 })
    expect(m.chg.binance).toBeCloseTo((120 - 110) / 110 * 100)
    expect(m.chg.bybit).toBeCloseTo(-20)
    expect(m.chg.total).toBeCloseTo(0)
    expect(m.chg.price).toBeCloseTo(100 / 11)
  })

  it('mergeOi with one venue only: the other is 0 and its change is null', () => {
    const m = mergeOi([{ t: T0, oiUsd: 100, price: 10 }, { t: T0 + H, oiUsd: 90, price: 9 }], [], H)
    expect(m.rows).toHaveLength(2)
    expect(m.rows[1].bybit).toBe(0)
    expect(m.chg.bybit).toBeNull()
    expect(m.chg.binance).toBeCloseTo(-10)
    // Nothing at all: empty rows, every change null.
    expect(mergeOi([], [], H)).toEqual({ rows: [], chg: { binance: null, bybit: null, total: null, price: null } })
  })

  it('oiStack: Binance band sits on a zero floor, Bybit band on top', () => {
    const rows = [
      { t: T0, binance: 100, bybit: 50, price: 1 },
      { t: T0 + H, binance: 120, bybit: 60, price: 1 },
    ]
    const s = oiStack(rows, 100, 0, 50)
    expect(s.scale.lo).toBe(0)
    expect(s.scale.hi).toBeCloseTo(180 * 1.06)
    expect(s.binance.startsWith('M0.0 ')).toBe(true)
    expect(s.binance.endsWith(' Z')).toBe(true)
    expect(s.bybit).not.toBe('')
    expect(s.total.startsWith('M0.0 ')).toBe(true)
    // No Bybit data: no top band, no crash.
    expect(oiStack(rows.map((r) => ({ ...r, bybit: 0 })), 100, 0, 50).bybit).toBe('')
  })
})

describe('alignSeries', () => {
  it('unions timestamps, forward-fills gaps and drops rows before a series starts', () => {
    const a = [{ t: T0, v: 1 }, { t: T0 + H, v: 1.1 }, { t: T0 + 3 * H, v: 1.3 }]
    const b = [{ t: T0 + H + 3, v: 0.9 }, { t: T0 + 2 * H, v: 0.8 }]
    const r = alignSeries([a, b], H)
    expect(r.t).toEqual([T0 + H, T0 + 2 * H, T0 + 3 * H])
    expect(r.vals[0]).toEqual([1.1, 1.1, 1.3])
    expect(r.vals[1]).toEqual([0.9, 0.8, 0.8])
    // An empty series does not block the others and comes back as NaNs.
    const e = alignSeries([a, []], H)
    expect(e.t).toHaveLength(3)
    expect(e.vals[1].every(Number.isNaN)).toBe(true)
  })
})

describe('svg helpers', () => {
  it('domain pads the range and copes with flat / empty input', () => {
    expect(domain([1, 3], 0.5)).toEqual({ lo: 0, hi: 4 })
    expect(domain([2, 2], 0.5)).toEqual({ lo: 1, hi: 3 })
    expect(domain([])).toEqual({ lo: 0, hi: 1 })
    expect(domain([Number.NaN, 5, 7], 0)).toEqual({ lo: 5, hi: 7 })
  })

  it('linePath / bandPath scale into the pane', () => {
    const s = { lo: 0, hi: 10 }
    expect(linePath([0, 10], s, 100, 20, 40)).toBe('M0.0 60.0 L100.0 20.0')
    expect(linePath([1], s, 100, 0, 40)).toBe('')
    expect(bandPath([0, 0], [10, 10], s, 100, 0, 40)).toBe('M0.0 0.0 L100.0 0.0 L100.0 40.0 L0.0 40.0 Z')
    expect(bandPath([0], [10, 10], s, 100, 0, 40)).toBe('')
  })

  it('indexAt snaps a pointer x to the nearest sample', () => {
    expect(indexAt(0, 300, 4)).toBe(0)
    expect(indexAt(300, 300, 4)).toBe(3)
    expect(indexAt(140, 300, 4)).toBe(1)
    expect(indexAt(-50, 300, 4)).toBe(0)
    expect(indexAt(50, 300, 1)).toBe(0)
  })
})
