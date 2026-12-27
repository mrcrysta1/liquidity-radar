// GET /api/public-config → { supabaseUrl?, supabaseAnonKey?, vapidPublicKey?, firebase?, authBackend? }
//
// The PUBLIC sign-in values the website is built with (the Supabase project
// URL and its anon / publishable key — both ship in the site's own
// JavaScript and are safe in a browser; row-level security decides what a
// signed-in user can reach). The Android build (.github/workflows/
// android-apk.yml) reads them from here when the GitHub secrets are not set,
// so the app always ships with the same sign-in settings as the website and
// Vercel stays the one place they are kept. Without this, every APK was built
// with sign-in switched off ("the owner needs to add the Supabase project URL
// and public key").
//
// firebase (env FIREBASE_WEB_CONFIG, a JSON string pasted from the Firebase
// console; only when set): the Firebase web app config — apiKey, authDomain,
// projectId, appId, messagingSenderId. Public by design (every Firebase web
// app ships it); Firestore rules and the authorized-domains list decide what
// it can do. authBackend ('firebase' | 'supabase', env AUTH_BACKEND; default
// 'firebase' when the Firebase config is present) tells the clients which
// account system to use — the website follows it without a rebuild and the
// Android app without a new APK (features/auth/config.ts fetches this and
// caches it for an hour).
//
// vapidPublicKey (env VAPID_PUBLIC_KEY, only when set): the Web Push
// application server key the browser subscribes with for background alerts
// (features/alerts/webPush.ts). It is the public half of the pair the
// evaluator signs with (radar-worker/src/push/webpush.ts); the private half
// never reaches Vercel.
//
// Never returns a secret: a key that is (or decodes to) a service-role /
// secret key is refused, and only these public fields are ever sent.
import { appCors } from './_cors.mjs'
import { authBackendFrom, firebaseWebConfigFrom } from './_firebase.mjs'

/** The VAPID public key from the environment (a 65-byte P-256 point, base64url), or null. */
export function vapidPublicKeyFrom(env = process.env) {
  const k = String(env.VAPID_PUBLIC_KEY || '')
    .trim()
    .replace(/=+$/, '')
  return /^[A-Za-z0-9_-]{87}$/.test(k) ? k : null
}

/** A Supabase key that must never leave the server. */
export function isSecretKey(key) {
  if (/^sb_secret_/i.test(key)) return true
  const parts = key.split('.')
  if (parts.length === 3) {
    try {
      const json = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
      if (json && json.role && json.role !== 'anon') return true
    } catch {
      return true
    }
  }
  return false
}

/** The Supabase pair from the environment, or null when not set (or unsafe). */
export function supabaseConfig(env = process.env) {
  const url = String(env.VITE_SUPABASE_URL || env.VITE_WHALE_DB_URL || '')
    .trim()
    .replace(/\/+$/, '')
  const key = String(env.VITE_SUPABASE_ANON_KEY || env.VITE_WHALE_DB_KEY || '').trim()
  if (!/^https:\/\/[^/\s]+$/i.test(url) || !key || /\s/.test(key)) return null
  if (isSecretKey(key)) return null
  return { supabaseUrl: url, supabaseAnonKey: key }
}

/**
 * The public sign-in config from the environment, or null when neither
 * backend is set (or the Supabase key is unsafe). Field order: the Supabase
 * pair, vapidPublicKey, then firebase + authBackend — the last two only when
 * Firebase is configured or AUTH_BACKEND is set, so a Supabase-only
 * deployment answers exactly what it always did.
 */
export function publicConfig(env = process.env) {
  const supabase = supabaseConfig(env)
  const firebase = firebaseWebConfigFrom(env)
  if (!supabase && !firebase) return null
  const out = { ...(supabase || {}) }
  const vapidPublicKey = vapidPublicKeyFrom(env)
  if (vapidPublicKey) out.vapidPublicKey = vapidPublicKey
  if (firebase) out.firebase = firebase
  const backend = authBackendFrom(env, !!firebase, !!supabase)
  if (firebase || String(env.AUTH_BACKEND || '').trim()) out.authBackend = backend
  return out
}

export default function handler(req, res) {
  if (appCors(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }
  const cfg = publicConfig()
  res.setHeader('content-type', 'application/json; charset=utf-8')
  if (!cfg) {
    res.statusCode = 503
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify({ error: 'not_configured' }))
    return
  }
  res.statusCode = 200
  res.setHeader('cache-control', 'public, max-age=300')
  res.end(JSON.stringify(cfg))
}
