// The status store: one shared request, a 5-minute memory, a failed probe
// keeps the last answer; plus the payload normaliser and the small formatters.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  REFRESH_MS,
  WORKER_STALE_MS,
  accountsDegraded,
  ago,
  fmtBytes,
  getStatusSnapshot,
  normalizeStatus,
  refreshStatus,
  resetStatusStore,
  stateTone,
  subscribeStatus,
  workerTone,
} from './status'

const payload = {
  supabase: { auth: 'restricted', rest: 'restricted', checkedAt: '2026-12-25T10:00:00.000Z', reason: 'quota', authHttp: 402, restHttp: 402 },
  firebase: { configured: true, auth: false },
  authBackend: 'supabase',
  release: { tag: 'android-latest', name: 'Liquidity Radar (build 92)', publishedAt: '2026-12-13T08:00:00Z', apkSize: 12_900_000, webZip: 'web-abcdef1234.zip', url: 'https://github.com/x/y/releases/tag/android-latest' },
  worker: { lastRunAt: '2026-12-25T09:55:00Z', conclusion: 'success', status: 'completed', url: 'https://github.com/x/y/actions/runs/1' },
  checkedAt: '2026-12-25T10:00:00.000Z',
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

describe('normalizeStatus', () => {
  it('keeps a full payload', () => {
    const s = normalizeStatus(payload)!
    expect(s.supabase).toEqual(payload.supabase)
    expect(s.release?.apkSize).toBe(12_900_000)
    expect(s.worker?.conclusion).toBe('success')
    expect(s.firebase.configured).toBe(true)
    expect(s.authBackend).toBe('supabase')
  })
  it('reads the auth backend and the Firebase web flag; judges accounts by that backend', () => {
    const fb = normalizeStatus({ ...payload, authBackend: 'firebase', firebase: { configured: false, auth: true } })!
    expect(fb.authBackend).toBe('firebase')
    expect(fb.firebase.auth).toBe(true)
    // Supabase is restricted in the payload, but sign-in runs on Firebase: not degraded.
    expect(accountsDegraded(fb)).toBe(false)
    expect(accountsDegraded(normalizeStatus({ ...payload, authBackend: 'firebase', firebase: { auth: false } }))).toBe(true)
    expect(accountsDegraded(normalizeStatus(payload))).toBe(true)
    expect(accountsDegraded(normalizeStatus({ ...payload, supabase: { ...payload.supabase, auth: 'ok' } }))).toBe(false)
  })
  it('fills gaps with unknown and drops junk', () => {
    const s = normalizeStatus({ supabase: { auth: 'maybe' }, release: 'nope', worker: 7 })!
    expect(s.supabase.auth).toBe('unknown')
    expect(s.supabase.rest).toBe('unknown')
    expect(s.release).toBeNull()
    expect(s.worker).toBeUndefined()
    expect(s.firebase.configured).toBe(false)
    expect(normalizeStatus(null)).toBeNull()
    expect(normalizeStatus('x')).toBeNull()
  })
})

describe('status store', () => {
  beforeEach(() => {
    resetStatusStore()
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-12-25T12:00:00Z'))
  })
  afterEach(() => {
    resetStatusStore()
  })

  it('fetches once for concurrent callers and notifies subscribers', async () => {
    const fetchMock = vi.fn(async () => json(payload))
    vi.stubGlobal('fetch', fetchMock)
    const seen: boolean[] = []
    subscribeStatus((s) => seen.push(s.loading))
    const [a, b] = await Promise.all([refreshStatus(), refreshStatus()])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/status', expect.objectContaining({ headers: { accept: 'application/json' } }))
    expect(a?.supabase.auth).toBe('restricted')
    expect(b).toBe(a)
    expect(seen).toEqual([true, false])
    expect(getStatusSnapshot().failed).toBe(false)
    expect(getStatusSnapshot().fetchedAt).toBe(Date.now())
  })

  it('reuses the answer for five minutes unless forced', async () => {
    const fetchMock = vi.fn(async () => json(payload))
    vi.stubGlobal('fetch', fetchMock)
    await refreshStatus()
    vi.advanceTimersByTime(REFRESH_MS - 1000)
    await refreshStatus()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await refreshStatus(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(REFRESH_MS + 1)
    await refreshStatus()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('keeps the previous status when a re-check fails, and flags it', async () => {
    const fetchMock = vi.fn(async () => json(payload))
    vi.stubGlobal('fetch', fetchMock)
    await refreshStatus()
    fetchMock.mockImplementationOnce(async () => json({ error: 'nope' }, 502))
    const r = await refreshStatus(true)
    expect(r).toBeNull()
    expect(getStatusSnapshot().status?.supabase.auth).toBe('restricted')
    expect(getStatusSnapshot().failed).toBe(true)
    // A network error is the same story.
    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError('offline')
    })
    expect(await refreshStatus(true)).toBeNull()
    expect(getStatusSnapshot().status).not.toBeNull()
  })

  it('starts empty and stays empty when the first probe fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json('garbage')))
    expect(await refreshStatus()).toBeNull()
    expect(getStatusSnapshot()).toMatchObject({ status: null, failed: true, loading: false })
  })
})

describe('presentation helpers', () => {
  it('maps states to tones', () => {
    expect(stateTone('ok')).toBe('ok')
    expect(stateTone('restricted')).toBe('bad')
    expect(stateTone('down')).toBe('bad')
    expect(stateTone('unknown')).toBe('off')
  })
  it('judges the worker from its last run', () => {
    const now = Date.parse('2026-12-25T10:00:00Z')
    expect(workerTone(undefined, now)).toEqual({ tone: 'off', label: 'Not reported' })
    expect(workerTone({ lastRunAt: '2026-12-25T09:57:00Z', conclusion: 'success' }, now).tone).toBe('ok')
    expect(workerTone({ lastRunAt: new Date(now - WORKER_STALE_MS - 1).toISOString(), conclusion: 'success' }, now)).toEqual({
      tone: 'warn',
      label: 'Last run OK, but late',
    })
    expect(workerTone({ lastRunAt: '2026-12-25T09:57:00Z', conclusion: 'failure' }, now).tone).toBe('bad')
    expect(workerTone({ lastRunAt: null, conclusion: 'running' }, now).label).toBe('Running now')
    expect(workerTone({ lastRunAt: null, conclusion: 'skipped' }, now).tone).toBe('warn')
  })
  it('formats sizes and ages', () => {
    expect(fmtBytes(12_900_000)).toBe('12.3 MB')
    expect(fmtBytes(2048)).toBe('2 KB')
    expect(fmtBytes(null)).toBe('—')
    const now = Date.parse('2026-12-25T10:00:00Z')
    expect(ago('2026-12-25T09:59:50Z', now)).toBe('just now')
    expect(ago('2026-12-25T09:55:00Z', now)).toBe('5m ago')
    expect(ago('2026-12-25T07:00:00Z', now)).toBe('3h ago')
    expect(ago('2026-12-20T07:00:00Z', now)).toBe('5d ago')
    expect(ago(null, now)).toBe('—')
  })
})
