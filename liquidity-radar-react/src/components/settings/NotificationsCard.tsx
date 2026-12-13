// Settings → "Notifications" (Android app only): whether the app may post
// alert notifications, a button to ask Android, and the way into the system
// screen when the prompt was refused (Android shows it only once). The app
// asks on its first launch (src/native.ts), like other apps do at install;
// this card is where a "no" is undone.
import { useEffect, useState } from 'react'
import { nativeNotifyAllowed, requestNativeNotify } from '../../features/alerts/nativeNotify'

type Allowed = 'unknown' | 'on' | 'off'

export function NotificationsCard() {
  const [allowed, setAllowed] = useState<Allowed>('unknown')
  const [busy, setBusy] = useState(false)
  const refresh = () =>
    void nativeNotifyAllowed().then((ok) => {
      setAllowed(ok ? 'on' : 'off')
      // Allowed (here or in Android's screen): alerts can ring while the app is closed too.
      if (ok) void import('../../features/alerts/pushRegister').then((m) => m.initPush())
    })
  useEffect(() => {
    refresh()
    // Back from the system settings screen: re-read the switch.
    const on = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  const ask = async () => {
    setBusy(true)
    try {
      const ok = await requestNativeNotify()
      setAllowed(ok ? 'on' : 'off')
      if (ok) void import('../../features/alerts/pushRegister').then((m) => m.initPush())
      // Refused before: Android will not prompt again, so open its own screen.
      if (!ok) {
        const m = await import('../../native')
        await m.openNotificationSettings()
      }
    } finally {
      setBusy(false)
    }
  }
  const openSettings = async () => {
    const m = await import('../../native')
    if (!(await m.openNotificationSettings())) refresh()
  }
  return (
    <div className="card upd-card">
      <div className="sec-head">
        <div className="sec-title">Notifications</div>
        <span className={'badge ' + (allowed === 'on' ? 'b-green' : allowed === 'off' ? 'b-red' : 'b-cyan')}>
          {allowed === 'on' ? 'ON' : allowed === 'off' ? 'OFF' : '…'}
        </span>
      </div>
      <p className="upd-note">
        Price and signal alerts ring, vibrate and show on the lock screen while the app is open or in the background.
        {allowed === 'off' && ' Notifications are currently off for this app.'}
      </p>
      <div className="upd-actions">
        {allowed !== 'on' && (
          <button type="button" className="btn-sm primary" disabled={busy || allowed === 'unknown'} onClick={() => void ask()}>
            Turn on notifications
          </button>
        )}
        <button type="button" className="btn-sm" onClick={() => void openSettings()}>
          Android notification settings
        </button>
      </div>
    </div>
  )
}
