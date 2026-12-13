import { describe, expect, it } from 'vitest'
import {
  aggregateLiqs,
  insertLiq,
  liqTierLabels,
  liqTierOf,
  liqTierThresholds,
  liqTotals,
  parseForceOrder,
  type LiqEvent,
  type PlacedLiq,
} from './liqMath'

// A real-shaped Binance USDⓈ-M forceOrder frame (fields as documented).
const frame = {
  e: 'forceOrder',
  E: 1765600000123,
  o: {
    s: 'BTCUSDT',
    S: 'SELL',
    o: 'LIMIT',
    f: 'IOC',
    q: '0.014',
    p: '89000.10',
    ap: '89120.50',
    X: 'FILLED',
    l: '0.014',
    z: '0.014',
    T: 1765600000100,
  },
}

describe('parseForceOrder', () => {
  it('reads a SELL forced order as a liquidated long at the average fill price', () => {
    const e = parseForceOrder(frame)!
    expect(e.sym).toBe('BTCUSDT')
    expect(e.side).toBe('long')
    expect(e.price).toBe(89120.5)
    expect(e.qty).toBe(0.014)
    expect(e.usd).toBeCloseTo(1247.687, 3)
    expect(e.t).toBe(1765600000100)
  })
  it('reads a BUY as a liquidated short, the bare `o` object and a combined-stream frame', () => {
    const o = { ...frame.o, S: 'BUY' }
    expect(parseForceOrder(o)!.side).toBe('short')
    expect(parseForceOrder({ stream: '!forceOrder@arr', data: frame })!.sym).toBe('BTCUSDT')
  })
  it('falls back to order price / quantity when nothing filled yet, and rejects junk', () => {
    const e = parseForceOrder({ o: { ...frame.o, ap: '0', z: '0' } })!
    expect(e.price).toBe(89000.1)
    expect(e.qty).toBe(0.014)
    expect(parseForceOrder(null)).toBeNull()
    expect(parseForceOrder({ o: { ...frame.o, S: 'HOLD' } })).toBeNull()
    expect(parseForceOrder({ o: { ...frame.o, p: 'x', ap: 'x' } })).toBeNull()
  })
})

const ev = (t: number, side: 'long' | 'short' = 'long', usd = 1000): LiqEvent => ({
  sym: 'ETHUSDT',
  side,
  price: 100,
  qty: usd / 100,
  usd,
  t,
})

describe('insertLiq', () => {
  it('keeps time order, drops replayed duplicates and stale or excess events', () => {
    const list: LiqEvent[] = []
    const now = 10_000_000
    expect(insertLiq(list, ev(now - 10), now)).toBe(true)
    expect(insertLiq(list, ev(now - 30), now)).toBe(true)
    expect(insertLiq(list, ev(now - 20), now)).toBe(true)
    expect(list.map((e) => e.t)).toEqual([now - 30, now - 20, now - 10])
    expect(insertLiq(list, ev(now - 20), now)).toBe(false) // replay
    expect(insertLiq(list, ev(now - 20, 'short'), now)).toBe(true) // other side, same time
    expect(insertLiq(list, ev(now - 2000), now, 1000)).toBe(false) // too old
    insertLiq(list, ev(now), now, 1000, 2)
    expect(list.length).toBe(2)
    expect(list[list.length - 1].t).toBe(now)
  })
  it('totals longs and shorts from a time', () => {
    const list = [ev(1, 'long', 500), ev(2, 'short', 300), ev(3, 'long', 200)]
    expect(liqTotals(list)).toEqual({ long: 700, short: 300, n: 3 })
    expect(liqTotals(list, 2)).toEqual({ long: 200, short: 300, n: 2 })
  })
})

describe('tiers', () => {
  it('scale with the coin: BTC $10K/$100K/$1M, ETH half, others a fifth', () => {
    expect(liqTierThresholds('BTCUSDT')).toEqual([0, 10_000, 100_000, 1_000_000])
    expect(liqTierThresholds('ETHUSDT')).toEqual([0, 5_000, 50_000, 500_000])
    expect(liqTierThresholds('PEPEUSDT')).toEqual([0, 2_000, 20_000, 200_000])
    const th = liqTierThresholds('BTCUSDT')
    expect(liqTierOf(500, th)).toBe(0)
    expect(liqTierOf(10_000, th)).toBe(1)
    expect(liqTierOf(250_000, th)).toBe(2)
    expect(liqTierOf(3_000_000, th)).toBe(3)
    expect(liqTierLabels(th)).toEqual(['<$10K', '$10K+', '$100K+', '$1M+'])
  })
})

const placed = (bar: number, y: number, usd: number, side: 'long' | 'short' = 'long'): PlacedLiq => ({
  bar,
  x: bar * 10,
  y,
  side,
  usd,
  qty: usd / 100,
  price: 100 + y,
  t: bar * 60_000 + y,
})

describe('aggregateLiqs', () => {
  const opts = { maxPerBarSide: 3, px: 5, barPx: 10, minBarPx: 3 }
  it('merges nearby same-side markers with exact totals and keeps sides apart', () => {
    const out = aggregateLiqs([placed(1, 10, 100), placed(1, 12, 300), placed(1, 50, 50), placed(1, 11, 70, 'short')], opts)
    expect(out.length).toBe(3)
    const big = out[0]
    expect(big.usd).toBe(400)
    expect(big.n).toBe(2)
    expect(big.y).toBeCloseTo((10 * 100 + 12 * 300) / 400)
    expect(big.pLo).toBe(110)
    expect(big.pHi).toBe(112)
    expect(out.reduce((t, m) => t + m.usd, 0)).toBe(520)
  })
  it('folds a crowded bar side, or every bar when bars are too narrow, into one marker', () => {
    const crowd = [0, 20, 40, 60].map((y) => placed(2, y, 10))
    expect(aggregateLiqs(crowd, opts)).toHaveLength(1)
    const two = [placed(3, 0, 10), placed(3, 40, 10)]
    expect(aggregateLiqs(two, opts)).toHaveLength(2)
    expect(aggregateLiqs(two, { ...opts, barPx: 2 })).toHaveLength(1)
  })
})
