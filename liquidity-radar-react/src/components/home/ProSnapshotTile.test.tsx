// ProSnapshotTile: skeleton, then one row per Pro Desk headline with its
// source; a missing source reads "unavailable", never a made-up number; each
// row opens the Pro Desk on its section (storage + event + switchTab).
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({ switchTab: vi.fn() }))
vi.mock('../../features/actions/userActions', () => ({
  getActiveTab: () => 'home',
  subscribeActiveTab: () => () => {},
  switchTab: (t: string) => nav.switchTab(t),
}))

const data = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('../../features/home/proSnapshot', () => ({
  loadProSnapshot: () => data.load(),
}))

import { ProSnapshotTile } from './ProSnapshotTile'
import type { ProSnapshot } from '../../features/home/proSnapshot'

const FULL: ProSnapshot = {
  btcFunding: { rate8h: 0.009398, apr: 10.29, intervalH: 8 },
  extreme: { coin: 'INIT', rate8h: -4, apr: -4380 },
  oi: { pct: 0.19, coins: 115919, usd: 5.53e9 },
  ls: { ratio: 2.4771, longPct: 71.24 },
  maxPain: { expiry: '25DEC26', strike: 95000, pcOi: 0.654 },
  premium: -0.1202,
  at: Date.UTC(2026, 11, 24, 12),
}

const flush = () => act(async () => {
  await Promise.resolve()
  await Promise.resolve()
})

describe('ProSnapshotTile', () => {
  beforeEach(() => {
    nav.switchTab.mockReset()
    data.load.mockReset()
    localStorage.removeItem('lr.proDesk.section')
  })
  afterEach(() => {
    localStorage.removeItem('lr.proDesk.section')
  })

  it('shows a skeleton until the first answer', () => {
    data.load.mockReturnValue(new Promise(() => {}))
    render(<ProSnapshotTile />)
    expect(screen.getByText(/Reading funding, open interest and options/)).toBeInTheDocument()
  })

  it('renders every row with its source and units', async () => {
    data.load.mockResolvedValue(FULL)
    render(<ProSnapshotTile />)
    await flush()
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(6)
    expect(items[0]).toHaveTextContent('BTC funding')
    expect(items[0]).toHaveTextContent('Binance · per 8h')
    expect(items[0]).toHaveTextContent('+0.0094%')
    expect(items[0]).toHaveTextContent('+10.3% APR')
    expect(items[0].querySelector('b')).toHaveClass('up')
    expect(items[1]).toHaveTextContent('Top funding · INIT')
    expect(items[1]).toHaveTextContent('-4.00%')
    expect(items[1]).toHaveTextContent('-4380% APR')
    expect(items[1].querySelector('b')).toHaveClass('dn')
    expect(items[2]).toHaveTextContent('+0.19%')
    expect(items[2]).toHaveTextContent('now $5.53B')
    expect(items[3]).toHaveTextContent('2.48')
    expect(items[3]).toHaveTextContent('71% long')
    expect(items[4]).toHaveTextContent('$95,000')
    expect(items[4]).toHaveTextContent('Deribit 25DEC26 · P/C OI 0.65')
    expect(items[5]).toHaveTextContent('-0.120%')
    expect(screen.getByText(/refreshes every 2 min/)).toBeInTheDocument()
  })

  it('a source that failed says so instead of showing a number', async () => {
    data.load.mockResolvedValue({ ...FULL, maxPain: null, premium: null })
    render(<ProSnapshotTile />)
    await flush()
    const items = screen.getAllByRole('listitem')
    expect(items[4]).toHaveTextContent('Deribit · unavailable')
    expect(items[4].querySelector('b')).toHaveTextContent('—')
    expect(items[5]).toHaveTextContent('Coinbase · unavailable')
  })

  it('every source down: an error with a retry that fetches again', async () => {
    data.load.mockRejectedValue(new Error('down'))
    render(<ProSnapshotTile />)
    await flush()
    expect(screen.getByText(/Pro data unavailable/)).toBeInTheDocument()
    data.load.mockResolvedValue(FULL)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await flush()
    expect(screen.getAllByRole('listitem')).toHaveLength(6)
  })

  it('a row opens the Pro Desk on its section', async () => {
    data.load.mockResolvedValue(FULL)
    const seen: unknown[] = []
    const on = (e: Event) => seen.push((e as CustomEvent).detail)
    window.addEventListener('lr:pro-section', on)
    render(<ProSnapshotTile />)
    await flush()
    fireEvent.click(screen.getByRole('button', { name: /BTC max pain/ }))
    expect(localStorage.getItem('lr.proDesk.section')).toBe('options')
    expect(seen).toEqual(['options'])
    expect(nav.switchTab).toHaveBeenCalledWith('pro')
    fireEvent.click(screen.getByRole('button', { name: /Coinbase premium/ }))
    expect(localStorage.getItem('lr.proDesk.section')).toBe('macro')
    fireEvent.click(screen.getByRole('button', { name: /BTC funding/ }))
    expect(seen).toEqual(['options', 'macro', 'derivatives'])
    window.removeEventListener('lr:pro-section', on)
  })
})
