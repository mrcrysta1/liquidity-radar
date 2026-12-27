// The evaluator's database access when the accounts live in Firebase:
// Firestore's REST API with the service account's access token (the same
// key FCM uses, scope datastore) — no firebase-admin, no extra package, so
// the scheduled GitHub run stays dependency-free (test/imports.test.ts).
//
// Layout (liquidity-radar-react/src/features/auth/firebase/settings.ts):
//   users/{uid}/settings/light         { data: { lr_alerts_v1, lr-favCoins, … }, updated_at }
//   users/{uid}/devices/{token}        { token, enabled, last_seen }
//   users/{uid}/webpush/{hash}         { endpoint, p256dh, auth, enabled, last_seen }
//   users/{uid}/alertState/{ruleId}    an AlertState row (user_id inside too)
//   meta/{key}                         { value, updated_at }   (server only)
// Collection-group queries are used WITHOUT filters, so no index needs to be
// created in the console: the handful of documents is filtered here.
import { makeJwt } from './fcm.ts'
import type { FetchFn, ServiceAccount } from './fcm.ts'
import type { AlertState } from './engine.ts'
import type { Device, PushStore, UserAlerts, UserPrefs, WebSub } from './store.ts'
import { parseWebSubs } from './store.ts'

export const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore'

export interface FirestoreCfg {
  projectId: string
  sa: ServiceAccount
}

/**
 * Firestore is the store when PUSH_STORE=firestore and a project is known
 * (FIREBASE_PROJECT_ID, else the service account's own). null otherwise.
 */
export function firestoreFrom(env: Record<string, string | undefined>, sa: ServiceAccount | null): FirestoreCfg | null {
  if (String(env.PUSH_STORE || '').trim().toLowerCase() !== 'firestore') return null
  if (!sa) return null
  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim() || sa.project_id
  return projectId ? { projectId, sa } : null
}

// ---- the value codec ------------------------------------------------------------
// Firestore's JSON: every value is wrapped by type. Integers travel as strings;
// nested arrays are not allowed (an array inside an array becomes a map with
// numeric keys and an `__arr` marker so it survives the round trip).

export type FsValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number | string }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } }

export function toValue(v: unknown, inArray = false): FsValue {
  if (v === null || v === undefined) return { nullValue: null }
  if (typeof v === 'boolean') return { booleanValue: v }
  if (typeof v === 'number') {
    if (Number.isInteger(v) && Number.isSafeInteger(v)) return { integerValue: String(v) }
    if (Number.isNaN(v)) return { doubleValue: 'NaN' }
    if (v === Infinity) return { doubleValue: 'Infinity' }
    if (v === -Infinity) return { doubleValue: '-Infinity' }
    return { doubleValue: v }
  }
  if (typeof v === 'string') return { stringValue: v }
  if (typeof v === 'bigint') return { integerValue: v.toString() }
  if (v instanceof Date) return { timestampValue: v.toISOString() }
  if (Array.isArray(v)) {
    if (inArray) {
      const fields: Record<string, FsValue> = { __arr: { booleanValue: true } }
      v.forEach((x, i) => (fields[String(i)] = toValue(x, true)))
      return { mapValue: { fields } }
    }
    return { arrayValue: { values: v.map((x) => toValue(x, true)) } }
  }
  if (typeof v === 'object') return { mapValue: { fields: encodeFields(v as Record<string, unknown>) } }
  return { stringValue: String(v) }
}

export function fromValue(v: FsValue | undefined | null): unknown {
  if (!v || typeof v !== 'object') return null
  if ('nullValue' in v) return null
  if ('booleanValue' in v) return !!v.booleanValue
  if ('integerValue' in v) return Number(v.integerValue)
  if ('doubleValue' in v) {
    const d = v.doubleValue
    if (typeof d === 'number') return d
    return d === 'NaN' ? Number.NaN : d === 'Infinity' ? Infinity : d === '-Infinity' ? -Infinity : Number(d)
  }
  if ('stringValue' in v) return v.stringValue
  if ('timestampValue' in v) return v.timestampValue
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map((x) => fromValue(x))
  if ('mapValue' in v) {
    const f = v.mapValue?.fields || {}
    if (f.__arr && 'booleanValue' in f.__arr) {
      const out: unknown[] = []
      for (const [k, x] of Object.entries(f)) if (k !== '__arr') out[Number(k)] = fromValue(x)
      return out
    }
    return decodeFields(f)
  }
  return null
}

/** A plain object → Firestore fields. `undefined` values are left out (Firestore has no undefined). */
export function encodeFields(o: Record<string, unknown>): Record<string, FsValue> {
  const out: Record<string, FsValue> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = toValue(v)
  return out
}

export function decodeFields(f: Record<string, FsValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(f || {})) out[k] = fromValue(v)
  return out
}

interface FsDoc {
  name: string
  fields?: Record<string, FsValue>
  updateTime?: string
}

/** The segments of a document name after …/documents/. */
export const pathOf = (name: string): string[] => name.split('/documents/')[1]?.split('/') ?? []
/** users/{uid}/… → the uid. */
export const uidOf = (name: string): string => {
  const p = pathOf(name)
  return p[0] === 'users' ? decodeURIComponent(p[1] || '') : ''
}

/** A document id that is safe for Firestore — the same encoding the app uses (firebase/settings.ts safeId). */
export const safeId = (s: string): string => encodeURIComponent(s).replace(/\./g, '%2E').slice(0, 1400) || '_'

const str = (v: unknown): string | null => (typeof v === 'string' ? v : v == null ? null : String(v))
const numOrNull = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

/** A users/{uid}/alertState document → the row shape the engine uses. */
export function stateFrom(d: FsDoc): AlertState | null {
  const f = decodeFields(d.fields)
  const user_id = (typeof f.user_id === 'string' && f.user_id) || uidOf(d.name)
  const alert_id = (typeof f.alert_id === 'string' && f.alert_id) || decodeURIComponent(pathOf(d.name)[3] || '')
  if (!user_id || !alert_id) return null
  return {
    user_id,
    alert_id,
    sym: str(f.sym),
    last_price: numOrNull(f.last_price),
    last_state: typeof f.last_state === 'boolean' ? f.last_state : null,
    last_bar: numOrNull(f.last_bar),
    last_checked_at: str(f.last_checked_at),
    last_fired_at: str(f.last_fired_at),
    last_message: str(f.last_message),
    fire_count: Number(f.fire_count) || 0,
    ack_count: numOrNull(f.ack_count),
    ...(f.last_matched !== undefined ? { last_matched: Array.isArray(f.last_matched) ? f.last_matched.map(String) : null } : {}),
  }
}

export class FirestoreStore implements PushStore {
  private cfg: FirestoreCfg
  private fetchFn: FetchFn
  private now: () => number
  private apiBase: string
  private token = ''
  private tokenExp = 0
  /** token → document name, from the last devices(); dropDevice needs the owner. */
  private deviceDocs = new Map<string, string>()
  private webDocs = new Map<string, string>()

  constructor(cfg: FirestoreCfg, fetchFn: FetchFn = fetch, now: () => number = Date.now, apiBase = 'https://firestore.googleapis.com') {
    this.cfg = cfg
    this.fetchFn = fetchFn
    this.now = now
    this.apiBase = apiBase.replace(/\/+$/, '')
  }

  private get root(): string {
    return 'projects/' + encodeURIComponent(this.cfg.projectId) + '/databases/(default)/documents'
  }

  /** A full document name, as it goes in a request body (raw; ids are already safe — no '/'). */
  name(...segments: string[]): string {
    return this.root + '/' + segments.join('/')
  }

  /** The same name in a URL path: each segment percent-encoded, a ":method" suffix left alone. */
  static urlOf(path: string): string {
    return path
      .split('/')
      .map((seg) => {
        const i = seg.indexOf(':')
        return i === -1 ? encodeURIComponent(seg) : encodeURIComponent(seg.slice(0, i)) + seg.slice(i)
      })
      .join('/')
  }

  async accessToken(force = false): Promise<string> {
    if (!force && this.token && this.now() < this.tokenExp - 60_000) return this.token
    const jwt = makeJwt(this.cfg.sa, Math.floor(this.now() / 1000), DATASTORE_SCOPE)
    const r = await this.fetchFn(this.cfg.sa.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + jwt,
      signal: AbortSignal.timeout(15_000),
    })
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string }
    if (!r.ok || !j.access_token) throw new Error('Firestore token request failed: HTTP ' + r.status + ' ' + (j.error || ''))
    this.token = j.access_token
    this.tokenExp = this.now() + (j.expires_in || 3600) * 1000
    return this.token
  }

  /** One REST call; path is relative to /v1/ (a document name, or name:method). */
  private async req(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
    let res: Response | null = null
    for (let attempt = 0; attempt < 2; attempt++) {
      const at = await this.accessToken(attempt > 0)
      res = await this.fetchFn(this.apiBase + '/v1/' + FirestoreStore.urlOf(path), {
        method: init.method || 'GET',
        headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(20_000),
      })
      if (res.status !== 401) break
    }
    const r = res!
    const text = await r.text()
    if (r.status === 404 && (init.method || 'GET') === 'GET') return null
    if (!r.ok) throw new Error('firestore ' + (init.method || 'GET') + ' ' + path.split('?')[0].slice(-80) + ' → HTTP ' + r.status + ' ' + text.slice(0, 200))
    return text ? JSON.parse(text) : null
  }

  /** Every document of a collection group (all users), newest write last. */
  private async group(collectionId: string): Promise<FsDoc[]> {
    const out: FsDoc[] = []
    const rows = (await this.req(this.root + ':runQuery', {
      method: 'POST',
      body: { structuredQuery: { from: [{ collectionId, allDescendants: true }], limit: 10000 } },
    })) as Array<{ document?: FsDoc }> | null
    for (const r of rows || []) if (r.document) out.push(r.document)
    return out
  }

  /** The named documents in one round trip (missing ones are skipped); mask = the fields wanted. */
  private async batchGet(names: string[], fieldPaths?: string[]): Promise<FsDoc[]> {
    const out: FsDoc[] = []
    for (let i = 0; i < names.length; i += 100) {
      const rows = (await this.req(this.root + ':batchGet', {
        method: 'POST',
        body: { documents: names.slice(i, i + 100), ...(fieldPaths ? { mask: { fieldPaths } } : {}) },
      })) as Array<{ found?: FsDoc; missing?: string }> | null
      for (const r of rows || []) if (r.found) out.push(r.found)
    }
    return out
  }

  private async commit(writes: unknown[]): Promise<void> {
    for (let i = 0; i < writes.length; i += 500) {
      await this.req(this.root + ':commit', { method: 'POST', body: { writes: writes.slice(i, i + 500) } })
    }
  }

  // ---- PushStore ------------------------------------------------------------------

  /** Enabled phone tokens. A token registered under two accounts counts for the newer registration only. */
  async devices(): Promise<Device[]> {
    const byToken = new Map<string, { user_id: string; at: number; name: string }>()
    for (const d of await this.group('devices')) {
      const f = decodeFields(d.fields)
      if (f.enabled === false) continue
      const token = (typeof f.token === 'string' && f.token) || decodeURIComponent(pathOf(d.name)[3] || '')
      const user_id = uidOf(d.name)
      if (!token || !user_id) continue
      const at = Number(f.last_seen) || Date.parse(String(f.updated_at || '')) || 0
      const prev = byToken.get(token)
      if (!prev || at >= prev.at) byToken.set(token, { user_id, at, name: d.name })
    }
    this.deviceDocs = new Map([...byToken].map(([t, x]) => [t, x.name]))
    return [...byToken].map(([fcm_token, x]) => ({ user_id: x.user_id, fcm_token }))
  }

  /** Only the alerts key of each user's light settings — the rest never leaves Firestore. */
  async alerts(userIds: string[]): Promise<UserAlerts[]> {
    const docs = await this.batchGet(
      userIds.map((u) => this.name('users', u, 'settings', 'light')),
      ['data.lr_alerts_v1', 'updated_at'],
    )
    return docs.map((d) => {
      const f = decodeFields(d.fields)
      const data = (f.data && typeof f.data === 'object' ? f.data : {}) as Record<string, unknown>
      return { user_id: uidOf(d.name), updated_at: str(f.updated_at) || d.updateTime || '', alerts: str(data.lr_alerts_v1) }
    })
  }

  /** The synced favourites (lr-favCoins, lr-pinCoin, lr-watchlists) of the users asked for. Hyphenated field paths are quoted with backticks. */
  async prefs(userIds: string[]): Promise<UserPrefs[]> {
    const docs = await this.batchGet(
      userIds.map((u) => this.name('users', u, 'settings', 'light')),
      ['data.`lr-favCoins`', 'data.`lr-pinCoin`', 'data.`lr-watchlists`'],
    )
    return docs.map((d) => {
      const f = decodeFields(d.fields)
      const data = (f.data && typeof f.data === 'object' ? f.data : {}) as Record<string, unknown>
      return { user_id: uidOf(d.name), favs: str(data['lr-favCoins']), pin: str(data['lr-pinCoin']), lists: str(data['lr-watchlists']) }
    })
  }

  async states(userIds: string[]): Promise<AlertState[]> {
    const want = new Set(userIds)
    const out: AlertState[] = []
    for (const d of await this.group('alertState')) {
      const s = stateFrom(d)
      if (s && want.has(s.user_id)) out.push(s)
    }
    return out
  }

  async saveStates(rows: AlertState[]): Promise<void> {
    const updated_at = new Date(this.now()).toISOString()
    await this.commit(
      rows.map((r) => {
        const row: Record<string, unknown> = { ...r, updated_at }
        if (row.last_matched === undefined) delete row.last_matched
        return { update: { name: this.name('users', r.user_id, 'alertState', safeId(r.alert_id)), fields: encodeFields(row) } }
      }),
    )
  }

  async dropStates(userId: string, alertIds: string[]): Promise<void> {
    if (!alertIds.length) return
    await this.commit(alertIds.map((a) => ({ delete: this.name('users', userId, 'alertState', safeId(a)) })))
  }

  async dropDevice(token: string): Promise<void> {
    let name = this.deviceDocs.get(token)
    if (!name) {
      await this.devices()
      name = this.deviceDocs.get(token)
    }
    if (name) await this.commit([{ delete: name }])
  }

  async webSubs(): Promise<WebSub[]> {
    const rows: Array<Record<string, unknown>> = []
    const byEndpoint = new Map<string, { at: number; name: string; row: Record<string, unknown> }>()
    for (const d of await this.group('webpush')) {
      const f = decodeFields(d.fields)
      if (f.enabled === false) continue
      const endpoint = typeof f.endpoint === 'string' ? f.endpoint : ''
      if (!endpoint) continue
      const at = Number(f.last_seen) || 0
      const prev = byEndpoint.get(endpoint)
      if (!prev || at >= prev.at) byEndpoint.set(endpoint, { at, name: d.name, row: { ...f, user_id: uidOf(d.name) } })
    }
    this.webDocs = new Map([...byEndpoint].map(([e, x]) => [e, x.name]))
    for (const x of byEndpoint.values()) rows.push(x.row)
    return parseWebSubs(rows)
  }

  async dropWebSub(endpoint: string): Promise<void> {
    let name = this.webDocs.get(endpoint)
    if (!name) {
      await this.webSubs()
      name = this.webDocs.get(endpoint)
    }
    if (name) await this.commit([{ delete: name }])
  }

  async meta(key: string): Promise<{ value: unknown; updated_at: string } | null> {
    const d = (await this.req(this.name('meta', key))) as FsDoc | null
    if (!d) return null
    const f = decodeFields(d.fields)
    return { value: f.value ?? null, updated_at: str(f.updated_at) || d.updateTime || '' }
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.commit([{ update: { name: this.name('meta', key), fields: encodeFields({ key, value, updated_at: new Date(this.now()).toISOString() }) } }])
  }
}
