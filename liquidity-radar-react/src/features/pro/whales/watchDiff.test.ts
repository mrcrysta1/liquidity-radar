// features/pro/whales/watchDiff: which changes between two clearinghouseState
// reads deserve an alert.
import { describe, expect, it } from 'vitest'
import type { Account, Position } from './math'
import { describeEvent, diffAccounts } from './watchDiff'

const A = '0x' + 'ab'.repeat(20)

const P = (over: Partial<Position>): Position => ({
  coin: 'BTC',
  side: 'long',
  size: 10,
  notional: 500_000,
  entry: 50_000,
  mark: 50_000,
  liq: null,
  leverage: 5,
  levType: 'cross',
  upnl: 0,
  margin: 0,
  ...over,
})
const acct = (positions: Position[]): Account => ({ accountValue: 1, marginUsed: 0, notional: 0, withdrawable: 0, positions, time: 0 })

describe('diffAccounts', () => {
  it('reports nothing on the first read (baseline only)', () => {
    expect(diffAccounts(A, null, acct([P({})]))).toEqual([])
  })
  it('reports open, close and flip with the resulting side and notional', () => {
    const prev = acct([P({ coin: 'BTC', side: 'long', notional: 1e6 }), P({ coin: 'ETH', side: 'short', notional: 2e5 })])
    const next = acct([P({ coin: 'BTC', side: 'short', notional: 8e5 }), P({ coin: 'SOL', side: 'long', notional: 3e5 })])
    const ev = diffAccounts(A, prev, next, 42)
    expect(ev.map((e) => [e.kind, e.coin, e.side, e.notional])).toEqual([
      ['flip', 'BTC', 'short', 8e5],
      ['open', 'SOL', 'long', 3e5],
      ['close', 'ETH', 'short', 2e5],
    ])
    expect(ev[0]).toMatchObject({ address: A, time: 42, dist: null })
  })
  it('does not report plain size changes', () => {
    expect(diffAccounts(A, acct([P({ size: 10, notional: 5e5 })]), acct([P({ size: 20, notional: 1e6 })]))).toEqual([])
  })
  it('reports a position newly within 5% of liquidation, once, re-armed past 7%', () => {
    const far = acct([P({ mark: 100, liq: 90 })]) // 10% away
    const near = acct([P({ mark: 100, liq: 96 })]) // 4% away
    const nearer = acct([P({ mark: 100, liq: 97 })]) // 3% away
    const mid = acct([P({ mark: 100, liq: 94 })]) // 6%: inside the re-arm gap
    expect(diffAccounts(A, far, near).map((e) => e.kind)).toEqual(['nearLiq'])
    expect(diffAccounts(A, far, near)[0].dist).toBeCloseTo(0.04)
    expect(diffAccounts(A, near, nearer)).toEqual([]) // still near: no repeat
    expect(diffAccounts(A, near, mid)).toEqual([])
    expect(diffAccounts(A, mid, near)).toEqual([]) // 6% -> 4%: never left the gap
    expect(diffAccounts(A, far, near).length).toBe(1)
    expect(diffAccounts(A, mid, far)).toEqual([])
    expect(diffAccounts(A, far, nearer).length).toBe(1)
  })
  it('a freshly opened position that is already near liquidation gets both events', () => {
    const ev = diffAccounts(A, acct([]), acct([P({ coin: 'ETH', mark: 100, liq: 98 })]))
    expect(ev.map((e) => e.kind)).toEqual(['open', 'nearLiq'])
  })
  it('shorts measure distance upwards', () => {
    const prev = acct([P({ side: 'short', mark: 100, liq: 120 })])
    const next = acct([P({ side: 'short', mark: 100, liq: 103 })])
    expect(diffAccounts(A, prev, next)[0]).toMatchObject({ kind: 'nearLiq', side: 'short' })
  })
})

describe('describeEvent', () => {
  it('names the wallet and formats notional / distance', () => {
    const base = { address: A, coin: 'BTC', side: 'long' as const, notional: 1_250_000, dist: null, time: 0 }
    expect(describeEvent({ ...base, kind: 'open' }, 'Big')).toEqual({ title: 'Whale Big opened BTC', body: 'New long · $1.25M' })
    expect(describeEvent({ ...base, kind: 'close', notional: 42_000 })).toEqual({ title: 'Whale 0xabab…abab closed BTC', body: 'Closed long · $42K' })
    expect(describeEvent({ ...base, kind: 'flip', side: 'short' }).body).toBe('Now short · $1.25M')
    expect(describeEvent({ ...base, kind: 'nearLiq', dist: 0.031 }).body).toBe('Long $1.25M · 3.1% from liq. price')
  })
})
