import { describe, expect, it } from 'vitest'
import { mdStoreOB, mdStoreTicker, mdVal } from './market'

describe('market data validation', () => {
  it('accepts Binance pairs and app instruments as store keys', () => {
    expect(mdVal.sym('BTCUSDT')).toBe(true)
    expect(mdVal.sym('XAUUSD')).toBe(true)
    expect(mdVal.sym('EURUSD')).toBe(true)
    expect(mdVal.sym('btcusdt')).toBe(false)
    expect(mdVal.sym('BTCUSDT/ETHUSDT')).toBe(false)
    expect(mdVal.sym('')).toBe(false)
  })

  it('accepts depth frames from both hosts', () => {
    // Spot partial depth: no event name, bids/asks.
    expect(mdVal.wsMsg({ lastUpdateId: 1, bids: [['1', '2']], asks: [['3', '4']] })).toBe(true)
    // Futures partial depth (gold): depthUpdate with b/a.
    expect(mdVal.wsMsg({ e: 'depthUpdate', s: 'XAUUSDT', b: [['1', '2']], a: [['3', '4']] })).toBe(true)
    expect(mdVal.wsMsg({ e: 'depthUpdate', s: 'XAUUSDT', b: [], a: [['3', '4']] })).toBe(false)
  })

  it('stores a gold ticker and book', () => {
    expect(mdStoreTicker('XAUUSD', { last: 3780.5, pct: 0.1 })).toBe(true)
    expect(mdStoreOB('XAUUSD', { bids: [[3780, 1]], asks: [[3781, 1]] })).toBe(true)
    expect(mdStoreOB('XAUUSD', { bids: [[3782, 1]], asks: [[3781, 1]] })).toBe(false)
  })
})
