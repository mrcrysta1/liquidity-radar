// Periodic / auto-anchored volume profile, session breaks and the anchored
// VP drawing: the pure maths behind volumeProfileOverlay + volumeProfileExtras.
import { describe, expect, it } from 'vitest'
import {
  autoAnchorIndex,
  barMsOf,
  buildVolumeProfile,
  developingLevels,
  normalizeVpDrawing,
  periodProfiles,
  sessionBreakIndices,
  sessionBreaksApply,
  splitPeriods,
  type VolumeProfile,
} from './volumeProfile'
import { normalizeSessionBreaks, normalizeVPSettings } from './overlayToggles'
import { shape, type MapCtx } from './drawings/geometry'
import { hitShape } from './drawings/edit'
import { drawToolDef } from './drawings/catalog'
import type { CandleFlat } from '../../services/market'

const M = 60_000
const H = 60 * M
const DAY = 24 * H
const bar = (t: number, o: number, h: number, l: number, c: number, v: number): CandleFlat => ({ t, o, h, l, c, v })
/** `n` 15-minute bars from `t0`, flat price, volume 1. */
const flat = (t0: number, n: number, step = 15 * M) =>
  Array.from({ length: n }, (_, i) => bar(t0 + i * step, 100, 101, 99, 100, 1))

describe('splitPeriods', () => {
  const d0 = Date.UTC(2026, 11, 22) // a Tuesday
  it('cuts at UTC midnight, oldest first, last period open-ended', () => {
    // 20:00 Dec 22 .. 04:00 Dec 23 on 15m: 32 bars, break at the 16th.
    const cs = flat(d0 + 20 * H, 32)
    expect(splitPeriods(cs, 'day')).toEqual([
      { a: 0, b: 16 },
      { a: 16, b: 32 },
    ])
  })
  it('honours the wall-clock offset (local midnight)', () => {
    const cs = flat(d0 + 20 * H, 32)
    // UTC+2: midnight falls at 22:00 UTC, the 8th bar.
    expect(splitPeriods(cs, 'day', 50, 120)[0]).toEqual({ a: 0, b: 8 })
  })
  it('weeks roll over on Monday, months on the 1st', () => {
    const cs = Array.from({ length: 14 }, (_, i) => bar(d0 + i * DAY, 1, 2, 0, 1, 1))
    // Dec 22 (Tue) .. Jan 4: weeks start Dec 28 and Jan 4.
    expect(splitPeriods(cs, 'week').map((p) => p.a)).toEqual([0, 6, 13])
    expect(splitPeriods(cs, 'month').map((p) => p.a)).toEqual([0, 10])
  })
  it('every N bars on an absolute grid: new bars never move earlier cuts', () => {
    const cs = flat(d0 + 7 * 15 * M, 40)
    const first = splitPeriods(cs, 'bars', 10)
    const more = splitPeriods([...cs, ...flat(d0 + 47 * 15 * M, 5)], 'bars', 10)
    expect(more.slice(0, first.length - 1)).toEqual(first.slice(0, -1))
    // The grid is aligned to the epoch: the first slot is a partial one, the
    // full ones hold exactly N bars.
    expect(first[0].b - first[0].a).toBeLessThanOrEqual(10)
    expect(first[1].b - first[1].a).toBe(10)
    expect(first[2].b - first[2].a).toBe(10)
  })
  it('empty input, single bar', () => {
    expect(splitPeriods([], 'day')).toEqual([])
    expect(splitPeriods(flat(d0, 1), 'day')).toEqual([{ a: 0, b: 1 }])
    expect(barMsOf(flat(d0, 3))).toBe(15 * M)
    expect(barMsOf(flat(d0, 1))).toBe(0)
  })
})

describe('periodProfiles', () => {
  const d0 = Date.UTC(2026, 11, 1)
  it('one profile per period, complete periods served from the cache', () => {
    const cs = [...flat(d0, 96), ...flat(d0 + DAY, 10)]
    const spans = splitPeriods(cs, 'day')
    const cache = new Map<string, VolumeProfile | null>()
    const a = periodProfiles(cs, spans, 24, 0.7, cache)
    expect(a).toHaveLength(2)
    expect(a[0]!.totalVol).toBeCloseTo(96)
    expect(a[1]!.totalVol).toBeCloseTo(10)
    // A new bar in the live period: day 1 is the same object, day 2 rebuilt.
    const cs2 = [...cs, bar(d0 + DAY + 10 * 15 * M, 100, 101, 99, 100, 1)]
    const b = periodProfiles(cs2, splitPeriods(cs2, 'day'), 24, 0.7, cache)
    expect(b[0]).toBe(a[0])
    expect(b[1]).not.toBe(a[1])
    expect(b[1]!.totalVol).toBeCloseTo(11)
    expect(cache.size).toBe(3)
  })
  it('stays bounded', () => {
    const cache = new Map<string, VolumeProfile | null>()
    const cs = flat(d0, 600, DAY)
    periodProfiles(cs, splitPeriods(cs, 'day'), 8, 0.7, cache)
    expect(cache.size).toBeLessThanOrEqual(512)
  })
})

describe('developingLevels', () => {
  it('ends on the final profile levels and never leaves the value area empty', () => {
    const cs = [
      bar(0, 100, 110, 100, 105, 10),
      bar(1, 105, 106, 104, 105, 50),
      bar(2, 105, 120, 105, 118, 5),
      bar(3, 118, 119, 117, 118, 30),
    ]
    const vp = buildVolumeProfile(cs, 20, 0.7)!
    const dev = developingLevels(cs, vp, 0.7)
    expect(dev.poc[3]).toBe(vp.pocIdx)
    expect(dev.vah[3]).toBe(vp.vahIdx)
    expect(dev.val[3]).toBe(vp.valIdx)
    for (let i = 0; i < cs.length; i++) {
      expect(dev.val[i]).toBeLessThanOrEqual(dev.poc[i])
      expect(dev.vah[i]).toBeGreaterThanOrEqual(dev.poc[i])
    }
  })
})

describe('autoAnchorIndex', () => {
  const cs = [
    bar(0, 1, 5, 1, 2, 10),
    bar(1, 2, 9, 2, 3, 70), // highest high, biggest volume
    bar(2, 3, 4, 0.5, 1, 20), // lowest low
    bar(3, 1, 3, 1, 2, 5),
  ]
  it('picks the extreme bar inside the visible range', () => {
    expect(autoAnchorIndex(cs, null, 'high')).toBe(1)
    expect(autoAnchorIndex(cs, null, 'low')).toBe(2)
    expect(autoAnchorIndex(cs, null, 'volume')).toBe(1)
    expect(autoAnchorIndex(cs, { from: 2, to: 3 }, 'high')).toBe(2)
    expect(autoAnchorIndex(cs, { from: 2, to: 3 }, 'volume')).toBe(2)
  })
  it('falls back to every bar when nothing is on screen; -1 without bars', () => {
    expect(autoAnchorIndex(cs, { from: 50, to: 60 }, 'low')).toBe(2)
    expect(autoAnchorIndex([], null, 'high')).toBe(-1)
  })
})

describe('session breaks', () => {
  const d0 = Date.UTC(2026, 11, 22)
  it('UTC midnights on intraday bars; shifted by the clock offset', () => {
    const times = flat(d0 + 22 * H, 16).map((c) => c.t) // 22:00 .. 01:45
    expect(sessionBreakIndices(times, 'day', () => 0)).toEqual([8])
    // UTC-5: local midnight is 05:00 UTC, beyond these bars.
    expect(sessionBreakIndices(times, 'day', () => -300)).toEqual([])
    // UTC+1: local midnight at 23:00 UTC, the 5th bar.
    expect(sessionBreakIndices(times, 'day', () => 60)).toEqual([4])
  })
  it('hidden from 1d up', () => {
    expect(sessionBreaksApply(15 * M)).toBe(true)
    expect(sessionBreaksApply(4 * H)).toBe(true)
    expect(sessionBreaksApply(DAY)).toBe(false)
    expect(sessionBreaksApply(0)).toBe(false)
  })
  it('settings default off, UTC, daily; junk falls back', () => {
    expect(normalizeSessionBreaks(null)).toEqual({ on: false, kind: 'day', zone: 'utc' })
    expect(normalizeSessionBreaks({ on: true, kind: 'week', zone: 'local' })).toEqual({ on: true, kind: 'week', zone: 'local' })
    expect(normalizeSessionBreaks({ on: 'yes' as never, kind: 'hour' as never, zone: 'mars' as never })).toEqual({
      on: false,
      kind: 'day',
      zone: 'utc',
    })
  })
})

describe('volume profile settings: periodic and auto', () => {
  it('defaults and validation', () => {
    const s = normalizeVPSettings(null)
    expect([s.period, s.periodBars, s.devLevels, s.anchorBy]).toEqual(['day', 50, false, 'high'])
    const t = normalizeVPSettings({ v: 2, mode: 'periodic', period: 'bars', periodBars: 1, devLevels: true, anchorBy: 'volume' })
    expect([t.mode, t.period, t.periodBars, t.devLevels, t.anchorBy]).toEqual(['periodic', 'bars', 2, true, 'volume'])
    expect(normalizeVPSettings({ v: 2, mode: 'auto', anchorBy: 'open' as never }).anchorBy).toBe('high')
  })
})

describe('anchored volume profile drawing', () => {
  const t0 = 1_700_000_000
  const bars = Array.from({ length: 20 }, (_, i) => bar((t0 + i * 900) * 1000, 100 + i, 101 + i, 99 + i, 100 + i, 1 + (i === 7 ? 30 : 0)))
  // 10px per bar, 1px per price unit, bars 0..19 at x 0..190.
  const ctx: MapCtx = {
    x: (t) => (t - t0) / 90,
    y: (p) => 300 - p,
    cw: 400,
    ch: 300,
    fmt: (p) => p.toFixed(0),
    closesBetween: () => [],
    barsBetween: () => 0,
    timeLabel: () => '',
    candles: (a, b) => bars.filter((k) => k.t >= a * 1000 && k.t <= b * 1000),
    last: 119,
  }
  it('is a one-click Projection tool', () => {
    const def = drawToolDef('anchoredvp')!
    expect(def.points).toBe(1)
    expect(def.group).toBe('Projection')
  })
  it('profiles from the anchor to the newest bar and labels the three levels', () => {
    const s = shape({ type: 'anchoredvp', color: '#4FC3F7', points: [{ time: t0 + 5 * 900, price: 105 }] }, ctx)!
    expect(s.handles).toHaveLength(1)
    // Rows start at the anchor's x and the levels run to the last bar's x (190).
    expect(s.fills.length).toBeGreaterThan(0)
    expect(Math.min(...s.fills.map((f) => f.pts[0]))).toBe(50)
    const poc = s.segs.find((g) => g.color === '#FF5252')!
    expect([poc.x1, poc.x2]).toEqual([50, 190])
    expect(s.labels.map((l) => l.text.split(' ')[0]).sort()).toEqual(['POC', 'VAH', 'VAL'])
    // Bar 7 (price ~107) carries the volume: the POC sits on it.
    expect(Number(s.labels.find((l) => l.text.startsWith('POC'))!.text.slice(4))).toBeGreaterThanOrEqual(106)
    expect(Number(s.labels.find((l) => l.text.startsWith('POC'))!.text.slice(4))).toBeLessThanOrEqual(109)
    // The anchor line and cross are the grab handle: a click on them (even
    // far from the rows) selects the drawing, so it can be dragged.
    expect(hitShape(s, 50, 20)).toBe(true)
    expect(hitShape(s, 55, 195)).toBe(true)
    expect(hitShape(s, 30, 20)).toBe(false)
  })
  it('honours its settings: no levels, rows growing from the right, split colours', () => {
    const d = {
      type: 'anchoredvp',
      color: '#4FC3F7',
      points: [{ time: t0, price: 100 }],
      vp: { levels: false, side: 'right' as const, split: true, rows: 10, width: 50 },
    }
    const s = shape(d, ctx)!
    expect(s.labels).toHaveLength(0)
    expect(s.fills.every((f) => f.pts[0] <= 190 && f.pts[0] >= 95)).toBe(true)
    expect(s.fills.some((f) => f.color.startsWith('rgba(34,224,138'))).toBe(true)
  })
  it('fixed range keeps its look and shares the settings', () => {
    const s = shape({ type: 'fixedvp', color: '#4FC3F7', points: [{ time: t0, price: 100 }, { time: t0 + 10 * 900, price: 110 }] }, ctx)!
    expect(s.segs.filter((g) => g.soft && g.y1 === 0 && g.y2 === 300)).toHaveLength(2)
    expect(normalizeVpDrawing(undefined)).toEqual({ rows: 24, va: 70, levels: true, split: false, width: 70, side: 'left' })
    expect(normalizeVpDrawing({ rows: 999, va: 5, width: 1, side: 'up' as never })).toEqual({
      rows: 200,
      va: 10,
      levels: true,
      split: false,
      width: 10,
      side: 'left',
    })
  })
})
