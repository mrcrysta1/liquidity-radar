// MacroPanel: every card goes loading → data → error on its own without
// throwing; the seven loaders are mocked.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const data = vi.hoisted(() => ({
  EVERY: { stables: 600_000, treasuries: 1_800_000, global: 300_000, sectors: 600_000, dex: 600_000, cycle: 900_000, premium: 30_000 },
  loadGlobal: vi.fn(),
  loadPremium: vi.fn(),
  loadDex: vi.fn(),
  loadStables: vi.fn(),
  loadBtcCloses: vi.fn(),
  loadTreasuries: vi.fn(),
  loadSectors: vi.fn(),
}))
vi.mock('../../../features/pro/macro/macroData', () => data)

import { MacroPanel } from './index'

const loaders = [data.loadGlobal, data.loadPremium, data.loadDex, data.loadStables, data.loadBtcCloses, data.loadTreasuries, data.loadSectors]

function resolveAll() {
  data.loadGlobal.mockResolvedValue({ mcap: 3.2e12, chg24: 1.2, btcDom: 58.1, ethDom: 11.9, updated: null })
  data.loadPremium.mockResolvedValue([{ t: Date.now(), cb: 95_010, bn: 95_000, pct: 0.0105 }])
  data.loadDex.mockResolvedValue({ total24h: 8e9, chg1d: -3.1, total7d: 6e10, chg7d: 4.2 })
  data.loadStables.mockResolvedValue({
    top: [{ name: 'Tether', symbol: 'USDT', circ: 1.4e11, d1: 0.1, d7: 0.5, d30: 2.1 }],
    supply: { series: [{ t: 1, v: 1.9e11 }, { t: 2, v: 2e11 }], now: 2e11, chg30: { delta: 1e10, pct: 5.26 } },
  })
  data.loadBtcCloses.mockResolvedValue(Array.from({ length: 1500 }, (_, i) => 20_000 + i * 50))
  data.loadTreasuries.mockResolvedValue({
    totalBtc: 1e6,
    totalUsd: 9.5e10,
    pctSupply: 4.76,
    rows: [{ name: 'Strategy', symbol: 'MSTR', country: 'US', btc: 600_000, usd: 5.7e10, pct: 2.857 }],
  })
  data.loadSectors.mockResolvedValue([{ name: 'Layer 1', mcap: 2e12, chg24: 2.5, vol: 1e11 }])
}

describe('MacroPanel', () => {
  beforeEach(() => {
    loaders.forEach((f) => f.mockReset())
  })

  it('shows a loading line per card until the first answer', () => {
    loaders.forEach((f) => f.mockReturnValue(new Promise(() => {})))
    render(<MacroPanel />)
    expect(screen.getByText('Loading global market data…')).toBeInTheDocument()
    expect(screen.getByText('Loading BTC daily candles…')).toBeInTheDocument()
    expect(screen.getAllByText(/^Loading /)).toHaveLength(7)
  })

  it('renders every card from its data with its source line', async () => {
    resolveAll()
    render(<MacroPanel />)
    expect(await screen.findByText('Total market cap')).toBeInTheDocument()
    expect(await screen.findByText('Pi Cycle Top')).toBeInTheDocument()
    expect(screen.getByText('USDT')).toBeInTheDocument()
    expect(screen.getByText('Layer 1')).toBeInTheDocument()
    expect(screen.getByText(/Strategy/)).toBeInTheDocument()
    expect(screen.getAllByText(/^Source: /)).toHaveLength(7)
    expect(screen.queryByText(/^Loading /)).not.toBeInTheDocument()
  })

  it('every source down: each card shows its own error, nothing throws', async () => {
    loaders.forEach((f) => f.mockRejectedValue(new Error('HTTP 429')))
    render(<MacroPanel />)
    expect(await screen.findByText("Couldn't load global market data — retrying")).toBeInTheDocument()
    expect(await screen.findByText("Couldn't load treasury holdings — retrying")).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
