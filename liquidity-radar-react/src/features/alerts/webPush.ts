// Background alerts on the website: Web Push, the app's half (the server's
// half is radar-worker/src/push/webpush.ts; the Android app's equivalent is
// ./pushRegister.ts with Firebase). The browser subscribes through the
// service worker (public/sw.js) with the server's VAPID public key from
// /api/public-config, and the subscription is saved for the signed-in
// account (register_web_push, sql/016_web_push.sql). The alerts themselves
// already reach the server through the account sync (lr_alerts_v1), so price
// and technical rules (./serverJudged.ts) ring in this browser while the tab
// is closed.
//
// Lazy: nothing here is imported by the first load; the card and main.tsx
// `import()` it only when notifications are already allowed or asked for.
// Browser access goes through PushEnv / PushIo so the flow is unit-tested
// with stand-ins (webPush.test.ts).
import { isNativeApp } from '../../nativeDetect'
import { authClient, getAuth, subscribeAuth } from '../auth/session'

export type PushState = 'unsupported' | 'denied' | 'off' | 'on'

/** The browser's side: what we may do and the worker registration. */
export interface PushEnv {
  supported: boolean
  permission: () => NotificationPermission
  requestPermission: () => Promise<NotificationPermission>
  /** The active service-worker registration, or null (dev builds, blocked workers). */
  registration: () => Promise<ServiceWorkerRegistration | null>
  ua: string
}

/** The server's side: who is signed in, the public key, the saved rows. */
export interface PushIo {
  signedIn: () => boolean
  vapidKey: () => Promise<string | null>
  register: (row: RegisterRow) => Promise<void>
  unregister: (endpoint: string) => Promise<void>
}

/** The arguments of register_web_push (sql/016_web_push.sql). */
export interface RegisterRow {
  p_endpoint: string
  p_p256dh: string
  p_auth: string
  p_ua: string
}

export const NOT_SIGNED_IN = 'Sign in to get background alerts'

// ---------------------------------------------------------------- pure

/** Where the switch stands, from the three facts that decide it. */
export function stateFrom(o: { supported: boolean; permission: NotificationPermission; subscribed: boolean }): PushState {
  if (!o.supported) return 'unsupported'
  if (o.permission === 'denied') return 'denied'
  return o.permission === 'granted' && o.subscribed ? 'on' : 'off'
}

/** A base64url VAPID key → the bytes pushManager.subscribe takes. */
export function keyBytes(b64url: string): Uint8Array {
  const s = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const padded = s + '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Whether a subscription was made with this key (a rotated key needs a fresh subscription). */
export function sameKey(appServerKey: ArrayBuffer | null | undefined, key: string): boolean {
  if (!appServerKey) return true // older browsers do not report it: assume the current key
  const a = new Uint8Array(appServerKey)
  const b = keyBytes(key)
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** PushSubscription.toJSON() → the row to register, or null when the browser gave no keys. */
export function rowFrom(json: PushSubscriptionJSON, ua: string): RegisterRow | null {
  const endpoint = typeof json.endpoint === 'string' ? json.endpoint : ''
  const p256dh = json.keys?.p256dh || ''
  const auth = json.keys?.auth || ''
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) return null
  return { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_ua: ua.slice(0, 200) }
}

// ---------------------------------------------------------------- the browser

export function isSupported(): boolean {
  return (
    !isNativeApp &&
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  )
}

const READY_MS = 6000

export function browserEnv(): PushEnv {
  return {
    supported: isSupported(),
    permission: () => (typeof Notification !== 'undefined' ? Notification.permission : 'denied'),
    requestPermission: () => Notification.requestPermission(),
    registration: async () => {
      if (!('serviceWorker' in navigator)) return null
      const reg = await navigator.serviceWorker.getRegistration('/')
      if (!reg) return null
      if (reg.active) return reg
      // Installing: wait for it to take over, but not forever (dev has no worker).
      return Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), READY_MS))])
    },
    ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
  }
}

export async function fetchVapidKey(fetchFn: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await fetchFn('/api/public-config', { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return null
    const j = (await r.json()) as { vapidPublicKey?: unknown }
    return typeof j.vapidPublicKey === 'string' && /^[A-Za-z0-9_-]{87}$/.test(j.vapidPublicKey) ? j.vapidPublicKey : null
  } catch {
    return null
  }
}

export function defaultIo(): PushIo {
  return {
    signedIn: () => getAuth().status === 'user',
    vapidKey: () => fetchVapidKey(),
    register: async (row) => {
      const c = await authClient()
      if (!c) throw new Error('sign-in is off')
      const { error } = await c.rpc('register_web_push', row)
      if (error) throw new Error(error.message)
    },
    unregister: async (endpoint) => {
      const c = await authClient()
      if (!c) return
      await c.from('push_web_subscriptions').delete().eq('endpoint', endpoint)
    },
  }
}

const subscriptionOf = async (env: PushEnv): Promise<{ reg: ServiceWorkerRegistration; sub: PushSubscription | null } | null> => {
  const reg = await env.registration().catch(() => null)
  if (!reg || !reg.pushManager) return null
  const sub = await reg.pushManager.getSubscription().catch(() => null)
  return { reg, sub }
}

export async function getState(env: PushEnv = browserEnv()): Promise<PushState> {
  if (!env.supported) return 'unsupported'
  const permission = env.permission()
  const s = permission === 'granted' ? await subscriptionOf(env) : null
  return stateFrom({ supported: true, permission, subscribed: !!s?.sub })
}

export type EnableResult = { ok: true } | { ok: false; reason: string }

/**
 * Ask for permission, subscribe this browser with the server's key and save
 * the subscription for the account. A reason (not a throw) says what stopped it.
 */
export async function enable(env: PushEnv = browserEnv(), io: PushIo = defaultIo()): Promise<EnableResult> {
  if (!env.supported) return { ok: false, reason: 'This browser cannot receive push notifications' }
  if (!io.signedIn()) return { ok: false, reason: NOT_SIGNED_IN }
  const perm = env.permission() === 'granted' ? 'granted' : await env.requestPermission().catch(() => 'denied' as NotificationPermission)
  if (perm !== 'granted') return { ok: false, reason: perm === 'denied' ? 'Notifications are blocked for this site in the browser settings' : 'Notification permission was not given' }
  const key = await io.vapidKey()
  if (!key) return { ok: false, reason: 'The server has no push key yet (VAPID_PUBLIC_KEY)' }
  const got = await subscriptionOf(env)
  if (!got) return { ok: false, reason: 'The service worker is not active (production builds only)' }
  let sub = got.sub
  try {
    // A subscription made with another key cannot be used by this server: replace it.
    if (sub && !sameKey(sub.options?.applicationServerKey, key)) {
      await sub.unsubscribe().catch(() => {})
      sub = null
    }
    sub ??= await got.reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) as BufferSource })
  } catch (e) {
    return { ok: false, reason: 'Could not subscribe: ' + (e instanceof Error ? e.message : String(e)) }
  }
  const row = rowFrom(sub.toJSON(), env.ua)
  if (!row) return { ok: false, reason: 'The browser gave an unusable subscription' }
  try {
    await io.register(row)
  } catch (e) {
    return { ok: false, reason: 'Could not save the subscription: ' + (e instanceof Error ? e.message : String(e)) }
  }
  return { ok: true }
}

/** Unsubscribe this browser and forget its row (other browsers of the account keep theirs). */
export async function disable(env: PushEnv = browserEnv(), io: PushIo = defaultIo()): Promise<void> {
  const got = await subscriptionOf(env)
  if (!got?.sub) return
  const endpoint = got.sub.endpoint
  await got.sub.unsubscribe().catch(() => {})
  await io.unregister(endpoint).catch(() => {})
}

/** Resolves when someone is signed in, or false when sign-in settles otherwise / times out. */
function whenSignedIn(io: PushIo, ms = 20_000): Promise<boolean> {
  if (io.signedIn()) return Promise.resolve(true)
  if (getAuth().status !== 'loading') return Promise.resolve(false)
  return new Promise((resolve) => {
    const done = (v: boolean) => {
      off()
      clearTimeout(t)
      resolve(v)
    }
    const off = subscribeAuth(() => {
      if (io.signedIn()) done(true)
      else if (getAuth().status !== 'loading') done(false)
    })
    const t = setTimeout(() => done(io.signedIn()), ms)
  })
}

let openHooked = false
/** Show a market the way a tapped notification asks (window.setSymbol is the engine's; it may still be booting). */
function openSymbol(sym: string, tries = 20): void {
  const w = window as unknown as { setSymbol?: (s: string) => void; switchTab?: (t: string) => void }
  if (w.setSymbol) {
    w.setSymbol(sym)
    w.switchTab?.('radar')
    return
  }
  if (tries > 0) setTimeout(() => openSymbol(sym, tries - 1), 500)
}

/**
 * On app start, when notifications are already allowed: handle a tapped
 * notification (the worker's message, or the ?sym= it opened the app with)
 * and, if this browser is subscribed, re-register quietly once signed in —
 * endpoints rotate, and the account may have changed.
 */
export async function resume(env: PushEnv = browserEnv(), io: PushIo = defaultIo()): Promise<void> {
  if (!env.supported) return
  if (!openHooked && 'serviceWorker' in navigator) {
    openHooked = true
    navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { type?: string; sym?: string } | null
      if (d?.type === 'lr:open' && typeof d.sym === 'string' && d.sym) openSymbol(d.sym)
    })
    const sym = new URLSearchParams(location.search).get('sym')
    if (sym && /^[A-Z0-9/]{2,24}$/i.test(sym)) {
      openSymbol(sym.toUpperCase())
      const u = new URL(location.href)
      u.searchParams.delete('sym')
      history.replaceState(history.state, '', u.pathname + (u.search || '') + u.hash)
    }
  }
  if (env.permission() !== 'granted') return
  const got = await subscriptionOf(env)
  if (!got?.sub) return
  if (!(await whenSignedIn(io))) return
  const row = rowFrom(got.sub.toJSON(), env.ua)
  if (row) await io.register(row).catch((e) => console.warn('[push] could not re-register this browser:', e instanceof Error ? e.message : e))
}

// ---------------------------------------------------------------- the server

export interface TestResult {
  sent: number
  dropped: number
  total: number
  errors?: string[]
}

/** One test push to every browser of the account (api/push-test.mjs). */
export async function sendTest(fetchFn: typeof fetch = fetch): Promise<TestResult> {
  const c = await authClient()
  if (!c) throw new Error(NOT_SIGNED_IN)
  const { data } = await c.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error(NOT_SIGNED_IN)
  const r = await fetchFn('/api/push-test', { method: 'POST', headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20_000) })
  const j = (await r.json().catch(() => ({}))) as Partial<TestResult> & { error?: string; missing?: string[] }
  if (r.status === 401) throw new Error(NOT_SIGNED_IN)
  if (r.status === 503) throw new Error('The server is not set up for push yet' + (j.missing?.length ? ' (' + j.missing.join(', ') + ')' : ''))
  if (r.status === 429) throw new Error('Too many tests — try again in a few minutes')
  if (!r.ok) throw new Error('Test failed (HTTP ' + r.status + ')')
  return { sent: j.sent || 0, dropped: j.dropped || 0, total: j.total || 0, errors: j.errors }
}

/** What the server remembers per rule (push_alert_state, readable by its owner). */
export interface ServerRuleState {
  alert_id: string
  last_checked_at: string | null
  last_fired_at: string | null
  last_message: string | null
  fire_count: number
}

export async function loadServerState(): Promise<Map<string, ServerRuleState>> {
  const out = new Map<string, ServerRuleState>()
  const c = await authClient()
  const uid = getAuth().user?.id
  if (!c || !uid) return out
  const { data, error } = await c
    .from('push_alert_state')
    .select('alert_id,last_checked_at,last_fired_at,last_message,fire_count')
    .eq('user_id', uid)
  if (error || !Array.isArray(data)) return out
  for (const row of data as ServerRuleState[]) out.set(row.alert_id, { ...row, fire_count: Number(row.fire_count) || 0 })
  return out
}
