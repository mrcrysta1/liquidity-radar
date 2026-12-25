// The strategies' side of a sweep: the merge into one market's hits (with the
// derivatives inputs passed in, never fetched here), and the grading of
// strategy calls — one open call per market and strategy, decided on the
// hourly candles that follow, recorded under the strategy's id.
import { describe, expect, it } from 'vitest'
import { gradeCalls, needsDeriv, recordsOf, scanStrategies } from './scan.ts'
import type { StratCalls, SweptMarket } from './scan.ts'
import { CALL_TTL, HOUR } from '../outcomes.ts'
import type { StrategyHit } from './index.ts'
import { H, bars, chop, path, wave } from './testCandles.ts'

const quiet = bars(wave(120))
const breakout = bars([...chop(60, 0.5), 104, 105], { vol: (i) => (i >= 60 ? 250 : 100) })

describe('scanStrategies', () => {
  it('merges the hits and names the best one, without derivatives for a non-crypto market', async () => {
    const r = await scanStrategies('XAUUSD', { '1h': breakout, '4h': quiet, '1d': quiet }, false)
    expect(r.hits.map((h) => h.id)).toContain('donchian')
    expect(r.best?.id).toBe(r.hits[0].id)
    expect(r.hits.find((h) => h.id === 'oi_funding')).toBeUndefined()
  })
  it('uses the derivatives inputs it is handed (a promise is fine)', async () => {
    const c = bars(path(100, [30, 0], [12, 0.3]))
    const end = c[c.length - 1].t
    const oi = Array.from({ length: 48 }, (_, i) => ({ t: end - (47 - i) * H, v: 1000 - i * 4 }))
    const r = await scanStrategies('BTCUSDT', { '1h': c }, true, Promise.resolve({ oi, funding: 0.01 }))
    const hit = r.hits.find((h) => h.id === 'oi_funding')
    expect(hit?.dir).toBe('short')
    expect(hit?.tf).toBe('1h')
  })
  it('needsDeriv follows the enabled set', () => {
    expect(needsDeriv(() => true)).toBe(true)
    expect(needsDeriv((id) => id !== 'oi_funding' && id !== 'liq_sweep')).toBe(false)
  })
})

const hit = (id: string, dir: 'long' | 'short', entry = 100): StrategyHit => ({
  id,
  name: id,
  tf: '4h',
  dir,
  score: 70,
  reasons: ['because'],
  plan: dir === 'long' ? { entry, stop: entry - 2, target: entry + 4, rr: 2 } : { entry, stop: entry + 2, target: entry - 4, rr: 2 },
})
const T0 = 1_700_000_000_000
const hourly = (t: number, l: number, h: number) => ({ t, h, l })

describe('gradeCalls', () => {
  it('opens one call per market and strategy, each with that strategy\'s own plan', () => {
    const swept: SweptMarket[] = [
      { sym: 'BTCUSDT', hits: [hit('donchian', 'long'), hit('rsi_div', 'short'), { ...hit('vwap', 'long'), plan: null }] },
      { sym: 'ETHUSDT', hits: [hit('donchian', 'short', 50)] },
    ]
    const s = gradeCalls({ open: [], done: [] }, swept, T0)
    expect(s.open.map((c) => c.sym + '/' + c.strategy).sort()).toEqual(['BTCUSDT/donchian', 'BTCUSDT/rsi_div', 'ETHUSDT/donchian'])
    const d = s.open.find((c) => c.sym === 'BTCUSDT' && c.strategy === 'donchian')!
    expect([d.dir, d.entry, d.stop, d.t1, d.tier]).toEqual(['BUY', 100, 98, 104, '4h'])
    expect(d.terms).toEqual({ donchian: 70 })
    // The same hits on the next sweep do not re-open while the calls are live.
    const again = gradeCalls(s, swept, T0 + 2 * 60_000)
    expect(again.open).toHaveLength(3)
  })
  it('decides calls on later hourly candles and keeps the record per strategy', () => {
    let s = gradeCalls({ open: [], done: [] }, [{ sym: 'BTCUSDT', hits: [hit('donchian', 'long'), hit('rsi_div', 'short')] }], T0)
    // One candle after the call: up through the long's target, which is also past the short's stop.
    const candles = [hourly(T0 + HOUR, 99, 105)]
    s = gradeCalls(s, [{ sym: 'BTCUSDT', hits: [], hourly: candles }], T0 + 3 * HOUR)
    expect(s.open).toHaveLength(0)
    const rec = recordsOf(s)
    expect(rec.donchian).toMatchObject({ wins: 1, losses: 0, n: 1, open: 0 })
    expect(rec.rsi_div).toMatchObject({ wins: 0, losses: 1, n: 1, open: 0 })
  })
  it('a strategy\'s cool-down is its own: one strategy closing does not block another from opening', () => {
    let s = gradeCalls({ open: [], done: [] }, [{ sym: 'BTCUSDT', hits: [hit('donchian', 'long')] }], T0)
    s = gradeCalls(s, [{ sym: 'BTCUSDT', hits: [hit('donchian', 'long'), hit('macd_hist', 'long')], hourly: [hourly(T0 + HOUR, 99, 105)] }], T0 + 3 * HOUR)
    expect(s.done.map((c) => c.strategy)).toEqual(['donchian'])
    // donchian just closed (cool-down), macd_hist is free to open.
    expect(s.open.map((c) => c.strategy)).toEqual(['macd_hist'])
  })
  it('expires a call that outlives its time limit even with no candles for the market', () => {
    let s = gradeCalls({ open: [], done: [] }, [{ sym: 'SOLUSDT', hits: [hit('ichimoku', 'long')] }], T0)
    s = gradeCalls(s, [], T0 + CALL_TTL + 1)
    expect(s.open).toHaveLength(0)
    expect(s.done[0]).toMatchObject({ strategy: 'ichimoku', result: 'expired' })
    expect(recordsOf(s).ichimoku).toMatchObject({ expired: 1, n: 0, open: 0 })
  })
  it('caps the decided record', () => {
    const done = Array.from({ length: 1600 }, (_, i) => ({ ...hit('donchian', 'long'), id: String(i), sym: 'X', strategy: 'donchian', dir: 'BUY' as const, entry: 100, stop: 98, t1: 104, openedAt: 0, expiresAt: 1, checkedUntil: 0, terms: {}, result: 'win' as const, closedAt: 1 }))
    const s = gradeCalls({ open: [], done } as StratCalls, [], T0)
    expect(s.done).toHaveLength(1500)
  })
})
