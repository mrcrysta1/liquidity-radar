import { describe, expect, it } from 'vitest'
import {
  alignedReturns,
  annualisedVol,
  beta,
  callouts,
  clusterOrder,
  coinStats,
  corrMatrix,
  dayRow,
  logReturns,
  orderByRef,
  pearson,
  rollingCorr,
  seasonality,
  sessionSegments,
} from './corrMath'

const H = 3_600_000

// Deterministic pseudo-random walk so the tests never depend on Math.random.
function walk(n: number, seed: number, step = 0.01): number[] {
  let x = seed
  const out: number[] = []
  let p = 100
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648
    p *= Math.exp(((x / 2147483648) * 2 - 1) * step)
    out.push(p)
  }
  return out
}

describe('logReturns / alignedReturns', () => {
  it('takes ln(c1/c0) and marks bad closes NaN', () => {
    const r = logReturns([100, 110, 0, 121, NaN, 130])
    expect(r[0]).toBeCloseTo(Math.log(1.1), 10)
    expect(r[1]).toBeNaN()
    expect(r[2]).toBeNaN()
    expect(r[3]).toBeNaN()
    expect(r[4]).toBeNaN()
    expect(r).toHaveLength(5)
  })

  it('aligns a shorter / gappy series on the base clock without bridging gaps', () => {
    const base = [0, H, 2 * H, 3 * H, 4 * H]
    const s = { times: [2 * H, 3 * H, 4 * H], closes: [10, 11, 12.1] } // listed at bar 2
    const r = alignedReturns(base, s)
    expect(r).toHaveLength(4)
    expect(r[0]).toBeNaN()
    expect(r[1]).toBeNaN()
    expect(r[2]).toBeCloseTo(Math.log(1.1), 10)
    expect(r[3]).toBeCloseTo(Math.log(1.1), 10)
    // A missing middle bar: neither return around it is invented.
    const g = alignedReturns(base, { times: [0, H, 3 * H, 4 * H], closes: [1, 2, 3, 4] })
    expect(g[1]).toBeNaN()
    expect(g[2]).toBeNaN()
    expect(g[3]).toBeCloseTo(Math.log(4 / 3), 10)
  })
})

describe('pearson / beta / vol', () => {
  const a = logReturns(walk(300, 7))
  it('is 1 with itself, -1 with its negative, ~0 against an unrelated walk', () => {
    expect(pearson(a, a)).toBeCloseTo(1, 10)
    expect(pearson(a, a.map((v) => -v))).toBeCloseTo(-1, 10)
    const b = logReturns(walk(300, 99))
    expect(Math.abs(pearson(a, b) as number)).toBeLessThan(0.2)
  })
  it('skips NaN pairs and refuses too few of them or a flat series', () => {
    const withGaps = a.map((v, i) => (i % 3 === 0 ? NaN : v))
    expect(pearson(withGaps, a)).toBeCloseTo(1, 10)
    expect(pearson(a.slice(0, 10), a.slice(0, 10))).toBeNull()
    expect(pearson(a, a.map(() => 0.001))).toBeNull()
  })
  it('beta is the OLS slope: 2x the reference gives beta 2, plus noise keeps it close', () => {
    expect(beta(a.map((v) => 2 * v), a)).toBeCloseTo(2, 10)
    expect(beta(a.map((v) => -0.5 * v + 0.0001), a)).toBeCloseTo(-0.5, 10)
    expect(beta(a, a.map(() => 0))).toBeNull()
  })
  it('annualised vol scales a known stdev by sqrt(bars per year)', () => {
    // Alternating ±1 % has sample stdev sqrt(n/(n-1)) * 0.01.
    const r = Array.from({ length: 100 }, (_, i) => (i % 2 ? 0.01 : -0.01))
    const sd = Math.sqrt(100 / 99) * 0.01
    expect(annualisedVol(r, 8760)).toBeCloseTo(sd * Math.sqrt(8760), 10)
    expect(annualisedVol(r.slice(0, 5), 8760)).toBeNull()
    expect(annualisedVol(r.map(() => 0.002), 365)).toBe(0)
  })
})

describe('rollingCorr', () => {
  it('is null before the window fills, then the window correlation', () => {
    const a = logReturns(walk(80, 3))
    const b = a.map((v, i) => (i < 40 ? v : -v)) // flips sign at bar 40 (79 returns)
    const r = rollingCorr(a, b, 30)
    expect(r).toHaveLength(a.length)
    expect(r.slice(0, 29).every((v) => v === null)).toBe(true)
    expect(r[29]).toBeCloseTo(1, 8)
    expect(r[39]).toBeCloseTo(1, 8) // window 10..39: all before the flip
    expect(r[78]).toBeCloseTo(-1, 8) // window 49..78: all after it
    // Mid-flip the window straddles both regimes.
    expect(Math.abs(r[54] as number)).toBeLessThan(1)
  })
})

describe('matrix ordering', () => {
  const btc = logReturns(walk(400, 1))
  const eth = btc.map((v, i) => v * 1.2 + (i % 7) * 0.0005)
  const sol = btc.map((v, i) => v * 1.5 - (i % 5) * 0.0006)
  const idle = logReturns(walk(400, 555, 0.002))
  const rets = [btc, idle, eth, sol]
  const m = corrMatrix(rets)

  it('is symmetric with a unit diagonal', () => {
    for (let i = 0; i < 4; i++) {
      expect(m[i][i]).toBe(1)
      for (let j = 0; j < 4; j++) expect(m[i][j]).toBe(m[j][i])
    }
    expect(m[0][2] as number).toBeGreaterThan(0.9)
    expect(Math.abs(m[0][1] as number)).toBeLessThan(0.3)
  })

  it('orderByRef puts BTC first then descending correlation, nulls last', () => {
    const o = orderByRef(m, 0)
    expect(o[0]).toBe(0)
    expect(o.slice(1, 3).sort()).toEqual([2, 3])
    expect(o[3]).toBe(1)
    const withNull: Array<Array<number | null>> = [
      [1, null, 0.5],
      [null, 1, null],
      [0.5, null, 1],
    ]
    expect(orderByRef(withNull, 0)).toEqual([0, 2, 1])
    expect(orderByRef([], 0)).toEqual([])
  })

  it('clusterOrder keeps the BTC-like block together and the independent coin on an edge', () => {
    const o = clusterOrder(m)
    expect([...o].sort()).toEqual([0, 1, 2, 3])
    const pos = (i: number) => o.indexOf(i)
    const block = [pos(0), pos(2), pos(3)].sort((x, y) => x - y)
    expect(block[2] - block[0]).toBe(2) // contiguous
    expect(pos(1) === 0 || pos(1) === 3).toBe(true)
    expect(clusterOrder([[1]])).toEqual([0])
    expect(clusterOrder([])).toEqual([])
  })
})

describe('coinStats / callouts', () => {
  it('fills the table row and picks the extremes', () => {
    const btc = logReturns(walk(300, 11))
    const eth = btc.map((v) => v * 1.1)
    const inv = btc.map((v) => -v * 0.4)
    const flat = logReturns(walk(300, 77, 0.001))
    const rows = [
      coinStats('BTCUSDT', btc, btc, 8760, true),
      coinStats('ETHUSDT', eth, btc, 8760),
      coinStats('INVUSDT', inv, btc, 8760),
      coinStats('FLATUSDT', flat, btc, 8760),
    ]
    expect(rows[0].corr).toBeNull()
    expect(rows[0].beta).toBeNull()
    expect(rows[0].vol).toBeGreaterThan(0)
    expect(rows[0].bars).toBe(299)
    expect(rows[1].corr).toBeCloseTo(1, 10)
    expect(rows[1].beta).toBeCloseTo(1.1, 10)
    expect(rows[2].corr).toBeCloseTo(-1, 10)
    const c = callouts(rows)
    expect(c.btcLike?.sym).toBe('ETHUSDT')
    // |ρ| smallest: the unrelated walk, not the perfectly inverse one.
    expect(c.independent?.sym).toBe('FLATUSDT')
    expect(callouts([rows[0]])).toEqual({ btcLike: null, independent: null })
  })
})

describe('seasonality', () => {
  it('buckets |returns| by weekday row and hour, UTC', () => {
    // Thu 2026-01-01 00:00 UTC; 48 hourly bars. Bar i (i>=1) return belongs to its own open hour.
    const t0 = Date.UTC(2026, 0, 1)
    const times = Array.from({ length: 49 }, (_, i) => t0 + i * H)
    // Closes such that the return of the bar opening at 13:00 is 5 % and every other return 0.1 %.
    const closes: number[] = new Array<number>(times.length)
    let p = 100
    for (let i = 0; i < closes.length; i++) {
      if (i > 0) p *= Math.exp(times[i] % (24 * H) === 13 * H ? 0.05 : 0.001)
      closes[i] = p
    }
    const s = seasonality(times, closes, 'utc')
    expect(s.bars).toBe(48)
    expect(dayRow(4)).toBe(3) // Thursday is row 3 (Mon = 0)
    expect(s.grid[3][13]).toBeCloseTo(5, 8)
    expect(s.grid[4][13]).toBeCloseTo(5, 8) // Friday too
    expect(s.grid[3][1]).toBeCloseTo(0.1, 8)
    expect(s.grid[0][0]).toBeNull() // no Monday in the sample
    expect(s.counts[3][13]).toBe(1)
    expect(s.byHour[13]).toBeCloseTo(5, 8)
    expect(s.maxHour).toBe(13)
    expect(s.minHour).not.toBe(13)
    expect(s.maxCell).toEqual([3, 13])
    expect(s.byDay[3]).toBeGreaterThan(s.byDay[0] ?? 0)
  })
  it('empty input gives an empty grid', () => {
    const s = seasonality([], [], 'utc')
    expect(s.bars).toBe(0)
    expect(s.maxCell).toBeNull()
    expect(s.byHour.every((v) => v === null)).toBe(true)
  })
})

describe('sessionSegments', () => {
  it('UTC bands are the plain hours', () => {
    expect(sessionSegments(0)).toEqual([
      { label: 'Asia', from: 0, to: 8, row: 0 },
      { label: 'London', from: 8, to: 16, row: 1 },
      { label: 'New York', from: 13, to: 21, row: 0 },
    ])
  })
  it('shifts and splits bands that cross local midnight', () => {
    const s = sessionSegments(5) // UTC+5: NY 18–02 wraps
    expect(s.find((x) => x.label === 'Asia')).toEqual({ label: 'Asia', from: 5, to: 13, row: 0 })
    const ny = s.filter((x) => x.label === 'New York')
    expect(ny).toEqual([
      { label: 'New York', from: 18, to: 24, row: 0 },
      { label: 'New York', from: 0, to: 2, row: 0 },
    ])
    // Negative offsets wrap the other way, half hours round.
    const w = sessionSegments(-5.5)
    expect(w.filter((x) => x.label === 'Asia')).toEqual([
      { label: 'Asia', from: 19, to: 24, row: 0 },
      { label: 'Asia', from: 0, to: 3, row: 0 },
    ])
  })
})
