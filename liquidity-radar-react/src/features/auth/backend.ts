// What an account backend does for session.ts. Two implementations:
//   ./supabase.ts        Supabase Auth + user_settings / user_profiles /
//                        push_devices / push_web_subscriptions / push_alert_state
//   ./firebase/index.ts  Firebase Auth + Firestore (users/{uid}/…)
// session.ts owns the app-facing state and picks one by configuration
// (./config.ts); nothing else in the app talks to a backend directly.
import type { Profile as Settings } from './sync'
import type { Profile as UserProfile, ProfileEdit } from './profile'
import type { NativeAuthReturn } from './nativeReturn'

export type { AuthBackendKind } from './config'

export interface BackendUser {
  id: string
  email: string
  name: string
  avatar: string | null
  /** 'google' | 'email' (what the account was made with). */
  provider: string
  emailVerified: boolean
}

export type AuthEvent =
  /** A session exists (restored, refreshed or just signed in). googleToken: Google's access token, only right after a Google sign-in. */
  | { type: 'signed_in'; user: BackendUser; googleToken: string | null }
  /**
   * The session is gone. 'user' = they signed out; 'server' = the backend
   * refused the session (a token refresh the service would not answer): the
   * app decides whether that is a real sign-out or an outage to ride out.
   */
  | { type: 'signed_out'; reason: 'user' | 'server' }
  /** A password-reset link landed: show the new-password form. */
  | { type: 'recovery' }

/** The arguments of register_web_push (sql/016_web_push.sql); the Firebase backend stores the same fields. */
export interface RegisterRow {
  p_endpoint: string
  p_p256dh: string
  p_auth: string
  p_ua: string
}

/** What the server remembers per rule (push_alert_state / users/{uid}/alertState). */
export interface ServerRuleState {
  alert_id: string
  last_checked_at: string | null
  last_fired_at: string | null
  last_message: string | null
  fire_count: number
}

export interface PulledSettings {
  data: Settings
  /** When the account's settings were last saved (ms). */
  at: number
  /**
   * Heavy keys (drawings, scripts, trade records) the account holds that were
   * NOT fetched because lightOnly was asked for — the local copies are kept.
   */
  heavyKeys?: string[]
}

export interface PushOptions {
  /** Only these keys changed since the last push: send just them (a backend may still send everything). */
  changed?: string[]
  /** Leave the heavy keys out (the migration pushes them after the user confirms). */
  lightOnly?: boolean
}

export interface AuthBackend {
  readonly kind: 'supabase' | 'firebase'
  /** Restore any stored session. Resolves with the user, or null when signed out. Events follow through onChange. */
  start(): Promise<BackendUser | null>
  onChange(fn: (e: AuthEvent) => void): () => void

  /**
   * Google sign-in. On the website it completes in place (popup or redirect).
   * In the Android app it returns the URL to open in the system browser; the
   * round trip comes back through completeNativeReturn.
   */
  signInWithGoogle(o: { native: boolean }): Promise<{ openUrl?: string } | void>
  completeNativeReturn(r: NativeAuthReturn): Promise<void>
  signInWithEmail(email: string, password: string): Promise<void>
  /** confirmEmail: the account is not usable until a link in their inbox is opened. */
  signUp(email: string, password: string, name: string): Promise<{ confirmEmail: boolean }>
  resetPassword(email: string): Promise<void>
  setNewPassword(password: string): Promise<void>
  signOut(): Promise<void>
  /** The bearer token the site's own functions accept (api/push-test.mjs), or null. */
  accessToken(): Promise<string | null>
  /** Try to bring back a session the service refused earlier; true when signed in again. */
  recover(): Promise<boolean>
  /** The user of a session stored on this device, readable without the service (shown during an outage at boot). */
  storedUser?(): BackendUser | null
  /** Firebase only: the website runs Google sign-in for the Android app (see firebase/index.ts). */
  nativeHandoff?(): Promise<void>

  pullSettings(uid: string, o?: { lightOnly?: boolean }): Promise<PulledSettings | null>
  pushSettings(uid: string, data: Settings, o?: PushOptions): Promise<void>

  captureProfile(u: BackendUser, googleToken: string | null): Promise<{ profile: UserProfile | null; error: string }>
  saveProfile(uid: string, e: ProfileEdit): Promise<UserProfile>

  registerPushDevice(token: string, version: string): Promise<void>
  deleteDevice(token: string): Promise<void>
  registerWebPush(row: RegisterRow): Promise<void>
  unregisterWebPush(endpoint: string): Promise<void>
  alertStates(uid: string): Promise<ServerRuleState[]>
}

export const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
