// The outage banner: hidden while accounts work, shown on a restricted probe,
// × hides it for six hours, Details opens Settings, and it re-checks on a timer.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const switchTab = vi.fn()
vi.mock('../features/actions/userActions', () => ({ switchTab: (t: string) => switchTab(t) }))

import { DISMISS_KEY } from '../features/status/banner'
import { REFRESH_MS, resetStatusStore } from '../features/status/status'
import { StatusBanner } from './StatusBanner'

const payload = (auth: string) => ({
  supabase: { auth, rest: auth, checkedAt: '2026-12-25T10:00:00.000Z' },
  firebase: { configured: false, auth: false },
  authBackend: 'supabase',
  release: null,
  checkedAt: '2026-12-25T10:00:00.000Z',
})
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })
const flush = () => act(async () => {})

describe('StatusBanner', () => {
  beforeEach(() => {
    resetStatusStore()
    switchTab.mockClear()
  })
  afterEach(() => {
    resetStatusStore()
  })

  it('renders nothing while accounts work', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(payload('ok'))))
    render(<StatusBanner />)
    await flush()
    expect(screen.queryByTestId('status-banner')).not.toBeInTheDocument()
  })

  it('renders nothing when the status service itself is unreachable', async () => {
    render(<StatusBanner />) // setup.ts: fetch rejects
    await flush()
    expect(screen.queryByTestId('status-banner')).not.toBeInTheDocument()
  })

  it('shows the notice for a restricted project, Details opens Settings, × hides it for 6 h', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(payload('restricted'))))
    render(<StatusBanner />)
    const banner = await screen.findByTestId('status-banner')
    expect(banner).toHaveTextContent(/Accounts and sync are temporarily unavailable/)
    expect(banner).toHaveTextContent(/Charts, data and alerts on this device keep working/)
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(switchTab).toHaveBeenCalledWith('settings')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss for 6 hours' }))
    expect(screen.queryByTestId('status-banner')).not.toBeInTheDocument()
    expect(Number(localStorage.getItem(DISMISS_KEY))).toBeGreaterThan(0)
  })

  it('stays hidden inside the dismissal window, even on a fresh mount', async () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now() - 60_000))
    vi.stubGlobal('fetch', vi.fn(async () => json(payload('restricted'))))
    render(<StatusBanner />)
    await flush()
    expect(screen.queryByTestId('status-banner')).not.toBeInTheDocument()
  })

  it('re-checks every five minutes and appears when the project becomes restricted', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async () => json(payload('ok')))
    vi.stubGlobal('fetch', fetchMock)
    render(<StatusBanner />)
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('status-banner')).not.toBeInTheDocument()
    fetchMock.mockImplementation(async () => json(payload('restricted')))
    await act(async () => {
      vi.advanceTimersByTime(REFRESH_MS + 10)
    })
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('status-banner')).toBeInTheDocument()
  })
})
