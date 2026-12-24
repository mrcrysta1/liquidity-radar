import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { bootPopout } from './features/charts/popout'
import { bootChartRoute } from './features/charts/chartRoute'
import { isNativeApp } from './nativeDetect'

function boot(): void {
  // A `?popout=1` window is the chart alone (features/charts/popout).
  bootPopout()
  // /c/<coin>?tf=<interval> opens the chart on that pair (features/charts/chartRoute).
  bootChartRoute()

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
//
// Only a genuine chunk-load failure counts. Vite reports whatever rejected
// inside its import wrapper, and the bundler folds `import(x).then(m => m.f())`
// chains into that wrapper, so a data fetch failing inside such a chain used
// to arrive here too and reload the page on every network error.
const CHUNK_LOAD_FAILURE =
  /dynamically imported module|Importing a module script failed|Unable to preload CSS|error loading dynamically|module script failed|Loading chunk|Loading CSS chunk/i
const isChunkLoadFailure = (err: unknown): boolean => {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return CHUNK_LOAD_FAILURE.test(msg)
}
window.addEventListener('vite:preloadError', (e) => {
  const payload = (e as Event & { payload?: unknown }).payload
  // Not a missing chunk: leave the event alone so Vite rethrows the error
  // into the import's caller, which handles it like any other rejection.
  if (!isChunkLoadFailure(payload)) return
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
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(() => {
        // Background alerts (Web Push): a browser that already allowed
        // notifications re-registers its subscription quietly and handles a
        // tapped notification; everyone else never loads that code.
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted')
          void import('./features/alerts/webPush').then((m) => m.resume())
      })
      .catch(() => {})
  })
}
