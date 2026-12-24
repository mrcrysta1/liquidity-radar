// SetupsPanel: loading → cards with matches and the track record → error
// without throwing; the fetcher and the tab/symbol actions are mocked, the
// Pro tab is "open".
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ UNIVERSE_SIZE: 60, CANDIDATES: 20, CACHE_MS: 180_000, fetchSetups: vi.fn() }))
vi.mock('../../../features/pro/setups/api', () => api)
const actions = vi.hoisted(() => ({
  getActiveTab: () => 'pro',
  subscribeActiveTab: () => () => {},
  switchTab: vi.fn(),
  setSymbol: vi.fn(() => Promise.resolve()),
}))
vi.mock('../../../features/actions/userActions', () => actions)

import { summarize } from '../../../features/pro/setups/track'
import { SetupsPanel } from './index'

const match = {
  scan: 'squeeze' as const,
  symbol: 'SOLUSDT',
  base: 'SOL',
  price: 180.5,
  strength: 64,
  direction: 'up' as const,
  facts: [
    { label: 'Funding APR', value: -22.4, unit: '%' as const },
    { label: 'OI 24h', value: 11.2, unit: '%' as const },
  ],
  why: 'Shorts pay -22.4% APR while OI grew +11.2%.',
}

const data = {
  matches: [match],
  coverage: { universe: 60, rsi: 58, oi: 24, candidates: 20 },
  failed: ['Hyperliquid'],
  record: summarize([{ scan: 'squeeze', symbol: 'SOLUSDT', t: 1, price: 100, dir: 'up', r4: 2.5 }]),
}

describe('SetupsPanel', () => {
  beforeEach(() => {
    api.fetchSetups.mockReset()
    actions.switchTab.mockClear()
    actions.setSymbol.mockClear()
  })

  it('shows the scanning line and every scan card first', () => {
    api.fetchSetups.mockReturnValue(new Promise(() => {}))
    render(<SetupsPanel />)
    expect(screen.getByText('Scanning the top 60 perps…')).toBeInTheDocument()
    expect(screen.getByText('Short-squeeze candidates')).toBeInTheDocument()
    expect(screen.getByText('Funding flip')).toBeInTheDocument()
    expect(screen.queryByText('No coin matches right now.')).not.toBeInTheDocument()
  })

  it('renders matches with their numbers, the coverage line and the track record', async () => {
    api.fetchSetups.mockResolvedValue(data)
    render(<SetupsPanel />)
    expect(await screen.findByText(/1 matches across 60 coins/)).toBeInTheDocument()
    expect(screen.getByText(/RSI for 58, OI change for 24/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'SOL' })).toBeInTheDocument()
    expect(screen.getByText('-22.4%')).toBeInTheDocument()
    expect(screen.getByText('+11.2%')).toBeInTheDocument()
    expect(screen.getByText(match.why)).toBeInTheDocument()
    expect(screen.getByTitle(/Strength 64\/100/)).toBeInTheDocument()
    // Five empty cards say so.
    expect(screen.getAllByText('No coin matches right now.')).toHaveLength(5)
    expect(screen.getByText(/No answer from Hyperliquid/)).toBeInTheDocument()
    // Track record: the squeeze row has one 4h result in favour.
    expect(screen.getByText('Small sample, logged in this browser only, not a backtest.')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(screen.getByText('+2.5%')).toBeInTheDocument()
  })

  it('the rules popover quotes the thresholds; tapping a coin opens Charts', async () => {
    api.fetchSetups.mockResolvedValue(data)
    render(<SetupsPanel />)
    await screen.findByRole('button', { name: 'SOL' })
    expect(screen.getByText(/Binance predicted funding APR < -10%/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'SOL' }))
    expect(actions.switchTab).toHaveBeenCalledWith('multichart')
    expect(actions.setSymbol).toHaveBeenCalledWith('SOLUSDT', { keepTab: true })
  })

  it('clear empties the track record table', async () => {
    api.fetchSetups.mockResolvedValue(data)
    render(<SetupsPanel />)
    await screen.findByText('+2.5%')
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryByText('+2.5%')).not.toBeInTheDocument()
  })

  it('every source down: an error line, no crash', async () => {
    api.fetchSetups.mockRejectedValue(new Error('Binance market data failed'))
    render(<SetupsPanel />)
    expect(await screen.findByText("Couldn't run the scans — retrying")).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
