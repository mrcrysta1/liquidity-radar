// Profile details for a signed-in user, stored in `user_profiles` (Supabase)
// or at users/{uid} (Firestore) — see ./backend.ts for who writes where.
//
// Google sign-in asks only for name, email and photo — Google's non-sensitive
// scopes — so there is no "unverified app" screen. Everything else (phone,
// birthday, gender, address, work) the user fills in themselves in the
// account dialog. A Google sign-in refreshes only the fields Google provides
// and never overwrites what the user typed.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { BackendUser } from './backend'

export interface Profile {
  user_id: string
  provider: string
  name: string | null
  given_name: string | null
  family_name: string | null
  email: string | null
  email_verified: boolean | null
  phones: Array<{ value: string; type?: string }>
  photo_url: string | null
  birthday: string | null
  gender: string | null
  addresses: Array<{ formatted?: string; type?: string; city?: string; region?: string; country?: string; postalCode?: string }>
  organizations: Array<{ name?: string; title?: string; department?: string }>
  locale: string | null
  scopes: string[]
  updated_at?: string
}

/** What the user can edit in the account dialog. */
export interface ProfileEdit {
  name: string
  phone: string
  birthday: string
  gender: string
  address: string
  city: string
  country: string
  title: string
  organization: string
}

type Person = {
  names?: Array<{ displayName?: string; givenName?: string; familyName?: string; metadata?: { primary?: boolean } }>
  emailAddresses?: Array<{ value?: string; metadata?: { primary?: boolean; verified?: boolean } }>
  photos?: Array<{ url?: string; default?: boolean; metadata?: { primary?: boolean } }>
  locales?: Array<{ value?: string }>
}

// Readable with the default `profile email` scopes.
const FIELDS = 'names,emailAddresses,photos,locales'
const primary = <T extends { metadata?: { primary?: boolean } }>(a?: T[]) => a?.find((x) => x.metadata?.primary) ?? a?.[0]

/** The Google-provided part of the profile: from the People API when it answers, else the sign-in data. */
async function googleBasics(u: BackendUser, token: string | null): Promise<{ row: Partial<Profile>; raw: Person | null }> {
  const row: Partial<Profile> = {
    provider: 'google',
    name: u.name || null,
    email: u.email || null,
    email_verified: u.emailVerified || null,
    photo_url: u.avatar,
  }
  if (!token) return { row, raw: null }
  try {
    const r = await fetch('https://people.googleapis.com/v1/people/me?personFields=' + FIELDS, {
      headers: { Authorization: 'Bearer ' + token },
    })
    if (!r.ok) return { row, raw: null }
    const p = (await r.json()) as Person
    const n = primary(p.names)
    const e = primary(p.emailAddresses)
    const photo = primary(p.photos)
    return {
      raw: p,
      row: {
        ...row,
        name: n?.displayName ?? row.name,
        given_name: n?.givenName ?? null,
        family_name: n?.familyName ?? null,
        email: e?.value ?? row.email,
        email_verified: e?.metadata?.verified ?? row.email_verified,
        photo_url: photo && !photo.default && photo.url ? photo.url : row.photo_url,
        locale: p.locales?.[0]?.value ?? null,
      },
    }
  } catch {
    return { row, raw: null }
  }
}

function basics(u: BackendUser): Partial<Profile> {
  return {
    provider: u.provider || 'email',
    name: u.name || null,
    email: u.email || null,
    email_verified: u.emailVerified,
    photo_url: u.avatar,
  }
}

/**
 * The account fields a sign-in refreshes, as a patch: only non-empty values,
 * and never the name when the profile already has one (it may be the user's
 * own edit). Shared by both backends.
 */
export async function profilePatch(u: BackendUser, googleToken: string | null, existingName: string | null | undefined): Promise<Record<string, unknown>> {
  const google = u.provider === 'google'
  const { row, raw } = google ? await googleBasics(u, googleToken) : { row: basics(u), raw: null }
  // Empty provider values never blank a field.
  const patch: Record<string, unknown> = Object.fromEntries(Object.entries(row).filter(([, v]) => v != null && v !== ''))
  if (existingName) delete patch.name
  if (raw) patch.raw = raw
  return patch
}

/**
 * Create or refresh the signed-in user's profile (Supabase). Only the account
 * fields are written (a partial upsert updates just the columns it names), so
 * anything the user entered themselves is kept.
 */
export async function captureProfile(
  c: SupabaseClient,
  u: BackendUser,
  googleToken: string | null,
): Promise<{ profile: Profile | null; error: string }> {
  const { data: existing } = await c.from('user_profiles').select('*').eq('user_id', u.id).maybeSingle()
  const patch = await profilePatch(u, googleToken, (existing as Profile | null)?.name)
  const { error } = await c.from('user_profiles').upsert({ user_id: u.id, ...patch, updated_at: new Date().toISOString() })
  const { data } = await c.from('user_profiles').select('*').eq('user_id', u.id).maybeSingle()
  return { profile: (data as Profile) ?? null, error: error ? error.message : '' }
}

export function toEdit(p: Profile | null): ProfileEdit {
  const a = p?.addresses?.[0]
  const o = p?.organizations?.[0]
  return {
    name: p?.name ?? '',
    phone: p?.phones?.[0]?.value ?? '',
    birthday: p?.birthday && /^\d{4}-\d{2}-\d{2}$/.test(p.birthday) ? p.birthday : '',
    gender: p?.gender ?? '',
    address: a?.formatted ?? '',
    city: a?.city ?? '',
    country: a?.country ?? '',
    title: o?.title ?? '',
    organization: o?.name ?? '',
  }
}

/** The row an edit of the dialog's fields becomes (both backends). Empty fields clear. */
export function editRow(uid: string, e: ProfileEdit): Record<string, unknown> {
  const t = (s: string) => s.trim()
  return {
    user_id: uid,
    name: t(e.name) || null,
    phones: t(e.phone) ? [{ value: t(e.phone), type: 'Mobile' }] : [],
    birthday: t(e.birthday) || null,
    gender: t(e.gender) || null,
    addresses:
      t(e.address) || t(e.city) || t(e.country)
        ? [{ formatted: t(e.address) || undefined, city: t(e.city) || undefined, country: t(e.country) || undefined }]
        : [],
    organizations: t(e.title) || t(e.organization) ? [{ title: t(e.title) || undefined, name: t(e.organization) || undefined }] : [],
    updated_at: new Date().toISOString(),
  }
}

/** Save the details the user typed (Supabase). */
export async function saveProfileEdit(c: SupabaseClient, uid: string, e: ProfileEdit): Promise<Profile> {
  const { data, error } = await c.from('user_profiles').upsert(editRow(uid, e)).select('*').single()
  if (error) throw new Error(error.message)
  return data as Profile
}

/** A stored document (either backend) → the Profile shape the dialog shows. */
export function profileFrom(uid: string, d: Record<string, unknown> | null | undefined): Profile | null {
  if (!d) return null
  const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null)
  const arr = <T>(k: string) => (Array.isArray(d[k]) ? (d[k] as T[]) : [])
  return {
    user_id: uid,
    provider: s('provider') || 'email',
    name: s('name'),
    given_name: s('given_name'),
    family_name: s('family_name'),
    email: s('email'),
    email_verified: typeof d.email_verified === 'boolean' ? d.email_verified : null,
    phones: arr('phones'),
    photo_url: s('photo_url'),
    birthday: s('birthday'),
    gender: s('gender'),
    addresses: arr('addresses'),
    organizations: arr('organizations'),
    locale: s('locale'),
    scopes: arr('scopes'),
    updated_at: s('updated_at') ?? undefined,
  }
}
