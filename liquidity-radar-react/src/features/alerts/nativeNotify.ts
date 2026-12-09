// How a fired alert reaches the user beyond the in-page toast.
//
// Android app: a real system notification (status bar, lock screen, heads-up)
// on a high-importance channel with sound and vibration. Tapping it opens the
// app on that market.
// Website: the alerts engine's browser notification (./alerts) plus a short
// chime played here, since browser notifications are often silent.
//
// Alerts are judged inside the app, so they fire while it is open or recently
// in the background; Android stops a closed app, and then nothing is checked.
import type { LocalNotificationsPlugin } from '@capacitor/local-notifications'
import { isNativeApp } from '../../nativeDetect'
import { storageGet, storageSet } from '../../services/storage'

const CHANNEL = 'lr-alerts'
const SOUND_KEY = 'lr_alert_sound'

let channelMade = false
let tapHooked = false
let nextId = Math.floor(Date.now() / 1000) % 1_000_000

// The plugin is only ever called inside the app (every caller checks
// isNativeApp first), so the website never downloads it: loaded on first use.
let pluginP: Promise<LocalNotificationsPlugin> | null = null
const plugin = (): Promise<LocalNotificationsPlugin> =>
  (pluginP ??= import('@capacitor/local-notifications').then((m) => m.LocalNotifications))

export const alertSoundOn = (): boolean => storageGet<boolean>(SOUND_KEY, true) !== false
export function setAlertSound(on: boolean): void {
  storageSet(SOUND_KEY, on)
}

async function ensureChannel(): Promise<void> {
  if (channelMade) return
  // Importance 5 (max): heads-up with sound; vibration and the lock screen.
  await (await plugin()).createChannel({
    id: CHANNEL,
    name: 'Price & signal alerts',
    description: 'Your alerts from Liquidity Radar',
    importance: 5,
    visibility: 1,
    vibration: true,
    lights: true,
  })
  channelMade = true
}

function hookTap(): void {
  if (tapHooked) return
  tapHooked = true
  const w = window as unknown as { setSymbol?: (s: string) => void; switchTab?: (t: string) => void }
  void plugin().then((ln) =>
    ln.addListener('localNotificationActionPerformed', (a) => {
      const sym = (a.notification.extra as { sym?: string } | undefined)?.sym
      if (sym) w.setSymbol?.(sym)
      w.switchTab?.('radar')
    }),
  )
}

/** Whether the app may post notifications (always false on the website). */
export async function nativeNotifyAllowed(): Promise<boolean> {
  if (!isNativeApp) return false
  try {
    return (await (await plugin()).checkPermissions()).display === 'granted'
  } catch {
    return false
  }
}

/** Ask Android for permission (shown once; Android 13+). */
export async function requestNativeNotify(): Promise<boolean> {
  if (!isNativeApp) return false
  try {
    const ok = (await (await plugin()).requestPermissions()).display === 'granted'
    if (ok) {
      await ensureChannel()
      hookTap()
    }
    return ok
  } catch {
    return false
  }
}

/** Post a system notification now. Returns false when it could not. */
export async function nativeNotify(title: string, body: string, sym?: string): Promise<boolean> {
  if (!isNativeApp) return false
  try {
    if (!(await nativeNotifyAllowed())) return false
    await ensureChannel()
    hookTap()
    nextId = (nextId + 1) % 2_000_000_000
    await (await plugin()).schedule({
      notifications: [
        {
          id: nextId,
          title,
          body,
          largeBody: body,
          channelId: CHANNEL,
          extra: sym ? { sym } : undefined,
          autoCancel: true,
          foreground: true,
          // Now, not at a set time: no exact-alarm permission needed.
          isExactNotification: false,
        },
      ],
    })
    return true
  } catch {
    return false
  }
}

let ctx: AudioContext | null = null
/** A chime asked for while the context was suspended: played once it runs. */
let pendingChime = false
const audioCtor = (): typeof AudioContext | undefined =>
  window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext

/** The two notes, on a running context. */
function ring(): void {
  if (!ctx) return
  const t0 = ctx.currentTime
  ;[880, 1320].forEach((f, k) => {
    const o = ctx!.createOscillator()
    const g = ctx!.createGain()
    o.type = 'sine'
    o.frequency.value = f
    const t = t0 + k * 0.18
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
    o.connect(g).connect(ctx!.destination)
    o.start(t)
    o.stop(t + 0.4)
  })
}

/**
 * Browsers keep an AudioContext suspended until the page has seen a user
 * gesture (autoplay policy); resume() then settles only once one happens. A
 * chime from the alert loop on a page that was merely reloaded used to be
 * dropped there; it is now held and rung when the context runs.
 */
function resumeThenRing(): void {
  if (!ctx) return
  void ctx.resume().then(() => {
    if (pendingChime && ctx?.state === 'running') {
      pendingChime = false
      ring()
    }
  })
}
function primeAlertAudio(): void {
  try {
    const AC = audioCtor()
    if (!AC) return
    ctx = ctx ?? new AC()
    resumeThenRing()
  } catch {
    /* no audio */
  }
}
if (typeof window !== 'undefined' && !isNativeApp)
  for (const ev of ['pointerdown', 'keydown', 'touchend'])
    window.addEventListener(ev, primeAlertAudio, { capture: true, passive: true })

/** A short two-note chime (website; the app's notification has its own sound). */
export function playAlertChime(): void {
  if (!alertSoundOn()) return
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate([150, 80, 150])
    const AC = audioCtor()
    if (!AC) return
    ctx = ctx ?? new AC()
    if (ctx.state === 'running') {
      ring()
      return
    }
    pendingChime = true
    resumeThenRing()
  } catch {
    /* no audio: the notification and toast still show */
  }
}
