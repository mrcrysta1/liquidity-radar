// The evaluator's database access: Supabase's REST API (PostgREST) with the
// service-role key, which reads every user's rows past row-level security.
// Tables: push_devices, push_alert_state, push_meta (sql/014_push_alerts.sql),
// push_web_subscriptions (sql/016_web_push.sql) and the alerts the account
// sync already keeps in user_settings (sql/003).
import type { AlertState } from './engine.ts'
import type { FetchFn } from './fcm.ts'
import type { WebSubscription } from './webpush.ts'

export interface SupaCfg {
  url: string
  key: string
}

export function supaFrom(env: Record<string, string | undefined>): SupaCfg | null {
  // The project URL, with or without the /rest/v1 suffix the dashboard's Data
  // API screen shows (requests add /rest/v1 themselves).
  const url = String(env.SUPABASE_URL || env.VITE_WHALE_DB_URL || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/rest\/v1$/, '')
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  return url && key ? { url, key } : null
}

export interface Device {
  user_id: string
  fcm_token: string
}

/** A browser's Web Push subscription and its owner (push_web_subscriptions). */
export interface WebSub extends WebSubscription {
  user_id: string
}

/**
 * Rows of push_web_subscriptions → usable subscriptions: anything without an
 * https endpoint, the two keys and an owner is left out (never thrown over).
 */
export function parseWebSubs(rows: unknown): WebSub[] {
  if (!Array.isArray(rows)) return []
  const out: WebSub[] = []
  for (const r of rows as Array<Record<string, unknown>>) {
    const s = (k: string) => (typeof r?.[k] === 'string' ? (r[k] as string).trim() : '')
    const endpoint = s('endpoint')
    if (!/^https:\/\/\S+$/.test(endpoint) || !s('p256dh') || !s('auth') || !s('user_id')) continue
    out.push({ user_id: s('user_id'), endpoint, p256dh: s('p256dh'), auth: s('auth') })
  }
  return out
}

export interface UserAlerts {
  user_id: string
  updated_at: string
  /** user_settings.data->>'lr_alerts_v1': the app's saved rules, as a JSON string. */
  alerts: string | null
}

export class Store {
  private cfg: SupaCfg
  private fetchFn: FetchFn
  constructor(cfg: SupaCfg, fetchFn: FetchFn = fetch) {
    this.cfg = cfg
    this.fetchFn = fetchFn
  }

  private async req(path: string, init: RequestInit & { prefer?: string } = {}): Promise<unknown> {
    const headers: Record<string, string> = {
      apikey: this.cfg.key,
      authorization: 'Bearer ' + this.cfg.key,
      'content-type': 'application/json',
    }
    if (init.prefer) headers.prefer = init.prefer
    const r = await this.fetchFn(this.cfg.url + '/rest/v1/' + path, {
      method: init.method || 'GET',
      headers,
      body: init.body,
      signal: AbortSignal.timeout(20_000),
    })
    const text = await r.text()
    if (!r.ok) throw new Error('supabase ' + (init.method || 'GET') + ' ' + path.split('?')[0] + ' → HTTP ' + r.status + ' ' + text.slice(0, 200))
    return text ? JSON.parse(text) : null
  }

  async devices(): Promise<Device[]> {
    const rows = (await this.req('push_devices?select=user_id,fcm_token&enabled=eq.true&limit=10000')) as Device[]
    return Array.isArray(rows) ? rows : []
  }

  /** Only the alerts key of each user's settings — the rest (drawings, scripts) stays on the server. */
  async alerts(userIds: string[]): Promise<UserAlerts[]> {
    const out: UserAlerts[] = []
    for (let i = 0; i < userIds.length; i += 100) {
      const ids = userIds.slice(i, i + 100).map(encodeURIComponent).join(',')
      const rows = (await this.req(
        'user_settings?select=user_id,updated_at,alerts:data->>lr_alerts_v1&user_id=in.(' + ids + ')',
      )) as UserAlerts[]
      if (Array.isArray(rows)) out.push(...rows)
    }
    return out
  }

  async states(userIds: string[]): Promise<AlertState[]> {
    const out: AlertState[] = []
    for (let i = 0; i < userIds.length; i += 100) {
      const ids = userIds.slice(i, i + 100).map(encodeURIComponent).join(',')
      const rows = (await this.req('push_alert_state?select=*&user_id=in.(' + ids + ')&limit=100000')) as AlertState[]
      if (Array.isArray(rows)) out.push(...rows.map((s) => ({ ...s, last_bar: s.last_bar == null ? null : Number(s.last_bar) })))
    }
    return out
  }

  async saveStates(rows: AlertState[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 500) {
      await this.req('push_alert_state?on_conflict=user_id,alert_id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: JSON.stringify(rows.slice(i, i + 500).map((r) => ({ ...r, updated_at: new Date().toISOString() }))),
      })
    }
  }

  /** Forget state rows of rules that no longer exist (deleted in the app). */
  async dropStates(userId: string, alertIds: string[]): Promise<void> {
    if (!alertIds.length) return
    const ids = alertIds.map((a) => '"' + a.replace(/"/g, '') + '"').join(',')
    await this.req('push_alert_state?user_id=eq.' + encodeURIComponent(userId) + '&alert_id=in.(' + encodeURIComponent(ids) + ')', {
      method: 'DELETE',
      prefer: 'return=minimal',
    })
  }

  async dropDevice(token: string): Promise<void> {
    await this.req('push_devices?fcm_token=eq.' + encodeURIComponent(token), { method: 'DELETE', prefer: 'return=minimal' })
  }

  /** Every browser subscription that is switched on (sql/016_web_push.sql). */
  async webSubs(): Promise<WebSub[]> {
    return parseWebSubs(await this.req('push_web_subscriptions?select=user_id,endpoint,p256dh,auth&enabled=eq.true&limit=10000'))
  }

  /** The push service said the subscription is gone (404 / 410): forget it. */
  async dropWebSub(endpoint: string): Promise<void> {
    await this.req('push_web_subscriptions?endpoint=eq.' + encodeURIComponent(endpoint), { method: 'DELETE', prefer: 'return=minimal' })
  }

  async meta(key: string): Promise<{ value: unknown; updated_at: string } | null> {
    const rows = (await this.req('push_meta?select=value,updated_at&key=eq.' + encodeURIComponent(key))) as Array<{
      value: unknown
      updated_at: string
    }>
    return Array.isArray(rows) && rows[0] ? rows[0] : null
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.req('push_meta?on_conflict=key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: JSON.stringify([{ key, value, updated_at: new Date().toISOString() }]),
    })
  }
}
