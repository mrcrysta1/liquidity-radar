import { describe, expect, it } from 'vitest'
import {
  cvdCandles,
  cvdSeries,
  detectAbsorption,
  detectDivergences,
  isCvdReset,
  klineDelta,
  latestDivergence,
  pivots,
  prefixSum,
  sessionStart,
} from './cvd'
import { normalizeDeltaSettings, DELTA_DEFAULTS, settingsForView, viewOf } from './deltaSettings'

const H = 3600_000
const DAY = 24 * H

describe('klineDelta', () => {
  it('is 2 x taker buy - volume', () => {
    expect(klineDelta({ t: 0, o: 1, h: 1, l: 1, c: 1, v: 10, tb: 7 })).toBe(4)
    expect(klineDelta({ t: 0, o: 1, h: 1, l: 1, c: 1, v: 10, tb: 2 })).toBe(-6)
  })
  it('is null without taker volume', () => {
    expect(klineDelta({ t: 0, o: 1, h: 1, l: 1, c: 1, v: 10 })).toBeNull()
    expect(klineDelta({ t: 0, o: 1, h: 1, l: 1, c: 1, v: 10, tb: NaN })).toBeNull()
  })
})

describe('sessionStart', () => {
  const t = Date.UTC(2026, 11, 10, 15, 30) // Thursday
  it('anchors intraday bars to the UTC day', () => {
    expect(sessionStart(t, 15 * 60_000)).toBe(Date.UTC(2026, 11, 10))
  })
  it('anchors daily bars to the Monday of the UTC week', () => {
    expect(sessionStart(t, DAY)).toBe(Date.UTC(2026, 11, 7))
    expect(new Date(sessionStart(t, DAY)).getUTCDay()).toBe(1)
  })
  it('anchors weekly bars to the UTC month', () => {
    expect(sessionStart(t, 7 * DAY)).toBe(Date.UTC(2026, 11, 1))
  })
})

describe('cvdSeries', () => {
  const day = Date.UTC(2026, 11, 10)
  // 22:00, 23:00 on day 1, then 00:00, 01:00 on day 2.
  const times = [day - 2 * H, day - H, day, day + H]
  const deltas = [5, -2, 3, 4]
  it('loaded: plain running sum', () => {
    expect(prefixSum(deltas)).toEqual([5, 3, 6, 10])
    expect(cvdSeries(times, deltas, 'loaded')).toEqual([5, 3, 6, 10])
  })
  it('session: restarts at the UTC day', () => {
    expect(cvdSeries(times, deltas, 'session', { barMs: H })).toEqual([5, 3, 3, 7])
  })
  it('visible: zero just before the first visible bar, same shape', () => {
    expect(cvdSeries(times, deltas, 'visible', { visibleFrom: day - H })).toEqual([0, -2, 1, 5])
    // No range yet: falls back to the running sum.
    expect(cvdSeries(times, deltas, 'visible')).toEqual([5, 3, 6, 10])
  })
  it('keeps every bar-to-bar step equal to the delta in every mode', () => {
    for (const mode of ['loaded', 'session', 'visible'] as const) {
      const v = cvdSeries(times, deltas, mode, { barMs: H, visibleFrom: day })
      expect(v[1] - v[0]).toBe(deltas[1])
      expect(v[3] - v[2]).toBe(deltas[3])
    }
  })
  it('guards reset names', () => {
    expect([isCvdReset('session'), isCvdReset('never')]).toEqual([true, false])
  })
})

describe('cvdCandles', () => {
  it('open = previous CVD, close = CVD, body-only without intrabar data', () => {
    expect(cvdCandles([5, 3], [5, -2])).toEqual([
      { open: 0, high: 5, low: 0, close: 5 },
      { open: 5, high: 5, low: 3, close: 3 },
    ])
  })
  it('draws a wick from the tape-seen running delta range', () => {
    const [c] = cvdCandles([3], [3], [{ lo: -2, hi: 6 }])
    expect(c).toEqual({ open: 0, high: 6, low: -2, close: 3 })
  })
})

describe('divergence', () => {
  it('finds swing highs and lows', () => {
    const v = [1, 2, 3, 9, 3, 2, 1, 2, 3, 2, 1]
    expect(pivots(v, 'high', 2, 2)).toEqual([3, 8])
    expect(pivots(v, 'low', 2, 2)).toEqual([6])
  })
  const mk = (h: number[], l: number[]) => h.map((x, i) => ({ h: x, l: l[i] }))
  it('bearish: higher price high with a lower CVD high', () => {
    const h = [1, 2, 5, 2, 1, 1, 2, 6, 2, 1]
    const l = h.map((x) => x - 0.5)
    const cvd = [0, 1, 10, 8, 6, 6, 7, 8, 7, 6]
    const d = detectDivergences(mk(h, l), cvd, { left: 2, right: 2, minGap: 2 })
    expect(d).toEqual([{ kind: 'bearish', from: 2, to: 7 }])
  })
  it('bullish: lower price low with a higher CVD low', () => {
    const l = [9, 8, 5, 8, 9, 9, 8, 4, 8, 9]
    const h = l.map((x) => x + 0.5)
    const cvd = [0, -1, -10, -8, -6, -6, -7, -8, -7, -6]
    const d = detectDivergences(mk(h, l), cvd, { left: 2, right: 2, minGap: 2 })
    expect(d).toEqual([{ kind: 'bullish', from: 2, to: 7 }])
  })
  it('no divergence when CVD confirms the new high', () => {
    const h = [1, 2, 5, 2, 1, 1, 2, 6, 2, 1]
    const cvd = [0, 1, 10, 8, 6, 6, 9, 12, 11, 10]
    expect(detectDivergences(mk(h, h), cvd, { left: 2, right: 2, minGap: 2 }).filter((x) => x.kind === 'bearish')).toEqual([])
  })
  it('ignores swings too far apart', () => {
    const h = [1, 2, 5, 2, 1, 1, 2, 6, 2, 1]
    const cvd = [0, 1, 10, 8, 6, 6, 7, 8, 7, 6]
    expect(detectDivergences(mk(h, h), cvd, { left: 2, right: 2, minGap: 2, maxGap: 3 })).toEqual([])
  })
  it('latest divergence only while recent', () => {
    const d = [{ kind: 'bearish' as const, from: 2, to: 7 }]
    expect(latestDivergence(d, 10, 2, 5)).toEqual(d[0])
    expect(latestDivergence(d, 40, 2, 5)).toBeNull()
    expect(latestDivergence([], 10)).toBeNull()
  })
})

describe('detectAbsorption', () => {
  const flat = Array.from({ length: 60 }, () => ({ o: 100, h: 101, l: 99, c: 100.5 }))
  const deltas = flat.map(() => 10)
  it('flags heavy selling that does not move price as bullish absorption', () => {
    const bars = flat.slice()
    const d = deltas.slice()
    bars[55] = { o: 100, h: 100.6, l: 99.6, c: 100.2 }
    d[55] = -80
    expect(detectAbsorption(bars, d, { lookback: 50 })).toEqual([{ i: 55, kind: 'bullish' }])
  })
  it('a big delta with a big move is not absorption', () => {
    const bars = flat.slice()
    const d = deltas.slice()
    bars[55] = { o: 100, h: 104, l: 100, c: 104 }
    d[55] = 80
    expect(detectAbsorption(bars, d, { lookback: 50 })).toEqual([])
  })
  it('needs a full lookback first', () => {
    const d = deltas.slice()
    d[10] = 500
    expect(detectAbsorption(flat, d, { lookback: 50 })).toEqual([])
  })
})

describe('delta settings', () => {
  it('defaults: CVD line, session reset, markers on', () => {
    expect(normalizeDeltaSettings(null)).toEqual(DELTA_DEFAULTS)
    expect(DELTA_DEFAULTS).toEqual({
      mode: 'cvd',
      style: 'line',
      reset: 'session',
      markers: true,
      markets: 'chart',
      pairShow: 'both',
    })
  })
  it('drops junk values field by field', () => {
    expect(normalizeDeltaSettings({ mode: 'delta', style: 'x' as never, reset: 'visible', markers: false })).toEqual({
      mode: 'delta',
      style: 'line',
      reset: 'visible',
      markers: false,
      markets: 'chart',
      pairShow: 'both',
    })
  })
  it('spot + perp: kept for CVD, dropped for per-bar delta, junk "Markets" falls back to both', () => {
    expect(normalizeDeltaSettings({ markets: 'spotPerp', pairShow: 'perp' })).toMatchObject({
      markets: 'spotPerp',
      pairShow: 'perp',
    })
    expect(normalizeDeltaSettings({ mode: 'delta', markets: 'spotPerp' }).markets).toBe('chart')
    expect(normalizeDeltaSettings({ markets: 'spotPerp', pairShow: 'x' as never }).pairShow).toBe('both')
  })
  it('the Show choice round-trips through settings', () => {
    for (const v of ['cvd', 'candles', 'delta', 'spotPerp'] as const)
      expect(viewOf(normalizeDeltaSettings({ ...DELTA_DEFAULTS, ...settingsForView(v) }))).toBe(v)
    // Leaving spot + perp for a one-market view goes back to the charted market.
    expect(normalizeDeltaSettings({ markets: 'spotPerp', ...settingsForView('cvd') }).markets).toBe('chart')
  })
})
