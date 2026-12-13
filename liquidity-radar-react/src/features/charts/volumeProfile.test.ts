import { describe, expect, it } from 'vitest'
import {
  VP_MODE_DEFAULT,
  buildVolumeProfile,
  isVpDisplay,
  nakedPocs,
  pocPrice,
  profileCandles,
  sessionPocs,
} from './volumeProfile'
import type { CandleFlat } from '../../services/market'
import { normalizeVPSettings } from './overlayToggles'

const H = 3600_000
const DAY = 24 * H
const bar = (t: number, o: number, h: number, l: number, c: number, v: number, tb?: number): CandleFlat => ({
  t,
  o,
  h,
  l,
  c,
  v,
  ...(tb != null ? { tb } : {}),
})

describe('buildVolumeProfile: taker split', () => {
  it('splits each row by the bar taker-buy share', () => {
    // One down bar whose takers were mostly buyers: 70% buy despite closing red.
    const vp = buildVolumeProfile([bar(0, 110, 110, 100, 100, 100, 70)], 10, 0.7)!
    expect(vp.taker).toBe(true)
    expect(vp.buy.reduce((a, b) => a + b, 0)).toBeCloseTo(70)
    expect(vp.sell.reduce((a, b) => a + b, 0)).toBeCloseTo(30)
    vp.buckets.forEach((x, i) => expect(vp.buy[i] + vp.sell[i]).toBeCloseTo(x))
  })
  it('falls back to up/down bars without taker volume, and says so', () => {
    const vp = buildVolumeProfile([bar(0, 100, 110, 100, 109, 100), bar(1, 100, 110, 100, 101, 50, 10)], 10, 0.7)!
    expect(vp.taker).toBe(false)
    expect(vp.buy.reduce((a, b) => a + b, 0)).toBeCloseTo(110)
  })
})

describe('value area', () => {
  it('grows from the POC by the larger neighbour until it holds the target', () => {
    // Rows (bottom to top): 1, 2, 10, 6, 3, 1, 1 -> total 24; 70% = 16.8.
    // POC row 2 (10). Neighbours 2 vs 6 -> take 6 (16). Then 2 vs 3 -> take 3 (19). Done.
    const rows = [1, 2, 10, 6, 3, 1, 1, 0]
    const bars = [bar(-1, 0, 8, 0, 0, 0), ...rows.map((v, i) => bar(i, i + 0.5, i + 0.5, i + 0.5, i + 0.5, v))]
    const vp = buildVolumeProfile(bars, 8, 0.7)!
    // A zero-volume bar pins the range to 0..8 (8 rows, the minimum): rows are exactly 1 wide.
    expect(vp.buckets.map((x) => Math.round(x))).toEqual(rows)
    expect([vp.pocIdx, vp.valIdx, vp.vahIdx]).toEqual([2, 2, 4])
  })
})

describe('profileCandles', () => {
  const day = Date.UTC(2026, 9, 30)
  const cs = Array.from({ length: 72 }, (_, i) => bar(day - 48 * H + i * H, 1, 2, 0.5, 1.5, 1))
  it('all = every loaded bar, fixed = last 24 h', () => {
    expect(profileCandles('all', cs)).toHaveLength(72)
    expect(profileCandles('fixed', cs)).toHaveLength(25)
  })
  it('defaults to the visible range', () => {
    expect(VP_MODE_DEFAULT).toBe('visible')
    expect(isVpDisplay('delta')).toBe(true)
    expect(isVpDisplay('split')).toBe(false)
  })
})

describe('naked POCs', () => {
  const d0 = Date.UTC(2026, 11, 1)
  // Day 1 trades around 100 (POC ~100), day 2 around 110 (POC ~110), day 3
  // (today) dips to 104: day 2's POC is untouched, day 1's too (104 > 100).
  const day1 = Array.from({ length: 24 }, (_, i) => bar(d0 + i * H, 100, 100.1, 99.9, 100, 10))
  const day2 = Array.from({ length: 24 }, (_, i) => bar(d0 + DAY + i * H, 110, 110.1, 109.9, 110, 10))
  const day3 = Array.from({ length: 5 }, (_, i) => bar(d0 + 2 * DAY + i * H, 106, 107, 104, 105, 10))
  it('one POC per complete UTC day, today excluded', () => {
    const p = sessionPocs([...day1, ...day2, ...day3], 20)
    expect(p.map((x) => x.t0)).toEqual([d0, d0 + DAY])
    expect(p[0].price).toBeCloseTo(100, 0)
    expect(p[1].price).toBeCloseTo(110, 0)
    expect(p[1].t1).toBe(d0 + 2 * DAY)
  })
  it('keeps POCs no later bar traded through', () => {
    const all = [...day1, ...day2, ...day3]
    expect(nakedPocs(all, sessionPocs(all, 20)).map((x) => x.t0)).toEqual([d0, d0 + DAY])
  })
  it('a bar reaching the POC retires it', () => {
    const touch = bar(d0 + 2 * DAY + 5 * H, 105, 111, 104, 110, 10)
    const all = [...day1, ...day2, ...day3, touch]
    expect(nakedPocs(all, sessionPocs(all, 20)).map((x) => x.t0)).toEqual([d0])
  })
  it('none on daily bars', () => {
    expect(sessionPocs([bar(0, 1, 2, 0, 1, 1), bar(DAY, 1, 2, 0, 1, 1)])).toEqual([])
  })
  it('pocPrice is the middle of the busiest row', () => {
    const vp = buildVolumeProfile([bar(0, 100, 110, 100, 105, 10)], 10, 0.7)!
    expect(pocPrice(vp)).toBeCloseTo(100.5)
  })
})

describe('volume profile settings', () => {
  it('developing POC starts off and survives a save', () => {
    expect(normalizeVPSettings(null).dpoc).toBe(false)
    expect(normalizeVPSettings({ v: 2, rows: 60, dpoc: true })).toMatchObject({ rows: 60, dpoc: true })
    expect(normalizeVPSettings({ v: 2, dpoc: 'yes' as never }).dpoc).toBe(false)
  })
})
