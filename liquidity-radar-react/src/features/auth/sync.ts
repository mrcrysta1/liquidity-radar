// Which settings belong to a user, and how they move between this browser
// and the user's row in Supabase.
//
// While signed out the app keeps using localStorage exactly as before (the
// "guest" profile). Signing in saves the guest profile aside, loads the
// user's own settings in its place, and reloads so every module starts from
// them; every later change is saved back to the account a moment after it
// is made. Signing out saves once more, then puts the guest profile back.
//
// Light and heavy keys. The row's `data` used to be pulled whole at every
// boot and sign-in — drawings, Pine scripts, the self-learning models and
// trade records included, 50 KB to 1 MB a user — which is part of what spent
// the free Supabase tier's data-out quota. The LIGHT keys (look, chart
// preferences, lists, alerts: a few KB) sync as before; the HEAVY keys sync
// only on an explicit "Back up now" / "Restore" (or, when the user turns
// heavy sync on, debounced to five minutes) and are never part of the boot
// pull. pullSettings / pushSettings below do the reads and writes with the
// SQL helpers in radar-worker/sql/018_settings_light.sql, and fall back to
// the whole-row read / write when those functions are not installed.
import { setStorageWriteHook } from '../../services/storage'

/** Settings a few KB in size: synced at boot and after every change. */
export const LIGHT_SYNC_KEYS = [
  // look
  'lr-theme', 'lr-palette-v3', 'lr-navCollapsed', 'lr-nav',
  // chart
  'lr-chartIndicators', 'lr-chartPrefs', 'lr-chartLayout', 'lr-chartMagnet', 'lr-tf', 'lr-tfFavs', 'lr-tfGroups',
  'lr-tfCustom', 'lr-chartTz', 'lr-rangeBars', 'lr-renkoBox', 'lr-reversalCharts', 'lr-crosshairSync',
  'lr-chartSide', 'lr-chartSideTab', 'lr-showDelta', 'lr-showMLPrediction', 'lr-showConfluence', 'lr-showObGauge',
  'lr-showRLPolicy', 'lr-showVolumeProfile', 'lr-vpSettings', 'lr-showWhaleBubbles', 'lr-whaleMult', 'lr-showLiquidations', 'lr-liqTiers', 'lr-mc-cols',
  'lr-panelIndicators-v1', 'lr-savedLayouts-v1', 'lr-mc-panels-v1',
  'lr-linkGroups-v1', 'lr-compare-v1', 'lr-showDepthHeatmap', 'lr-drawFavs', 'lr-drawStay', 'lr-drawTemplates', 'lr-drawTemplates-v2',
  'lr-indFavourites', 'lr-indTemplates', 'lr-wl-cols', 'lr-chartSettings',
  // lists and alerts
  'lr-favCoins', 'lr-pinCoin', 'lr-watchlists', 'lr_alerts_v1',
  // the self-learning engine's configuration and the paper-trading switch (small)
  'lr-rlAutoTrade', 'lr-sl-config-v1',
] as const

/** Records that grow without bound (tens of KB to 1 MB): backed up on request, never pulled at boot. */
export const HEAVY_SYNC_KEYS = [
  'lr-drawings-v1', 'lr-pineScripts', 'lr-paperTrades', 'lr-sl-trades-v1', 'lr-sl-log-v1', 'lr-sl-models-v1',
] as const

/** Everything a user would call "my settings". Caches and market data stay local. */
export const SYNC_KEYS: readonly string[] = [...LIGHT_SYNC_KEYS, ...HEAVY_SYNC_KEYS]
const LIGHT = new Set<string>(LIGHT_SYNC_KEYS)
const HEAVY = new Set<string>(HEAVY_SYNC_KEYS)
const SYNC = new Set<string>(SYNC_KEYS)

export type SyncScope = 'light' | 'heavy' | 'all'

/** The keys of a scope. */
export function syncKeys(scope: SyncScope = 'all'): readonly string[] {
  return scope === 'light' ? LIGHT_SYNC_KEYS : scope === 'heavy' ? HEAVY_SYNC_KEYS : SYNC_KEYS
}
/** The heavy keys (drawings, scripts, models, trade records). */
export const heavySyncKeys = (): readonly string[] => HEAVY_SYNC_KEYS
export const isHeavyKey = (key: string): boolean => HEAVY.has(key)
export const isLightKey = (key: string): boolean => LIGHT.has(key)

export const K = {
  uid: 'lr-auth-uid',
  synced: 'lr-auth-synced',
  guest: 'lr-guest-profile',
  /** '1' when the user asked for the heavy keys to sync on their own (debounced to five minutes). */
  heavy: 'lr-auth-sync-heavy',
} as const

export type Profile = Record<string, string>

/** The local values of a scope's keys (keys without a value are left out). */
export function collect(scope: SyncScope = 'all'): Profile {
  const out: Profile = {}
  syncKeys(scope).forEach((k) => {
    const v = localStorage.getItem(k)
    if (v != null) out[k] = v
  })
  return out
}
export const collectLight = () => collect('light')
export const collectHeavy = () => collect('heavy')

/** Replace every key of the scope with the profile's value (absent = back to default). Other keys are untouched. */
export function apply(p: Profile, scope: SyncScope = 'all'): void {
  syncKeys(scope).forEach((k) => {
    if (p[k] != null) localStorage.setItem(k, p[k])
    else localStorage.removeItem(k)
  })
}

/** The profile reduced to one scope's keys. */
export function pick(p: Profile, scope: SyncScope): Profile {
  const out: Profile = {}
  for (const k of syncKeys(scope)) if (p[k] != null) out[k] = p[k]
  return out
}

export function same(a: Profile, b: Profile): boolean {
  const ka = Object.keys(a).sort()
  const kb = Object.keys(b).sort()
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k])
}

/** Whether the heavy keys sync by themselves (off by default: a backup is explicit). */
export function heavySyncEnabled(): boolean {
  try {
    return localStorage.getItem(K.heavy) === '1'
  } catch {
    return false
  }
}
export function setHeavySync(on: boolean): void {
  try {
    if (on) localStorage.setItem(K.heavy, '1')
    else localStorage.removeItem(K.heavy)
  } catch {
    /* storage unavailable */
  }
}

// ---- database helpers -----------------------------------------------------------
//
// Typed against the slice of supabase-js that is used, so this module does
// not import the client (it is a lazy chunk) and tests can pass a stub.

export interface DbError {
  code?: string
  message: string
  status?: number
}
export interface DbResult<T = unknown> {
  data: T | null
  error: DbError | null
}
export interface SettingsClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<DbResult>
  from(table: string): {
    select(columns: string): { eq(column: string, value: string): { maybeSingle(): PromiseLike<DbResult> } }
    upsert(row: Record<string, unknown>): PromiseLike<{ error: DbError | null }>
  }
}

export interface Pulled {
  data: Profile
  at: number
  /** Which keys `data` can hold: 'light' from the SQL helper, 'all' from the whole-row fallback. */
  scope: 'light' | 'all'
}

/** PostgREST's "no such function" (018 not applied yet): the whole-row path is used instead. */
export const fnMissing = (e: DbError | null | undefined): boolean =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || e.status === 404 || /function .* not (found|exist)|schema cache/i.test(e.message || ''))

const toProfile = (v: unknown): Profile => (v && typeof v === 'object' ? (v as Profile) : {})

/**
 * The user's settings. By default only the light keys leave the database
 * (sql/018 user_settings_light); `scope: 'all'` (a Restore) or a database
 * without the helper reads the whole row. Null when the user has no row yet.
 */
export async function pullSettings(c: SettingsClient, uid: string, scope: 'light' | 'all' = 'light'): Promise<Pulled | null> {
  if (scope === 'light') {
    const r = await c.rpc('user_settings_light', { keys: [...LIGHT_SYNC_KEYS] })
    if (!r.error) {
      const row = Array.isArray(r.data) ? r.data[0] : r.data
      if (!row || typeof row !== 'object') return null
      const o = row as { data?: unknown; updated_at?: string }
      return { data: toProfile(o.data), at: Date.parse(String(o.updated_at || '')) || Date.now(), scope: 'light' }
    }
    if (!fnMissing(r.error)) throw r.error
  }
  const { data, error } = await c.from('user_settings').select('data, updated_at').eq('user_id', uid).maybeSingle()
  if (error) throw error
  if (!data) return null
  const o = data as { data?: unknown; updated_at?: string }
  return { data: toProfile(o.data), at: Date.parse(String(o.updated_at || '')) || Date.now(), scope: 'all' }
}

/**
 * Saves `patch` into the user's row, keeping every other key the row holds
 * (sql/018 user_settings_merge): a light save never drops the heavy backup,
 * a heavy backup never drops a setting another device saved. `drop` names
 * keys to remove (a key the user reset). Without the helper the whole row is
 * written from the local values of every key, as before.
 */
export async function pushSettings(c: SettingsClient, uid: string, patch: Profile, at: Date, drop: readonly string[] = []): Promise<void> {
  const r = await c.rpc('user_settings_merge', { patch, drop_keys: [...drop], at: at.toISOString() })
  if (!r.error) return
  if (!fnMissing(r.error)) throw r.error
  const { error } = await c.from('user_settings').upsert({ user_id: uid, data: collect('all'), updated_at: at.toISOString() })
  if (error) throw error
}

/** A light save: the light keys present locally, dropping those the user has reset. */
export const pushLight = (c: SettingsClient, uid: string, at = new Date()) =>
  pushSettings(c, uid, collect('light'), at, LIGHT_SYNC_KEYS.filter((k) => localStorage.getItem(k) == null))

/** "Back up now": the heavy keys present locally. */
export const pushHeavy = (c: SettingsClient, uid: string, at = new Date()) => pushSettings(c, uid, collect('heavy'), at)

/** "Restore": the heavy keys from the row, applied locally. Returns how many keys came back. */
export async function restoreHeavy(c: SettingsClient, uid: string): Promise<number> {
  const r = await pullSettings(c, uid, 'all')
  if (!r) return 0
  const heavy = pick(r.data, 'heavy')
  apply(heavy, 'heavy')
  return Object.keys(heavy).length
}

// ---- change tracking -----------------------------------------------------------------

/** A heavy key's save waits this long (and only when heavy sync is on). */
export const HEAVY_DEBOUNCE_MS = 5 * 60_000

let timer: ReturnType<typeof setTimeout> | null = null
let due = 0
let pushFn: (() => Promise<void>) | null = null
/** Heavy keys changed since the last save: pushFn is handed them through heavyDue(). */
const dirtyHeavy = new Set<string>()

function schedule(ms: number): void {
  const at = Date.now() + ms
  // A sooner save wins; a later one never pushes an earlier one back.
  if (timer && at >= due) return
  if (timer) clearTimeout(timer)
  due = at
  timer = setTimeout(() => {
    timer = null
    void pushFn?.()
  }, ms)
}

/**
 * Save to the account shortly after any synced setting changes. A light key
 * saves within 1.5 s; a heavy key only when heavy sync is on, five minutes
 * later at the earliest, and is otherwise just noted (heavyDue) for the next
 * explicit backup.
 */
export function startSyncing(push: () => Promise<void>): void {
  pushFn = push
  setStorageWriteHook((key) => {
    if (!SYNC.has(key)) return
    if (HEAVY.has(key)) {
      dirtyHeavy.add(key)
      if (heavySyncEnabled()) schedule(HEAVY_DEBOUNCE_MS)
      return
    }
    schedule(1500)
  })
  // A tab being closed gets one last chance to save.
  window.addEventListener('pagehide', flushSoon)
}

/** Heavy keys changed since the last backup (cleared by markHeavySaved). */
export const heavyDue = (): string[] => [...dirtyHeavy]
export const markHeavySaved = (): void => dirtyHeavy.clear()

function flushSoon(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
    void pushFn?.()
  }
}

export function stopSyncing(): void {
  setStorageWriteHook(null)
  window.removeEventListener('pagehide', flushSoon)
  if (timer) clearTimeout(timer)
  timer = null
  pushFn = null
  dirtyHeavy.clear()
}
