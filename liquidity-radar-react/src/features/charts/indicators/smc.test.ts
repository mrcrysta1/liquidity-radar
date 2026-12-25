// smc: session boxes by UTC clock, structure breaks with their order blocks,
// fair value gaps and their mitigation, and the box-to-series slots.
import { describe, expect, it } from 'vitest'
import type { CandleFlat } from '../../../services/market'
import {
  SESSIONS,
  boxSlots,
  eqSeries,
  equalLevels,
  fairValueGaps,
  intraday,
  latestZones,
  premiumDiscount,
  sessionBoxes,
  sessionSeries,
  structure,
} from './smc'
import { defaultParams, indicatorDef } from './registry'

const H = 3_600_000
const T0 = Date.UTC(2025, 0, 6)
/** Bars from [o, h, l, c] rows, `step` apart. */
const bars = (rows: number[][], step = H, t0 = T0): CandleFlat[] =>
  rows.map(([o, h, l, c], i) => ({ t: t0 + i * step, o, h, l, c, v: 1 }))
/** Flat 1h bars whose high/low are `base ± 1` plus `bump` at the given hours. */
const hourly = (n: number, bump: Record<number, number> = {}): CandleFlat[] =>
  Array.from({ length: n }, (_, i) => {
    const b = bump[i] ?? 0
    return { t: T0 + i * H, o: 100, h: 101 + b, l: 99 + b, c: 100, v: 1 }
  })

describe('sessions', () => {
  it('boxes each UTC day separately, from first to last bar inside the hours', () => {
    // 48 hourly bars from midnight: Asia is bars 0-7 and 24-31.
    const c = hourly(48, { 3: 5, 26: -4 })
    const asia = sessionBoxes(c, 0, 8)
    expect(asia).toEqual([
      { start: 0, end: 7, top: 106, bottom: 99 },
      { start: 24, end: 31, top: 101, bottom: 95 },
    ])
    const ny = sessionBoxes(c, 12, 21)
    expect(ny.map((b) => [b.start, b.end])).toEqual([
      [12, 20],
      [36, 44],
    ])
  })

  it('a session in progress spans the bars so far', () => {
    const c = hourly(10)
    expect(sessionBoxes(c, 7, 16)).toEqual([{ start: 7, end: 9, top: 101, bottom: 99 }])
  })

  it('series break between days and are empty on daily bars', () => {
    const c = hourly(30)
    const s = sessionSeries(c, SESSIONS[0])
    expect(s.hi[7]).toBe(101)
    expect(s.hi[8]).toBeNull()
    expect(s.tag[0]).toBe(101)
    expect(s.tag[1]).toBeNull()
    expect(s.tag[24]).toBe(101)
    const daily = bars(Array.from({ length: 10 }, () => [1, 2, 0, 1]), 24 * H)
    expect(intraday(daily)).toBe(false)
    expect(sessionSeries(daily, SESSIONS[0]).hi.every((v) => v == null)).toBe(true)
  })

  it('registry: switching a session off empties its series', () => {
    const def = indicatorDef('sessions')!
    const p = defaultParams(def)
    const c = hourly(30)
    const on = def.compute([], c, p)
    expect(on.asH[0]).toBe(101)
    expect(on.lkH.every((v) => v == null)).toBe(true)
    const off = def.compute([], c, { ...p, as: 0 })
    expect(off.asH.every((v) => v == null)).toBe(true)
  })
})

describe('fair value gaps', () => {
  it('finds bullish and bearish three-candle gaps and their mitigation', () => {
    const c = bars([
      [100, 101, 99, 100.5],
      [101, 106, 100.5, 105.5], // displacement up
      [105.5, 107, 103, 106], // low 103 > high(0) 101 → bullish gap 101..103
      [106, 106.5, 104, 105],
      [105, 105.5, 100, 100.5], // closes below 101: filled
    ])
    const z = fairValueGaps(c)
    expect(z).toHaveLength(1)
    expect(z[0]).toMatchObject({ bullish: true, start: 0, top: 103, bottom: 101, at: 2, mitigated: 4, end: 4 })
    const bear = bars([
      [100, 101, 99, 99.5],
      [99, 99.5, 94, 94.5],
      [94.5, 97, 93, 95], // high 97 < low(0) 99 → bearish gap 97..99
      [95, 96, 94, 95.5],
    ])
    const b = fairValueGaps(bear)
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ bullish: false, top: 99, bottom: 97, mitigated: null, end: 3 })
  })

  it('drops gaps under the minimum size', () => {
    const c = bars([
      [100, 101, 99, 100],
      [100, 102, 100, 101.9],
      [101.9, 103, 101.05, 102], // gap 0.05 = 0.05 %
    ])
    expect(fairValueGaps(c, 0)).toHaveLength(1)
    expect(fairValueGaps(c, 0.1)).toHaveLength(0)
  })
})

describe('structure', () => {
  // A swing high at bar 3 (110), a dip whose last down candle is bar 6, then
  // a close above 110 at bar 9: bullish break, order block = bar 6.
  const rows = [
    [100, 101, 99, 100],
    [100, 104, 99.5, 103],
    [103, 107, 102, 106],
    [106, 110, 105, 108], // swing high (len 2)
    [108, 108.5, 104, 104.5],
    [104.5, 105, 102, 103],
    [103, 103.5, 98, 98.5], // last down candle at the low
    [98.5, 104, 98.2, 103.8],
    [103.8, 108, 103, 107.5],
    [107.5, 113, 107, 112], // closes above 110: BOS
    [112, 114, 111, 113],
  ]
  it('marks the break and the order block under it, from confirmed swings only', () => {
    const c = bars(rows)
    const s = structure(c, 2)
    const up = s.breaks.filter((b) => b.bullish)
    expect(up).toHaveLength(1)
    expect(up[0]).toMatchObject({ i: 9, level: 110, choch: false })
    const ob = s.blocks.find((z) => z.bullish)!
    expect(ob).toMatchObject({ start: 6, at: 9, top: 103.5, bottom: 98, mitigated: null, end: 10 })
  })

  it('a later close through the block mitigates it; a reversal is a CHoCH', () => {
    const more = [
      ...rows,
      [113, 113.5, 108, 109],
      [109, 109.5, 104, 105],
      [105, 105.5, 96, 97], // closes below the OB (98) and the swing low
    ]
    const s = structure(bars(more), 2)
    const ob = s.blocks.find((z) => z.bullish)!
    expect(ob.mitigated).toBe(13)
    expect(ob.end).toBe(13)
    const down = s.breaks.filter((b) => !b.bullish)
    expect(down.length).toBeGreaterThan(0)
    expect(down[0].choch).toBe(true)
  })

  it('needs enough bars', () => {
    expect(structure(bars(rows.slice(0, 4)), 2)).toEqual({ breaks: [], blocks: [] })
  })
})

describe('slots', () => {
  it('keeps the newest zones of a side and one per series slot', () => {
    const z = [
      { start: 0, end: 3, top: 2, bottom: 1, bullish: true, at: 1, mitigated: 3 },
      { start: 2, end: 9, top: 5, bottom: 4, bullish: true, at: 3, mitigated: null },
      { start: 4, end: 9, top: 7, bottom: 6, bullish: false, at: 5, mitigated: null },
      { start: 5, end: 9, top: 9, bottom: 8, bullish: true, at: 6, mitigated: null },
    ]
    expect(latestZones(z, true, 5, false).map((x) => x.top)).toEqual([9, 5])
    expect(latestZones(z, true, 5, true).map((x) => x.top)).toEqual([9, 5, 2])
    expect(latestZones(z, true, 1, true).map((x) => x.top)).toEqual([9])
    const s = boxSlots(10, latestZones(z, true, 5, false), 3)
    expect(s.top[0].slice(4, 7)).toEqual([null, 9, 9])
    expect(s.bot[1][2]).toBe(4)
    expect(s.top[2].every((v) => v == null)).toBe(true)
  })

  it('registry: smc outputs fill every slot series and the labels', () => {
    const def = indicatorDef('smc')!
    const wave = Array.from({ length: 60 }, (_, i) => {
      const m = 100 + (5 + i * 0.3) * Math.sin(i / 4)
      return [m, m + 1.5, m - 1.5, m + (i % 2 ? 0.5 : -0.5)]
    })
    const c = bars(wave)
    const out = def.compute([], c, defaultParams(def))
    for (const o of def.outputs)
      if (o.kind === 'cloud') o.between!.forEach((k) => expect(out[k]).toHaveLength(c.length))
    expect(out.scode).toHaveLength(c.length)
    // A widening sine makes new highs and new lows: breaks both ways.
    expect(out.bosU.some((v) => v != null)).toBe(true)
    expect(out.bosD.some((v) => v != null)).toBe(true)
    // Equal levels on by default, premium / discount off: the zone series stay empty.
    expect(out.eqh).toHaveLength(c.length)
    expect(out.pdT.every((v) => v == null)).toBe(true)
    const on = def.compute([], c, { ...defaultParams(def), pd: 1 })
    expect(on.pdE.some((v) => v != null)).toBe(true)
  })
})

describe('equal highs / lows and premium / discount', () => {
  it('two swing highs within tolerance make a level, swept by a wick that closes back', () => {
    // Swing highs (2 bars either side) at bars 3 and 8, 0.02 % apart; bar 12
    // trades through 105.02 and closes below it.
    const c = hourly(16, { 3: 4, 8: 4.02 })
    c[12] = { ...c[12], h: 106, c: 104 }
    const lv = equalLevels(c, 2, 0.1)
    expect(lv).toEqual([{ a: 3, b: 8, level: 105.02, high: true, swept: 12 }])
    const s = eqSeries(c.length, lv)
    expect(s.hi[2]).toBeNull()
    expect(s.hi.slice(3, 13).every((v) => v === 105.02)).toBe(true)
    expect(s.hi[13]).toBeNull()
    expect(s.sweepHi[12]).toBe(105.02)
    expect(s.lo.every((v) => v == null)).toBe(true)
    // Wider apart than the tolerance: no level.
    expect(equalLevels(hourly(16, { 3: 4, 8: 5 }), 2, 0.1)).toEqual([])
  })

  it('equal lows mirror, and an unswept level runs to the last bar', () => {
    const c = hourly(14, { 3: -4, 8: -4 })
    const lv = equalLevels(c, 2, 0.1)
    expect(lv).toEqual([{ a: 3, b: 8, level: 95, high: false, swept: null }])
    const s = eqSeries(c.length, lv)
    expect(s.lo[13]).toBe(95)
    expect(s.sweepLo.every((v) => v == null)).toBe(true)
  })

  it('premium / discount: the newest confirmed swing high and low, from the bar both exist', () => {
    const c = hourly(12, { 3: 4 })
    c[6] = { ...c[6], l: 95 }
    const pd = premiumDiscount(c, 2)
    // The low at bar 6 confirms at bar 8.
    expect(pd.top[7]).toBeNull()
    expect([pd.top[8], pd.eq[8], pd.bot[8]]).toEqual([105, 100, 95])
    expect([pd.top[11], pd.bot[11]]).toEqual([105, 95])
  })
})
