import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetPriceSource, chartRoute, onPriceRouteChange, routeOf, startPriceSource } from './priceSource'
import { resetChartSettings, setChartSetting } from '../features/charts/chartSettings'
import { candleStoreGet, candleStoreKey, candleStorePut } from './candleStore'
import { state } from './store'

const LIST = [{ symbol: 'BTCUSDT' }, { symbol: 'ETHUSDT' }]
/** Settings listeners fire on the next animation frame. */
const frame = () => new Promise((r) => setTimeout(r, 40))

describe('priceSource', () => {
  let prevSym = ''
  let prevTf = ''
  beforeEach(() => {
    prevSym = state.symbol
    prevTf = state.tf
    state.symbol = 'BTCUSDT'
    state.tf = '15m'
    __resetPriceSource()
    resetChartSettings()
  })
  afterEach(() => {
    state.symbol = prevSym
    state.tf = prevTf
    __resetPriceSource()
  })

  it('routes spot by default (nothing changes for existing users)', () => {
    expect(chartRoute()).toEqual({ source: 'spot', sym: 'BTCUSDT', tag: 'SPOT' })
  })

  it('switching to Perp loads the list once, then moves the chart once, to the perpetual', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(LIST)))
    vi.stubGlobal('fetch', fetchMock)
    await frame() // let resetChartSettings' own notification pass before subscribing
    startPriceSource()
    const fired = vi.fn()
    onPriceRouteChange(fired)
    setChartSetting('priceSource', 'perp')
    await vi.waitFor(() => expect(fired).toHaveBeenCalledTimes(1))
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('fapi.binance.com/fapi/v1/ticker/price')
    expect(chartRoute()).toEqual({ source: 'perp', sym: 'BTCUSDT', tag: 'PERP' })
    // A coin with no perpetual falls back silently.
    expect(routeOf('FDUSDUSDT', '15m').tag).toBe('SPOT')
    // And back to spot: one more change.
    setChartSetting('priceSource', 'spot')
    await vi.waitFor(() => expect(fired).toHaveBeenCalledTimes(2))
    expect(chartRoute().source).toBe('spot')
  })

  it('stays on spot, without firing, when the perpetual list cannot be fetched', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('blocked', { status: 451 })))
    await frame()
    startPriceSource()
    const fired = vi.fn()
    onPriceRouteChange(fired)
    setChartSetting('priceSource', 'perp')
    await frame()
    await frame()
    expect(fired).not.toHaveBeenCalled()
    expect(chartRoute()).toEqual({ source: 'spot', sym: 'BTCUSDT', tag: 'SPOT' })
  })

  it('reads a day-old cached list at boot, so a perp user starts on the perpetual', () => {
    localStorage.setItem('lr-perp-list', JSON.stringify({ at: Date.now() - 1000, s: ['BTCUSDT'] }))
    localStorage.setItem('lr-chartSettings', JSON.stringify({ priceSource: 'perp' }))
    __resetPriceSource()
    // chartSettings() caches the parsed settings; push the stored value through.
    setChartSetting('priceSource', 'perp')
    expect(chartRoute().source).toBe('perp')
  })

  it('stored spot and perp bars of one series never read back as each other', () => {
    const bars = (p: number) =>
      Array.from({ length: 5 }, (_, i) => ({ t: 1_700_000_000_000 + i * 900_000, o: p, h: p + 1, l: p - 1, c: p, v: 1 }))
    const now = Date.now()
    candleStorePut(candleStoreKey('BTCUSDT', '15m', 'spot'), bars(100), now)
    candleStorePut(candleStoreKey('BTCUSDT', '15m', 'perp'), bars(101), now)
    expect(candleStoreGet(candleStoreKey('BTCUSDT', '15m', 'spot'), now)!.bars[0].c).toBe(100)
    expect(candleStoreGet(candleStoreKey('BTCUSDT', '15m', 'perp'), now)!.bars[0].c).toBe(101)
  })
})
