// Is this the Android app (Capacitor shell) or the website? Answered without
// loading the Capacitor packages, so the website's entry bundle no longer
// carries @capacitor/core, @capacitor/app and the updater — ./native, which
// needs them, is a dynamic import taken only when this says yes (main.tsx).
//
// Same test as Capacitor.isNativePlatform(): the native shell injects its
// bridge object into the WebView before any page script runs
// (`window.androidBridge` on Android, `webkit.messageHandlers.bridge` on iOS)
// and, with it, the `window.Capacitor` global. A browser tab has none of them,
// so the website reads false exactly as before.
interface BridgeWindow {
  androidBridge?: unknown
  webkit?: { messageHandlers?: { bridge?: unknown } }
  Capacitor?: { isNativePlatform?: () => boolean }
}

function detect(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as BridgeWindow
  if (w.androidBridge || w.webkit?.messageHandlers?.bridge) return true
  try {
    return w.Capacitor?.isNativePlatform?.() === true
  } catch {
    return false
  }
}

/** True inside the Android app, false on the website. Fixed at boot. */
export const isNativeApp: boolean = detect()
