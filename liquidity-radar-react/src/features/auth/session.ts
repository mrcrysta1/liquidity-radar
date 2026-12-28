// Accounts: email + password and Google sign-in, and the per-user settings
// that come with them (see sync.ts). The account service behind it is one of
// two backends (./backend.ts) chosen by configuration (./config.ts):
// Firebase when its web config is present, else Supabase. This module owns
// the app-facing state; components never see which backend is in use.
//
// The backend's client is loaded only when it is needed — a stored session,
// a sign-in link landing, or the account dialog opening — so a signed-out
// visitor's first load is unchanged.
//
// Outages (the December 2026 Supabase egress quota): a session the service
// refuses to refresh is NOT a sign-out. The user stays signed in on this
// device ("degraded"), their settings stay local, and the session is retried
// with backoff; the dialog says so (AccountMenu) instead of reloading.
import { useSyncExternalStore } from 'react'
import type { AuthBackend, AuthEvent, BackendUser, RegisterRow, ServerRuleState } from './backend'
import { msg } from './backend'
import type { AuthBackendKind, AuthConfig } from './config'
import { AUTH_ON, AUTH_KEY, AUTH_URL, authPending, firebasePending, knownConfig, resolveAuthConfig, supabasePending } from './config'
import { apply, collect, K, same, startSyncing, stopSyncing } from './sync'
import type { Profile } from './sync'
import type { Profile as UserProfile, ProfileEdit } from './profile'
import { isNativeApp } from '../../nativeDetect'
import { isNativeHandoffRequest, parseNativeAuthReturn } from './nativeReturn'
import type { AuthServiceState } from './serviceState'
import { backoffMs, getAuthServiceState, onAuthServiceState, probeAuthService, setAuthServiceState } from './serviceState'
import { diffKeys, kbOf, split } from './firebase/settings'

export { getAuthServiceState, onAuthServiceState } from './serviceState'
export type { AuthServiceState } from './serviceState'

export interface Account {
  id: string
  email: string
  name: string
  avatar: string | null
  provider: string
}

type Status = 'off' | 'loading' | 'guest' | 'user'
interface AuthState {
  status: Status
  /** Which account system is in use (null until known). */
  backend: AuthBackendKind | null
  user: Account | null
  syncedAt: number | null
  saving: boolean
  error: string
  notice: string
  /** The dialog opens itself for a password-reset link. */
  recovery: boolean
  /** What is saved about the user (user_profiles / users/{uid}), and why Google could not be read, if it could not. */
  profile: UserProfile | null
  profileError: string
  /** Signed in, but the service refused the session or a save: kept on this device, retrying. */
  degraded: boolean
  /** The account service's health, for the dialog and a status banner. */
  service: AuthServiceState
  /**
   * First sign-in to the new account system on a device that had settings:
   * the light ones were uploaded; the heavy ones (drawings, scripts, trade
   * records) wait for the user's say-so.
   */
  migration: { heavyKb: number; heavyPending: boolean } | null
}

const initial = (): AuthState => ({
  status: AUTH_ON ? 'loading' : 'off',
  backend: null,
  user: null,
  syncedAt: null,
  saving: false,
  error: '',
  notice: '',
  recovery: false,
  profile: null,
  profileError: '',
  degraded: false,
  service: getAuthServiceState(),
  migration: null,
})
let st: AuthState = initial()
let version = 0
const listeners = new Set<() => void>()
function set(p: Partial<AuthState>): void {
  st = { ...st, ...p }
  version++
  listeners.forEach((f) => f())
}
export const getAuth = () => st
/** Called on every auth-state change (outside React; features/alerts/webPush.ts waits for sign-in this way). */
export function subscribeAuth(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function useAuth(): AuthState {
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => {
        listeners.delete(f)
      }
    },
    () => version,
  )
  return st
}
onAuthServiceState((service) => set({ service }))

// ---- the backend ------------------------------------------------------------------

let backend: AuthBackend | null = null
let backendP: Promise<AuthBackend> | null = null

function make(cfg: AuthConfig): Promise<AuthBackend> {
  if (cfg.backend === 'firebase' && cfg.firebase) {
    const fb = cfg.firebase
    return import('./firebase').then((m) => new m.FirebaseBackend(fb))
  }
  if (cfg.backend === 'supabase' && cfg.supabase) {
    const sb = cfg.supabase
    return import('./supabase').then((m) => new m.SupabaseBackend(sb.url, sb.key))
  }
  return Promise.reject(new Error('Sign-in is not switched on for this site yet.'))
}

/**
 * The backend, made on first use from the known configuration (fetching the
 * live one when nothing is known). A failed chunk load does not stick.
 */
export function getBackend(o: { wait?: boolean } = {}): Promise<AuthBackend> {
  if (backend) return Promise.resolve(backend)
  if (!backendP)
    backendP = resolveAuthConfig({ wait: o.wait })
      .then((cfg) => make(cfg))
      .then((b) => {
        backend = b
        set({ backend: b.kind })
        b.onChange(onEvent)
        return b
      })
      .catch((e) => {
        backendP = null
        throw e
      })
  return backendP
}

/** The backend when it is already loaded (features that only act once signed in). */
export const currentBackend = (): AuthBackend | null => backend

/** The bearer token for the site's own functions (api/push-test.mjs), or null while signed out. */
export async function getAccessToken(): Promise<string | null> {
  if (!backend || !st.user) return null
  return backend.accessToken()
}

function toAccount(u: BackendUser): Account {
  return { id: u.id, email: u.email, name: u.name, avatar: u.avatar, provider: u.provider }
}

function onEvent(e: AuthEvent): void {
  if (e.type === 'recovery') set({ recovery: true })
  else if (e.type === 'signed_in') void signedIn(e.user, e.googleToken)
  else void signedOut(e.reason)
}

// ---- settings ------------------------------------------------------------------

let lastPushed: Profile | null = null
/** Heavy keys the migration has not uploaded yet (the light push left them out). */
let holdHeavy = false
async function push(): Promise<void> {
  const u = st.user
  if (!u || !backend) return
  const data = collect()
  // The engine rewrites unchanged values; nothing new means nothing to send.
  if (lastPushed && same(lastPushed, data)) return
  const changed = lastPushed ? diffKeys(lastPushed, data) : undefined
  set({ saving: true })
  const at = Date.now()
  try {
    await backend.pushSettings(u.id, data, { changed, lightOnly: holdHeavy })
    lastPushed = data
    localStorage.setItem(K.synced, String(at))
    set({ saving: false, syncedAt: at, error: '', degraded: false })
  } catch (e) {
    const restricted = getAuthServiceState() === 'restricted'
    set({ saving: false, error: restricted ? '' : 'Could not save settings: ' + msg(e), degraded: restricted || st.degraded })
    if (restricted) scheduleRecover()
  }
}
export const saveNow = () => push()

/** The migration's second half: upload the heavy keys too. */
export async function pushHeavyNow(): Promise<void> {
  holdHeavy = false
  lastPushed = null
  await push()
  set({ migration: st.migration ? { ...st.migration, heavyPending: false } : null })
}
export function skipHeavy(): void {
  set({ migration: null })
}

// ---- push device (features/alerts/pushRegister.ts) -----------------------------
// This phone's Firebase token, saved for whoever is signed in, so the server
// (radar-worker/src/push.ts) can ring their alerts while the app is closed.
let pushToken: { token: string; version: string } | null = null
let pushSaved = ''
async function registerDevice(): Promise<void> {
  const u = st.user
  if (!u || !backend || !pushToken || pushSaved === u.id + '|' + pushToken.token) return
  try {
    await backend.registerPushDevice(pushToken.token, pushToken.version)
    pushSaved = u.id + '|' + pushToken.token
  } catch (e) {
    console.warn('[push] could not save this device:', msg(e))
  }
}
/** Called with the token Firebase gave this phone (every launch). */
export function setPushToken(token: string, version = ''): void {
  pushToken = { token, version }
  void registerDevice()
}

// ---- web push (features/alerts/webPush.ts) --------------------------------------

export async function registerWebPush(row: RegisterRow): Promise<void> {
  const b = await getBackend()
  if (!st.user) throw new Error('Sign in to get background alerts')
  await b.registerWebPush(row)
}
export async function unregisterWebPush(endpoint: string): Promise<void> {
  if (!backend) return
  await backend.unregisterWebPush(endpoint).catch(() => {})
}
export async function loadAlertStates(): Promise<ServerRuleState[]> {
  const uid = st.user?.id
  if (!backend || !uid) return []
  return backend.alertStates(uid).catch(() => [])
}

// ---- the session ------------------------------------------------------------------

let handling = ''
async function signedIn(u: BackendUser, googleToken: string | null): Promise<void> {
  if (handling === u.id) {
    // The same session again (a refresh, or the service back after an outage).
    if (st.degraded) {
      clearRecover()
      set({ degraded: false, error: '' })
      void push()
    }
    return
  }
  handling = u.id
  clearRecover()
  const b = backend!
  const acct = toAccount(u)
  const prev = localStorage.getItem(K.uid)
  const firstDevice = prev !== u.id
  // Google's token is only handed over right after sign-in: read the profile
  // now, and let it finish before any reload below.
  const prof = b
    .captureProfile(u, googleToken)
    .then((r) => set({ profile: r.profile, profileError: r.error }))
    .catch((e) => set({ profileError: msg(e) }))
  try {
    const remote = await b.pullSettings(u.id, { lightOnly: !firstDevice })
    if (firstDevice) {
      const local = collect()
      // Coming from the guest profile (or another account): put the guest's
      // settings aside and load this user's.
      if (!prev) localStorage.setItem(K.guest, JSON.stringify(local))
      if (!remote && b.kind === 'firebase' && !prev && Object.keys(local).length) {
        // First sign-in to the new account system on a device with settings:
        // nothing is lost — the light ones go up now, the heavy ones on request.
        const { heavy } = split(local)
        const heavyKb = kbOf(heavy)
        holdHeavy = heavyKb > 0
        localStorage.setItem(K.uid, u.id)
        await b.pushSettings(u.id, local, { lightOnly: holdHeavy })
        lastPushed = holdHeavy ? split(local).light : local
        localStorage.setItem(K.synced, String(Date.now()))
        set({
          status: 'user',
          user: acct,
          syncedAt: Date.now(),
          error: '',
          degraded: false,
          notice: '',
          migration: { heavyKb, heavyPending: holdHeavy },
        })
        startSyncing(push)
        void registerDevice()
        return
      }
      apply(remote?.data ?? {})
      localStorage.setItem(K.uid, u.id)
      if (!remote) {
        // A new account starts from the defaults — no indicators, the default
        // look — and gets its row straight away.
        await b.pushSettings(u.id, collect())
      }
      localStorage.setItem(K.synced, String(remote?.at ?? Date.now()))
      await prof
      reload()
      return
    }
    // Same user as last time: take newer settings saved from another device.
    // Heavy keys were not fetched (lightOnly): compare and apply the light ones.
    const localAt = Number(localStorage.getItem(K.synced) || 0)
    if (remote && remote.at > localAt + 1000) {
      const localLight = remote.heavyKeys ? withoutKeys(collect(), remote.heavyKeys) : collect()
      if (!same(remote.data, localLight)) {
        const merged = remote.heavyKeys ? { ...remote.data, ...pickKeys(collect(), remote.heavyKeys) } : remote.data
        apply(merged)
        localStorage.setItem(K.synced, String(remote.at))
        await prof
        reload()
        return
      }
    }
    set({ status: 'user', user: acct, syncedAt: localAt || remote?.at || null, error: '', degraded: false })
    if (remote) {
      const local = collect()
      const comparable = remote.heavyKeys ? withoutKeys(local, remote.heavyKeys) : local
      if (same(remote.data, comparable)) lastPushed = local
    }
    startSyncing(push)
    if (!remote) void push()
    void registerDevice()
  } catch (e) {
    const restricted = getAuthServiceState() === 'restricted'
    set({
      status: 'user',
      user: acct,
      degraded: restricted,
      error: restricted ? '' : 'Signed in, but settings could not load: ' + msg(e),
    })
    if (restricted) {
      // Keep saving locally; the account catches up when the service is back.
      startSyncing(push)
      scheduleRecover()
    }
  }
}

const withoutKeys = (p: Profile, keys: string[]): Profile => {
  const out = { ...p }
  keys.forEach((k) => delete out[k])
  return out
}
const pickKeys = (p: Profile, keys: string[]): Profile => {
  const out: Profile = {}
  keys.forEach((k) => {
    if (p[k] != null) out[k] = p[k]
  })
  return out
}

function restoreGuest(): void {
  let guest: Profile = {}
  try {
    guest = JSON.parse(localStorage.getItem(K.guest) || '{}')
  } catch {
    /* ignore */
  }
  apply(guest)
  localStorage.removeItem(K.guest)
  localStorage.removeItem(K.uid)
  localStorage.removeItem(K.synced)
}

/**
 * The session is gone. The user's own sign-out is honoured at once; one the
 * server caused is honoured only when the service is healthy — a refused
 * token refresh during an outage keeps the user signed in on this device.
 */
async function signedOut(reason: 'user' | 'server'): Promise<void> {
  if (reason === 'server' && getAuthServiceState() !== 'ok' && (st.user || localStorage.getItem(K.uid))) {
    // Signed in (or booting with a stored session): the backend kept the
    // stored tokens; stay signed in on this device and retry. At boot settle()
    // presents the account once start() returns.
    set({ degraded: true })
    if (st.user) scheduleRecover()
    return
  }
  clearRecover()
  stopSyncing()
  handling = ''
  holdHeavy = false
  lastPushed = null
  if (localStorage.getItem(K.uid)) {
    restoreGuest()
    reload()
    return
  }
  set({ status: 'guest', user: null, syncedAt: null, profile: null, profileError: '', degraded: false, migration: null })
}

const ACCOUNT_KEY = 'lr-auth-account'
/** The signed-in account as last seen, so an outage at boot can still show who is signed in. */
function rememberAccount(a: Account | null): void {
  try {
    if (a) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(a))
    else localStorage.removeItem(ACCOUNT_KEY)
  } catch {
    /* ignore */
  }
}
function rememberedAccount(): Account | null {
  try {
    const a = JSON.parse(localStorage.getItem(ACCOUNT_KEY) || 'null') as Account | null
    return a && a.id === localStorage.getItem(K.uid) ? a : null
  } catch {
    return null
  }
}
subscribeAuth(() => rememberAccount(st.status === 'user' ? st.user : null))

// ---- riding out an outage ----------------------------------------------------------

let recoverTimer: ReturnType<typeof setTimeout> | null = null
let recoverAttempt = 0
function scheduleRecover(): void {
  if (recoverTimer) return
  recoverTimer = setTimeout(() => {
    recoverTimer = null
    void retryAuth()
  }, backoffMs(recoverAttempt++))
}
function clearRecover(): void {
  if (recoverTimer) clearTimeout(recoverTimer)
  recoverTimer = null
  recoverAttempt = 0
}

/** Try the account service again now (the dialog's Retry; also the backoff timer). */
export async function retryAuth(): Promise<void> {
  if (!backend) return
  if (backend.kind === 'supabase') {
    const sb = knownConfig().supabase
    await probeAuthService(sb?.url || AUTH_URL, sb?.key || AUTH_KEY, { force: true })
    if (getAuthServiceState() === 'restricted') {
      if (st.degraded) scheduleRecover()
      return
    }
  } else if (!st.degraded) {
    // Firebase has no health endpoint to ask: let the next attempt tell.
    setAuthServiceState('unknown')
    return
  }
  if (!st.degraded) return
  const ok = await backend.recover().catch(() => false)
  if (ok) {
    clearRecover()
    set({ degraded: false, error: '' })
    void push()
  } else scheduleRecover()
}

function reload(): void {
  // Drop any sign-in parameters so a reload does not replay them.
  const url = location.origin + location.pathname
  location.replace(url)
}

// ---- actions -------------------------------------------------------------------

// The forms only await these; a thrown failure (auth chunk did not load,
// network down) must reach the dialog's error line, not vanish unhandled.
export async function signIn(email: string, password: string): Promise<void> {
  set({ error: '', notice: '' })
  try {
    const b = await getBackend()
    await b.signInWithEmail(email, password)
  } catch (e) {
    set({ error: msg(e) })
  }
}

export async function signUp(email: string, password: string, name: string): Promise<void> {
  set({ error: '', notice: '' })
  try {
    const b = await getBackend()
    const r = await b.signUp(email, password, name)
    if (r.confirmEmail) set({ notice: `Almost there — we sent a confirmation link to ${email}. Open it to finish signing up.` })
  } catch (e) {
    set({ error: msg(e) })
  }
}

export async function signInWithGoogle(): Promise<void> {
  set({ error: '', notice: '' })
  try {
    const b = await getBackend()
    const r = await b.signInWithGoogle({ native: isNativeApp })
    if (r?.openUrl) {
      set({ notice: 'Finish signing in with Google in your browser — you will be brought back here.' })
      // An address off the app's own origin opens in the system browser.
      window.location.href = r.openUrl
    }
  } catch (e) {
    set({ error: msg(e) })
  }
}

/** The Android app was reopened on the sign-in landing URL: finish the sign-in. */
export async function completeNativeSignIn(url: string): Promise<void> {
  const r = parseNativeAuthReturn(url)
  if (!r) return
  if ('error' in r) return set({ error: r.error, notice: '' })
  try {
    const b = await getBackend()
    await b.completeNativeReturn(r)
    set({ error: '', notice: '' })
  } catch (e) {
    set({ error: msg(e), notice: '' })
  }
}

export async function resetPassword(email: string): Promise<void> {
  set({ error: '', notice: '' })
  try {
    const b = await getBackend()
    await b.resetPassword(email)
    set({ notice: `If an account exists for ${email}, a reset link is on its way.` })
  } catch (e) {
    set({ error: msg(e) })
  }
}

export async function setNewPassword(password: string): Promise<void> {
  set({ error: '', notice: '' })
  try {
    const b = await getBackend()
    await b.setNewPassword(password)
    set({ recovery: false, notice: 'Password updated.' })
  } catch (e) {
    set({ error: msg(e) })
  }
}

export async function signOut(): Promise<void> {
  await push().catch(() => {})
  try {
    const b = await getBackend()
    // This phone stops getting the account's alerts.
    if (pushToken && st.user) {
      await b.deleteDevice(pushToken.token).catch(() => {})
      pushSaved = ''
    }
    await b.signOut()
    // A degraded session the service never confirmed: the backend may not emit; leave anyway.
    if (st.status === 'user') await signedOut('user')
  } catch (e) {
    set({ error: 'Could not sign out: ' + msg(e) })
    throw e
  }
}

/** Make sure the client is loaded (the dialog calls this on open). */
export function warmAuth(): void {
  void getBackend().then(
    (b) => {
      // A build without a backend learned of one from the live config: sign-in is on.
      if (st.status === 'off') set({ status: 'loading' })
      // The dialog opening is a good moment to learn whether Supabase is back —
      // only when it is the backend in use: its outage must not disable Firebase.
      if (b.kind === 'supabase') {
        const sb = knownConfig().supabase
        if (sb) void probeAuthService(sb.url, sb.key)
      }
      return settle(b)
    },
    (e) => {
      // Nothing configured (or the live config could not be read): the dialog explains.
      if (st.status === 'off' || st.status === 'loading') set({ status: 'off', error: '' })
      console.warn('[auth]', msg(e))
    },
  )
}

let settled = false
async function settle(b: AuthBackend): Promise<void> {
  if (settled) return
  settled = true
  if (!isNativeApp && b.kind === 'firebase' && isNativeHandoffRequest(location.search)) {
    // The Android app sent its user here to sign in with Google: run it and
    // hand the result back (firebase/index.ts nativeHandoff).
    // Coming back from Google (the flag was set before leaving) the page must
    // NOT leave again: start() below picks the result up and hands it over.
    const fb = b as unknown as { nativeHandoff?: () => Promise<void>; handoffPending?: () => boolean }
    if (fb.nativeHandoff && !fb.handoffPending?.()) {
      set({ status: 'loading', notice: 'Signing you in for the Liquidity Radar app…' })
      await fb.nativeHandoff()
      return
    }
  }
  let user: BackendUser | null = null
  try {
    user = await b.start()
  } catch (e) {
    console.warn('[auth] could not restore the session:', msg(e))
  }
  if (!user && st.status === 'loading') {
    if (getAuthServiceState() === 'restricted' && localStorage.getItem(K.uid)) {
      // The service is down and someone was signed in here: stay signed in,
      // degraded, from what this device remembers of the account.
      const stored = b.storedUser?.()
      const u = rememberedAccount() ?? (stored && stored.id === localStorage.getItem(K.uid) ? toAccount(stored) : null)
      if (u) {
        handling = u.id
        set({ status: 'user', user: u, degraded: true })
        startSyncing(push)
        scheduleRecover()
        return
      }
    }
    // Signed out on this device — but a profile left from a session that has
    // since expired must not leak into the guest's settings.
    if (localStorage.getItem(K.uid)) {
      restoreGuest()
      reload()
      return
    }
    set({ status: 'guest' })
  }
}

/** Called once at boot. */
export function initAuth(): void {
  const cfg = knownConfig()
  if (!cfg.backend) {
    // Nothing configured in this build or in the last fetched live config.
    // Someone who signed in before (K.uid) must not be left half signed-in.
    if (localStorage.getItem(K.uid) && !firebasePending() && !supabasePending()) {
      restoreGuest()
      reload()
      return
    }
    set({ status: 'off' })
    return
  }
  if (st.status === 'off') set({ status: 'loading' })
  // Boot never waits on /api/public-config when the build knows a backend; the
  // fetch still runs so the next boot follows a switch the owner made.
  if (authPending() || (!isNativeApp && isNativeHandoffRequest(location.search))) void getBackend({ wait: false }).then(settle, (e) => console.warn('[auth]', msg(e)))
  else if (localStorage.getItem(K.uid)) {
    // Signed in before, but the session token is gone: back to the guest profile.
    restoreGuest()
    reload()
  } else set({ status: 'guest' })
}

/** Save the profile details the user entered in the account dialog. */
export async function updateProfile(e: ProfileEdit): Promise<void> {
  const u = st.user
  if (!u) return
  const b = await getBackend()
  set({ profileError: '' })
  try {
    set({ profile: await b.saveProfile(u.id, e) })
  } catch (err) {
    set({ profileError: 'Could not save profile: ' + msg(err) })
    throw err
  }
}
