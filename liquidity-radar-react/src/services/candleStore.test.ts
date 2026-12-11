// services/candleStore: the persistent per-series candle store the chart
// paints from before the network answers. Budget / LRU planning is pure;
// the storage wrappers run against jsdom's localStorage.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CANDLE_STORE_MAX_AGE_MS,
  CANDLE_STORE_MAX_BARS,
  CANDLE_STORE_MAX_SERIES,
  candleStoreClear,
  candleStoreGet,
  candleStoreKey,
  candleStorePut,
  packBars,
  parseEntry,
  parseIndex,
  planWrite,
  touch,
  unpackBars,
} from './candleStore'
import type { StoreIndex } from './candleStore'
import type { CandleFlat } from './market'

const MIN = 60_000
const bars = (n: number, start = 1_700_000_000_000, step = MIN): CandleFlat[] =>
  Array.from({ length: n }, (_, i) => ({
    t: start + i * step,
    o: 100 + i,
    h: 101 + i,
    l: 99 + i,
    c: 100.5 + i,
    v: 10 + i,
    tb: 5 + i,
  }))

describe('candleStore packing', () => {
  it('packs the last MAX_BARS bars as rows and unpacks them back', () => {
    const src = bars(CANDLE_STORE_MAX_BARS + 50)
    const rows = packBars(src)
    expect(rows).toHaveLength(CANDLE_STORE_MAX_BARS)
    expect(rows[0][0]).toBe(src[50].t)
    expect(rows[0]).toHaveLength(7)
    expect(unpackBars(rows)).toEqual(src.slice(50))
  })

  it('drops malformed rows and keeps times strictly ascending', () => {
    const src = [...bars(3), { t: 1_700_000_000_000 + MIN, o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: NaN, o: 1, h: 1, l: 1, c: 1, v: 1 }] as CandleFlat[]
    expect(packBars(src)).toHaveLength(3)
    expect(unpackBars([[1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6], 'x', [2, 2, 3, 4, 'c', 6], [3, 1, 1, 1, 1]])).toEqual([
      { t: 1, o: 2, h: 3, l: 4, c: 5, v: 6 },
    ])
    expect(unpackBars(null)).toEqual([])
  })

  it('a bar without volume or taker-buy unpacks with v 0 and no tb', () => {
    expect(unpackBars([[1, 2, 3, 4, 5, null]])).toEqual([{ t: 1, o: 2, h: 3, l: 4, c: 5, v: 0 }])
  })
})

describe('candleStore parsing', () => {
  const now = 1_800_000_000_000
  it('accepts a fresh v1 entry with at least two bars', () => {
    const e = { v: 1, at: now - 1000, bars: packBars(bars(5)) }
    const got = parseEntry(e, now)
    expect(got?.at).toBe(now - 1000)
    expect(got?.bars).toHaveLength(5)
  })

  it('rejects a missing, malformed, future, too old or one-bar entry', () => {
    expect(parseEntry(null, now)).toBeNull()
    expect(parseEntry({ v: 2, at: now, bars: packBars(bars(5)) }, now)).toBeNull()
    expect(parseEntry({ v: 1, at: 'x', bars: packBars(bars(5)) }, now)).toBeNull()
    expect(parseEntry({ v: 1, at: now + 120_000, bars: packBars(bars(5)) }, now)).toBeNull()
    expect(parseEntry({ v: 1, at: now - CANDLE_STORE_MAX_AGE_MS - 1, bars: packBars(bars(5)) }, now)).toBeNull()
    expect(parseEntry({ v: 1, at: now - CANDLE_STORE_MAX_AGE_MS + 1000, bars: packBars(bars(5)) }, now)).not.toBeNull()
    expect(parseEntry({ v: 1, at: now, bars: packBars(bars(1)) }, now)).toBeNull()
  })

  it('parseIndex keeps only complete numeric rows', () => {
    const idx = parseIndex({ a: { at: 1, used: 2, size: 3, n: 4 }, b: { at: 1 }, c: null, d: 'x' })
    expect(Object.keys(idx)).toEqual(['a'])
    expect(parseIndex(null)).toEqual({})
    expect(parseIndex('nope')).toEqual({})
  })
})

describe('candleStore budget and LRU (planWrite)', () => {
  const limits = { maxSeries: 3, maxChars: 1000 }
  const idx = (): StoreIndex => ({
    a: { at: 10, used: 10, size: 300, n: 5 },
    b: { at: 20, used: 30, size: 300, n: 5 },
    c: { at: 30, used: 20, size: 300, n: 5 },
  })

  it('adds a new series within the limits without evicting', () => {
    const p = planWrite({ a: { at: 1, used: 1, size: 100, n: 2 } }, 'b', 100, 2, 50, limits)
    expect(p?.evict).toEqual([])
    expect(Object.keys(p!.index)).toEqual(['a', 'b'])
    expect(p!.index.b).toEqual({ at: 50, used: 50, size: 100, n: 2 })
  })

  it('evicts the least recently used series when over the series cap', () => {
    const p = planWrite(idx(), 'd', 50, 2, 100, limits)
    expect(p?.evict).toEqual(['a'])
    expect(Object.keys(p!.index).sort()).toEqual(['b', 'c', 'd'])
  })

  it('evicts by last use, not by write time', () => {
    const i = idx()
    i.a.used = 99 // a was read most recently although written first
    const p = planWrite(i, 'd', 50, 2, 100, limits)
    expect(p?.evict).toEqual(['c'])
  })

  it('evicts as many as the byte budget needs, oldest use first', () => {
    const p = planWrite(idx(), 'd', 600, 2, 100, limits)
    // 300×3 + 600 = 1500 > 1000: drop a (used 10) → 1200, then c (used 20) → 900.
    expect(p?.evict).toEqual(['a', 'c'])
    expect(Object.keys(p!.index).sort()).toEqual(['b', 'd'])
  })

  it('rewriting an existing series replaces its size and never evicts itself', () => {
    const p = planWrite(idx(), 'a', 700, 9, 100, limits)
    // a goes from 300 to 700: 700 + 300 + 300 = 1300 > 1000 → drop c (used 20).
    expect(p?.evict).toEqual(['c'])
    expect(p!.index.a).toEqual({ at: 100, used: 100, size: 700, n: 9 })
  })

  it('refuses an entry that alone exceeds the budget', () => {
    expect(planWrite(idx(), 'd', 1001, 2, 100, limits)).toBeNull()
  })

  it('touch moves a series to the front of the LRU and ignores unknown keys', () => {
    const i = idx()
    expect(touch(i, 'a', 500).a.used).toBe(500)
    expect(touch(i, 'zzz', 500)).toBe(i)
  })

  it('default limits hold twelve full series under 1 MB', () => {
    let index: StoreIndex = {}
    const size = JSON.stringify({ v: 1, at: 0, bars: packBars(bars(CANDLE_STORE_MAX_BARS)) }).length
    for (let i = 0; i < 20; i++) {
      const p = planWrite(index, 'S' + i, size, CANDLE_STORE_MAX_BARS, i)
      expect(p).not.toBeNull()
      index = p!.index
    }
    const keys = Object.keys(index)
    expect(keys).toHaveLength(CANDLE_STORE_MAX_SERIES)
    expect(keys).not.toContain('S0')
    expect(keys).toContain('S19')
    const total = keys.reduce((s, k) => s + index[k].size, 0)
    expect(total).toBeLessThan(1_000_000)
  })
})

describe('candleStore storage', () => {
  const now = 1_800_000_000_000
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    candleStoreClear()
  })

  it('round-trips a series and reports when it was saved', () => {
    const key = candleStoreKey('BTCUSDT', '15m')
    expect(candleStorePut(key, bars(400), now - 5000)).toBe(true)
    const got = candleStoreGet(key, now)
    expect(got?.at).toBe(now - 5000)
    expect(got?.bars).toHaveLength(CANDLE_STORE_MAX_BARS)
    expect(got?.bars[got.bars.length - 1]).toEqual(bars(400)[399])
    expect(candleStoreGet(candleStoreKey('ETHUSDT', '15m'), now)).toBeNull()
  })

  it('ignores and drops a copy older than seven days', () => {
    const key = candleStoreKey('BTCUSDT', '1h')
    candleStorePut(key, bars(10), now - CANDLE_STORE_MAX_AGE_MS - 1)
    expect(localStorage.getItem('lr-candles-v1:' + key)).not.toBeNull()
    expect(candleStoreGet(key, now)).toBeNull()
    expect(localStorage.getItem('lr-candles-v1:' + key)).toBeNull()
  })

  it('refuses fewer than two bars', () => {
    expect(candleStorePut('X|1m', bars(1), now)).toBe(false)
    expect(candleStorePut('X|1m', [], now)).toBe(false)
  })

  it('keeps at most MAX_SERIES series, the least recently used going first', () => {
    for (let i = 0; i < CANDLE_STORE_MAX_SERIES + 2; i++) candleStorePut('S' + i + '|1m', bars(5), now + i)
    expect(candleStoreGet('S0|1m', now + 100)).toBeNull()
    expect(candleStoreGet('S1|1m', now + 100)).toBeNull()
    expect(candleStoreGet('S2|1m', now + 100)).not.toBeNull()
    let stored = 0
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)!.startsWith('lr-candles-v1:')) stored++
    expect(stored).toBe(CANDLE_STORE_MAX_SERIES)
  })

  it('a read keeps a series alive in the LRU', () => {
    for (let i = 0; i < CANDLE_STORE_MAX_SERIES; i++) candleStorePut('S' + i + '|1m', bars(5), now + i)
    candleStoreGet('S0|1m', now + 50) // S0 is now the most recently used
    candleStorePut('NEW|1m', bars(5), now + 60)
    expect(candleStoreGet('S0|1m', now + 70)).not.toBeNull()
    expect(candleStoreGet('S1|1m', now + 70)).toBeNull()
  })

  it('survives a corrupt index and a corrupt entry', () => {
    localStorage.setItem('lr-candles-v1', '{not json')
    localStorage.setItem('lr-candles-v1:BAD|1m', '[1,2')
    expect(candleStoreGet('BAD|1m', now)).toBeNull()
    expect(candleStorePut('OK|1m', bars(5), now)).toBe(true)
    expect(candleStoreGet('OK|1m', now)?.bars).toHaveLength(5)
    // The orphan from the broken index was swept.
    expect(localStorage.getItem('lr-candles-v1:BAD|1m')).toBeNull()
  })

  it('clear removes every entry and the index', () => {
    candleStorePut('A|1m', bars(5), now)
    candleStorePut('B|1m', bars(5), now)
    candleStoreClear()
    expect(localStorage.length).toBe(0)
  })
})
