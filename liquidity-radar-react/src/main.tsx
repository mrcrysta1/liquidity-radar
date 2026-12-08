import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { bootPopout } from './features/charts/popout'
import { isNativeApp } from './nativeDetect'

function boot(): void {
  // A `?popout=1` window is the chart alone (features/charts/popout).
  bootPopout()

  // NOTE: StrictMode deliberately omitted — it double-runs effects in dev and
  // would open duplicate WebSocket streams and duplicate chart instances.
  createRoot(document.getElementById('root')!).render(<App />)
}

// The Android app: /api/ routing, back button, update check (./native). The
// Capacitor bridge is loaded only there, so the website's entry chunk no
// longer carries it; the app still runs initNativeApp before the first render
// (its fetch patch must be in place before the engine's first /api/ call).
if (isNativeApp) {
  import('./native').then(
    (m) => {
      m.initNativeApp()
      boot()
    },
    () => boot(),
  )
} else {
  boot()
}

// A new deploy renames the lazy chunks, so a tab left open from the previous
// build gets a 404 the first time it opens a lazy panel. Reload once into the
// new build; the session flag stops a loop if the chunk is missing for real.
window.addEventListener('vite:preloadError', (e) => {
  try {
    if (sessionStorage.getItem('lr-chunk-reload')) return
    sessionStorage.setItem('lr-chunk-reload', '1')
  } catch {
    return
  }
  e.preventDefault()
  location.reload()
})
window.addEventListener('load', () => {
  setTimeout(() => {
    try {
      sessionStorage.removeItem('lr-chunk-reload')
    } catch {
      /* storage unavailable: nothing to clear */
    }
  }, 10000)
})

// Installable app + offline shell (public/sw.js). Production builds only: in
// dev a worker would sit between Vite and the browser. It never caches market
// data, and it does not force a reload when a new version takes over.
// Not in the Android app: its files are already on the phone.
if (import.meta.env.PROD && !isNativeApp && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {})
  })
}
