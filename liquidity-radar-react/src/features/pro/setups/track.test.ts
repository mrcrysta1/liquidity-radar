import { beforeEach, describe, expect, it } from 'vitest'
import type { Match } from './rules'
import {
  HOUR_MS,
  REAPPEAR_MS,
  TRACK_CAP,
  TRACK_KEY,
  clearTrack,
  dueResolutions,
  firstOpen,
  logFirstSeen,
  readTrack,
  resolve,
  summarize,
  writeTrack,
} from './track'
import type { TrackEntry } from './track'

const T0 = 1_700_000_000_000

const match = (scan: Match['scan'], symbol: string, price: number, direction: Match['direction'] = 'up'): Match => ({
  scan,
  symbol,
  base: symbol.replace(/USDT$/, ''),
  price,
  strength: 50,
  direction,
  facts: [],
  why: '',
})

const entry = (over: Partial<TrackEntry> = {}): TrackEntry => ({ scan: 'squeeze', symbol: 'BTCUSDT', t: T0, price: 100, dir: 'up', ...over })

describe('logFirstSeen', () => {
  it('logs a new (scan, coin) once with the match price and direction', () => {
    const out = logFirstSeen([], [match('squeeze', 'BTCUSDT', 100), match('rsi', 'BTCUSDT', 100, 'down')], T0)
    expect(out).toEqual([
      { scan: 'squeeze', symbol: 'BTCUSDT', t: T0, price: 100, dir: 'up' },
      { scan: 'rsi', symbol: 'BTCUSDT', t: T0, price: 100, dir: 'down' },
    ])
  })
  it('does not re-log a coin still inside the re-appearance window, but does after it', () => {
    const first = logFirstSeen([], [match('squeeze', 'BTCUSDT', 100)], T0)
    expect(logFirstSeen(first, [match('squeeze', 'BTCUSDT', 105)], T0 + REAPPEAR_MS - 1)).toHaveLength(1)
    const later = logFirstSeen(first, [match('squeeze', 'BTCUSDT', 105)], T0 + REAPPEAR_MS)
    expect(later).toHaveLength(2)
    expect(later[1].price).toBe(105)
  })
  it('skips matches without a usable price and never mutates its input', () => {
    const before: TrackEntry[] = []
    const out = logFirstSeen(before, [match('flip', 'XUSDT', Number.NaN), match('flip', 'YUSDT', 0)], T0)
    expect(out).toEqual([])
    expect(before).toEqual([])
  })
  it('caps at TRACK_CAP, dropping the oldest', () => {
    const many = Array.from({ length: TRACK_CAP }, (_, i) => entry({ symbol: 'C' + i + 'USDT', t: T0 + i }))
    const out = logFirstSeen(many, [match('squeeze', 'NEWUSDT', 1)], T0 + TRACK_CAP)
    expect(out).toHaveLength(TRACK_CAP)
    expect(out[0].symbol).toBe('C1USDT')
    expect(out[out.length - 1].symbol).toBe('NEWUSDT')
  })
})

describe('dueResolutions / resolve', () => {
  it('asks for 4h once 4h old and 24h once a day old, oldest first, capped', () => {
    const es = [entry({ t: T0 }), entry({ symbol: 'ETHUSDT', t: T0 + 20 * HOUR_MS }), entry({ symbol: 'SOLUSDT', t: T0 + 23 * HOUR_MS })]
    const now = T0 + 24 * HOUR_MS
    expect(dueResolutions(es, now)).toEqual([
      { index: 0, horizon: 4 },
      { index: 0, horizon: 24 },
      { index: 1, horizon: 4 },
    ])
    expect(dueResolutions(es, now, 1)).toEqual([{ index: 0, horizon: 4 }])
    expect(dueResolutions(es, T0 + 3 * HOUR_MS)).toEqual([])
  })
  it('skips horizons already resolved', () => {
    const es = [entry({ r4: 1 })]
    expect(dueResolutions(es, T0 + 30 * HOUR_MS)).toEqual([{ index: 0, horizon: 24 }])
    expect(dueResolutions([entry({ r4: 1, r24: 2 })], T0 + 30 * HOUR_MS)).toEqual([])
  })
  it('resolve writes the % return for the horizon without touching the rest', () => {
    const es = [entry({ price: 100 }), entry({ symbol: 'ETHUSDT', price: 10 })]
    const r4 = resolve(es, { index: 0, horizon: 4 }, 103)
    expect(r4[0].r4).toBeCloseTo(3)
    expect(r4[0].r24).toBeUndefined()
    expect(r4[1]).toBe(es[1])
    expect(es[0].r4).toBeUndefined()
    const r24 = resolve(r4, { index: 1, horizon: 24 }, 9)
    expect(r24[1].r24).toBeCloseTo(-10)
  })
  it('resolve ignores a bad price or index', () => {
    const es = [entry()]
    expect(resolve(es, { index: 0, horizon: 4 }, Number.NaN)).toBe(es)
    expect(resolve(es, { index: 0, horizon: 4 }, 0)).toBe(es)
    expect(resolve(es, { index: 3, horizon: 4 }, 5)).toBe(es)
  })
  it('firstOpen reads the open of the first kline', () => {
    expect(firstOpen([[T0, '101.5', '102', '100', '101', '5']])).toBe(101.5)
    expect(firstOpen([])).toBeNaN()
    expect(firstOpen([[T0, 'x']])).toBeNaN()
    expect(firstOpen(null)).toBeNaN()
  })
})

describe('summarize', () => {
  it('one row per scan with hit rate and direction-oriented average', () => {
    const es: TrackEntry[] = [
      entry({ r4: 2, r24: 5 }), // up, right
      entry({ symbol: 'A', r4: -1 }), // up, wrong at 4h, 24h pending
      entry({ symbol: 'B', dir: 'down', r4: -4, r24: 1 }), // down: right at 4h, wrong at 24h
      entry({ scan: 'flip', symbol: 'C', dir: null, r4: 3 }),
      entry({ scan: 'flip', symbol: 'D', dir: null, r4: -1 }),
    ]
    const rows = summarize(es)
    expect(rows.map((r) => r.scan)).toEqual(['squeeze', 'flush', 'oiDiv', 'flip', 'volume', 'rsi'])
    const sq = rows[0]
    expect(sq.label).toBe('Short-squeeze candidates')
    expect(sq.h4.n).toBe(3)
    expect(sq.h4.hitRate).toBeCloseTo(2 / 3)
    // oriented: +2, -1, +4 → 5/3
    expect(sq.h4.avgMove).toBeCloseTo(5 / 3)
    expect(sq.h4.avgAbs).toBeCloseTo(7 / 3)
    expect(sq.h24.n).toBe(2)
    expect(sq.h24.hitRate).toBe(0.5)
    expect(sq.h24.avgMove).toBeCloseTo((5 - 1) / 2)
    expect(sq.pending).toBe(1) // only A still lacks a horizon
    const flip = rows[3]
    expect(flip.h4.n).toBe(2)
    expect(flip.h4.hitRate).toBeNull()
    expect(flip.h4.avgMove).toBeCloseTo(1)
    expect(flip.pending).toBe(2)
    expect(rows[1]).toMatchObject({ h4: { n: 0, hitRate: null, avgMove: null, avgAbs: null }, pending: 0 })
  })
})

describe('storage', () => {
  beforeEach(() => clearTrack())
  it('round-trips, drops junk and survives a broken store', () => {
    expect(readTrack()).toEqual([])
    writeTrack([entry()])
    expect(readTrack()).toEqual([entry()])
    localStorage.setItem(TRACK_KEY, JSON.stringify([entry(), { scan: 'nope', symbol: 'X', t: 1, price: 1 }, null, { scan: 'rsi', symbol: 'Y', t: 1, price: 0 }]))
    expect(readTrack()).toEqual([entry()])
    localStorage.setItem(TRACK_KEY, '{not json')
    expect(readTrack()).toEqual([])
    clearTrack()
    expect(localStorage.getItem(TRACK_KEY)).toBeNull()
  })
})
