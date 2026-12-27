// The outage banner's rules: shows only for a confirmed accounts problem,
// stays hidden for six hours after a dismissal, survives a broken storage.
import { describe, expect, it } from 'vitest'
import { DISMISS_KEY, DISMISS_MS, bannerVisible, isDismissed, readDismissedAt, writeDismissedAt } from './banner'
import type { ServiceStatus } from './status'

const status = (auth: ServiceStatus['supabase']['auth'], rest = auth): ServiceStatus => ({
  supabase: { auth, rest, checkedAt: '2026-12-25T10:00:00.000Z' },
  firebase: { configured: false, auth: false },
  authBackend: 'supabase',
  release: null,
  checkedAt: '2026-12-25T10:00:00.000Z',
})

describe('bannerVisible', () => {
  const now = Date.parse('2026-12-25T12:00:00Z')
  it('is hidden until a status has arrived', () => {
    expect(bannerVisible(null, 0, now)).toBe(false)
  })
  it('is hidden when accounts work', () => {
    expect(bannerVisible(status('ok'), 0, now)).toBe(false)
    // REST alone failing is not a sign-in outage (settings sync has its own red line).
    expect(bannerVisible(status('ok', 'restricted'), 0, now)).toBe(false)
  })
  it('shows for a restricted, down or unknown auth', () => {
    expect(bannerVisible(status('restricted'), 0, now)).toBe(true)
    expect(bannerVisible(status('down'), 0, now)).toBe(true)
    expect(bannerVisible(status('unknown'), 0, now)).toBe(true)
  })
  it('on the Firebase backend only a missing web config shows it', () => {
    const fb = (auth: boolean): ServiceStatus => ({ ...status('restricted'), authBackend: 'firebase', firebase: { configured: false, auth } })
    expect(bannerVisible(fb(true), 0, now)).toBe(false)
    expect(bannerVisible(fb(false), 0, now)).toBe(true)
  })
  it('stays hidden for six hours after a dismissal, then returns', () => {
    const dismissed = now - 1000
    expect(bannerVisible(status('restricted'), dismissed, now)).toBe(false)
    expect(bannerVisible(status('restricted'), dismissed, dismissed + DISMISS_MS - 1)).toBe(false)
    expect(bannerVisible(status('restricted'), dismissed, dismissed + DISMISS_MS)).toBe(true)
  })
})

describe('dismissal memory', () => {
  it('round-trips through localStorage', () => {
    expect(readDismissedAt()).toBe(0)
    writeDismissedAt(1_700_000_000_000)
    expect(localStorage.getItem(DISMISS_KEY)).toBe('1700000000000')
    expect(readDismissedAt()).toBe(1_700_000_000_000)
    expect(isDismissed(1_700_000_000_000, 1_700_000_000_000 + 60_000)).toBe(true)
  })
  it('treats garbage as never dismissed', () => {
    localStorage.setItem(DISMISS_KEY, 'soon')
    expect(readDismissedAt()).toBe(0)
    localStorage.setItem(DISMISS_KEY, '-5')
    expect(readDismissedAt()).toBe(0)
  })
  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    expect(readDismissedAt(broken)).toBe(0)
    expect(() => writeDismissedAt(Date.now(), broken)).not.toThrow()
    expect(readDismissedAt(null)).toBe(0)
  })
})
