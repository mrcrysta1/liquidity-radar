// DerivativesPanel: every card goes loading → data → error without throwing;
// the fetchers are mocked, so nothing reaches Binance, Bybit or Hyperliquid.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  fetchFundings: vi.fn(),
  fetchOi: vi.fn(),
  fetchOiHist: vi.fn(),
  fetchSentiment: vi.fn(),
  fetchBasis: vi.fn(),
}))
vi.mock('../../../features/pro/derivatives/api', () => api)

const hist = vi.hoisted(() => ({
  fetchOiHistory: vi.fn(),
  fetchLsHistory: vi.fn(),
  loadHeatTargets: vi.fn(),
  loadIntervals: vi.fn(),
  loadHeatRow: vi.fn(),
}))
vi.mock('../../../features/pro/derivatives/history', () => ({
  ...hist,
  HEAT_COLS: 30,
  HEAT_ROWS: 25,
  HEAT_TTL_MS: 15 * 60_000,
}))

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
  api.fetchOiHist.mockResolvedValue(pts([1e9, 1.1e9, 1.2e9]).map((p) => ({ t: p.t, oiUsd: p.v, coins: p.v / 100, price: 100 + p.v / 1e8 })))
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
  const T = 1_700_000_000_000
  hist.fetchOiHistory.mockResolvedValue({
    tf: '1h',
    rows: [
      { t: T, binance: 1e9, bybit: 4e8, price: 100 },
      { t: T + 3_600_000, binance: 1.1e9, bybit: 4.2e8, price: 101 },
      { t: T + 7_200_000, binance: 1.2e9, bybit: 4.4e8, price: 103 },
    ],
    chg: { binance: 20, bybit: 10, total: 17.14, price: 3 },
    hlNowUsd: 2.5e8,
    failed: [],
  })
  hist.fetchLsHistory.mockResolvedValue({ accounts: pts([1.1, 1.2, 1.3]), positions: pts([0.9, 0.95, 0.8]) })
  hist.loadHeatTargets.mockResolvedValue([
    { coin: 'BTC', sym: 'BTCUSDT' },
    { coin: 'ETH', sym: 'ETHUSDT' },
  ])
  hist.loadIntervals.mockResolvedValue(new Map([['BTCUSDT', 8]]))
  hist.loadHeatRow.mockImplementation(async (_v: string, tg: { coin: string; sym: string }) => ({
    coin: tg.coin,
    sym: tg.sym,
    intervalH: 8,
    cells: [
      { t: T, rate: 0.0001 },
      { t: T + 8 * 3_600_000, rate: -0.0002 },
    ],
    avgApr: tg.coin === 'BTC' ? -5.475 : 12.3,
    avg8h: -0.005,
  }))
}

describe('DerivativesPanel', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset())
    Object.values(hist).forEach((f) => f.mockReset())
  })

  it('shows a loading line per card until the first answer', () => {
    Object.values(api).forEach((f) => f.mockReturnValue(new Promise(() => {})))
    Object.values(hist).forEach((f) => f.mockReturnValue(new Promise(() => {})))
    render(<DerivativesPanel />)
    expect(screen.getByText('Loading funding…')).toBeInTheDocument()
    expect(screen.getByText('Loading OI history by exchange…')).toBeInTheDocument()
    expect(screen.getByText('Loading long/short history…')).toBeInTheDocument()
    expect(screen.getByText(/^Loading funding history… 0\//)).toBeInTheDocument()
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
    // History cards: OI by exchange with HL's live value, long/short lines, heatmap rows.
    expect(await screen.findByText('$1.64B')).toBeInTheDocument()
    expect(screen.getByText(/Hyperliquid now \$250\.0M/)).toBeInTheDocument()
    expect(screen.getByText('Top-trader positions')).toBeInTheDocument()
    expect(await screen.findByText(/^Updated .* · 2 coins$/)).toBeInTheDocument()
    expect(document.querySelectorAll('.deriv-heat tbody tr').length).toBe(2)
    expect(screen.getByText('-5.5%')).toBeInTheDocument()
    expect(hist.fetchOiHistory).toHaveBeenCalledWith('BTC', '1h')
    expect(hist.loadHeatTargets).toHaveBeenCalledWith('binance', expect.any(Function))
    // 2 targets × 2 settlements each, every cell carrying its hover title.
    expect(document.querySelectorAll('.deriv-heat-cell[title]').length).toBe(4)
    expect(document.querySelector('.deriv-heat-cell[title]')!.getAttribute('title')).toMatch(/BTC .* per 8h .* APR/)
  })

  it('switches the OI interval and the heatmap venue', async () => {
    resolveAll()
    render(<DerivativesPanel />)
    await screen.findByText('$1.64B')
    fireEvent.click(screen.getByRole('button', { name: '4h' }))
    await waitFor(() => expect(hist.fetchOiHistory).toHaveBeenCalledWith('BTC', '4h'))
    await screen.findByText(/· 2 coins/)
    fireEvent.click(screen.getByRole('button', { name: 'Bybit' }))
    await waitFor(() => expect(hist.loadHeatTargets).toHaveBeenCalledWith('bybit', expect.any(Function)))
  })

  it('every source down: each card says so and keeps retrying, nothing throws', async () => {
    Object.values(api).forEach((f) => f.mockRejectedValue(new Error('HTTP 451')))
    Object.values(hist).forEach((f) => f.mockRejectedValue(new Error('HTTP 451')))
    render(<DerivativesPanel />)
    expect(await screen.findByText("Couldn't load funding — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load open interest — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load basis — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load OI history — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load OI history by exchange — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load long/short history — retrying")).toBeInTheDocument()
    expect(await screen.findByText(/Couldn't load funding history/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
