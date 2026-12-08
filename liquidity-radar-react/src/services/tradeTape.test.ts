// services/tradeTape: one Binance trade-tape download per symbol, shared by
// every reader. The JSON getter is injected through resetTradeTape, so no
// request leaves the test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TAPE_LIMIT,
  TAPE_TTL_MS,
  parseTrades,
  resetTradeTape,
  tapeTail,
  tradeTape,
} from './tradeTape'

const rawRows = (n: number, from = 1) =>
  Array.from({ length: n }, (_, i) => ({
    id: from + i,
    time: 1_700_000_000_000 + (from + i) * 1000,
    price: String(100 + i),
    qty: String(0.5 + i),
    isBuyerMaker: i % 2 === 0,
  }))

describe('tradeTape', () => {
  let getter: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    getter = vi.fn((url: string) => {
      const sym = new URL(url).searchParams.get('symbol') || ''
      return Promise.resolve(rawRows(TAPE_LIMIT, sym === 'ETHUSDT' ? 5000 : 1))
    })
    resetTradeTape(getter as unknown as (url: string) => Promise<unknown>)
  })
  afterEach(() => {
    resetTradeTape()
  })

  it('parses Binance string fields into numbers and drops junk rows', () => {
    const rows = parseTrades([
      { id: '7', time: '1700000000000', price: '42.5', qty: '0.25', isBuyerMaker: 1 },
      null,
      'nope',
      { id: 8, time: 1700000001000, price: 43, qty: 1, isBuyerMaker: false },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({
      id: 7,
      time: 1700000000000,
      price: 42.5,
      qty: 0.25,
      isBuyerMaker: true,
    })
    expect(rows[1].isBuyerMaker).toBe(false)
    expect(parseTrades({ not: 'an array' })).toEqual([])
  })

  it('tapeTail keeps the newest rows', () => {
    const rows = parseTrades(rawRows(10))
    expect(tapeTail(rows, 3).map((r) => r.id)).toEqual([8, 9, 10])
    expect(tapeTail(rows, 50)).toBe(rows)
  })

  it('asks Binance for the full tape once and serves every limit from it', async () => {
    const full = await tradeTape('BTCUSDT')
    expect(getter).toHaveBeenCalledTimes(1)
    expect(getter.mock.calls[0][0]).toBe(
      'https://api.binance.com/api/v3/trades?symbol=BTCUSDT&limit=' + TAPE_LIMIT,
    )
    expect(full).toHaveLength(TAPE_LIMIT)

    const short = await tradeTape('BTCUSDT', 500)
    expect(getter).toHaveBeenCalledTimes(1)
    expect(short).toHaveLength(500)
    expect(short[0].id).toBe(TAPE_LIMIT - 500 + 1)
    expect(short[499].id).toBe(TAPE_LIMIT)
  })

  it('shares one in-flight request between concurrent readers', async () => {
    const [a, b, c] = await Promise.all([
      tradeTape('BTCUSDT'),
      tradeTape('BTCUSDT', 100),
      tradeTape('BTCUSDT', 250),
    ])
    expect(getter).toHaveBeenCalledTimes(1)
    expect(a).toHaveLength(TAPE_LIMIT)
    expect(b).toHaveLength(100)
    expect(c).toHaveLength(250)
  })

  it('keeps one tape per symbol', async () => {
    await tradeTape('BTCUSDT')
    const eth = await tradeTape('ETHUSDT')
    expect(getter).toHaveBeenCalledTimes(2)
    expect(eth[0].id).toBe(5000)
    await tradeTape('BTCUSDT')
    await tradeTape('ETHUSDT')
    expect(getter).toHaveBeenCalledTimes(2)
  })

  it('refetches once the TTL has passed, not before', async () => {
    await tradeTape('BTCUSDT')
    vi.advanceTimersByTime(TAPE_TTL_MS - 1)
    await tradeTape('BTCUSDT')
    expect(getter).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2)
    await tradeTape('BTCUSDT')
    expect(getter).toHaveBeenCalledTimes(2)
  })

  it('honours a shorter maxAge from the caller', async () => {
    await tradeTape('BTCUSDT')
    vi.advanceTimersByTime(3000)
    await tradeTape('BTCUSDT', 1000, 2000)
    expect(getter).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failure, so the next reader asks again', async () => {
    getter.mockImplementationOnce(() => Promise.reject(new Error('HTTP 451')))
    await expect(tradeTape('BTCUSDT')).rejects.toThrow('HTTP 451')
    const rows = await tradeTape('BTCUSDT')
    expect(getter).toHaveBeenCalledTimes(2)
    expect(rows).toHaveLength(TAPE_LIMIT)
  })

  it('resetTradeTape forgets every cached tape', async () => {
    await tradeTape('BTCUSDT')
    resetTradeTape(getter as unknown as (url: string) => Promise<unknown>)
    await tradeTape('BTCUSDT')
    expect(getter).toHaveBeenCalledTimes(2)
  })
})
