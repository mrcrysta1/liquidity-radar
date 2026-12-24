// HeatmapsPanel: universe loading → scanned grid → ticker error without
// throwing; the Binance scan module is mocked, the Pro tab is "open".
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const scan = vi.hoisted(() => ({
  FAPI: 'https://fapi.binance.com/fapi/v1',
  TFS: ['15m', '1h', '4h', '1d'],
  UNIVERSE_SIZE: 40,
  KLINE_LIMIT: 150,
  CACHE_MS: 180_000,
  DIV_LOOKBACK: 60,
  loadUniverse: vi.fn(),
  loadTf: vi.fn(),
}))
vi.mock('../../../features/pro/heatmaps/rsiScan', () => scan)
vi.mock('../../../features/actions/userActions', () => ({
  getActiveTab: () => 'pro',
  subscribeActiveTab: () => () => {},
  switchTab: vi.fn(),
  setSymbol: vi.fn(() => Promise.resolve()),
}))

import { HeatmapsPanel } from './index'

const rows = [
  { symbol: 'BTCUSDT', quoteVolume: 2e10, changePct: 1.5, last: 95_000 },
  { symbol: 'ETHUSDT', quoteVolume: 1e10, changePct: -2.1, last: 3_300 },
]

describe('HeatmapsPanel', () => {
  beforeEach(() => {
    scan.loadUniverse.mockReset()
    scan.loadTf.mockReset()
  })

  it('shows the universe loading line first', () => {
    scan.loadUniverse.mockReturnValue(new Promise(() => {}))
    render(<HeatmapsPanel />)
    expect(screen.getByText('Loading the top 40 Binance USDT perps…')).toBeInTheDocument()
  })

  it('scans every coin × timeframe and fills the grid; a failed cell is marked', async () => {
    scan.loadUniverse.mockResolvedValue({ rows, at: Date.now() })
    scan.loadTf.mockImplementation((sym: string, tf: string) =>
      sym === 'ETHUSDT' && tf === '1d'
        ? Promise.reject(new Error('short klines'))
        : Promise.resolve({ rsi: sym === 'BTCUSDT' ? 72.4 : 28.1, divs: [], at: Date.now() }),
    )
    render(<HeatmapsPanel />)
    expect(await screen.findByText('RSI heatmap · 1h')).toBeInTheDocument()
    expect(await screen.findByText(/1 charts failed — retrying/)).toBeInTheDocument()
    expect(scan.loadTf).toHaveBeenCalledTimes(8)
    expect(screen.getAllByText('72.4').length).toBe(4)
    expect(screen.getByText('!')).toBeInTheDocument()
    expect(screen.getByText(/No divergence on the latest swing pivot/)).toBeInTheDocument()
  })

  it('ticker call down: an error line, no crash', async () => {
    scan.loadUniverse.mockRejectedValue(new Error('HTTP 451'))
    render(<HeatmapsPanel />)
    expect(await screen.findByText("Couldn't load Binance futures tickers — retrying")).toBeInTheDocument()
    expect(scan.loadTf).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
