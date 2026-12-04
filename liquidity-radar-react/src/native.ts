// The Android app (Capacitor, see capacitor.config.ts). The UI ships inside
// the APK and runs at https://localhost, so the few calls to this site's own
// serverless functions (/api/*) are sent to the live deployment, which
// answers that origin (api/_cors.mjs). Everything else — exchange APIs and
// websockets — is already absolute and works as on the website.
//
// Also: the Android back button closes what is open (full-screen chart,
// dialogs, menus) before leaving the app, and a newer APK on the release page
// is offered once per launch.
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'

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

/** The release title ends in "(build N)"; N is the APK's versionCode. */
async function offerUpdate(): Promise<void> {
  try {
    const [info, res] = await Promise.all([
      App.getInfo(),
      fetch(RELEASE_API, { headers: { accept: 'application/vnd.github+json' } }),
    ])
    if (!res.ok) return
    const rel = (await res.json()) as { name?: string }
    const latest = Number(/\(build (\d+)\)/.exec(rel.name || '')?.[1])
    if (!latest || latest <= Number(info.build)) return
    if (window.confirm('A new version of Liquidity Radar is available. Download it now?')) {
      // A link off the app's own origin opens in the system browser.
      window.location.href = APK_URL
    }
  } catch {
    /* offline or rate-limited: try again next launch */
  }
}

export function initNativeApp(): void {
  if (!isNativeApp) return
  document.documentElement.classList.add('native-app')
  routeApiCalls()
  handleBackButton()
  setTimeout(() => void offerUpdate(), 8000)
}
