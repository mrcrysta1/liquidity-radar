import { describe, expect, it } from 'vitest'
import { bubbleRadius, clusterOrders, groupAggTrades, type WhaleOrder } from './whaleMath'
import { WHALE_DEFAULTS, normalizeWhaleSettings } from './whaleSettings'

const o = (a0: number, t: number, side: 'buy' | 'sell', usd: number, p = 100): WhaleOrder => ({
  a0,
  a1: a0,
  t,
  p,
  usd,
  q: usd / p,
  side,
  n: 1,
})

describe('clusterOrders', () => {
  it('merges same-side orders within the window with exact totals', () => {
    const list = [o(1, 1000, 'buy', 300_000, 100), o(2, 1040, 'buy', 200_000, 101), o(3, 1090, 'buy', 100_000, 102)]
    const [c, ...rest] = clusterOrders(list, 100)
    expect(rest).toEqual([])
    expect(c.k).toBe(3)
    expect(c.usd).toBe(600_000)
    expect(c.q).toBeCloseTo(3000 + 200_000 / 101 + 100_000 / 102)
    expect(c.p).toBeCloseTo(c.usd / c.q)
    expect([c.t, c.a0, c.a1, c.n]).toEqual([1000, 1, 3, 3])
  })
  it('measures the window from the first order of the run', () => {
    const list = [o(1, 0, 'buy', 1), o(2, 80, 'buy', 1), o(3, 160, 'buy', 1)]
    expect(clusterOrders(list, 100).map((c) => c.k)).toEqual([2, 1])
  })
  it('never merges buys with sells, even interleaved', () => {
    const list = [o(1, 0, 'buy', 5), o(2, 10, 'sell', 7), o(3, 20, 'buy', 5), o(4, 30, 'sell', 7)]
    const out = clusterOrders(list, 100)
    expect(out.map((c) => [c.side, c.k, c.usd])).toEqual([
      ['buy', 2, 10],
      ['sell', 2, 14],
    ])
  })
  it('window 0 keeps every order, and sums are conserved either way', () => {
    const list = [o(1, 0, 'buy', 5), o(2, 10, 'buy', 6), o(3, 500, 'sell', 7)]
    expect(clusterOrders(list, 0).map((c) => c.k)).toEqual([1, 1, 1])
    const total = (x: Array<{ usd: number }>) => x.reduce((a, b) => a + b.usd, 0)
    expect(total(clusterOrders(list, 100))).toBe(total(list))
  })
  it('works on orders rebuilt from aggTrades without mutating them', () => {
    const orders = groupAggTrades([
      { a: 1, p: '100', q: '1', T: 5, m: false },
      { a: 2, p: '101', q: '1', T: 5, m: false },
      { a: 3, p: '102', q: '2', T: 50, m: false },
    ])
    expect(orders.map((x) => x.n)).toEqual([2, 1])
    const [c] = clusterOrders(orders, 100)
    expect([c.k, c.n, c.usd]).toEqual([2, 3, 405])
    expect(orders[0].usd).toBe(201)
  })
})

describe('bubbleRadius scale', () => {
  it('scales every bubble alike and keeps area proportional to notional', () => {
    const a = bubbleRadius(400_000, 100_000, 1)
    const b = bubbleRadius(400_000, 100_000, 2)
    expect(b).toBeCloseTo(2 * a)
    expect(bubbleRadius(100_000, 100_000, 1.5)).toBeCloseTo(3.5 * 1.5)
    expect(bubbleRadius(400_000, 100_000)).toBe(a)
  })
})

describe('whale settings', () => {
  it('defaults to a 100 ms cluster window and size 1', () => {
    expect(normalizeWhaleSettings(undefined)).toEqual(WHALE_DEFAULTS)
    expect(WHALE_DEFAULTS).toEqual({ clusterMs: 100, size: 1 })
  })
  it('clamps size and rejects windows outside the steps', () => {
    expect(normalizeWhaleSettings({ clusterMs: 77, size: 9 })).toEqual({ clusterMs: 100, size: 2 })
    expect(normalizeWhaleSettings({ clusterMs: 0, size: 0.1 })).toEqual({ clusterMs: 0, size: 0.5 })
  })
})
