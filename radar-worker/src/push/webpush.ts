// Web Push for the website and desktop browsers (RFC 8030 delivery, RFC 8291
// payload encryption, RFC 8292 VAPID), next to FCM (./fcm.ts) for the
// Android app. A browser that turned "Background alerts" on saved its push
// subscription (endpoint + two keys) in push_web_subscriptions
// (sql/016_web_push.sql); a fired rule becomes one encrypted POST to that
// endpoint, signed with our VAPID key. The `web-push` package does the JWT
// and the aes128gcm encryption; this file configures it and maps its answers
// to the same { ok | drop | error } the FCM sender gives, so run.ts treats
// both channels alike.
//
// Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (`npx web-push generate-vapid-keys`),
// VAPID_SUBJECT (mailto:… or https://…). The public key is also the website's
// applicationServerKey (served by api/public-config.mjs from the same value).
import type { SendResult } from './fcm.ts'

export interface Vapid {
  publicKey: string
  privateKey: string
  subject: string
}

/** A base64url P-256 public point (65 bytes) and a 32-byte private scalar. */
const PUB_RE = /^[A-Za-z0-9_-]{87}$/
const PRIV_RE = /^[A-Za-z0-9_-]{43}$/

/**
 * The VAPID keys from the environment. null when none of the three is set
 * (web push off); throws when some are set but not usable, so a typo is loud.
 */
export function vapidFrom(env: Record<string, string | undefined>): Vapid | null {
  const publicKey = (env.VAPID_PUBLIC_KEY || '').trim().replace(/=+$/, '')
  const privateKey = (env.VAPID_PRIVATE_KEY || '').trim().replace(/=+$/, '')
  const subject = (env.VAPID_SUBJECT || '').trim()
  if (!publicKey && !privateKey && !subject) return null
  if (!PUB_RE.test(publicKey)) throw new Error('VAPID_PUBLIC_KEY must be the 87-character base64url key from `npx web-push generate-vapid-keys`')
  if (!PRIV_RE.test(privateKey)) throw new Error('VAPID_PRIVATE_KEY must be the 43-character base64url key from `npx web-push generate-vapid-keys`')
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s/]+\S*)$/.test(subject))
    throw new Error('VAPID_SUBJECT must be a mailto: address or an https:// URL')
  return { publicKey, privateKey, subject }
}

/** One browser's subscription (a row of push_web_subscriptions). */
export interface WebSubscription {
  endpoint: string
  p256dh: string
  auth: string
}

/** What the service worker shows (public/sw.js 'push' handler). */
export interface WebPayload {
  title: string
  body: string
  /** Same tag = replaces the earlier notification of that alert. */
  tag: string
  data: Record<string, string>
}

export type Urgency = 'very-low' | 'low' | 'normal' | 'high'

export interface SendOptions {
  /** Seconds the push service keeps the message for an offline browser. */
  ttl?: number
  urgency?: Urgency
}

/** The shape `web-push`'s sendNotification takes (and what tests stub). */
export type Sender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { TTL: number; urgency: Urgency; vapidDetails: Vapid; timeout: number },
) => Promise<{ statusCode: number }>

/** An alert is stale after a few minutes: do not ring it hours later. */
export const ALERT_TTL_SEC = 10 * 60
const TIMEOUT_MS = 15_000

/** The web-push package, loaded on first use (the FCM-only setup never needs it). */
async function packageSender(): Promise<Sender> {
  const m = (await import('web-push')) as unknown as { sendNotification: Sender; default?: { sendNotification: Sender } }
  return (m.sendNotification || m.default?.sendNotification).bind(m)
}

/** What a push service's error status means for the subscription (exported for the tests). */
export function classifyWeb(status: number, body = ''): SendResult {
  const reason = 'HTTP ' + status + (body ? ': ' + String(body).slice(0, 160).replace(/\s+/g, ' ') : '')
  // 404 / 410: the subscription is gone (browser unsubscribed, site data cleared).
  if (status === 404 || status === 410) return { ok: false, drop: true, reason }
  // 429 / 5xx: the push service is busy; the subscription is fine.
  // 401 / 403 (VAPID rejected) and 400 / 413 (our payload): never the subscription's fault.
  return { ok: false, drop: false, reason, retry: status === 429 || status >= 500 }
}

export class WebPush {
  private vapid: Vapid
  private senderP: Promise<Sender> | null = null
  private sender: Sender | null
  /** sender: the request function; `web-push`'s own unless a test passes a stand-in. */
  constructor(vapid: Vapid, sender: Sender | null = null) {
    this.vapid = vapid
    this.sender = sender
  }

  get publicKey(): string {
    return this.vapid.publicKey
  }

  async send(sub: WebSubscription, payload: WebPayload, o: SendOptions = {}): Promise<SendResult> {
    const send = this.sender ?? (await (this.senderP ??= packageSender()))
    const body = JSON.stringify(payload)
    try {
      const r = await send(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        body,
        { TTL: o.ttl ?? ALERT_TTL_SEC, urgency: o.urgency ?? 'high', vapidDetails: this.vapid, timeout: TIMEOUT_MS },
      )
      return r.statusCode >= 200 && r.statusCode < 300 ? { ok: true } : classifyWeb(r.statusCode)
    } catch (e) {
      // web-push rejects non-2xx answers with a WebPushError carrying the status.
      const status = Number((e as { statusCode?: unknown })?.statusCode)
      if (Number.isFinite(status) && status > 0) return classifyWeb(status, String((e as { body?: unknown })?.body ?? ''))
      return { ok: false, drop: false, reason: e instanceof Error ? e.message : String(e), retry: true }
    }
  }
}
