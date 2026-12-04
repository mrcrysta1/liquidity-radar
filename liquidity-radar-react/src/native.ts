// The Android app (Capacitor, see capacitor.config.ts). The UI ships inside
// the APK and runs at https://localhost, so the few calls to this site's own
// serverless functions (/api/*) are sent to the live deployment, which
// answers that origin (api/_cors.mjs). Everything else — exchange APIs and
// websockets — is already absolute and works as on the website.
//
// Also: the Android back button closes what is open (full-screen chart,
// dialogs, menus) before leaving the app, and the app updates itself: a new
// web build is downloaded in the background and switched to the next time
// the app is backgrounded or reopened — no reinstall. Only a change to the
// native shell (rare) still needs a new APK, which is then offered.
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import { planUpdate, type Release } from './services/appUpdateMath'

export const isNativeApp = Capacitor.isNativePlatform()

const API_ORIGIN = 'https://liquidity-radar-seven.vercel.app'
const RELEASE_API = 'https://api.github.com/repos/mrcrysta1/liquidity-radar/releases/tags/android-latest'
const APK_URL = 'https://github.com/mrcrysta1/liquidity-radar/releases/download/android-latest/LiquidityRadar.apk'

/** Relative /api/ URLs point at the live deployment. */
function routeApiCalls(): void {
  const orig = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' && input.startsWith('/api/')) input = API_ORIGIN + input
    return orig(input, init)
  }
}

/** No pinch zoom in the app: the screen is the page, as in a native app
 *  (zooming let the whole view slide around). The website keeps zoom. */
function lockViewport(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  if (meta) meta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover'
}

/** Esc is what every dialog, menu and the full-screen chart already close on. */
function escape(): void {
  // On document: it bubbles on to window listeners too.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

const somethingOpen = (): boolean =>
  document.documentElement.classList.contains('radar-fs') ||
  !!document.querySelector(
    '.modal-overlay.open, dialog[open], .acct-overlay, .navsheet.open, .cp-menu:not(.cp-inline), .tf-menu, .ind-menu, ' +
      '.draw-menu, .layout-menu, .style-menu, .rail-menu, .sn-menu, .dctx-menu, .hsearch-pop',
  )

function handleBackButton(): void {
  void App.addListener('backButton', ({ canGoBack }) => {
    if (somethingOpen()) escape()
    else if (canGoBack) window.history.back()
    else void App.minimizeApp()
  })
}

/** The commit this web build came from (set by the APK workflow). */
const WEB_VERSION = (import.meta.env.VITE_WEB_VERSION as string | undefined) || ''
/** Look again when the app comes back after this long. */
const RECHECK_MS = 30 * 60_000

let lastCheck = 0
let checking = false
let apkOffered = false

/** Download a web build and make it the one the app opens next. */
async function stageWebUpdate(version: string, url: string, checksum?: string): Promise<void> {
  const { bundles } = await CapacitorUpdater.list()
  const have = bundles.find((b) => b.version === version && (b.status === 'success' || b.status === 'pending'))
  const bundle = have ?? (await CapacitorUpdater.download({ url, version, ...(checksum ? { checksum } : {}) }))
  await CapacitorUpdater.next({ id: bundle.id })
}

async function checkForUpdate(): Promise<void> {
  if (checking || Date.now() - lastCheck < RECHECK_MS) return
  checking = true
  lastCheck = Date.now()
  try {
    const [info, res] = await Promise.all([
      App.getInfo(),
      fetch(RELEASE_API, { headers: { accept: 'application/vnd.github+json' } }),
    ])
    if (!res.ok) return
    const plan = planUpdate((await res.json()) as Release, {
      webVersion: WEB_VERSION,
      versionName: info.version,
      build: Number(info.build),
    })
    if (plan.kind === 'web' && WEB_VERSION) await stageWebUpdate(plan.version, plan.url, plan.checksum)
    else if (plan.kind === 'apk' && !apkOffered) {
      apkOffered = true
      if (window.confirm('A new version of Liquidity Radar needs a one-time install. Download it now?')) {
        // A link off the app's own origin opens in the system browser.
        window.location.href = APK_URL
      }
    }
  } catch {
    // Offline, rate-limited or a failed download: try again in 5 minutes.
    lastCheck = Date.now() - RECHECK_MS + 5 * 60_000
  } finally {
    checking = false
  }
}

export function initNativeApp(): void {
  if (!isNativeApp) return
  // First: this web build started, so the updater keeps it (a build that
  // never gets here is rolled back to the previous one).
  void CapacitorUpdater.notifyAppReady()
  document.documentElement.classList.add('native-app')
  lockViewport()
  routeApiCalls()
  handleBackButton()
  setTimeout(() => void checkForUpdate(), 8000)
  void App.addListener('resume', () => void checkForUpdate())
}
