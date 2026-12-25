// chartUrl: the /c/<coin>?tf=<interval> address the chart opens from and writes back.
import { describe, expect, it } from 'vitest'
import { appKnown, chartUrlFor, isChartPath, parseChartUrl } from './chartUrl'

const known = appKnown

describe('parseChartUrl', () => {
  it('reads a catalogue coin by base, full pair or either case, under /c and /chart', () => {
    expect(parseChartUrl('/c/BTC', '', known)).toEqual({ symbol: 'BTCUSDT' })
    expect(parseChartUrl('/c/BTCUSDT', '', known)).toEqual({ symbol: 'BTCUSDT' })
    expect(parseChartUrl('/c/eth/', '', known)).toEqual({ symbol: 'ETHUSDT' })
    expect(parseChartUrl('/chart/sol', '', known)).toEqual({ symbol: 'SOLUSDT' })
    expect(parseChartUrl('/CHART/doge', '', known)).toEqual({ symbol: 'DOGEUSDT' })
  })
  it('resolves gold and the other instruments to their own whole symbol', () => {
    expect(parseChartUrl('/c/XAUUSD', '', known)).toEqual({ symbol: 'XAUUSD' })
    expect(parseChartUrl('/c/xau-usd', '', known)).toEqual({ symbol: 'XAUUSD' })
  })
  it('applies a catalogue interval and keeps the month / minute distinction', () => {
    expect(parseChartUrl('/c/ETH', '?tf=15m', known)).toEqual({ symbol: 'ETHUSDT', tf: '15m' })
    expect(parseChartUrl('/c/ETH', '?tf=1M', known)).toEqual({ symbol: 'ETHUSDT', tf: '1M' })
    expect(parseChartUrl('/c/ETH', '?tf=15M', known)).toEqual({ symbol: 'ETHUSDT', tf: '15m' })
    expect(parseChartUrl('/c/ETH', '?x=1&tf=1d', known)).toEqual({ symbol: 'ETHUSDT', tf: '1d' })
  })
  it('drops an unknown coin or interval without failing the rest', () => {
    expect(parseChartUrl('/c/NOTACOIN', '?tf=15m', known)).toEqual({ tf: '15m' })
    expect(parseChartUrl('/c/BTC', '?tf=7x', known)).toEqual({ symbol: 'BTCUSDT' })
    expect(parseChartUrl('/c/BTC', '?tf=', known)).toEqual({ symbol: 'BTCUSDT' })
    expect(parseChartUrl('/c/', '', known)).toEqual({})
    expect(parseChartUrl('/c', '?tf=1h', known)).toEqual({ tf: '1h' })
    expect(parseChartUrl('/c/%E2%82%AC', '', known)).toEqual({})
    expect(parseChartUrl('/c/%E0%A4%A', '', known)).toEqual({})
  })
  it('is null for every path that is not the chart', () => {
    expect(parseChartUrl('/', '?tf=15m', known)).toBeNull()
    expect(parseChartUrl('/auth/native', '?code=1', known)).toBeNull()
    expect(parseChartUrl('/charts/BTC', '', known)).toBeNull()
    expect(parseChartUrl('/cBTC', '', known)).toBeNull()
    expect(parseChartUrl('/api/c/BTC', '', known)).toBeNull()
  })
  it('takes a custom resolver', () => {
    const k = { symbolOf: (s: string) => (s === 'x' ? 'XUSDT' : null), isTf: (t: string) => t === '1h' }
    expect(parseChartUrl('/c/x', '?tf=1h', k)).toEqual({ symbol: 'XUSDT', tf: '1h' })
    expect(parseChartUrl('/c/y', '?tf=5m', k)).toEqual({})
  })
})

describe('isChartPath', () => {
  it('matches the chart paths only', () => {
    expect(isChartPath('/c/BTC')).toBe(true)
    expect(isChartPath('/chart/BTC')).toBe(true)
    expect(isChartPath('/c')).toBe(true)
    expect(isChartPath('/')).toBe(false)
    expect(isChartPath('/charts/BTC')).toBe(false)
  })
})

describe('chartUrlFor', () => {
  it('writes the base and the interval, and reads back to the same route', () => {
    expect(chartUrlFor('BTCUSDT', '15m')).toBe('/c/BTC?tf=15m')
    expect(chartUrlFor('ETHUSDT', '1M')).toBe('/c/ETH?tf=1M')
    expect(chartUrlFor('XAUUSD', '4h')).toBe('/c/XAUUSD?tf=4h')
    for (const [sym, tf] of [
      ['BTCUSDT', '15m'],
      ['XAUUSD', '1d'],
      ['PEPEUSDT', '1M'],
    ]) {
      const u = new URL(chartUrlFor(sym, tf), 'https://x.test')
      expect(parseChartUrl(u.pathname, u.search, known)).toEqual({ symbol: sym, tf })
    }
  })
  it('leaves the interval off when it is unknown', () => {
    expect(chartUrlFor('BTCUSDT', '')).toBe('/c/BTC')
    expect(chartUrlFor('BTCUSDT', 'bogus')).toBe('/c/BTC')
  })
  it('gives the home path to a coin the parser could not read back', () => {
    expect(chartUrlFor('LTCUSDT', '15m')).toBe('/')
    expect(chartUrlFor('BTCUSDT/ETHUSDT', '15m')).toBe('/')
    expect(chartUrlFor('', '15m')).toBe('/')
  })
})

describe('?style= (share links)', () => {
  it('writes a known chart style and reads it back; an unknown one is left off', () => {
    expect(chartUrlFor('BTCUSDT', '15m', known, 'heikin')).toBe('/c/BTC?tf=15m&style=heikin')
    expect(chartUrlFor('BTCUSDT', '', known, 'line')).toBe('/c/BTC?style=line')
    expect(chartUrlFor('BTCUSDT', '15m', known, 'wavy')).toBe('/c/BTC?tf=15m')
    expect(parseChartUrl('/c/BTC', '?tf=15m&style=heikin', known)).toEqual({ symbol: 'BTCUSDT', tf: '15m', style: 'heikin' })
    expect(parseChartUrl('/c/BTC', '?style=HEIKIN', known)).toEqual({ symbol: 'BTCUSDT', style: 'heikin' })
    expect(parseChartUrl('/c/BTC', '?style=wavy', known)).toEqual({ symbol: 'BTCUSDT' })
  })
  it('is ignored by a resolver that knows no styles (older callers)', () => {
    const k = { symbolOf: (s: string) => (s.toLowerCase() === 'x' ? 'XUSDT' : null), isTf: (t: string) => t === '1h' }
    expect(parseChartUrl('/c/x', '?tf=1h&style=heikin', k)).toEqual({ symbol: 'XUSDT', tf: '1h' })
    expect(chartUrlFor('XUSDT', '1h', k, 'heikin')).toBe('/c/X?tf=1h')
  })
})
