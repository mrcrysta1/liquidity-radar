// Firebase Cloud Messaging, HTTP v1, without the firebase-admin SDK: a
// service-account key signs a JWT (RS256, node:crypto), Google's token
// endpoint trades it for a one-hour OAuth2 access token, and each message is
// one POST to projects/<id>/messages:send.
import { createSign } from 'node:crypto'

export interface ServiceAccount {
  project_id: string
  client_email: string
  private_key: string
  token_uri: string
}

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const TOKEN_URI = 'https://oauth2.googleapis.com/token'

/**
 * The service account from FCM_SERVICE_ACCOUNT_JSON (the JSON itself) or
 * FCM_SERVICE_ACCOUNT_B64 (base64 of it). null when neither is set; throws
 * when one is set but is not a usable key, so a typo is loud.
 */
export function serviceAccountFrom(env: Record<string, string | undefined>): ServiceAccount | null {
  let raw = (env.FCM_SERVICE_ACCOUNT_JSON || '').trim()
  const b64 = (env.FCM_SERVICE_ACCOUNT_B64 || '').trim()
  if (!raw && b64) raw = Buffer.from(b64, 'base64').toString('utf8').trim()
  if (!raw) return null
  let o: Record<string, unknown>
  try {
    o = JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new Error('FCM service account is not valid JSON')
  }
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '')
  if (!s('project_id') || !s('client_email') || !s('private_key').includes('PRIVATE KEY'))
    throw new Error('FCM service account needs project_id, client_email and private_key')
  return {
    project_id: s('project_id'),
    client_email: s('client_email'),
    // Keys pasted through some UIs arrive with literal "\n".
    private_key: s('private_key').replace(/\\n/g, '\n'),
    token_uri: s('token_uri') || TOKEN_URI,
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url')

/** The signed assertion Google's token endpoint takes (RFC 7523). `scope` defaults to FCM's; ./firestore.ts asks for Datastore's. */
export function makeJwt(sa: ServiceAccount, nowSec: number, scope: string = SCOPE): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(
    JSON.stringify({ iss: sa.client_email, scope, aud: sa.token_uri, iat: nowSec, exp: nowSec + 3600 }),
  )
  const data = head + '.' + claims
  const sig = createSign('RSA-SHA256').update(data).end().sign(sa.private_key)
  return data + '.' + b64url(sig)
}

export interface FcmMessage {
  token: string
  title: string
  body: string
  data: Record<string, string>
  /** Android notification channel (the app's own, see nativeNotify.ts). */
  channel: string
  /** Same tag = replaces the earlier notification of that alert. */
  tag: string
}

export type SendResult =
  | { ok: true }
  | { ok: false; drop: true; reason: string } // the token is dead: delete it
  | { ok: false; drop: false; reason: string; retry: boolean }

/** What an FCM error response means for the token (exported for the tests). */
export function classify(status: number, body: unknown): SendResult {
  const err = (body as { error?: { status?: string; message?: string; details?: Array<Record<string, unknown>> } } | null)
    ?.error
  const code =
    (err?.details || []).map((d) => d.errorCode).find((c): c is string => typeof c === 'string') || err?.status || ''
  const reason = 'HTTP ' + status + (code ? ' ' + code : '') + (err?.message ? ': ' + err.message : '')
  if (code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH' || status === 404) return { ok: false, drop: true, reason }
  // INVALID_ARGUMENT also covers a malformed message; the token is only dead
  // when FCM says the token is what is wrong.
  if (code === 'INVALID_ARGUMENT' && /registration token|\btoken\b/i.test(err?.message || ''))
    return { ok: false, drop: true, reason }
  return { ok: false, drop: false, reason, retry: status === 429 || status >= 500 || status === 401 }
}

export class Fcm {
  private token = ''
  private tokenExp = 0
  private sa: ServiceAccount
  private fetchFn: FetchFn
  private now: () => number
  private apiBase: string
  /** apiBase: FCM's host; only a local test stand-in ever changes it. */
  constructor(sa: ServiceAccount, fetchFn: FetchFn = fetch, now: () => number = Date.now, apiBase = 'https://fcm.googleapis.com') {
    this.sa = sa
    this.fetchFn = fetchFn
    this.now = now
    this.apiBase = apiBase.replace(/\/+$/, '')
  }

  async accessToken(force = false): Promise<string> {
    if (!force && this.token && this.now() < this.tokenExp - 60_000) return this.token
    const jwt = makeJwt(this.sa, Math.floor(this.now() / 1000))
    const r = await this.fetchFn(this.sa.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt,
      signal: AbortSignal.timeout(15_000),
    })
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string }
    if (!r.ok || !j.access_token) throw new Error('FCM token request failed: HTTP ' + r.status + ' ' + (j.error || ''))
    this.token = j.access_token
    this.tokenExp = this.now() + (j.expires_in || 3600) * 1000
    return this.token
  }

  async send(m: FcmMessage): Promise<SendResult> {
    const body = JSON.stringify({
      message: {
        token: m.token,
        notification: { title: m.title, body: m.body },
        data: m.data,
        android: {
          priority: 'HIGH',
          notification: { channel_id: m.channel, tag: m.tag, default_sound: true, default_vibrate_timings: true },
        },
      },
    })
    const url = this.apiBase + '/v1/projects/' + encodeURIComponent(this.sa.project_id) + '/messages:send'
    let res: SendResult = { ok: false, drop: false, reason: 'not sent', retry: true }
    for (let attempt = 0; attempt < 2; attempt++) {
      const at = await this.accessToken(attempt > 0)
      const r = await this.fetchFn(url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(15_000),
      })
      if (r.ok) return { ok: true }
      res = classify(r.status, await r.json().catch(() => null))
      // An expired or revoked access token: fetch a new one and try once more.
      if (r.status !== 401) break
    }
    return res
  }
}
