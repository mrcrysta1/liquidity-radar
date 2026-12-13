// Background push alerts, the app's half (the server's half is
// radar-worker/src/push.ts). The phone registers with Firebase Cloud
// Messaging and its token is saved for the signed-in account
// (features/auth/session.ts → register_push_device, sql/014_push_alerts.sql).
// The alerts themselves already reach the server through the account sync
// (lr_alerts_v1 in user_settings), so a signed-in user's alerts ring on the
// phone even while the app is closed.
//
// Only inside an APK built with Firebase (google-services.json, written by
// the APK workflow; it sets VITE_PUSH_ENABLED=1): registering without it
// crashes the native side. Older shells without the plugin, the website and
// a build without Firebase all skip this quietly.
import { isNativeApp } from '../../nativeDetect'
import { setPushToken } from '../auth/session'

export const PUSH_BUILD = import.meta.env.VITE_PUSH_ENABLED === '1'

let started = false

/** Register for push (once per launch). Call only after notifications are allowed. */
export async function initPush(): Promise<boolean> {
  if (!isNativeApp || !PUSH_BUILD || started) return false
  try {
    const { Capacitor } = await import('@capacitor/core')
    if (!Capacitor.isPluginAvailable('PushNotifications')) return false
    const { PushNotifications } = await import('@capacitor/push-notifications')
    if ((await PushNotifications.checkPermissions()).receive !== 'granted') return false
    started = true
    await PushNotifications.addListener('registration', ({ value }) => {
      void import('@capacitor/app')
        .then(({ App }) => App.getInfo())
        .then((i) => i.version)
        .catch(() => '')
        .then((v) => setPushToken(value, v))
    })
    await PushNotifications.addListener('registrationError', (e) => {
      console.warn('[push] registration failed', e?.error)
    })
    // Tapping a push: open the app on that market, as a local alert does.
    await PushNotifications.addListener('pushNotificationActionPerformed', (a) => {
      const sym = (a.notification.data as { sym?: string } | undefined)?.sym
      const w = window as unknown as { setSymbol?: (s: string) => void; switchTab?: (t: string) => void }
      if (sym) w.setSymbol?.(sym)
      w.switchTab?.('radar')
    })
    // While the app is open its own engine rings the alert; a push arriving
    // then is not shown again (no presentationOptions in capacitor.config).
    await PushNotifications.register()
    return true
  } catch (e) {
    started = false
    console.warn('[push] not available', e)
    return false
  }
}
