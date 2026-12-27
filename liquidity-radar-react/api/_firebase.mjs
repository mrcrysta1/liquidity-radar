// Firebase on the server side of the site, without the firebase-admin SDK:
//   - the Firebase web config the clients get (FIREBASE_WEB_CONFIG, public)
//   - checking a Firebase ID token (Google's securetoken JWKS + node:crypto)
//   - a service account's OAuth2 access token (RS256 assertion, same as
//     radar-worker/src/push/fcm.ts) and a few Firestore REST calls
// Env (server only): FIREBASE_SERVICE_ACCOUNT_B64 or FIREBASE_SERVICE_ACCOUNT_JSON
// (FCM_SERVICE_ACCOUNT_* are accepted as the same key), FIREBASE_PROJECT_ID.
import { createPublicKey, createSign, createVerify } from 'node:crypto'

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
const TOKEN_URI = 'https://oauth2.googleapis.com/token'
export const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore'
const TIMEOUT_MS = 8_000

/** The public Firebase web config from the environment (a JSON string), or null unless the four required fields are there. */
export function firebaseWebConfigFrom(env = process.env) {
  const raw = String(env.FIREBASE_WEB_CONFIG || env.VITE_FIREBASE_WEB_CONFIG || '').trim()
  if (!raw) return null
  let o
  try {
    o = JSON.parse(raw)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const s = (k) => (typeof o[k] === 'string' ? o[k].trim() : '')
  const cfg = { apiKey: s('apiKey'), authDomain: s('authDomain'), projectId: s('projectId'), appId: s('appId') }
  if (!cfg.apiKey || !cfg.authDomain || !cfg.projectId || !cfg.appId) return null
  if (!/^[\w.-]+$/.test(cfg.authDomain) || !/^[\w-]+$/.test(cfg.projectId) || /\s/.test(cfg.apiKey)) return null
  if (s('messagingSenderId')) cfg.messagingSenderId = s('messagingSenderId')
  return cfg
}

/** Which account backend the site runs: AUTH_BACKEND when valid, else firebase when its config is present, else supabase. */
export function authBackendFrom(env = process.env, hasFirebase = !!firebaseWebConfigFrom(env), hasSupabase = true) {
  const want = String(env.AUTH_BACKEND || '').trim().toLowerCase()
  if (want === 'supabase' && hasSupabase) return 'supabase'
  if (want === 'firebase' && hasFirebase) return 'firebase'
  if (hasFirebase) return 'firebase'
  return hasSupabase ? 'supabase' : null
}

// ---- ID tokens -----------------------------------------------------------------

const b64urlJson = (s) => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))

/** Header and claims of a JWT without checking it (null when it is not one). */
export function decodeJwt(token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3) return null
  try {
    return { header: b64urlJson(parts[0]), claims: b64urlJson(parts[1]), signed: parts[0] + '.' + parts[1], sig: parts[2] }
  } catch {
    return null
  }
}

/** A Firebase ID token (issuer securetoken.google.com), as opposed to a Supabase access token. */
export function looksLikeFirebaseToken(token) {
  const d = decodeJwt(token)
  return !!d && typeof d.claims?.iss === 'string' && d.claims.iss.startsWith('https://securetoken.google.com/')
}

let jwks = { keys: null, until: 0 }

/** Google's current signing keys for Firebase ID tokens (cached per the response's max-age). */
export async function securetokenKeys(fetchFn = fetch, now = Date.now()) {
  if (jwks.keys && now < jwks.until) return jwks.keys
  const r = await fetchFn(JWKS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!r.ok) throw new Error('securetoken JWKS → HTTP ' + r.status)
  const j = await r.json()
  const keys = Array.isArray(j?.keys) ? j.keys : []
  const m = /max-age=(\d+)/.exec(r.headers?.get?.('cache-control') || '')
  jwks = { keys, until: now + (m ? Number(m[1]) : 3600) * 1000 }
  return keys
}

/** Test hook. */
export function resetJwks() {
  jwks = { keys: null, until: 0 }
}

/**
 * Verify a Firebase ID token for `projectId` (RS256, Google's JWKS, aud /
 * iss / exp / iat / sub as Firebase documents). { uid } or null.
 */
export async function verifyFirebaseIdToken(token, projectId, fetchFn = fetch, now = Date.now()) {
  const d = decodeJwt(token)
  if (!d || d.header?.alg !== 'RS256' || typeof d.header.kid !== 'string') return null
  const c = d.claims || {}
  const sec = Math.floor(now / 1000)
  if (c.aud !== projectId || c.iss !== 'https://securetoken.google.com/' + projectId) return null
  if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 128) return null
  if (typeof c.exp !== 'number' || c.exp <= sec || typeof c.iat !== 'number' || c.iat > sec + 300) return null
  if (typeof c.auth_time === 'number' && c.auth_time > sec + 300) return null
  let keys = await securetokenKeys(fetchFn, now)
  let jwk = keys.find((k) => k.kid === d.header.kid)
  if (!jwk) {
    // Keys rotate: refetch once for a kid the cache does not know.
    resetJwks()
    keys = await securetokenKeys(fetchFn, now)
    jwk = keys.find((k) => k.kid === d.header.kid)
    if (!jwk) return null
  }
  let ok
  try {
    const pub = createPublicKey({ key: jwk, format: 'jwk' })
    ok = createVerify('RSA-SHA256').update(d.signed).end().verify(pub, Buffer.from(d.sig, 'base64url'))
  } catch {
    ok = false
  }
  return ok ? { uid: c.sub } : null
}

// ---- service account + Firestore REST -----------------------------------------------

/** The service account from FIREBASE_SERVICE_ACCOUNT_* (or FCM_SERVICE_ACCOUNT_*), or null. Throws on a malformed one. */
export function serviceAccountFrom(env = process.env) {
  let raw = String(env.FIREBASE_SERVICE_ACCOUNT_JSON || env.FCM_SERVICE_ACCOUNT_JSON || '').trim()
  const b64 = String(env.FIREBASE_SERVICE_ACCOUNT_B64 || env.FCM_SERVICE_ACCOUNT_B64 || '').trim()
  if (!raw && b64) raw = Buffer.from(b64, 'base64').toString('utf8').trim()
  if (!raw) return null
  let o
  try {
    o = JSON.parse(raw)
  } catch {
    throw new Error('Firebase service account is not valid JSON')
  }
  const s = (k) => (typeof o[k] === 'string' ? o[k] : '')
  if (!s('project_id') || !s('client_email') || !s('private_key').includes('PRIVATE KEY')) throw new Error('Firebase service account needs project_id, client_email and private_key')
  return { project_id: s('project_id'), client_email: s('client_email'), private_key: s('private_key').replace(/\\n/g, '\n'), token_uri: s('token_uri') || TOKEN_URI }
}

const b64url = (b) => Buffer.from(b).toString('base64url')

/** The signed assertion Google's token endpoint takes (RFC 7523). */
export function makeJwt(sa, nowSec, scope = FIRESTORE_SCOPE) {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope, aud: sa.token_uri, iat: nowSec, exp: nowSec + 3600 }))
  const data = head + '.' + claims
  return data + '.' + b64url(createSign('RSA-SHA256').update(data).end().sign(sa.private_key))
}

let cachedToken = { value: '', exp: 0, email: '' }

/** An OAuth2 access token for the service account (cached until a minute before it expires). */
export async function accessToken(sa, fetchFn = fetch, now = Date.now()) {
  if (cachedToken.email === sa.client_email && cachedToken.value && now < cachedToken.exp - 60_000) return cachedToken.value
  const r = await fetchFn(sa.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + makeJwt(sa, Math.floor(now / 1000)),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw new Error('Google token request failed: HTTP ' + r.status + ' ' + (j.error || ''))
  cachedToken = { value: j.access_token, exp: now + (j.expires_in || 3600) * 1000, email: sa.client_email }
  return j.access_token
}

/** A Firestore value → plain JS (the subset the site reads: strings, numbers, booleans, null, maps, arrays). */
export function fromValue(v) {
  if (!v || typeof v !== 'object') return null
  if ('stringValue' in v) return v.stringValue
  if ('booleanValue' in v) return v.booleanValue
  if ('integerValue' in v) return Number(v.integerValue)
  if ('doubleValue' in v) return typeof v.doubleValue === 'number' ? v.doubleValue : Number(v.doubleValue)
  if ('nullValue' in v) return null
  if ('timestampValue' in v) return v.timestampValue
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue?.fields || {}).map(([k, x]) => [k, fromValue(x)]))
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(fromValue)
  return null
}

/** The documents of users/{uid}/{collection} as plain objects, with their Firestore names. */
export async function listUserDocs({ sa, projectId, uid, collection, fetchFn = fetch, apiBase = 'https://firestore.googleapis.com' }) {
  const token = await accessToken(sa, fetchFn)
  const base = apiBase + '/v1/projects/' + encodeURIComponent(projectId) + '/databases/(default)/documents'
  const r = await fetchFn(base + '/users/' + encodeURIComponent(uid) + '/' + collection + '?pageSize=300', {
    headers: { authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!r.ok) throw new Error('firestore list ' + collection + ' → HTTP ' + r.status)
  const j = await r.json().catch(() => ({}))
  return (Array.isArray(j.documents) ? j.documents : []).map((d) => ({ name: d.name, ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fromValue(v)])) }))
}

/** Delete one document by its full Firestore name. */
export async function deleteDoc({ sa, name, fetchFn = fetch, apiBase = 'https://firestore.googleapis.com' }) {
  const token = await accessToken(sa, fetchFn)
  const r = await fetchFn(apiBase + '/v1/' + name, { method: 'DELETE', headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!r.ok && r.status !== 404) throw new Error('firestore delete → HTTP ' + r.status)
}

/** Test hook. */
export function resetTokenCache() {
  cachedToken = { value: '', exp: 0, email: '' }
}
