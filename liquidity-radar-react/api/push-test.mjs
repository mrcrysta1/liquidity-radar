// POST /api/push-test (Authorization: Bearer <the signed-in user's token>)
// → { sent, dropped, total }
//
// "Send test" in the Background alerts card: one Web Push to every browser
// subscription the signed-in user has, so the whole path — VAPID key, push
// service, service worker, the OS's notification — is proven at once,
// without waiting for an alert to fire. Sent from here directly (the
// `web-push` package, same as the evaluator) rather than queued for the
// worker: the scheduled evaluator runs every 5 minutes, and a test button
// that answers five minutes later proves little. Subscriptions the push
// service reports gone (404 / 410) are deleted.
//
// Who may call: the bearer token is checked with the account backend it came
// from, so a forged or expired token gets 401 and nobody can ring another
// account's browsers.
//   Supabase  GET /auth/v1/user with the service-role key as apikey; the
//             subscriptions are push_web_subscriptions (sql/016)
//   Firebase  the ID token's RS256 signature against Google's securetoken
//             JWKS, aud = the project (api/_firebase.mjs); the subscriptions
//             are users/{uid}/webpush/* read with the service account
//
// Env (server only, never VITE_):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:… or https://…)
//   Supabase: SUPABASE_URL (or VITE_WHALE_DB_URL), SUPABASE_SERVICE_ROLE_KEY
//   Firebase: FIREBASE_WEB_CONFIG (for the project id) or FIREBASE_PROJECT_ID,
//             FIREBASE_SERVICE_ACCOUNT_B64 (or _JSON; FCM_SERVICE_ACCOUNT_* work too)
// Without a usable backend + VAPID: 503 { error: 'not_configured' }.
import { clientIp, createRateLimiter, requestAllowed } from './chat.mjs'
import { appCors } from './_cors.mjs'
import { dbConfig } from './bot-account.mjs'
import { deleteDoc, firebaseWebConfigFrom, listUserDocs, looksLikeFirebaseToken, serviceAccountFrom, verifyFirebaseIdToken } from './_firebase.mjs'

const TIMEOUT_MS = 8_000
// A few tests per browser; the button is for proving the setup, not for ringing.
const limiter = createRateLimiter({ limit: 6, windowMs: 10 * 60_000 })

/** The VAPID keys from the environment, or null when incomplete or malformed. */
export function vapidFrom(env = process.env) {
  const publicKey = String(env.VAPID_PUBLIC_KEY || '').trim().replace(/=+$/, '')
  const privateKey = String(env.VAPID_PRIVATE_KEY || '').trim().replace(/=+$/, '')
  const subject = String(env.VAPID_SUBJECT || '').trim()
  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey) || !/^[A-Za-z0-9_-]{43}$/.test(privateKey)) return null
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s/]+\S*)$/.test(subject)) return null
  return { publicKey, privateKey, subject }
}

/**
 * The Firebase side's server config: the project id (web config, env, or the
 * service account's) and the service account that reads Firestore. null
 * when either is missing; a malformed service account throws.
 */
export function firebaseConfig(env = process.env) {
  const sa = serviceAccountFrom(env)
  if (!sa) return null
  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim() || firebaseWebConfigFrom(env)?.projectId || sa.project_id
  return projectId ? { projectId, sa } : null
}

const header = (req, k) => {
  const v = req.headers?.[k]
  return Array.isArray(v) ? v[0] : v
}

/** The bearer token of the request, or ''. */
export function bearerOf(req) {
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(String(header(req, 'authorization') || '').trim())
  return m ? m[1] : ''
}

/** Who the access token belongs to, asked of Supabase Auth: { id } or null. */
export async function userFromToken(cfg, token, fetchFn = fetch) {
  if (!token) return null
  const r = await fetchFn(cfg.url + '/auth/v1/user', {
    headers: { apikey: cfg.key, authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!r.ok) return null
  const j = await r.json().catch(() => null)
  return j && typeof j.id === 'string' && j.id ? { id: j.id } : null
}

/** What the push service's status means for the subscription (mirrors radar-worker/src/push/webpush.ts). */
export function classify(status) {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 404 || status === 410) return 'drop'
  return 'error'
}

/** The test notification the service worker shows (public/sw.js 'push' handler). */
export function testPayload(now = Date.now()) {
  return {
    title: 'Liquidity Radar: background alerts are on',
    body: 'This browser will get your price and technical alerts while the site is closed. ' + new Date(now).toLocaleTimeString('en-GB', { hour12: false }),
    tag: 'lr-push-test',
    data: { kind: 'test', url: '/' },
  }
}

const usable = (s) => s && /^https:\/\//.test(String(s.endpoint)) && s.p256dh && s.auth

/** The user's subscriptions in Supabase (push_web_subscriptions), and how to forget one. */
export function supabaseSubs(cfg, fetchFn = fetch) {
  const db = async (path, init = {}) => {
    const r = await fetchFn(cfg.url + '/rest/v1/' + path, {
      method: init.method || 'GET',
      headers: { apikey: cfg.key, authorization: 'Bearer ' + cfg.key, 'content-type': 'application/json', ...(init.headers || {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!r.ok) throw new Error('supabase ' + (init.method || 'GET') + ' → HTTP ' + r.status)
    const t = await r.text()
    return t ? JSON.parse(t) : null
  }
  return {
    list: async (userId) => {
      const rows = await db('push_web_subscriptions?select=endpoint,p256dh,auth&enabled=eq.true&user_id=eq.' + encodeURIComponent(userId))
      return (Array.isArray(rows) ? rows : []).filter(usable)
    },
    drop: (s) => db('push_web_subscriptions?endpoint=eq.' + encodeURIComponent(s.endpoint), { method: 'DELETE', headers: { prefer: 'return=minimal' } }),
  }
}

/** The user's subscriptions in Firestore (users/{uid}/webpush/*), and how to forget one. */
export function firestoreSubs(fb, fetchFn = fetch, apiBase) {
  return {
    list: async (userId) => (await listUserDocs({ sa: fb.sa, projectId: fb.projectId, uid: userId, collection: 'webpush', fetchFn, apiBase })).filter((d) => d.enabled !== false && usable(d)),
    drop: (s) => (s.name ? deleteDoc({ sa: fb.sa, name: s.name, fetchFn, apiBase }) : Promise.resolve()),
  }
}

/**
 * One test push to each of the user's subscriptions. `sender` is web-push's
 * sendNotification (or a test stand-in); rows the service says are gone are
 * deleted. `store` is supabaseSubs / firestoreSubs (Supabase from `cfg` when
 * not given).
 */
export async function sendTestPush({ cfg, vapid, userId, fetchFn = fetch, sender, now = Date.now(), store }) {
  const subs0 = store || supabaseSubs(cfg, fetchFn)
  const subs = await subs0.list(userId)
  const out = { sent: 0, dropped: 0, total: subs.length, errors: [] }
  const payload = JSON.stringify(testPayload(now))
  for (const s of subs) {
    let status
    try {
      const r = await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60, urgency: 'normal', vapidDetails: vapid, timeout: TIMEOUT_MS })
      status = r.statusCode
    } catch (e) {
      status = Number(e?.statusCode) || 0
      if (!status) out.errors.push(e instanceof Error ? e.message : String(e))
    }
    const c = classify(status)
    if (c === 'ok') out.sent++
    else if (c === 'drop') {
      out.dropped++
      await subs0.drop(s).catch(() => {})
    } else if (status) out.errors.push('HTTP ' + status)
  }
  return out
}

/** web-push's sendNotification, loaded on first use. */
let senderP = null
const packageSender = () =>
  (senderP ??= import('web-push').then((m) => (m.sendNotification || m.default?.sendNotification)))

export default async function handler(req, res, deps = {}) {
  if (appCors(req, res)) return
  res.setHeader('cache-control', 'no-store')
  if (req.method !== 'POST') {
    res.statusCode = 405
    res.setHeader('allow', 'POST')
    res.end()
    return
  }
  if (!requestAllowed(req)) {
    res.statusCode = 403
    res.end(JSON.stringify({ error: 'forbidden' }))
    return
  }
  const cfg = dbConfig()
  let fb = null
  try {
    fb = firebaseConfig()
  } catch (e) {
    console.error('[push-test]', e instanceof Error ? e.message : e)
  }
  const vapid = vapidFrom()
  if ((!cfg && !fb) || !vapid) {
    res.statusCode = 503
    res.end(JSON.stringify({ error: 'not_configured', missing: [!cfg && !fb && 'SUPABASE_SERVICE_ROLE_KEY or FIREBASE_SERVICE_ACCOUNT_B64', !vapid && 'VAPID_*'].filter(Boolean) }))
    return
  }
  const slot = limiter.take(clientIp(req))
  if (!slot.ok) {
    res.statusCode = 429
    res.setHeader('retry-after', String(slot.retryAfter))
    res.end(JSON.stringify({ error: 'rate_limited' }))
    return
  }
  const fetchFn = deps.fetch || fetch
  try {
    const token = bearerOf(req)
    // The token says which account system issued it; each is checked its own way.
    const firebase = fb && (looksLikeFirebaseToken(token) || !cfg)
    let user = null
    if (firebase) {
      const v = await verifyFirebaseIdToken(token, fb.projectId, fetchFn)
      if (v) user = { id: v.uid }
    } else user = await userFromToken(cfg, token, fetchFn)
    if (!user) {
      res.statusCode = 401
      res.end(JSON.stringify({ error: 'sign_in' }))
      return
    }
    const sender = deps.sender || (await packageSender())
    const store = firebase ? firestoreSubs(fb, fetchFn, deps.firestoreBase) : supabaseSubs(cfg, fetchFn)
    const out = await sendTestPush({ cfg, vapid, userId: user.id, fetchFn, sender, store })
    res.statusCode = 200
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(out))
  } catch (e) {
    console.error('[push-test]', e instanceof Error ? e.message : e)
    res.statusCode = 502
    res.end(JSON.stringify({ error: 'upstream' }))
  }
}
