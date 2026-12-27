// The Android app (Capacitor, see capacitor.config.ts). The UI ships inside
// the APK and runs at https://localhost, so the few calls to this site's own
// serverless functions (/api/*) are sent to the live deployment, which
// answers that origin (api/_cors.mjs). Everything else — exchange APIs and
// websockets — is already absolute and works as on the website.
//
// Also: the Android back button closes what is open (full-screen chart,
// dialogs, menus) before leaving the app; Google sign-in comes back from the
// system browser through an App Link; notifications are asked for on the
// first launch like any other app (and, once allowed, the phone registers for
// background push alerts); and the app updates itself: a new web
// build is downloaded in the background and applied the moment the app goes
// to the background (or from the "Restart" banner / Settings) — no reinstall.
// A change to the native shell (rare) is downloaded in-app as well and handed
// to Android's installer for one tap. Settings → "App update" shows what the
// updater did.
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { PluginListenerHandle } from '@capacitor/core'
import { App } from '@capacitor/app'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import {
  apkSha256,
  apkUrl,
  latestWebVersion,
  planUpdate,
  releaseBuild,
  type Release,
  type UpdateState,
} from './services/appUpdateMath'
import { storageGet, storageSet } from './services/storage'
import { showToast } from './utils/dom'
import { isNativeAuthReturn } from './features/auth/nativeReturn'
import { completeNativeSignIn } from './features/auth/session'
import { openChartUrl } from './features/charts/chartRoute'
import { nativeNotifyAllowed, requestNativeNotify } from './features/alerts/nativeNotify'
import { initPush } from './features/alerts/pushRegister'

export const isNativeApp = Capacitor.isNativePlatform()

const API_ORIGIN = 'https://liquidity-radar-seven.vercel.app'
const RELEASE_API = 'https://api.github.com/repos/mrcrysta1/liquidity-radar/releases/tags/android-latest'
const APK_URL = 'https://github.com/mrcrysta1/liquidity-radar/releases/download/android-latest/LiquidityRadar.apk'

// ---- the native shell's own plugin (android/.../AppShellPlugin.java) -------
// Absent in APKs older than the plugin: every call is wrapped, and the old
// browser-download path remains the fallback.
interface AppShellPlugin {
  canInstall(): Promise<{ allowed: boolean }>
  openInstallSettings(): Promise<void>
  openNotificationSettings(): Promise<void>
  /** ready only for a whole, newer, same-key APK; a broken one is deleted (reason says why). */
  hasDownloadedApk(): Promise<{ ready: boolean; reason?: string }>
  discardApk(): Promise<void>
  downloadApk(o: { url: string; sha256?: string }): Promise<{ id: number }>
  /** Rejects (code = reason) instead of opening Android's installer on a broken file. */
  installApk(): Promise<{ started: boolean; needsPermission?: boolean }>
  addListener(
    ev: 'apkDownload',
    fn: (e: { ok: boolean; reason: number; invalid?: string }) => void,
  ): Promise<PluginListenerHandle>
}
const AppShell = registerPlugin<AppShellPlugin>('AppShell')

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

// ---- Google sign-in returning from the system browser ----------------------
// Android reopens the app on the landing URL (App Link or custom scheme, see
// the manifest); the one-time code on it is exchanged for the session here.
// A chart link (/c/<coin>?tf=…, also an App Link) opens the chart on that
// pair, the same way the website reads it off its address.
function handleAuthReturn(): void {
  const open = (url: string): void => {
    if (isNativeAuthReturn(url)) void completeNativeSignIn(url)
    else openChartUrl(url)
  }
  void App.addListener('appUrlOpen', ({ url }) => open(url))
  // Cold start straight from the link: the URL arrives as the launch URL.
  void App.getLaunchUrl().then((l) => {
    if (l?.url) open(l.url)
  })
}

// ---- notifications --------------------------------------------------------
// Asked for on the first launch, the way other apps do at install, so alerts
// can ring before the user ever opens the alerts dialog. Android 13+ shows
// its own prompt once; a refusal is respected (Settings → Notifications has
// the way back in).
const NOTIFY_ASKED_KEY = 'lr-notifAsked'
async function firstRunNotifications(): Promise<void> {
  if (!(await nativeNotifyAllowed())) {
    if (storageGet<boolean>(NOTIFY_ASKED_KEY, false)) return
    storageSet(NOTIFY_ASKED_KEY, true)
    if (!(await requestNativeNotify())) return
  }
  // Allowed: register this phone for background push alerts (signed-in users'
  // alerts then ring while the app is closed; features/alerts/pushRegister).
  await initPush()
}

/** This app's page in Android's notification settings (channels, sound, lock screen). */
export async function openNotificationSettings(): Promise<boolean> {
  try {
    await AppShell.openNotificationSettings()
    return true
  } catch {
    return false
  }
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
// An APK download in flight when the app was closed is re-derived too.
if (state.phase === 'ready' || state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'apk-downloading')
  state = { ...state, phase: 'idle' }
state = { ...state, webVersion: WEB_VERSION }
const listeners = new Set<(s: UpdateState) => void>()

export function updateState(): UpdateState {
  return state
}
/** The last update check's outcome ({ phase, checkedAt, error, … }); same store as updateState(). */
export const getUpdateState = updateState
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

// ---- a new APK: downloaded in-app, installed with one tap ------------------
//
// Android's DownloadManager fetches the file (progress in the status bar,
// keeps going in the background); when it lands the banner offers Install,
// which opens the package installer on it. Android itself requires that tap,
// and once per phone it asks the user to allow this app to install updates.
// APKs older than the plugin fall back to the browser download.

let apkListener: PluginListenerHandle | null = null
let apkDownloading = false
/** The release the last APK download was for: re-fetched if the file turns out broken. */
let apkRelease: Release | null = null
/** Downloads redone after a failed check, so a bad asset cannot loop forever. */
let apkRetries = 0

async function startApkDownload(rel: Release): Promise<void> {
  if (apkDownloading) return
  const url = apkUrl(rel) || APK_URL
  const build = releaseBuild(rel)
  apkRelease = rel
  try {
    // Already here from an earlier check of this same release.
    if (build && state.apkBuild === build && (await AppShell.hasDownloadedApk()).ready) {
      setState({ phase: 'apk-ready' })
      showBanner('apk-ready')
      return
    }
    if (!apkListener) {
      apkListener = await AppShell.addListener('apkDownload', (e) => {
        apkDownloading = false
        if (e.ok) {
          apkRetries = 0
          setState({ phase: 'apk-ready' })
          showBanner('apk-ready')
        } else if (e.invalid && apkRetries < 1 && apkRelease) {
          // The file came down damaged (checksum or unreadable): the plugin
          // deleted it; fetch it once more before giving up.
          apkRetries++
          setState({ apkBuild: undefined })
          void startApkDownload(apkRelease)
        } else {
          // Shown in Settings; the browser link stays as the way out.
          setState({ phase: 'apk', error: 'Download failed (code ' + e.reason + ')' })
          showBanner('apk')
        }
      })
    }
    apkDownloading = true
    setState({ phase: 'apk-downloading', apkBuild: build || undefined, error: undefined })
    await AppShell.downloadApk({ url, sha256: apkSha256(rel) })
  } catch {
    // No plugin in this shell (older APK) or no download manager: as before.
    apkDownloading = false
    setState({ phase: 'apk' })
    showBanner('apk')
  }
}

/**
 * Hand the downloaded APK to the installer. Returns false when Android first
 * needs the user to allow installs from this app (its settings screen is
 * opened); the banner stays, so a second tap finishes the job.
 */
export async function installApkNow(): Promise<boolean> {
  try {
    const r = await AppShell.installApk()
    if (r.started) return true
    if (r.needsPermission) {
      showToast('Allow Liquidity Radar to install updates, then come back and tap Install')
      await AppShell.openInstallSettings()
    }
    return false
  } catch (e) {
    const why = (e as { code?: string })?.code
    hideBanner()
    if (why === 'not-newer') {
      // Already on this version (installed by hand, say): nothing to do.
      setState({ phase: 'none', apkBuild: undefined })
      return false
    }
    // Missing or damaged: download it again rather than let Android say
    // "package appears to be invalid".
    setState({ phase: 'apk', apkBuild: undefined })
    if (apkRelease && apkRetries < 1) {
      apkRetries++
      showToast('The downloaded update was incomplete — downloading it again')
      void startApkDownload(apkRelease)
    } else {
      window.location.href = APK_URL
    }
    return false
  }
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
      await startApkDownload(rel)
    } else {
      setState({ phase: 'none' })
      // A leftover download from a release that has since been installed.
      if (state.apkBuild) {
        setState({ apkBuild: undefined })
        AppShell.discardApk().catch(() => {})
      }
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
// build), "New app version downloaded — Install" (APK fetched in-app) or
// "A new app version needs a one-time install — Download" (older shells).
// window.confirm() was used before: a dialog that interrupts whatever the
// user is doing, and one tap on Cancel hid the update until the next launch.

type BannerKind = 'ready' | 'apk' | 'apk-ready'
let banner: HTMLElement | null = null
function showBanner(kind: BannerKind): void {
  if (banner) banner.remove()
  const el = document.createElement('div')
  el.className = 'upd-banner'
  el.setAttribute('role', 'status')
  const msg = document.createElement('span')
  msg.textContent =
    kind === 'ready' ? 'Update downloaded' : kind === 'apk-ready' ? 'New app version downloaded' : 'A new app version needs a one-time install'
  const act = document.createElement('button')
  act.type = 'button'
  act.textContent = kind === 'ready' ? 'Restart now' : kind === 'apk-ready' ? 'Install' : 'Download'
  act.onclick = () => {
    if (kind === 'ready') void applyUpdateNow()
    else if (kind === 'apk-ready') void installApkNow()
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
function hideBanner(): void {
  if (banner) banner.remove()
  banner = null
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
  handleAuthReturn()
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
  // After the first screen has settled: the notification prompt, then the update check.
  setTimeout(() => void firstRunNotifications(), 3000)
  setTimeout(() => void checkForUpdate(), 8000)
}
