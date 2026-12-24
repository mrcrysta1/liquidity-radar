// features/pro/whales/tapeMath: Hyperliquid `trades` frames (shape copied from
// the live socket, 2026-12), tape upkeep, rolling flow and settings.
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_COINS,
  DEFAULT_THRESHOLD,
  MAX_COINS,
  addCoin,
  filterTape,
  flowByCoin,
  knownSides,
  normCoin,
  parseTradesFrame,
  pushTrades,
  readTapeSettings,
  removeCoin,
} from './tapeMath'
import type { WhaleTrade } from './tapeMath'

const BUYER = '0x09c99869e87a7499231524147bc2ce18a27e5bc7'
const SELLER = '0x25773676902085225ae5751075e4161369334897'

const frame = (data: unknown[]) => ({ channel: 'trades', data })
const raw = (over: Record<string, unknown> = {}) => ({
  coin: 'BTC',
  side: 'B',
  px: '47950.0',
  sz: '6.5',
  time: 1798100148353,
  hash: '0xf346bd1e',
  tid: 779528900121296,
  users: [BUYER.toUpperCase().replace('0X', '0x'), SELLER],
  ...over,
})

const T = (over: Partial<WhaleTrade>): WhaleTrade => ({
  id: 'x',
  coin: 'BTC',
  side: 'buy',
  px: 50_000,
  size: 10,
  notional: 500_000,
  time: 1_000_000,
  buyer: null,
  seller: null,
  ...over,
})

describe('parseTradesFrame', () => {
  it('reads a trades frame, computes notional, lower-cases users, keeps ≥ min', () => {
    const out = parseTradesFrame(frame([raw(), raw({ sz: '0.001', tid: 2 }), raw({ side: 'A', sz: '3', tid: 3 })]), 100_000)
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ id: '779528900121296', coin: 'BTC', side: 'buy', px: 47950, size: 6.5, buyer: BUYER, seller: SELLER })
    expect(out[0].notional).toBeCloseTo(47950 * 6.5)
    expect(out[1]).toMatchObject({ id: '3', side: 'sell' })
  })
  it('ignores other channels and bad input', () => {
    expect(parseTradesFrame({ channel: 'pong' })).toEqual([])
    expect(parseTradesFrame({ channel: 'subscriptionResponse', data: {} })).toEqual([])
    expect(parseTradesFrame(frame([null, { coin: 7 }, raw({ px: 'nope' })]))).toEqual([])
    expect(parseTradesFrame('x')).toEqual([])
  })
  it('falls back to hash+time+size as id and null users when missing', () => {
    const [t] = parseTradesFrame(frame([raw({ tid: undefined, users: undefined })]))
    expect(t.id).toBe('0xf346bd1e:1798100148353:6.5')
    expect(t.buyer).toBeNull()
    expect(t.seller).toBeNull()
  })
})

describe('pushTrades', () => {
  it('prepends newest first, drops duplicate ids and caps the length', () => {
    const tape = pushTrades([T({ id: 'a', time: 5 })], [T({ id: 'b', time: 7 }), T({ id: 'c', time: 9 }), T({ id: 'a', time: 5 })])
    expect(tape.map((t) => t.id)).toEqual(['c', 'b', 'a'])
    expect(pushTrades(tape, [T({ id: 'd', time: 1 })], 2).map((t) => t.id)).toEqual(['d', 'c'])
    expect(pushTrades(tape, [])).toBe(tape)
    expect(pushTrades(tape, [T({ id: 'a' })])).toBe(tape)
  })
})

describe('filterTape / knownSides', () => {
  it('filters by threshold and coin list', () => {
    const tape = [T({ id: '1', notional: 300_000 }), T({ id: '2', notional: 120_000 }), T({ id: '3', coin: 'ETH', notional: 2e6 })]
    expect(filterTape(tape, 250_000, ['BTC']).map((t) => t.id)).toEqual(['1'])
    expect(filterTape(tape, 100_000, ['BTC', 'ETH']).map((t) => t.id)).toEqual(['1', '2', '3'])
  })
  it('flags buyer / seller that are in the known set', () => {
    const known = new Set([BUYER])
    expect(knownSides(T({ buyer: BUYER, seller: SELLER }), known)).toEqual({ buyer: true, seller: false })
    expect(knownSides(T({ buyer: null, seller: BUYER }), known)).toEqual({ buyer: false, seller: true })
  })
})

describe('flowByCoin', () => {
  it('sums buy vs sell notional per coin inside the window, keeping coin order', () => {
    const now = 10_000_000
    const tape = [
      T({ id: '1', coin: 'BTC', side: 'buy', notional: 300_000, time: now - 1000 }),
      T({ id: '2', coin: 'BTC', side: 'sell', notional: 100_000, time: now - 2000 }),
      T({ id: '3', coin: 'BTC', side: 'sell', notional: 900_000, time: now - 2 * 3_600_000 }), // outside 1h
      T({ id: '4', coin: 'ETH', side: 'sell', notional: 250_000, time: now }),
      T({ id: '5', coin: 'DOGE', side: 'buy', notional: 250_000, time: now }), // not in list
    ]
    const f = flowByCoin(tape, ['SOL', 'BTC', 'ETH'], 100_000, now)
    expect(f.map((c) => c.coin)).toEqual(['SOL', 'BTC', 'ETH'])
    expect(f[0]).toEqual({ coin: 'SOL', buy: 0, sell: 0, net: 0, trades: 0 })
    expect(f[1]).toEqual({ coin: 'BTC', buy: 300_000, sell: 100_000, net: 200_000, trades: 2 })
    expect(f[2].sell).toBe(250_000)
    // Threshold applies here too.
    expect(flowByCoin(tape, ['BTC'], 250_000, now)[0].trades).toBe(1)
  })
})

describe('coin settings', () => {
  it('normCoin upper-cases and strips quote / perp suffixes', () => {
    expect(normCoin(' btc ')).toBe('BTC')
    expect(normCoin('ethusdt')).toBe('ETH')
    expect(normCoin('SOL-PERP')).toBe('SOL')
    expect(normCoin('kPEPE')).toBe('KPEPE')
    expect(normCoin('')).toBeNull()
    expect(normCoin('not a coin!')).toBeNull()
  })
  it('addCoin / removeCoin respect duplicates and the cap', () => {
    const c = addCoin(DEFAULT_COINS, 'doge')
    expect(c).toEqual(['BTC', 'ETH', 'SOL', 'DOGE'])
    expect(addCoin(c, 'btc')).toBe(c)
    expect(addCoin(c, '??')).toBe(c)
    let full = c
    for (const x of ['A', 'B', 'C', 'D', 'E', 'F']) full = addCoin(full, x)
    expect(full).toHaveLength(MAX_COINS)
    expect(removeCoin(c, 'ETH')).toEqual(['BTC', 'SOL', 'DOGE'])
  })
  it('readTapeSettings validates persisted data and falls back to defaults', () => {
    expect(readTapeSettings(null)).toEqual({ coins: DEFAULT_COINS, threshold: DEFAULT_THRESHOLD })
    expect(readTapeSettings({ coins: ['btc', 'btc', 5, 'xrp'], threshold: 1_000_000 })).toEqual({ coins: ['BTC', 'XRP'], threshold: 1_000_000 })
    expect(readTapeSettings({ coins: [], threshold: 123 })).toEqual({ coins: DEFAULT_COINS, threshold: DEFAULT_THRESHOLD })
  })
})
