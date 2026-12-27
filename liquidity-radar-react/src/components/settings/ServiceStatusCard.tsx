// Settings → "Service status": one row per shared service — Accounts (Supabase
// auth), Sync (Supabase REST), Background alerts (the scheduled push-alerts
// worker's last run) and the App release (android-latest) — each with a
// coloured dot, and a "Re-check" button. Fed by /api/status through the shared
// store in features/status/status.ts; the header banner reads the same answer.
import { useEffect, useState } from 'react'
import {
  ago,
  fmtBytes,
  getStatusSnapshot,
  refreshStatus,
  stateLabel,
  stateTone,
  subscribeStatus,
  workerTone,
  type ServiceStatus,
  type StatusSnapshot,
  type Tone,
} from '../../features/status/status'
import '../../features/status/status.css'

const fmtTime = (iso?: string | null): string => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'
}
const fmtDate = (iso?: string | null): string => {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' }) : '—'
}

function StatusRow({ tone, name, note, value, href }: { tone: Tone; name: string; note: string; value: string; href?: string }) {
  return (
    <li className="svc-row">
      <span className={'svc-dot ' + tone} aria-hidden="true" />
      <span>
        <b>{name}</b>
        <small>{note}</small>
      </span>
      <span className={'svc-val ' + tone}>
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {value}
          </a>
        ) : (
          value
        )}
      </span>
    </li>
  )
}

/** The badge in the card header: the worst of the two account states. */
function overall(s: ServiceStatus | null): { cls: string; text: string } {
  if (!s) return { cls: 'b-gray', text: 'CHECKING' }
  const a = s.supabase.auth
  const r = s.supabase.rest
  if (a === 'ok' && r === 'ok') return { cls: 'b-green', text: 'ALL GOOD' }
  if (a === 'restricted' || r === 'restricted') return { cls: 'b-red', text: 'QUOTA' }
  if (a === 'down' || r === 'down') return { cls: 'b-red', text: 'OUTAGE' }
  return { cls: 'b-gray', text: 'UNKNOWN' }
}

export function ServiceStatusCard() {
  const [snap, setSnap] = useState<StatusSnapshot>(getStatusSnapshot)
  useEffect(() => {
    const off = subscribeStatus(setSnap)
    void refreshStatus()
    return off
  }, [])
  const s = snap.status
  const badge = overall(s)
  const wk = workerTone(s?.worker)
  const authNote =
    !s ? 'Checking…'
    : s.supabase.auth === 'restricted' ? 'The free database plan has used its monthly quota: sign-in waits until it resets.'
    : s.supabase.auth === 'down' ? 'The sign-in service is not answering.'
    : s.supabase.auth === 'unknown' ? (s.supabase.reason === 'not_configured' ? 'Sign-in is not set up on this deployment.' : 'Could not reach the sign-in service from the server.')
    : 'Google sign-in and session refresh.'
  const restNote =
    !s ? 'Checking…'
    : s.supabase.rest === 'restricted' ? 'Settings, drawings and alerts stay on this device until the quota resets.'
    : s.supabase.rest === 'down' ? 'The settings database is not answering.'
    : s.supabase.rest === 'unknown' ? 'Could not reach the settings database from the server.'
    : 'Your settings and alerts across devices.'
  return (
    <div className="card svc-card" id="serviceStatus">
      <div className="sec-head">
        <div className="sec-title">Service status</div>
        <span className={'badge ' + badge.cls}>{badge.text}</span>
      </div>
      <ul className="svc-rows">
        {s?.authBackend === 'firebase' ? (
          <>
            <StatusRow tone={s.firebase.auth ? 'ok' : 'bad'} name="Accounts" note={s.firebase.auth ? 'Sign-in runs on Firebase; the database quota no longer affects it.' : 'Firebase sign-in is not configured on this deployment.'} value={s.firebase.auth ? 'Working (Firebase)' : 'Not configured'} />
            <StatusRow tone={s.firebase.auth ? 'ok' : 'bad'} name="Sync" note={s.firebase.auth ? 'Settings, drawings and alerts sync through Firestore.' : 'Settings stay on this device.'} value={s.firebase.auth ? 'Working (Firestore)' : 'Off'} />
          </>
        ) : (
          <>
            <StatusRow tone={s ? stateTone(s.supabase.auth) : 'off'} name="Accounts" note={authNote} value={s ? stateLabel(s.supabase.auth) : '…'} />
            <StatusRow tone={s ? stateTone(s.supabase.rest) : 'off'} name="Sync" note={restNote} value={s ? stateLabel(s.supabase.rest) : '…'} />
          </>
        )}
        <StatusRow
          tone={wk.tone}
          name="Background alerts"
          note={
            s?.worker
              ? 'Scheduled check every 5 minutes · last run ' + ago(s.worker.lastRunAt) + (s.firebase.configured ? ' · phones + browsers' : '')
              : 'The scheduled alert checker has not reported a run.'
          }
          value={wk.label}
          href={s?.worker?.url}
        />
        <StatusRow
          tone={s?.release ? 'ok' : 'off'}
          name="App release"
          note={
            s?.release
              ? 'Published ' + fmtDate(s.release.publishedAt) + ' · APK ' + fmtBytes(s.release.apkSize) + (s.release.webZip ? ' · web ' + s.release.webZip.replace(/^web-/, '').slice(0, 7) : '')
              : 'The Android release could not be read.'
          }
          value={s?.release ? s.release.tag : '—'}
          href={s?.release?.url}
        />
      </ul>
      <div className="svc-foot">
        <small>
          {snap.failed && !s ? 'The status service did not answer.' : s ? 'Checked ' + fmtTime(s.supabase.checkedAt) : 'Checking…'}
          {snap.failed && s ? ' · last re-check failed' : ''}
        </small>
        <button type="button" className="btn-sm" disabled={snap.loading} onClick={() => void refreshStatus(true)}>
          {snap.loading ? 'Checking…' : 'Re-check'}
        </button>
      </div>
    </div>
  )
}
