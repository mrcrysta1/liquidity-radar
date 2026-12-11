// Settings → "App update" (Android app only): which web build is running,
// which the release offers, what the updater last did, and buttons to check
// now and to restart into a downloaded build. Before this the updater was
// invisible: a phone stuck on an old build gave nothing to go on.
import { useEffect, useState } from 'react'
import { updateStatusText, type UpdateState } from '../../services/appUpdateMath'

type NativeMod = typeof import('../../native')

const fmtTime = (t?: number): string => (t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—')

export function AppUpdateCard() {
  const [mod, setMod] = useState<NativeMod | null>(null)
  const [st, setSt] = useState<UpdateState | null>(null)
  useEffect(() => {
    let off: (() => void) | undefined
    let alive = true
    void import('../../native').then((m) => {
      if (!alive) return
      setMod(m)
      setSt(m.updateState())
      off = m.onUpdateState(setSt)
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])
  if (!st) return null
  const busy = st.phase === 'checking' || st.phase === 'downloading' || st.phase === 'apk-downloading'
  return (
    <div className="card upd-card">
      <div className="sec-head">
        <div className="sec-title">App update</div>
        <span className={'badge ' + (st.phase === 'ready' || st.phase === 'apk-ready' ? 'b-green' : st.phase === 'error' ? 'b-red' : 'b-cyan')}>
          {st.phase === 'ready' || st.phase === 'apk-ready' ? 'READY' : st.phase === 'error' ? 'FAILED' : st.phase === 'apk' ? 'APK' : busy ? 'WORKING' : 'OK'}
        </span>
      </div>
      <dl className="upd-rows">
        <dt>App</dt>
        <dd>{st.versionName || '—'}</dd>
        <dt>Running build</dt>
        <dd>{st.webVersion ? st.webVersion.slice(0, 7) : 'built-in'}</dd>
        <dt>Latest build</dt>
        <dd>{st.latest ? st.latest.slice(0, 7) : '—'}</dd>
        <dt>Last check</dt>
        <dd>{fmtTime(st.checkedAt)}</dd>
        <dt>Status</dt>
        <dd>{updateStatusText(st)}</dd>
      </dl>
      <div className="upd-actions">
        <button type="button" className="btn-sm" disabled={busy || !mod} onClick={() => void mod?.checkForUpdate(true)}>
          Check now
        </button>
        {st.phase === 'ready' && (
          <button type="button" className="btn-sm primary" onClick={() => void mod?.applyUpdateNow()}>
            Restart into update
          </button>
        )}
        {st.phase === 'apk-ready' && (
          <button type="button" className="btn-sm primary" onClick={() => void mod?.installApkNow()}>
            Install new version
          </button>
        )}
      </div>
      <p className="upd-note">
        Updates download on their own and apply when the app goes to the background or when you tap Restart. The rare
        new app version is downloaded here too and installed with one tap — Android asks once to allow installs from
        this app.
      </p>
    </div>
  )
}
