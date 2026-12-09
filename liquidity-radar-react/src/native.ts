// The Android app (Capacitor, see capacitor.config.ts). The UI ships inside
// the APK and runs at https://localhost, so the few calls to this site's own
// serverless functions (/api/*) are sent to the live deployment, which
// answers that origin (api/_cors.mjs). Everything else — exchange APIs and
// websockets — is already absolute and works as on the website.
//
// Also: the Android back button closes what is open (full-screen chart,
// dialogs, menus) before leaving the app, and the app updates itself: a new
// web build is downloaded in the background and applied the moment the app
// goes to the background (or from the "Restart" banner / Settings) — no
// reinstall. Only a change to the native shell (rare) still needs a new APK,
// which is then offered. Settings → "App update" shows what the updater did.
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import { latestWebVersion, planUpdate, type Release, type UpdateState } from './services/appUpdateMath'
import { storageGet, storageSet } from './services/storage'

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
export const WEB_VERSION = (import.meta.env.VITE_WEB_VERSION as string | undefined) || ''
/** Look again when the app comes back after this long. */
const RECHECK_MS = 30 * 60_000
/** Where the updater's last outcome lives, so Settings can show it after a restart. */
const STATE_KEY = 'lr-updateState'

let lastCheck = 0
let checking = false
let inBackground = false

// ---- updater state (read by components/settings/AppUpdateCard) ------------

let state: UpdateState = {
  phase: 'idle',
  checkedAt: 0,
  webVersion: WEB_VERSION,
  ...storageGet<Partial<UpdateState>>(STATE_KEY, {}),
}
// A build staged by a previous session either applied (then this build is it)
// or is still queued natively; either way "ready" is re-derived by a check.
if (state.phase === 'ready' || state.phase === 'checking' || state.phase === 'downloading') state = { ...state, phase: 'idle' }
state = { ...state, webVersion: WEB_VERSION }
const listeners = new Set<(s: UpdateState) => void>()

export function updateState(): UpdateState {
  return state
}
export function onUpdateState(fn: (s: UpdateState) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function setState(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch }
  storageSet(STATE_KEY, state)
  listeners.forEach((fn) => fn(state))
}

// ---- the check ------------------------------------------------------------

/** Download a web build and queue it as the one the app opens next. */
async function stageWebUpdate(version: string, url: string, checksum?: string): Promise<string> {
  const { bundles } = await CapacitorUpdater.list()
  const have = bundles.find((b) => b.version === version && (b.status === 'success' || b.status === 'pending'))
  const bundle = have ?? (await CapacitorUpdater.download({ url, version, ...(checksum ? { checksum } : {}) }))
  await CapacitorUpdater.next({ id: bundle.id })
  return bundle.id
}

/**
 * Switch to the staged bundle now. The plugin reloads the WebView into it and
 * nothing after this call runs. It then expects notifyAppReady() within 15 s
 * (initNativeApp calls it first thing) and rolls back to this build if not.
 */
export async function applyUpdateNow(): Promise<void> {
  const id = state.bundleId
  if (!id || state.phase !== 'ready') return
  setState({ appliedAt: Date.now() })
  await CapacitorUpdater.set({ id })
}

export async function checkForUpdate(force = false): Promise<void> {
  if (checking || (!force && Date.now() - lastCheck < RECHECK_MS)) return
  checking = true
  lastCheck = Date.now()
  setState({ phase: 'checking', checkedAt: lastCheck, error: undefined })
  try {
    const [info, res] = await Promise.all([
      App.getInfo(),
      fetch(RELEASE_API, { headers: { accept: 'application/vnd.github+json' } }),
    ])
    if (!res.ok) throw new Error('GitHub answered ' + res.status)
    const rel = (await res.json()) as Release
    setState({ versionName: info.version, latest: latestWebVersion(rel) })
    const plan = planUpdate(rel, { webVersion: WEB_VERSION, versionName: info.version, build: Number(info.build) })
    if (plan.kind === 'web' && WEB_VERSION) {
      setState({ phase: 'downloading' })
      const bundleId = await stageWebUpdate(plan.version, plan.url, plan.checksum)
      setState({ phase: 'ready', bundleId, readyAt: Date.now() })
      // Nobody is looking: switch now, so the next open is the new build.
      if (inBackground || document.visibilityState === 'hidden') await applyUpdateNow()
      else showBanner('ready')
    } else if (plan.kind === 'apk') {
      setState({ phase: 'apk' })
      showBanner('apk')
    } else {
      setState({ phase: 'none' })
    }
  } catch (e) {
    // Offline, rate-limited or a failed download: shown in Settings, retried in 5 minutes.
    setState({ phase: 'error', error: (e as Error)?.message || String(e) })
    lastCheck = Date.now() - RECHECK_MS + 5 * 60_000
  } finally {
    checking = false
  }
}

// ---- the banner -----------------------------------------------------------
//
// A one-line bar above the tab bar: "Update downloaded — Restart now" (web
// build) or "A new app version needs a one-time install — Download" (APK).
// window.confirm() was used before: a dialog that interrupts whatever the
// user is doing, and one tap on Cancel hid the update until the next launch.

let banner: HTMLElement | null = null
function showBanner(kind: 'ready' | 'apk'): void {
  if (banner) banner.remove()
  const el = document.createElement('div')
  el.className = 'upd-banner'
  el.setAttribute('role', 'status')
  const msg = document.createElement('span')
  msg.textContent = kind === 'ready' ? 'Update downloaded' : 'A new app version needs a one-time install'
  const act = document.createElement('button')
  act.type = 'button'
  act.textContent = kind === 'ready' ? 'Restart now' : 'Download'
  act.onclick = () => {
    if (kind === 'ready') void applyUpdateNow()
    // A link off the app's own origin opens in the system browser.
    else window.location.href = APK_URL
  }
  const later = document.createElement('button')
  later.type = 'button'
  later.className = 'upd-later'
  later.setAttribute('aria-label', 'Later')
  later.textContent = '×'
  later.onclick = () => {
    el.remove()
    banner = null
  }
  el.append(msg, act, later)
  document.body.appendChild(el)
  banner = el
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
  // What the plugin did on its own: a staged build that failed to start was
  // rolled back (updateFailed) — Settings shows it instead of it vanishing.
  void CapacitorUpdater.addListener('updaterEvent', (ev) => {
    if (ev.type === 'updateFailed') setState({ phase: 'error', error: 'The new build failed to start and was rolled back' })
    else if (ev.type === 'downloadFailed') setState({ phase: 'error', error: 'Download failed' })
  })
  void App.addListener('appStateChange', ({ isActive }) => {
    inBackground = !isActive
    if (isActive) void checkForUpdate()
    // Backgrounded with a build staged: apply it now, so it is there on return.
    else if (state.phase === 'ready') void applyUpdateNow()
  })
  setTimeout(() => void checkForUpdate(), 8000)
}
