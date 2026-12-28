// Sign-in configuration: which account backend the app talks to, and its
// public keys.
//
// Two backends exist (see ./backend.ts):
//   supabase  Supabase Auth + the user_settings table (the original; shares the
//             free project with the whale history, so it goes down with that
//             project's egress quota — HTTP 402 in December 2026).
//   firebase  Firebase Auth + Firestore (free Spark tier, its own quota, no
//             egress cap on auth). Preferred whenever its config is present.
//
// Where the config comes from, in order:
//   1. the build (VITE_FIREBASE_WEB_CONFIG as a JSON string, VITE_AUTH_BACKEND,
//      VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY or the whale-history pair)
//   2. the live site's /api/public-config at run time (api/public-config.mjs),
//      cached in localStorage for an hour — this is how the Android app, built
//      with the website's Supabase values, learns that the owner switched the
//      site to Firebase without a new APK, and how the website follows a
//      Vercel env change without a rebuild.
// Everything here is public (the anon key and the Firebase web config ship in
// every client); access is decided server-side by RLS / Firestore rules.
const env = import.meta.env as Record<string, string | undefined>
export const AUTH_URL = (env.VITE_SUPABASE_URL || env.VITE_WHALE_DB_URL || '').replace(/\/+$/, '')
export const AUTH_KEY = env.VITE_SUPABASE_ANON_KEY || env.VITE_WHALE_DB_KEY || ''

export type AuthBackendKind = 'supabase' | 'firebase'

export interface FirebaseWebConfig {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
  messagingSenderId?: string
}

/** The Firebase web config from a JSON string or an object; null unless the four required fields are there. */
export function parseFirebaseConfig(raw: unknown): FirebaseWebConfig | null {
  let o: unknown = raw
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) return null
    try {
      o = JSON.parse(s)
    } catch {
      return null
    }
  }
  if (!o || typeof o !== 'object') return null
  const r = o as Record<string, unknown>
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() : '')
  const apiKey = str('apiKey')
  const authDomain = str('authDomain')
  const projectId = str('projectId')
  const appId = str('appId')
  if (!apiKey || !authDomain || !projectId || !appId) return null
  if (!/^[\w.-]+$/.test(authDomain) || !/^[\w-]+$/.test(projectId) || /\s/.test(apiKey)) return null
  const out: FirebaseWebConfig = { apiKey, authDomain, projectId, appId }
  if (str('messagingSenderId')) out.messagingSenderId = str('messagingSenderId')
  return out
}

/** The Firebase config baked into this build, if any. */
export const FIREBASE_BUILD: FirebaseWebConfig | null = parseFirebaseConfig(env.VITE_FIREBASE_WEB_CONFIG)

/** The host that serves the website (and proxies /__/auth/ for Firebase, see vercel.json). */
export const SITE_HOST = 'liquidity-radar-seven.vercel.app'

/**
 * The config to initialise Firebase with on a given host. On the site itself
 * the auth domain is the site: vercel.json proxies /__/auth/* to the project's
 * firebaseapp.com host, so Firebase's sign-in helper is first-party and the
 * redirect flow keeps its result in Chrome 115+, Safari and Firefox, which
 * partition third-party storage and otherwise drop it (the Android hand-off
 * came back to the website instead of the app). Anywhere else (the Android
 * app's own origin, previews, localhost) the config's own domain stays.
 */
export function withSiteAuthDomain(cfg: FirebaseWebConfig, host: string): FirebaseWebConfig {
  return host && host.toLowerCase() === SITE_HOST ? { ...cfg, authDomain: SITE_HOST } : cfg
}

/**
 * Which backend to use given what is configured. An explicit choice wins when
 * that backend is configured; otherwise Firebase whenever it is present, else
 * Supabase, else nothing (sign-in off).
 */
export function chooseBackend(o: { authBackend?: unknown; firebase: boolean; supabase: boolean }): AuthBackendKind | null {
  const want = typeof o.authBackend === 'string' ? o.authBackend.trim().toLowerCase() : ''
  if (want === 'supabase' && o.supabase) return 'supabase'
  if (want === 'firebase' && o.firebase) return 'firebase'
  if (o.firebase) return 'firebase'
  if (o.supabase) return 'supabase'
  return null
}

/** The backend this build alone would pick (before any runtime config). */
export const BACKEND_BUILD: AuthBackendKind | null = chooseBackend({
  authBackend: env.VITE_AUTH_BACKEND,
  firebase: !!FIREBASE_BUILD,
  supabase: !!(AUTH_URL && AUTH_KEY),
})

/** False until a backend is configured at build time — the app then runs exactly as before, signed out, until the runtime config says otherwise. */
export const AUTH_ON = BACKEND_BUILD !== null

// ---- runtime config (/api/public-config) ----------------------------------

export interface AuthConfig {
  backend: AuthBackendKind | null
  supabase: { url: string; key: string } | null
  firebase: FirebaseWebConfig | null
}

export const RUNTIME_CFG_KEY = 'lr-auth-cfg'
/** How long a fetched public-config is trusted before it is asked for again. */
export const RUNTIME_CFG_TTL_MS = 60 * 60_000

interface CachedCfg {
  at: number
  authBackend?: string
  firebase?: FirebaseWebConfig | null
  supabaseUrl?: string
  supabaseAnonKey?: string
}

/** What /api/public-config answers, folded with the build values into one choice. */
export function configFrom(j: Partial<CachedCfg> | null): AuthConfig {
  const firebase = FIREBASE_BUILD ?? parseFirebaseConfig(j?.firebase ?? null)
  const url = AUTH_URL || String(j?.supabaseUrl || '').replace(/\/+$/, '')
  const key = AUTH_KEY || String(j?.supabaseAnonKey || '')
  // The build's pair is trusted as given (a dev build may point at http://localhost); a fetched one must be https.
  const supabase = url && key && (url === AUTH_URL || /^https:\/\/[^/\s]+$/i.test(url)) ? { url, key } : null
  return {
    backend: chooseBackend({ authBackend: env.VITE_AUTH_BACKEND || j?.authBackend, firebase: !!firebase, supabase: !!supabase }),
    supabase,
    firebase,
  }
}

function readCache(): CachedCfg | null {
  try {
    const raw = localStorage.getItem(RUNTIME_CFG_KEY)
    if (!raw) return null
    const c = JSON.parse(raw) as CachedCfg
    return c && typeof c.at === 'number' ? c : null
  } catch {
    return null
  }
}

/** The config known without a network round trip: the build's, plus the last fetched public-config. */
export function knownConfig(): AuthConfig {
  return configFrom(readCache())
}

let fetching: Promise<AuthConfig> | null = null

/**
 * The current config, fetching /api/public-config when the cache is older than
 * an hour (or absent). The build's Firebase config needs no fetch at all.
 * With `wait: false` and a backend known from the build, the fetch runs in
 * the background and the known config is answered at once — boot does not
 * wait on a round trip; the next boot sees what it found. A failed fetch
 * falls back to whatever is known; it never throws.
 */
export function resolveAuthConfig(o: { wait?: boolean; fetchFn?: typeof fetch; now?: number } = {}): Promise<AuthConfig> {
  const now = o.now ?? Date.now()
  const fetchFn = o.fetchFn ?? fetch
  if (FIREBASE_BUILD) return Promise.resolve(configFrom(null))
  const cached = readCache()
  if (cached && now - cached.at < RUNTIME_CFG_TTL_MS) return Promise.resolve(configFrom(cached))
  const p = fetchConfig(fetchFn, cached, now)
  return o.wait === false && BACKEND_BUILD ? Promise.resolve(configFrom(cached)) : p
}

function fetchConfig(fetchFn: typeof fetch, cached: CachedCfg | null, now: number): Promise<AuthConfig> {
  if (fetching) return fetching
  fetching = (async () => {
    try {
      const r = await fetchFn('/api/public-config', { signal: AbortSignal.timeout(8000) })
      if (!r.ok) return configFrom(cached)
      const j = (await r.json()) as Partial<CachedCfg>
      const c: CachedCfg = {
        at: now,
        authBackend: typeof j.authBackend === 'string' ? j.authBackend : undefined,
        firebase: parseFirebaseConfig(j.firebase ?? null),
        supabaseUrl: typeof j.supabaseUrl === 'string' ? j.supabaseUrl : undefined,
        supabaseAnonKey: typeof j.supabaseAnonKey === 'string' ? j.supabaseAnonKey : undefined,
      }
      try {
        localStorage.setItem(RUNTIME_CFG_KEY, JSON.stringify(c))
      } catch {
        /* private mode */
      }
      return configFrom(c)
    } catch {
      return configFrom(cached)
    } finally {
      fetching = null
    }
  })()
  return fetching
}

// ---- what is pending on this device --------------------------------------

/** Set while a Firebase session is stored on this device (cleared on sign-out). */
export const FIREBASE_SESSION_KEY = 'lr-auth-fb'

/** A Supabase session stored by supabase-js, or an OAuth / email link landing. */
export function supabasePending(): boolean {
  if (/[?&]code=|[#&]access_token=|[#&]error_description=/.test(location.search + location.hash)) return true
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || ''
      if (k.startsWith('sb-') && k.endsWith('-auth-token')) return true
    }
  } catch {
    /* private mode */
  }
  return false
}

/** A Firebase session on this device, a password-reset link, or the Android hand-off. */
export function firebasePending(): boolean {
  if (/[?&]mode=resetPassword|[?&]nativeAuth=1/.test(location.search)) return true
  try {
    return localStorage.getItem(FIREBASE_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

/** A stored session, or a sign-in landing — worth loading a client for. */
export function authPending(): boolean {
  return supabasePending() || firebasePending()
}
