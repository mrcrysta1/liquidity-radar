// RadarHero: the focused coin's price, change, range and volume from live
// state, the multi-timeframe trend, and a tick that picks up the next price
// without a remount.
import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../features/home/homeData', () => ({
  RANGES: ['1D', '1W', '1M', '3M', '1Y'],
  getGlobal: () => null,
  getFgHistory: () => [],
  getSeries: () => [],
  refreshGlobal: () => Promise.resolve(),
  refreshFgHistory: () => Promise.resolve(),
  refreshSeries: () => Promise.resolve(),
}))
const confluence = {
  verdict: 'neutral' as 'bull' | 'bear' | 'neutral',
  subs: [] as Array<() => void>,
}
vi.mock('../../features/analysis/confluence', () => ({
  confluenceSummary: () => confluence.verdict,
  onConfluenceChange: (fn: () => void) => {
    confluence.subs.push(fn)
    return () => {
      const i = confluence.subs.indexOf(fn)
      if (i !== -1) confluence.subs.splice(i, 1)
    }
  },
  getConfluenceRows: () => [],
}))
vi.mock('../../features/charts/chartHost', () => ({ placeChartForTab: vi.fn() }))

import { switchTab } from '../../features/actions/userActions'
import { state } from '../../services/store'
import { RadarHero } from './RadarViews'

const hero = () => screen.getByRole('region', { name: 'Focused market' })
const price = () => document.getElementById('heroPrice')!

describe('RadarHero', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    state.symbol = 'ETHUSDT'
    state.tickers = {}
    state.candles = []
    confluence.verdict = 'neutral'
    confluence.subs = []
    act(() => switchTab('radar'))
  })
  afterEach(() => {
    state.symbol = 'BTCUSDT'
    state.tickers = {}
    act(() => switchTab('home'))
  })

  it('names the coin and its venue, and shows dashes until the first tick', () => {
    render(<RadarHero />)
    expect(within(hero()).getByRole('heading', { level: 2 })).toHaveTextContent('Ethereum')
    expect(hero()).toHaveTextContent('ETHUSDT ·')
    expect(hero()).toHaveTextContent(/Binance/)
    expect(price()).toHaveTextContent('—')
    expect(within(hero()).getAllByText('—')).toHaveLength(5) // price, pct, high, low, volume
    expect(hero()).toHaveTextContent('Neutral')
  })

  it('renders the live ticker: price, 24h change with its absolute move, range, volume', () => {
    state.tickers = { ETHUSDT: { last: 3500, pct: 3, qvol: 1.25e9, high: 3600, low: 3300 } }
    render(<RadarHero />)
    expect(price()).toHaveTextContent('$3,500.00')
    const chg = hero().querySelector('.rd-hero-price span')!
    expect(chg).toHaveClass('up')
    expect(chg).toHaveTextContent('+3.00%')
    // 3500 - 3500 / 1.03 = 101.94
    expect(chg).toHaveTextContent('(+101.94)')
    const stats = [...hero().querySelectorAll('.rd-hero-stats dd')].map((d) => d.textContent)
    expect(stats).toEqual(['3,600.00', '3,300.00', '1.25B'])
  })

  it('a falling market reads down', () => {
    state.tickers = { ETHUSDT: { last: 3000, pct: -2.5, qvol: 1e8 } }
    render(<RadarHero />)
    const chg = hero().querySelector('.rd-hero-price span')!
    expect(chg).toHaveClass('dn')
    expect(chg).toHaveTextContent('-2.50%')
    expect(chg).toHaveTextContent('(-76.92)')
  })

  it('picks up the next price on the one-second tick while the Radar is open', () => {
    state.tickers = { ETHUSDT: { last: 3500, pct: 1, qvol: 1 } }
    render(<RadarHero />)
    expect(price()).toHaveTextContent('$3,500.00')
    state.tickers.ETHUSDT = { last: 3510.5, pct: 1.3, qvol: 1 }
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(price()).toHaveTextContent('$3,510.50')
    expect(hero().querySelector('.rd-hero-price span')).toHaveTextContent('+1.30%')
  })

  it('does not tick while another tab is open, then catches up on return', () => {
    state.tickers = { ETHUSDT: { last: 3500, pct: 1, qvol: 1 } }
    render(<RadarHero />)
    act(() => switchTab('news'))
    state.tickers.ETHUSDT = { last: 4000, pct: 1, qvol: 1 }
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(price()).toHaveTextContent('$3,500.00')
    act(() => switchTab('radar'))
    expect(price()).toHaveTextContent('$4,000.00')
  })

  it('follows the multi-timeframe verdict', () => {
    confluence.verdict = 'bull'
    render(<RadarHero />)
    expect(hero().querySelector('.rd-trend')).toHaveClass('bull')
    expect(hero()).toHaveTextContent('Bullish')
    confluence.verdict = 'bear'
    act(() => confluence.subs.forEach((fn) => fn()))
    expect(hero().querySelector('.rd-trend')).toHaveClass('bear')
    expect(hero()).toHaveTextContent('Bearish')
  })

  it('follows a symbol change on the next tick', () => {
    state.tickers = {
      ETHUSDT: { last: 3500, pct: 1, qvol: 1 },
      SOLUSDT: { last: 150.25, pct: 2, qvol: 1 },
    }
    render(<RadarHero />)
    state.symbol = 'SOLUSDT'
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(within(hero()).getByRole('heading', { level: 2 })).toHaveTextContent('Solana')
    expect(price()).toHaveTextContent('$150.25')
  })
})
