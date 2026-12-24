// PerpsPanel: loading → table → error without throwing; the screener fetcher
// and the tab/symbol actions are mocked.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ fetchScreener: vi.fn() }))
vi.mock('../../../features/pro/perps/api', () => api)
vi.mock('../../../features/actions/userActions', () => ({
  switchTab: vi.fn(),
  setSymbol: vi.fn(() => Promise.resolve()),
}))

import { PerpsPanel } from './index'

const row = {
  symbol: 'BTCUSDT',
  base: 'BTC',
  price: 95_000,
  chg1h: 0.4,
  chg24: -1.2,
  vol24: 12e9,
  fund8h: 0.01,
  apr: 10.95,
  intervalH: 8,
  nextFunding: Date.now() + 3_600_000,
  bybitOi: 6e9,
  hlOi: 2e9,
  oiChg: Number.NaN,
  basis: 0.02,
  volOi: 1.5,
}

describe('PerpsPanel', () => {
  beforeEach(() => {
    api.fetchScreener.mockReset()
  })

  it('shows the loading line until the first answer', () => {
    api.fetchScreener.mockReturnValue(new Promise(() => {}))
    render(<PerpsPanel />)
    expect(screen.getByText('Loading every perpetual…')).toBeInTheDocument()
    expect(screen.getByText('Perp screener')).toBeInTheDocument()
  })

  it('renders the table with its counts and source notes', async () => {
    api.fetchScreener.mockResolvedValue({ rows: [row], baselineAt: null, cryptoOnly: true, failed: ['Hyperliquid'] })
    render(<PerpsPanel />)
    expect(await screen.findByText(/1 of 1 perps/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'BTC' })).toBeInTheDocument()
    expect(screen.getByText('$12.00B')).toBeInTheDocument()
    expect(screen.getByText(/No answer from Hyperliquid/)).toBeInTheDocument()
  })

  it('every venue down: an error line, no crash', async () => {
    api.fetchScreener.mockRejectedValue(new Error('Binance 24h tickers failed'))
    render(<PerpsPanel />)
    expect(await screen.findByText("Couldn't load the screener — retrying")).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
