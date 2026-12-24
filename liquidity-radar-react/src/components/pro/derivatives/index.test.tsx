// DerivativesPanel: every card goes loading → data → error without throwing;
// the fetchers are mocked, so nothing reaches Binance, Bybit or Hyperliquid.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  fetchFundings: vi.fn(),
  fetchOi: vi.fn(),
  fetchOiHist: vi.fn(),
  fetchSentiment: vi.fn(),
  fetchBasis: vi.fn(),
}))
vi.mock('../../../features/pro/derivatives/api', () => api)

import { DerivativesPanel } from './index'

const pts = (vals: number[]) => vals.map((v, i) => ({ t: 1_700_000_000_000 + i * 3_600_000, v }))

function resolveAll() {
  api.fetchFundings.mockResolvedValue([
    {
      coin: 'BTC',
      venues: {
        BinPerp: { rate8h: 0.01, apr: 10.95, intervalH: 8 },
        BybitPerp: { rate8h: 0.02, apr: 21.9, intervalH: 8 },
        HlPerp: { rate8h: 0.005, apr: 5.47, intervalH: 1 },
      },
    },
  ])
  api.fetchOi.mockResolvedValue({ binance: 1e9, bybit: 5e8, hyperliquid: 2e8 })
  api.fetchOiHist.mockResolvedValue(pts([1e9, 1.1e9, 1.2e9]).map((p) => ({ t: p.t, oiUsd: p.v, price: 100 + p.v / 1e8 })))
  api.fetchSentiment.mockResolvedValue({
    global: pts([1.1, 1.2]),
    topAccounts: pts([0.9, 0.8]),
    topPositions: pts([1.0, 1.05]),
    bybit: pts([1.3, 1.4]),
    taker: pts([0.95, 1.02]),
  })
  api.fetchBasis.mockResolvedValue({
    perp: { basisPct: 0.012, annPct: null, futures: 100.01, index: 100, t: 1 },
    quarter: null,
  })
}

describe('DerivativesPanel', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset())
  })

  it('shows a loading line per card until the first answer', () => {
    Object.values(api).forEach((f) => f.mockReturnValue(new Promise(() => {})))
    render(<DerivativesPanel />)
    expect(screen.getByText('Loading funding…')).toBeInTheDocument()
    expect(screen.getByText('Loading open interest…')).toBeInTheDocument()
    expect(screen.getByText('Loading OI history…')).toBeInTheDocument()
    expect(screen.getByText('Loading basis…')).toBeInTheDocument()
  })

  it('renders every card from its data, labelled with the source', async () => {
    resolveAll()
    render(<DerivativesPanel />)
    expect(await screen.findByText('Cross-exchange funding')).toBeInTheDocument()
    expect(await screen.findByText('Total')).toBeInTheDocument()
    expect(screen.getByText('$1.70B')).toBeInTheDocument()
    expect(screen.getByText('Binance all accounts')).toBeInTheDocument()
    expect(screen.getByText('Perpetual')).toBeInTheDocument()
    expect(screen.getAllByText(/^Updated /).length).toBeGreaterThanOrEqual(5)
    expect(screen.getByText(/Hyperliquid predictedFundings/)).toBeInTheDocument()
    expect(api.fetchOi).toHaveBeenCalledWith('BTC')
  })

  it('every source down: each card says so and keeps retrying, nothing throws', async () => {
    Object.values(api).forEach((f) => f.mockRejectedValue(new Error('HTTP 451')))
    render(<DerivativesPanel />)
    expect(await screen.findByText("Couldn't load funding — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load open interest — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load basis — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load OI history — retrying")).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
