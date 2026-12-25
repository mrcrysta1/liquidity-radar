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

/** The synced favourites of one user, still as the saved strings (features/favorites). */
export interface UserPrefs {
  user_id: string
  favs: string | null
  pin: string | null
  lists: string | null
}

/**
 * What the evaluator needs from wherever the accounts live: this Supabase
 * store, or ./firestore.ts (chosen in src/push.ts by PUSH_STORE).
 */
export interface PushStore {
  devices(): Promise<Device[]>
  alerts(userIds: string[]): Promise<UserAlerts[]>
  prefs(userIds: string[]): Promise<UserPrefs[]>
  states(userIds: string[]): Promise<AlertState[]>
  saveStates(rows: AlertState[]): Promise<void>
  dropStates(userId: string, alertIds: string[]): Promise<void>
  dropDevice(token: string): Promise<void>
  webSubs(): Promise<WebSub[]>
  dropWebSub(endpoint: string): Promise<void>
  meta(key: string): Promise<{ value: unknown; updated_at: string } | null>
  setMeta(key: string, value: unknown): Promise<void>
}

export class Store implements PushStore {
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

  /**
   * The synced favourites of users with watchlist rules (features/favorites:
   * lr-favCoins, lr-pinCoin, lr-watchlists), still as the saved strings. Only
   * these three keys travel, as with alerts(). PostgREST reads a hyphenated
   * JSON key as written; the quoted spelling is the fallback should it not.
   */
  async prefs(userIds: string[]): Promise<UserPrefs[]> {
    type Row = UserPrefs
    const out: Row[] = []
    const q = (quoted: boolean) => {
      const k = (name: string) => (quoted ? '"' + name + '"' : name)
      return 'user_settings?select=user_id,favs:data->>' + k('lr-favCoins') + ',pin:data->>' + k('lr-pinCoin') + ',lists:data->>' + k('lr-watchlists')
    }
    for (let i = 0; i < userIds.length; i += 100) {
      const ids = '&user_id=in.(' + userIds.slice(i, i + 100).map(encodeURIComponent).join(',') + ')'
      let rows: unknown
      try {
        rows = await this.req(q(false) + ids)
      } catch (e) {
        if (!/HTTP 400/.test(String(e))) throw e
        rows = await this.req(q(true).replace(/"/g, '%22') + ids)
      }
      if (Array.isArray(rows)) out.push(...(rows as Row[]))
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

  /** sql/017 not run yet: last_matched is left out of saves (logged once). */
  private noMatchedColumn = false

  async saveStates(rows: AlertState[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500)
      const body = (strip: boolean) =>
        JSON.stringify(
          chunk.map((r) => {
            const row: Record<string, unknown> = { ...r, updated_at: new Date().toISOString() }
            // The column exists only after sql/017; rows of other kinds never carry it.
            if (strip || row.last_matched === undefined) delete row.last_matched
            return row
          }),
        )
      const post = (strip: boolean) =>
        this.req('push_alert_state?on_conflict=user_id,alert_id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: body(strip),
        })
      try {
        await post(this.noMatchedColumn)
      } catch (e) {
        if (this.noMatchedColumn || !/last_matched/.test(String(e))) throw e
        this.noMatchedColumn = true
        console.warn('[push] push_alert_state has no last_matched column: run radar-worker/sql/017_push_judge_all.sql (watchlist rules may re-fire until then)')
        await post(true)
      }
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
