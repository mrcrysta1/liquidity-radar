// A slim bar under the header when accounts are down: "Accounts and sync are
// temporarily unavailable…". Before this, a restricted Supabase project
// (HTTP 402, egress quota) showed as a silent sign-out and a quiet red line
// in the account menu; now the page says what is wrong and what still works.
//
// Lazy: Shell mounts it on idle, so nothing of this is in the entry chunk.
// It asks /api/status (cached 5 min at the CDN) and again every 5 minutes;
// a dismissal is remembered for 6 hours in localStorage. Guests see it too —
// they cannot sign in either.
import { useEffect, useState } from 'react'
import { BANNER_TEXT, bannerVisible, readDismissedAt, writeDismissedAt } from '../features/status/banner'
import { openServiceStatus } from '../features/status/openStatus'
import { REFRESH_MS, getStatusSnapshot, refreshStatus, subscribeStatus, type StatusSnapshot } from '../features/status/status'
import '../features/status/status.css'

export function StatusBanner() {
  const [snap, setSnap] = useState<StatusSnapshot>(getStatusSnapshot)
  const [dismissedAt, setDismissedAt] = useState<number>(readDismissedAt)
  useEffect(() => {
    const off = subscribeStatus(setSnap)
    void refreshStatus()
    const id = setInterval(() => void refreshStatus(), REFRESH_MS)
    return () => {
      off()
      clearInterval(id)
    }
  }, [])
  if (!bannerVisible(snap.status, dismissedAt)) return null
  const dismiss = () => {
    const now = Date.now()
    writeDismissedAt(now)
    setDismissedAt(now)
  }
  return (
    <div className="svc-banner" role="status" aria-live="polite" data-testid="status-banner">
      <span className="svc-dot warn" aria-hidden="true" />
      <span>{BANNER_TEXT}</span>
      <span className="svc-acts">
        <button type="button" onClick={openServiceStatus}>
          Details
        </button>
        <button type="button" className="svc-x" aria-label="Dismiss for 6 hours" onClick={dismiss}>
          ×
        </button>
      </span>
    </div>
  )
}
