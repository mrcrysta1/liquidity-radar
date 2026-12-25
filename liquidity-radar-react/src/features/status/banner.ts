// The outage banner's rules, with no DOM: when it shows, how long a dismissal
// lasts, and where that is remembered. components/StatusBanner renders it.
import { accountsDegraded, type ServiceStatus } from './status'

/** A dismissal hides the banner for this long (the outage usually lasts days). */
export const DISMISS_MS = 6 * 60 * 60_000
export const DISMISS_KEY = 'lr-statusBannerDismissed'

/** When the banner was last dismissed (ms), 0 when never or unreadable. */
export function readDismissedAt(storage: Pick<Storage, 'getItem'> | null = safeStorage()): number {
  try {
    const v = storage?.getItem(DISMISS_KEY)
    const n = v ? Number(v) : 0
    return Number.isFinite(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}

/** Remember a dismissal; silently nothing when storage is unavailable. */
export function writeDismissedAt(at: number, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(DISMISS_KEY, String(at))
  } catch {
    /* private mode / quota: the banner simply shows again next load */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** A dismissal still in force at `now`. */
export const isDismissed = (dismissedAt: number, now: number): boolean => dismissedAt > 0 && now - dismissedAt < DISMISS_MS

/**
 * Show the banner? Only for a confirmed problem with accounts (auth not ok),
 * and not within six hours of the user closing it. A null status (not fetched
 * yet, or the probe itself failed) never shows it: an outage banner must not
 * be a false alarm.
 */
export function bannerVisible(status: ServiceStatus | null, dismissedAt: number, now = Date.now()): boolean {
  if (!accountsDegraded(status)) return false
  return !isDismissed(dismissedAt, now)
}

export const BANNER_TEXT =
  'Accounts and sync are temporarily unavailable (service quota). Charts, data and alerts on this device keep working.'
