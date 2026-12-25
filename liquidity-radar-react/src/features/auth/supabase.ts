// The Supabase backend: Supabase Auth (email + password, Google through the
// PKCE flow) and the tables RLS guards (user_settings, user_profiles,
// push_devices, push_web_subscriptions, push_alert_state). This is the
// original code of session.ts, moved behind the AuthBackend interface with
// its behaviour kept — plus one change for the egress outage: a session the
// service refuses to refresh (402 / 5xx) is kept in storage and reported as a
// 'server' sign-out, so session.ts can ride it out instead of signing out.
//
// The client is loaded only when it is needed — a stored session, a sign-in
// link landing, or the account dialog opening — so a signed-out visitor's
// first load is unchanged.
import type { Session, SupabaseClient, User } from '@supabase/supabase-js'
import type { AuthBackend, AuthEvent, BackendUser, PulledSettings, PushOptions, RegisterRow, ServerRuleState } from './backend'
import type { Profile as Settings } from './sync'
import { heavySyncKeys, pick, pullSettings as pullLight, pushSettings as pushMerge } from './sync'
import type { Profile, SettingsClient } from './sync'
import type { ProfileEdit, Profile as UserProfile } from './profile'
import { captureProfile, saveProfileEdit } from './profile'
import type { NativeAuthReturn } from './nativeReturn'
import { NATIVE_AUTH_RETURN } from './nativeReturn'
import { getAuthServiceState, observedFetch } from './serviceState'

function toUser(u: User): BackendUser {
  const m = (u.user_metadata || {}) as Record<string, string>
  return {
    id: u.id,
    email: u.email || '',
    name: m.full_name || m.name || (u.email || '').split('@')[0],
    avatar: m.avatar_url || m.picture || null,
    provider: (u.app_metadata?.provider as string) || 'email',
    emailVerified: !!u.email_confirmed_at,
  }
}

/**
 * localStorage for supabase-js that refuses to forget the session while the
 * service is restricted: a refresh answered 402 is not an expired session.
 * The user's own sign-out always goes through.
 */
export function guardedStorage(allowRemove: () => boolean, base: Storage = localStorage) {
  return {
    getItem: (k: string) => base.getItem(k),
    setItem: (k: string, v: string) => base.setItem(k, v),
    removeItem: (k: string) => {
      if (allowRemove()) base.removeItem(k)
    },
  }
}

export class SupabaseBackend implements AuthBackend {
  readonly kind = 'supabase' as const
  private url: string
  private key: string
  private client: SupabaseClient | null = null
  private clientP: Promise<SupabaseClient> | null = null
  private listeners = new Set<(e: AuthEvent) => void>()
  /** True only inside signOut(): the one sign-out that may clear storage whatever the service says. */
  private userSignOut = false

  constructor(url: string, key: string) {
    this.url = url
    this.key = key
  }

  private emit(e: AuthEvent): void {
    this.listeners.forEach((f) => f(e))
  }

  /** The client for a feature's own rows; loads it on first use. */
  getClient(): Promise<SupabaseClient> {
    if (this.client) return Promise.resolve(this.client)
    if (!this.clientP)
      this.clientP = import('@supabase/supabase-js')
        .then(({ createClient }) => {
          const c = createClient(this.url, this.key, {
            auth: {
              persistSession: true,
              autoRefreshToken: true,
              detectSessionInUrl: true,
              flowType: 'pkce',
              storage: guardedStorage(() => this.userSignOut || getAuthServiceState() !== 'restricted'),
            },
            global: { fetch: observedFetch() },
          })
          c.auth.onAuthStateChange((event, session: Session | null) => {
            if (event === 'PASSWORD_RECOVERY') this.emit({ type: 'recovery' })
            if (session?.user) this.emit({ type: 'signed_in', user: toUser(session.user), googleToken: session.provider_token ?? null })
            else if (event === 'SIGNED_OUT') this.emit({ type: 'signed_out', reason: this.userSignOut ? 'user' : 'server' })
          })
          this.client = c
          return c
        })
        .catch((e) => {
          // A failed chunk load (offline, flaky network) must not stick: the next
          // attempt loads it again instead of reusing the cached rejection.
          this.clientP = null
          throw e
        })
    return this.clientP
  }

  /**
   * The user of the session supabase-js stored on this device, read without
   * the client — what the app can still show when the service refuses the
   * refresh at boot (the session stays in storage: guardedStorage).
   */
  storedUser(): BackendUser | null {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || ''
        if (!k.startsWith('sb-') || !k.endsWith('-auth-token')) continue
        const s = JSON.parse(localStorage.getItem(k) || 'null') as { user?: User } | null
        if (s?.user?.id) return toUser(s.user)
      }
    } catch {
      /* ignore */
    }
    return null
  }

  async start(): Promise<BackendUser | null> {
    const c = await this.getClient()
    const { data } = await c.auth.getSession()
    return data.session?.user ? toUser(data.session.user) : null
  }

  onChange(fn: (e: AuthEvent) => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  async signInWithGoogle(o: { native: boolean }): Promise<{ openUrl?: string } | void> {
    const c = await this.getClient()
    // The Android app: Google refuses to sign in inside an embedded web view,
    // so the round trip runs in the phone's browser and lands on the site's
    // /auth/native page, which Android hands back to the app (App Link or the
    // custom scheme); native.ts then calls completeNativeSignIn with the URL.
    // The PKCE verifier stays in this web view's storage, where the code is
    // exchanged, so the browser never holds a session.
    const { data, error } = await c.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: o.native ? NATIVE_AUTH_RETURN : location.origin,
        skipBrowserRedirect: o.native,
        // Only Google's basic scopes (name, email, photo): nothing sensitive,
        // so Google shows no "unverified app" screen. The rest of the profile
        // is entered by the user in the account dialog.
        queryParams: { prompt: 'select_account' },
      },
    })
    if (error) throw new Error(error.message)
    if (o.native && data?.url) return { openUrl: data.url }
  }

  async completeNativeReturn(r: NativeAuthReturn): Promise<void> {
    if (!('code' in r)) throw new Error('This sign-in link is for the Firebase account system; the app is on Supabase.')
    const c = await this.getClient()
    const { error } = await c.auth.exchangeCodeForSession(r.code)
    if (error) throw new Error(error.message)
  }

  async signInWithEmail(email: string, password: string): Promise<void> {
    const c = await this.getClient()
    const { error } = await c.auth.signInWithPassword({ email, password })
    if (error) throw new Error(error.message)
  }

  async signUp(email: string, password: string, name: string): Promise<{ confirmEmail: boolean }> {
    const c = await this.getClient()
    const { data, error } = await c.auth.signUp({
      email,
      password,
      options: { data: { full_name: name }, emailRedirectTo: location.origin },
    })
    if (error) throw new Error(error.message)
    return { confirmEmail: !data.session }
  }

  async resetPassword(email: string): Promise<void> {
    const c = await this.getClient()
    const { error } = await c.auth.resetPasswordForEmail(email, { redirectTo: location.origin })
    if (error) throw new Error(error.message)
  }

  async setNewPassword(password: string): Promise<void> {
    const c = await this.getClient()
    const { error } = await c.auth.updateUser({ password })
    if (error) throw new Error(error.message)
  }

  async signOut(): Promise<void> {
    const c = await this.getClient()
    this.userSignOut = true
    try {
      await c.auth.signOut()
    } finally {
      this.userSignOut = false
    }
  }

  async accessToken(): Promise<string | null> {
    const c = await this.getClient()
    const { data } = await c.auth.getSession()
    return data.session?.access_token ?? null
  }

  /** The stored session is still there (guardedStorage kept it): reading it refreshes the token when the service is back. */
  async recover(): Promise<boolean> {
    const c = await this.getClient()
    const { data, error } = await c.auth.getSession()
    if (error || !data.session?.user) return false
    this.emit({ type: 'signed_in', user: toUser(data.session.user), googleToken: null })
    return true
  }

  // ---- settings ------------------------------------------------------------------

  // Only the light keys leave the database at boot (sql/018 user_settings_light,
  // whole-row fallback when the helper is missing): the heavy ones (drawings,
  // scripts, trade records) stay local until the user asks for a Restore.
  async pullSettings(uid: string, o: { lightOnly?: boolean } = {}): Promise<PulledSettings | null> {
    const c = (await this.getClient()) as unknown as SettingsClient
    const r = await pullLight(c, uid, o.lightOnly ? 'light' : 'all')
    if (!r) return null
    const out: PulledSettings = { data: r.data as Settings, at: r.at }
    if (r.scope === 'light') out.heavyKeys = [...heavySyncKeys()]
    return out
  }

  async pushSettings(uid: string, data: Settings, o: PushOptions = {}): Promise<void> {
    const c = (await this.getClient()) as unknown as SettingsClient
    let patch: Profile = o.lightOnly ? pick(data as Profile, 'light') : (data as Profile)
    if (o.changed?.length) {
      const only: Profile = {}
      for (const k of o.changed) if (patch[k] != null) only[k] = patch[k]
      patch = only
    }
    // Merge RPC (sql/018) sends just the patch; without it the whole row goes up.
    await pushMerge(c, uid, patch, new Date())
  }

  // ---- profile -------------------------------------------------------------------

  async captureProfile(u: BackendUser, googleToken: string | null): Promise<{ profile: UserProfile | null; error: string }> {
    return captureProfile(await this.getClient(), u, googleToken)
  }

  async saveProfile(uid: string, e: ProfileEdit): Promise<UserProfile> {
    return saveProfileEdit(await this.getClient(), uid, e)
  }

  // ---- push targets ----------------------------------------------------------------
  // register_push_device / register_web_push move the token or endpoint off any
  // account that used this device before (sql/014, sql/016).

  async registerPushDevice(token: string, version: string): Promise<void> {
    const c = await this.getClient()
    const { error } = await c.rpc('register_push_device', { p_token: token, p_platform: 'android', p_app_version: version || null })
    if (error) throw new Error(error.message)
  }

  async deleteDevice(token: string): Promise<void> {
    const c = await this.getClient()
    await c.from('push_devices').delete().eq('fcm_token', token)
  }

  async registerWebPush(row: RegisterRow): Promise<void> {
    const c = await this.getClient()
    const { error } = await c.rpc('register_web_push', row)
    if (error) throw new Error(error.message)
  }

  async unregisterWebPush(endpoint: string): Promise<void> {
    const c = await this.getClient()
    await c.from('push_web_subscriptions').delete().eq('endpoint', endpoint)
  }

  async alertStates(uid: string): Promise<ServerRuleState[]> {
    const c = await this.getClient()
    const { data, error } = await c
      .from('push_alert_state')
      .select('alert_id,last_checked_at,last_fired_at,last_message,fire_count')
      .eq('user_id', uid)
    if (error || !Array.isArray(data)) return []
    return (data as ServerRuleState[]).map((r) => ({ ...r, fire_count: Number(r.fire_count) || 0 }))
  }
}
