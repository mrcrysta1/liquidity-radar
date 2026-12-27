// Settings → Service status: the four rows from a mocked /api/status payload,
// the header badge, and Re-check asking the server again.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetStatusStore } from '../../features/status/status'
import { ServiceStatusCard } from './ServiceStatusCard'

const restricted = {
  supabase: { auth: 'restricted', rest: 'restricted', checkedAt: '2026-12-25T10:00:00.000Z', reason: 'quota', authHttp: 402, restHttp: 402 },
  firebase: { configured: true, auth: false },
  authBackend: 'supabase',
  release: { tag: 'android-latest', publishedAt: '2026-12-13T08:00:00Z', apkSize: 12_900_000, webZip: 'web-abcdef1234.zip', url: 'https://github.com/x/y/releases/tag/android-latest' },
  worker: { lastRunAt: new Date(Date.now() - 3 * 60_000).toISOString(), conclusion: 'failure', status: 'completed', url: 'https://github.com/x/y/actions/runs/1' },
  checkedAt: '2026-12-25T10:00:00.000Z',
}
const healthy = {
  ...restricted,
  supabase: { auth: 'ok', rest: 'ok', checkedAt: '2026-12-25T10:05:00.000Z' },
  worker: { ...restricted.worker, conclusion: 'success' },
}
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })
const row = (name: string) => screen.getByText(name, { selector: 'b' }).closest('li') as HTMLElement

describe('ServiceStatusCard', () => {
  beforeEach(() => resetStatusStore())
  afterEach(() => resetStatusStore())

  it('renders every row from a restricted payload', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(restricted)))
    render(<ServiceStatusCard />)
    expect(await screen.findByText('QUOTA')).toBeInTheDocument()
    expect(document.getElementById('serviceStatus')).toBeInTheDocument()

    const accounts = row('Accounts')
    expect(within(accounts).getByText('Restricted (quota)')).toBeInTheDocument()
    expect(accounts.querySelector('.svc-dot')).toHaveClass('bad')
    expect(accounts).toHaveTextContent(/monthly quota/)

    const sync = row('Sync')
    expect(within(sync).getByText('Restricted (quota)')).toBeInTheDocument()
    expect(sync).toHaveTextContent(/stay on this device/)

    const alerts = row('Background alerts')
    expect(alerts.querySelector('.svc-dot')).toHaveClass('bad')
    const link = within(alerts).getByRole('link', { name: 'Last run failed' })
    expect(link).toHaveAttribute('href', 'https://github.com/x/y/actions/runs/1')
    expect(alerts).toHaveTextContent(/last run 3m ago/)
    expect(alerts).toHaveTextContent(/phones \+ browsers/)

    const release = row('App release')
    expect(release.querySelector('.svc-dot')).toHaveClass('ok')
    expect(within(release).getByRole('link', { name: 'android-latest' })).toHaveAttribute('href', 'https://github.com/x/y/releases/tag/android-latest')
    expect(release).toHaveTextContent(/APK 12\.3 MB/)
    expect(release).toHaveTextContent(/web abcdef1/)
    expect(screen.getByText(/^Checked /)).toBeInTheDocument()
  })

  it('shows green when everything works and Re-check asks the server again', async () => {
    const fetchMock = vi.fn(async () => json(healthy))
    vi.stubGlobal('fetch', fetchMock)
    render(<ServiceStatusCard />)
    expect(await screen.findByText('ALL GOOD')).toBeInTheDocument()
    expect(row('Accounts').querySelector('.svc-dot')).toHaveClass('ok')
    expect(within(row('Accounts')).getByText('Working')).toBeInTheDocument()
    expect(row('Background alerts').querySelector('.svc-dot')).toHaveClass('ok')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Re-check' }))
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('says so when the status service does not answer', async () => {
    render(<ServiceStatusCard />) // setup.ts: fetch rejects
    expect(await screen.findByText('The status service did not answer.')).toBeInTheDocument()
    expect(screen.getByText('CHECKING')).toBeInTheDocument()
    expect(within(row('Background alerts')).getByText('Not reported')).toBeInTheDocument()
  })
})
