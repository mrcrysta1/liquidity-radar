// CorrelationsPanel: universe loading → matrix, table, rolling line and
// seasonality grid → ticker error without throwing. The Binance fetchers are
// mocked (the math runs for real), the Pro tab is "open".
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  loadUniverse: vi.fn(),
  loadKlines: vi.fn(),
  loadSeasonKlines: vi.fn(),
}))
vi.mock('../../../features/pro/correlations/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../features/pro/correlations/api')>()),
  ...api,
}))
vi.mock('../../../features/pro/shared/binance', () => ({
  loadCryptoPerpSet: vi.fn(() => Promise.resolve(null)),
}))
vi.mock('../../../features/actions/userActions', () => ({
  getActiveTab: () => 'pro',
  subscribeActiveTab: () => () => {},
  switchTab: vi.fn(),
  setSymbol: vi.fn(() => Promise.resolve()),
}))

import { CorrelationsPanel } from './index'

const H = 3_600_000
const T0 = Date.UTC(2026, 0, 5) // a Monday

// Deterministic walk; `k` scales the moves, `sign` flips them.
function series(n: number, seed: number, k = 1, sign = 1) {
  let x = seed
  let p = 100
  const times: number[] = []
  const closes: number[] = []
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648
    p *= Math.exp(sign * k * ((x / 2147483648) * 2 - 1) * 0.01)
    times.push(T0 + i * H)
    closes.push(p)
  }
  return { times, closes }
}

const btc = series(120, 1)
const eth = { times: btc.times, closes: btc.closes.map((c) => c * 0.03) } // identical returns → ρ 1
const sol = series(120, 1, 1, -1) // mirror image → ρ −1

describe('CorrelationsPanel', () => {
  beforeEach(() => {
    api.loadUniverse.mockReset()
    api.loadKlines.mockReset()
    api.loadSeasonKlines.mockReset()
    localStorage.clear()
  })

  it('shows the universe loading line first', () => {
    api.loadUniverse.mockReturnValue(new Promise(() => {}))
    api.loadSeasonKlines.mockReturnValue(new Promise(() => {}))
    render(<CorrelationsPanel />)
    expect(screen.getByText('Loading the top 20 Binance USDT perps…')).toBeInTheDocument()
  })

  it('sweeps the coins one by one and fills matrix, table, rolling line and seasonality', async () => {
    api.loadUniverse.mockResolvedValue(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
    api.loadKlines.mockImplementation((sym: string) =>
      Promise.resolve(sym === 'BTCUSDT' ? btc : sym === 'ETHUSDT' ? eth : sol),
    )
    api.loadSeasonKlines.mockResolvedValue(btc)
    render(<CorrelationsPanel />)
    expect(await screen.findByText('Correlation matrix · 1h · 30d', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(await screen.findByText(/Most BTC-like:/, {}, { timeout: 5000 })).toBeInTheDocument()
    expect(api.loadKlines).toHaveBeenCalledTimes(3)
    expect(api.loadKlines).toHaveBeenNthCalledWith(1, 'BTCUSDT', '1h', 720, expect.any(Function))
    // ETH tracks BTC perfectly, SOL mirrors it.
    const matrix = screen.getByLabelText('Correlation matrix')
    expect(matrix.querySelector('[aria-label="BTC × ETH ρ 1.00"]')).not.toBeNull()
    expect(matrix.querySelector('[aria-label="BTC × SOL ρ -1.00"]')).not.toBeNull()
    expect(screen.getByText(/Most BTC-like:/).textContent).toContain('ETH')
    expect(screen.getByText(/Most independent:/).textContent).toMatch(/ρ -?1\.00/) // |ρ| = 1 for both here
    // Beta table: ETH β 1.00, SOL β −1.00, BTC's own row has dashes.
    const rows = screen.getAllByRole('row').filter((r) => r.closest('.cx-stats'))
    expect(rows.some((r) => /ETH1\.001\.00/.test(r.textContent?.replace(/\s/g, '') ?? ''))).toBe(true)
    expect(rows.some((r) => /SOL-1\.00-1\.00/.test(r.textContent?.replace(/\s/g, '') ?? ''))).toBe(true)
    // Rolling line and seasonality cards render for ETH (the default coin).
    expect(screen.getByText('Rolling 30-bar correlation · ETH · 1h')).toBeInTheDocument()
    expect(screen.getByText(/vs BTC 1\.00/)).toBeInTheDocument()
    expect(await screen.findByLabelText('Average absolute hourly return by weekday and hour', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByText(/Most volatile hour:/)).toBeInTheDocument()
    expect(api.loadSeasonKlines).toHaveBeenCalledWith('ETHUSDT')
    // Picking SOL swaps the study coin and refetches its 1h history.
    fireEvent.change(screen.getByLabelText('Coin to study'), { target: { value: 'SOLUSDT' } })
    expect(await screen.findByText('Rolling 30-bar correlation · SOL · 1h', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(api.loadSeasonKlines).toHaveBeenCalledWith('SOLUSDT')
    // Clustered order keeps every coin.
    fireEvent.click(screen.getByText('Clustered'))
    expect(screen.getByLabelText('Correlation matrix').querySelectorAll('tbody tr').length).toBe(3)
  })

  it('a coin whose klines fail is flagged and the rest still compute', async () => {
    api.loadUniverse.mockResolvedValue(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
    api.loadKlines.mockImplementation((sym: string) =>
      sym === 'SOLUSDT' ? Promise.reject(new Error('HTTP 429')) : Promise.resolve(sym === 'BTCUSDT' ? btc : eth),
    )
    api.loadSeasonKlines.mockResolvedValue(btc)
    render(<CorrelationsPanel />)
    expect(await screen.findByText('1 coins failed — retrying', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.getByLabelText('Correlation matrix').querySelectorAll('tbody tr').length).toBe(2)
  })

  it('ticker call down: an error line, no crash', async () => {
    api.loadUniverse.mockRejectedValue(new Error('HTTP 451'))
    api.loadSeasonKlines.mockReturnValue(new Promise(() => {}))
    render(<CorrelationsPanel />)
    expect(await screen.findByText("Couldn't load Binance futures tickers — retrying", {}, { timeout: 5000 })).toBeInTheDocument()
    expect(api.loadKlines).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
