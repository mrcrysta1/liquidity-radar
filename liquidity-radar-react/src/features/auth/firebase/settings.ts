// The pure half of the Firebase backend: how a user's settings are laid out
// in Firestore, and small codecs. No Firebase import here, so it is unit
// tested without the SDK.
//
//   users/{uid}                                  profile (features/auth/profile.ts shape)
//   users/{uid}/settings/light                   { data: {key: value}, heavy: [keys], updated_at, updated_ms }
//   users/{uid}/settings/heavy/keys/{key}        { key, v, updated_ms }            one heavy key
//                                                { key, parts: n, updated_ms }     …or, when it is too big
//   users/{uid}/settings/heavy/keys/{key}/parts/{i}  { v }                         its chunks
//   users/{uid}/devices/{token}                  FCM token of a phone
//   users/{uid}/webpush/{sha256(endpoint)}       a browser's Web Push subscription
//   users/{uid}/alertState/{ruleId}              the evaluator's per-rule memory (radar-worker)
//
// Light keys are a few hundred bytes each and travel on every sign-in; heavy
// keys (drawings, Pine scripts, the self-learning records) can reach a
// megabyte and are fetched only when this device has never seen the account.
import type { BackendUser } from '../backend'
import type { Profile as Settings } from '../sync'

/** Keys that are large or rewritten often: one document each. */
export const HEAVY_KEYS: ReadonlySet<string> = new Set([
  'lr-drawings-v1',
  'lr-pineScripts',
  'lr-sl-models-v1',
  'lr-sl-trades-v1',
  'lr-sl-log-v1',
  'lr-paperTrades',
  'lr-drawTemplates',
  'lr-drawTemplates-v2',
])
/** Any value longer than this goes heavy too, whatever its key. */
export const HEAVY_MIN_CHARS = 40_000
/**
 * Firestore documents hold 1 MiB. A JS string of this many UTF-16 units is at
 * most ~900 KB as UTF-8 (3 bytes per unit worst case), with room for the
 * field names.
 */
export const CHUNK_CHARS = 300_000

export const isHeavy = (key: string, value: string): boolean => HEAVY_KEYS.has(key) || value.length > HEAVY_MIN_CHARS

export function split(data: Settings): { light: Settings; heavy: Settings } {
  const light: Settings = {}
  const heavy: Settings = {}
  for (const [k, v] of Object.entries(data)) (isHeavy(k, v) ? heavy : light)[k] = v
  return { light, heavy }
}

export function chunk(value: string, size = CHUNK_CHARS): string[] {
  if (value.length <= size) return [value]
  const out: string[] = []
  for (let i = 0; i < value.length; i += size) out.push(value.slice(i, i + size))
  return out
}

/** Keys whose value differs between two snapshots (added, changed or removed). */
export function diffKeys(prev: Settings | null, next: Settings): string[] {
  if (!prev) return Object.keys(next)
  const out = new Set<string>()
  for (const k of Object.keys(next)) if (prev[k] !== next[k]) out.add(k)
  for (const k of Object.keys(prev)) if (!(k in next)) out.add(k)
  return [...out]
}

/** Rough size in KB (UTF-16 units ≈ bytes for the ASCII JSON these are). */
export const kbOf = (data: Settings): number => Math.round(Object.values(data).reduce((n, v) => n + v.length, 0) / 1024)

/** A document id that is safe for Firestore: no '/', never '.' or '..', under 1500 bytes. */
export function safeId(s: string): string {
  const enc = encodeURIComponent(s).replace(/\./g, '%2E')
  return enc.slice(0, 1400) || '_'
}

/** The SHA-256 of a push endpoint as hex — its document id. */
export async function endpointHash(endpoint: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    const d = await subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  // No WebCrypto (very old WebView): a stable string hash is still a usable id.
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < endpoint.length; i++) {
    h1 = Math.imul(h1 ^ endpoint.charCodeAt(i), 16777619) >>> 0
    h2 = Math.imul(h2 + endpoint.charCodeAt(i), 2246822519) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + endpoint.length.toString(16)
}

/** What firebase/auth knows about a user → the app's shape. */
export function userFrom(u: {
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  emailVerified: boolean
  providerData: ReadonlyArray<{ providerId: string }>
}): BackendUser {
  const google = u.providerData.some((p) => p.providerId === 'google.com')
  return {
    id: u.uid,
    email: u.email || '',
    name: u.displayName || (u.email || '').split('@')[0],
    avatar: u.photoURL || null,
    provider: google ? 'google' : 'email',
    emailVerified: !!u.emailVerified,
  }
}

/** The light document's fields → the pulled settings; null when the document is empty. */
export function lightFrom(d: Record<string, unknown> | undefined): { data: Settings; heavy: string[]; at: number } | null {
  if (!d) return null
  const raw = d.data && typeof d.data === 'object' ? (d.data as Record<string, unknown>) : {}
  const data: Settings = {}
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') data[k] = v
  const heavy = Array.isArray(d.heavy) ? d.heavy.filter((k): k is string => typeof k === 'string') : []
  const at = typeof d.updated_ms === 'number' ? d.updated_ms : typeof d.updated_at === 'string' ? Date.parse(d.updated_at) : 0
  return { data, heavy, at: Number.isFinite(at) ? at : 0 }
}
