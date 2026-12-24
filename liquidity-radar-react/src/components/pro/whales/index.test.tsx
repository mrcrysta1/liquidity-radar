// WhalesPanel: leaderboard and sweep go loading → data → error without
// throwing; every Hyperliquid fetcher is mocked.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  fetchLeaderboard: vi.fn(),
  fetchSweep: vi.fn(),
  fetchAccount: vi.fn(),
  fetchFills: vi.fn(),
  loadWatch: () => [] as string[],
  saveWatch: vi.fn(),
  LEADERBOARD_TTL_MS: 300_000,
  SWEEP_TTL_MS: 120_000,
  SWEEP_WALLETS: 30,
}))
vi.mock('../../../features/pro/whales/api', () => api)

import { WhalesPanel } from './index'

const ADDR = '0x' + 'ab'.repeat(20)
const row = {
  address: ADDR,
  name: 'whale-one',
  accountValue: 12_345_678,
  pnl: { day: 1000, week: -2000, month: 30_000, allTime: 1e6 },
  roi: { day: 0.1, week: -0.2, month: 3, allTime: 40 },
  vlm: { day: 0, week: 0, month: 0, allTime: 0 },
}
const sweep = {
  at: Date.now(),
  wallets: 1,
  asked: 1,
  byCoin: [{ coin: 'BTC', long: 5e6, short: 1e6, net: 4e6, bias: 0.667, whales: 1 }],
  nearLiq: [],
}

describe('WhalesPanel', () => {
  beforeEach(() => {
    api.fetchLeaderboard.mockReset()
    api.fetchSweep.mockReset()
  })

  it('shows loading lines until the leaderboard arrives', () => {
    api.fetchLeaderboard.mockReturnValue(new Promise(() => {}))
    render(<WhalesPanel />)
    expect(screen.getByText('Loading the Hyperliquid leaderboard…')).toBeInTheDocument()
    expect(screen.getByText('Waiting for whale positions…')).toBeInTheDocument()
    expect(api.fetchSweep).not.toHaveBeenCalled()
  })

  it('renders the leaderboard, then the sweep built from its top wallets', async () => {
    api.fetchLeaderboard.mockResolvedValue({ at: Date.now(), rows: [row] })
    api.fetchSweep.mockResolvedValue(sweep)
    render(<WhalesPanel />)
    expect(await screen.findByText('whale-one')).toBeInTheDocument()
    expect(screen.getByText('$12.35M')).toBeInTheDocument()
    expect(await screen.findByText('Long $5.00M')).toBeInTheDocument()
    expect(screen.getByText('No whale position is within 5% of its liquidation price.')).toBeInTheDocument()
    expect(api.fetchSweep.mock.calls[0][0]).toEqual([ADDR])
  })

  it('leaderboard down: both cards say so, no crash', async () => {
    api.fetchLeaderboard.mockRejectedValue(new Error('HTTP 451'))
    render(<WhalesPanel />)
    expect(await screen.findByText("Couldn't load the Hyperliquid leaderboard — retrying")).toBeInTheDocument()
    expect(screen.getByText(/Couldn't load the leaderboard — retrying/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
