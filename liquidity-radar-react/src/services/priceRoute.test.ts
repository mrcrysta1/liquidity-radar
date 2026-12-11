import { describe, expect, it } from 'vitest'
import { perpServesBase, perpSymbolsFrom, routeFor, sourceSuffix } from './priceRoute'
import { candleStoreKey } from './candleStore'
import { normalizeSettings } from '../features/charts/chartSettingsMath'

const LISTED = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', '1000PEPEUSDT', 'XAUUSDT'])

describe('routeFor', () => {
  it('stays on spot when spot is asked for', () => {
    expect(routeFor('BTCUSDT', '15m', 'spot', LISTED)).toEqual({ source: 'spot', sym: 'BTCUSDT', tag: 'SPOT' })
  })

  it('routes a listed coin to its perpetual', () => {
    expect(routeFor('BTCUSDT', '15m', 'perp', LISTED)).toEqual({ source: 'perp', sym: 'BTCUSDT', tag: 'PERP' })
    expect(routeFor('ethusdt', '1h', 'perp', LISTED)).toEqual({ source: 'perp', sym: 'ETHUSDT', tag: 'PERP' })
  })

  it('falls back to spot, tagged SPOT, for a coin Binance lists no perpetual for', () => {
    expect(routeFor('FDUSDUSDT', '15m', 'perp', LISTED)).toEqual({ source: 'spot', sym: 'FDUSDUSDT', tag: 'SPOT' })
  })

  it('falls back to spot while the perpetual list is unknown', () => {
    expect(routeFor('BTCUSDT', '15m', 'perp', null).source).toBe('spot')
  })

  it('keeps 1000-unit contracts on spot (a different price unit from the chart)', () => {
    expect(routeFor('PEPEUSDT', '15m', 'perp', LISTED)).toEqual({ source: 'spot', sym: 'PEPEUSDT', tag: 'SPOT' })
  })

  it('keeps second intervals on spot (futures serves none)', () => {
    expect(routeFor('BTCUSDT', '1s', 'perp', LISTED).source).toBe('spot')
    expect(perpServesBase('1s')).toBe(false)
    for (const b of ['1m', '5m', '1h', '4h', '1d', '1w', '1M']) expect(perpServesBase(b)).toBe(true)
  })

  it('leaves instruments and ratios alone, untagged', () => {
    expect(routeFor('XAUUSD', '15m', 'perp', LISTED)).toEqual({ source: 'spot', sym: 'XAUUSD', tag: '' })
    expect(routeFor('EURUSD', '15m', 'perp', LISTED).tag).toBe('')
    expect(routeFor('BTCUSDT/ETHUSDT', '15m', 'perp', LISTED)).toEqual({
      source: 'spot',
      sym: 'BTCUSDT/ETHUSDT',
      tag: '',
    })
  })
})

describe('perpSymbolsFrom', () => {
  it('keeps USDT perpetuals and drops quarterlies, other quotes and junk', () => {
    const set = perpSymbolsFrom([
      { symbol: 'BTCUSDT', price: '1' },
      { symbol: 'BTCUSDT_261225', price: '1' },
      { symbol: 'ETHBTC' },
      { symbol: 'BTCUSDC' },
      { nope: 1 },
      null,
      { symbol: '1000PEPEUSDT' },
    ])
    expect(Array.from(set).sort()).toEqual(['1000PEPEUSDT', 'BTCUSDT'])
  })
  it('is empty for a malformed body', () => {
    expect(perpSymbolsFrom({ code: -1 }).size).toBe(0)
    expect(perpSymbolsFrom(null).size).toBe(0)
  })
})

describe('series keys by source', () => {
  it('leaves spot keys as they were and gives perp its own', () => {
    expect(sourceSuffix('spot')).toBe('')
    expect(sourceSuffix('perp')).toBe('|perp')
    expect(candleStoreKey('BTCUSDT', '15m')).toBe('BTCUSDT|15m')
    expect(candleStoreKey('BTCUSDT', '15m', 'spot')).toBe('BTCUSDT|15m')
    expect(candleStoreKey('BTCUSDT', '15m', 'perp')).toBe('BTCUSDT|15m|perp')
    expect(candleStoreKey('BTCUSDT', '15m', 'perp')).not.toBe(candleStoreKey('BTCUSDT', '15m', 'spot'))
  })
})

describe('price source setting', () => {
  it('defaults to spot and accepts only spot / perp from storage', () => {
    expect(normalizeSettings({}).priceSource).toBe('spot')
    expect(normalizeSettings({ priceSource: 'perp' }).priceSource).toBe('perp')
    expect(normalizeSettings({ priceSource: 'futures' }).priceSource).toBe('spot')
    expect(normalizeSettings({ priceSource: 1 }).priceSource).toBe('spot')
  })
})
