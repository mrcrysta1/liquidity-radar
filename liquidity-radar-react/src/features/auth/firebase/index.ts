// The Firebase backend: Firebase Auth (email + password, Google) and
// Firestore for the user's settings, profile and push targets (layout in
// ./settings.ts; rules in /firestore.rules). Everything Firebase is a dynamic
// import, so this chunk (and the vendor-firebase one) load only when an
// account is in use. Session persistence is Firebase's default (IndexedDB,
// local storage as the fallback) in the browser and in the Android WebView.
//
// Google sign-in:
//   website      signInWithPopup; a blocked popup falls back to signInWithRedirect
//   Android app  Google refuses embedded web views, and a popup cannot return
//                to the app — so the app opens the SITE in the phone's browser
//                (?nativeAuth=1). The site runs the Google round trip, signs
//                its own browser session out again and lands on
//                /auth/native/?id_token=…&access_token=…, which Android hands
//                to the app; the app turns the tokens into its session with
//                signInWithCredential. No native plugin, no SHA-1 to register.
import type { FirebaseApp } from 'firebase/app'
import type { Auth, User, UserCredential } from 'firebase/auth'
import type { Firestore } from 'firebase/firestore/lite'
import type { AuthBackend, AuthEvent, BackendUser, PulledSettings, PushOptions, RegisterRow, ServerRuleState } from '../backend'
import type { FirebaseWebConfig } from '../config'
import { FIREBASE_SESSION_KEY, withSiteAuthDomain } from '../config'
import { isNativeApp } from '../../../nativeDetect'
import type { NativeAuthReturn } from '../nativeReturn'
import { NATIVE_AUTH_HANDOFF, nativeReturnError, nativeReturnUrl } from '../nativeReturn'
import type { Profile as Settings } from '../sync'
import type { ProfileEdit, Profile as UserProfile } from '../profile'
import { editRow, profileFrom, profilePatch } from '../profile'
import { noteFirebaseError, setAuthServiceState } from '../serviceState'
import { chunk, endpointHash, isHeavy, lightFrom, safeId, split, userFrom } from './settings'

type AuthMod = typeof import('firebase/auth')
type FsMod = typeof import('firebase/firestore/lite')

interface Loaded {
  app: FirebaseApp
  auth: Auth
  A: AuthMod
}

/** The browser is running Google sign-in for the Android app (sessionStorage flag, set by session.ts). */
export const NATIVE_HANDOFF_FLAG = 'lr-native-auth'
/** How long start() waits for getRedirectResult before carrying on without it. */
const REDIRECT_WAIT_MS = 8000

const codeOf = (e: unknown): string => (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string' ? (e as { code: string }).code : '')

/** Firebase's "auth/wrong-password" style codes → a sentence for the dialog. */
export function describe(e: unknown): string {
  const code = codeOf(e)
  const table: Record<string, string> = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'No account with that email.',
    'auth/invalid-email': 'That email address does not look right.',
    'auth/email-already-in-use': 'An account with that email already exists — sign in instead.',
    'auth/weak-password': 'Choose a longer password (at least 6 characters).',
    'auth/too-many-requests': 'Too many attempts — try again in a few minutes.',
    'auth/network-request-failed': 'No connection to the account service.',
    'auth/popup-closed-by-user': 'The Google window was closed before sign-in finished.',
    'auth/cancelled-popup-request': 'The Google window was closed before sign-in finished.',
    'auth/unauthorized-domain': 'This site is not on the Firebase authorized domains list yet.',
    'auth/operation-not-allowed': 'This sign-in method is not switched on in Firebase yet.',
    'auth/quota-exceeded': 'The account service has hit its quota — try again later.',
    'auth/expired-action-code': 'This link has expired — ask for a new one.',
    'auth/invalid-action-code': 'This link is not valid any more — ask for a new one.',
    'permission-denied': 'Firestore refused: the security rules are not deployed yet (see docs/AUTH-SETUP.md).',
    'resource-exhausted': 'The account database has hit its daily quota — your settings stay on this device.',
    unavailable: 'The account database is not answering right now.',
  }
  const key = code.replace(/^firestore\//, '')
  if (table[key]) return table[key]
  if (e instanceof Error) return e.message.replace(/^Firebase: /, '').replace(/ \(auth\/[\w-]+\)\.?$/, '')
  return String(e)
}

/** A popup that could not be used (blocked, unsupported) — the redirect flow is the way then. Closing it is not. */
export const popupFailed = (code: string): boolean =>
  /^auth\/(popup-blocked|operation-not-supported-in-this-environment|web-storage-unsupported)$/.test(code)

export class FirebaseBackend implements AuthBackend {
  readonly kind = 'firebase' as const
  private cfg: FirebaseWebConfig
  private loaded: Promise<Loaded> | null = null
  private fsP: Promise<{ db: Firestore; F: FsMod }> | null = null
  private listeners = new Set<(e: AuthEvent) => void>()
  private userSignOut = false
  /** While a sign-in call of ours is running, the auth listener stays quiet; the call emits with Google's token. */
  private signingIn = false
  private oobCode = ''

  constructor(cfg: FirebaseWebConfig) {
    this.cfg = cfg
  }

  private emit(e: AuthEvent): void {
    this.listeners.forEach((f) => f(e))
  }

  private load(): Promise<Loaded> {
    if (!this.loaded)
      this.loaded = Promise.all([import('firebase/app'), import('firebase/auth')])
        .then(([appMod, A]) => {
          // On the site, Firebase's sign-in helper is served first-party (see withSiteAuthDomain).
          const app = appMod.getApps()[0] ?? appMod.initializeApp(withSiteAuthDomain(this.cfg, isNativeApp ? '' : location.host))
          const auth = A.initializeAuth(app, {
            persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence],
            popupRedirectResolver: A.browserPopupRedirectResolver,
          })
          return { app, auth, A }
        })
        .catch((e) => {
          this.loaded = null
          throw e
        })
    return this.loaded
  }

  private firestore(): Promise<{ db: Firestore; F: FsMod }> {
    if (!this.fsP)
      this.fsP = Promise.all([this.load(), import('firebase/firestore/lite')])
        .then(([{ app }, F]) => ({ db: F.getFirestore(app), F }))
        .catch((e) => {
          this.fsP = null
          throw e
        })
    return this.fsP
  }

  /** Run a Firebase call: quota / availability codes mark the service restricted, every error reads as a sentence. */
  private async guard<T>(p: Promise<T>): Promise<T> {
    try {
      const v = await p
      setAuthServiceState('ok')
      return v
    } catch (e) {
      noteFirebaseError(codeOf(e))
      throw new Error(describe(e), { cause: e })
    }
  }

  private googleToken(cred: UserCredential | null, A: AuthMod): { idToken: string | null; accessToken: string | null } {
    const c = cred ? A.GoogleAuthProvider.credentialFromResult(cred) : null
    return { idToken: c?.idToken ?? null, accessToken: c?.accessToken ?? null }
  }

  async start(): Promise<BackendUser | null> {
    this.signingIn = true
    const { auth, A } = await this.load()
    let token: string | null = null
    let redirect: UserCredential | null = null
    try {
      // The redirect check talks to the auth domain through an iframe; a blocked
      // or slow one must not hold the whole app's sign-in state hostage.
      redirect = await Promise.race([
        A.getRedirectResult(auth),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), REDIRECT_WAIT_MS)),
      ])
      if (redirect) token = this.googleToken(redirect, A).accessToken
    } catch (e) {
      noteFirebaseError(codeOf(e))
      // The browser was running sign-in for the Android app and it failed: send the failure back.
      if (this.handoffPending()) {
        sessionStorage.removeItem(NATIVE_HANDOFF_FLAG)
        location.replace(nativeReturnError(describe(e)))
        return null
      }
      console.warn('[auth] redirect sign-in did not finish:', describe(e))
    }
    if (!redirect && this.handoffPending()) {
      // Back from Google with nothing to hand over (cancelled, or the helper
      // could not report): tell the app instead of leaving the website open.
      sessionStorage.removeItem(NATIVE_HANDOFF_FLAG)
      location.replace(nativeReturnError('Google sign-in did not finish — try again from the app'))
      return null
    }
    const user = await new Promise<User | null>((resolve) => {
      const off = A.onAuthStateChanged(auth, (u) => {
        off()
        resolve(u)
      })
    })
    if (redirect && this.handoffPending()) {
      await this.finishHandoff(redirect)
      return null
    }
    this.signingIn = false
    A.onAuthStateChanged(auth, (u) => {
      if (this.signingIn) return
      if (u) this.emit({ type: 'signed_in', user: userFrom(u), googleToken: null })
      else this.emit({ type: 'signed_out', reason: this.userSignOut ? 'user' : 'server' })
    })
    // A password-reset link (action URL = the site, see docs/AUTH-SETUP.md).
    const q = new URLSearchParams(location.search)
    if (q.get('mode') === 'resetPassword' && q.get('oobCode')) {
      this.oobCode = q.get('oobCode')!
      this.emit({ type: 'recovery' })
    }
    if (!user) return null
    this.remember(true)
    const bu = userFrom(user)
    this.emit({ type: 'signed_in', user: bu, googleToken: token })
    return bu
  }

  private remember(on: boolean): void {
    try {
      if (on) localStorage.setItem(FIREBASE_SESSION_KEY, '1')
      else localStorage.removeItem(FIREBASE_SESSION_KEY)
    } catch {
      /* private mode */
    }
  }

  onChange(fn: (e: AuthEvent) => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  private provider(A: AuthMod) {
    const p = new A.GoogleAuthProvider()
    // Only the basic scopes (name, email, photo) — no "unverified app" screen.
    p.setCustomParameters({ prompt: 'select_account' })
    return p
  }

  async signInWithGoogle(o: { native: boolean }): Promise<{ openUrl?: string } | void> {
    if (o.native) return { openUrl: NATIVE_AUTH_HANDOFF }
    const { auth, A } = await this.load()
    this.signingIn = true
    try {
      let cred: UserCredential
      try {
        cred = await A.signInWithPopup(auth, this.provider(A))
      } catch (e) {
        if (!popupFailed(codeOf(e))) throw e
        // No popups here (strict browser, installed PWA): the whole page goes to Google and comes back to start().
        await A.signInWithRedirect(auth, this.provider(A))
        return
      }
      this.remember(true)
      this.emit({ type: 'signed_in', user: userFrom(cred.user), googleToken: this.googleToken(cred, A).accessToken })
    } catch (e) {
      noteFirebaseError(codeOf(e))
      throw new Error(describe(e), { cause: e })
    } finally {
      this.signingIn = false
    }
  }

  // ---- the Android hand-off, run by the website in the phone's browser ----------

  /** The browser left for Google on the app's behalf and is now back: start() must finish the hand-off, not begin another. */
  handoffPending(): boolean {
    try {
      return sessionStorage.getItem(NATIVE_HANDOFF_FLAG) === '1'
    } catch {
      return false
    }
  }

  /** The site was opened with ?nativeAuth=1: run Google sign-in and hand the tokens to the app. Never resolves normally (the page navigates). */
  async nativeHandoff(): Promise<void> {
    const { auth, A } = await this.load()
    try {
      sessionStorage.setItem(NATIVE_HANDOFF_FLAG, '1')
    } catch {
      /* ignore */
    }
    // A fresh tab opened by the app has no user gesture, so a popup would be
    // blocked: the redirect flow is the one that works here. start() picks the
    // result up when Google sends the browser back.
    try {
      await A.signInWithRedirect(auth, this.provider(A))
    } catch (e) {
      sessionStorage.removeItem(NATIVE_HANDOFF_FLAG)
      location.replace(nativeReturnError(describe(e)))
    }
  }

  private async finishHandoff(cred: UserCredential): Promise<void> {
    const { auth, A } = await this.load()
    const { idToken, accessToken } = this.googleToken(cred, A)
    sessionStorage.removeItem(NATIVE_HANDOFF_FLAG)
    // The browser must not stay signed in: the session belongs in the app.
    await A.signOut(auth).catch(() => {})
    this.remember(false)
    location.replace(idToken ? nativeReturnUrl(idToken, accessToken) : nativeReturnError('Google did not return an ID token'))
  }

  async completeNativeReturn(r: NativeAuthReturn): Promise<void> {
    if (!('idToken' in r)) throw new Error('This sign-in link is for the Supabase account system; the app is on Firebase.')
    const { auth, A } = await this.load()
    this.signingIn = true
    try {
      const cred = await A.signInWithCredential(auth, A.GoogleAuthProvider.credential(r.idToken, r.accessToken))
      this.remember(true)
      this.emit({ type: 'signed_in', user: userFrom(cred.user), googleToken: r.accessToken })
    } catch (e) {
      noteFirebaseError(codeOf(e))
      throw new Error(describe(e), { cause: e })
    } finally {
      this.signingIn = false
    }
  }

  // ---- email + password -------------------------------------------------------------

  async signInWithEmail(email: string, password: string): Promise<void> {
    const { auth, A } = await this.load()
    this.signingIn = true
    try {
      const cred = await this.guard(A.signInWithEmailAndPassword(auth, email, password))
      this.remember(true)
      this.emit({ type: 'signed_in', user: userFrom(cred.user), googleToken: null })
    } finally {
      this.signingIn = false
    }
  }

  async signUp(email: string, password: string, name: string): Promise<{ confirmEmail: boolean }> {
    const { auth, A } = await this.load()
    this.signingIn = true
    try {
      const cred = await this.guard(A.createUserWithEmailAndPassword(auth, email, password))
      if (name) await A.updateProfile(cred.user, { displayName: name }).catch(() => {})
      // Firebase signs new users straight in; the verification mail is a courtesy.
      void A.sendEmailVerification(cred.user, { url: location.origin }).catch(() => {})
      this.remember(true)
      this.emit({ type: 'signed_in', user: { ...userFrom(cred.user), name: name || userFrom(cred.user).name }, googleToken: null })
      return { confirmEmail: false }
    } finally {
      this.signingIn = false
    }
  }

  async resetPassword(email: string): Promise<void> {
    const { auth, A } = await this.load()
    await this.guard(A.sendPasswordResetEmail(auth, email, { url: location.origin }))
  }

  async setNewPassword(password: string): Promise<void> {
    const { auth, A } = await this.load()
    if (this.oobCode) {
      await this.guard(A.confirmPasswordReset(auth, this.oobCode, password))
      this.oobCode = ''
      // The code is spent: drop it from the address so a reload does not replay it.
      history.replaceState(history.state, '', location.pathname)
      return
    }
    if (!auth.currentUser) throw new Error('Open the reset link from your email first.')
    await this.guard(A.updatePassword(auth.currentUser, password))
  }

  async signOut(): Promise<void> {
    const { auth, A } = await this.load()
    this.userSignOut = true
    try {
      await A.signOut(auth)
      this.remember(false)
    } finally {
      this.userSignOut = false
    }
  }

  async accessToken(): Promise<string | null> {
    const { auth } = await this.load()
    return auth.currentUser ? auth.currentUser.getIdToken().catch(() => null) : null
  }

  async recover(): Promise<boolean> {
    const { auth } = await this.load()
    if (!auth.currentUser) return false
    try {
      await auth.currentUser.getIdToken(true)
      setAuthServiceState('ok')
      this.emit({ type: 'signed_in', user: userFrom(auth.currentUser), googleToken: null })
      return true
    } catch (e) {
      noteFirebaseError(codeOf(e))
      return false
    }
  }

  // ---- settings ------------------------------------------------------------------

  async pullSettings(uid: string, o: { lightOnly?: boolean } = {}): Promise<PulledSettings | null> {
    const { db, F } = await this.firestore()
    const snap = await this.guard(F.getDoc(F.doc(db, 'users', uid, 'settings', 'light')))
    const light = lightFrom(snap.exists() ? snap.data() : undefined)
    if (!light) return null
    const data: Settings = { ...light.data }
    if (o.lightOnly || !light.heavy.length) return { data, at: light.at, heavyKeys: o.lightOnly ? light.heavy : undefined }
    const want = new Set(light.heavy)
    const docs = await this.guard(F.getDocs(F.collection(db, 'users', uid, 'settings', 'heavy', 'keys')))
    for (const d of docs.docs) {
      const f = d.data() as { key?: string; v?: string; parts?: number }
      const key = typeof f.key === 'string' ? f.key : decodeURIComponent(d.id)
      if (!want.has(key)) continue
      if (typeof f.v === 'string') data[key] = f.v
      else if (typeof f.parts === 'number' && f.parts > 0) {
        const parts = await this.guard(F.getDocs(F.collection(d.ref, 'parts')))
        const arr: string[] = []
        parts.docs.forEach((p) => (arr[Number(p.id)] = String((p.data() as { v?: string }).v ?? '')))
        data[key] = arr.join('')
      }
    }
    return { data, at: light.at }
  }

  async pushSettings(uid: string, data: Settings, o: PushOptions = {}): Promise<void> {
    const { db, F } = await this.firestore()
    const { light, heavy } = split(data)
    const now = Date.now()
    const stamp = { updated_at: new Date(now).toISOString(), updated_ms: now }
    const lightRef = F.doc(db, 'users', uid, 'settings', 'light')
    const heavyList = o.lightOnly ? [] : Object.keys(heavy)
    if (!o.changed) {
      // Everything: the light document is replaced, so keys removed locally disappear too.
      await this.guard(F.setDoc(lightRef, { v: 1, data: light, heavy: heavyList, ...stamp }))
      if (!o.lightOnly) for (const [k, v] of Object.entries(heavy)) await this.writeHeavy(uid, k, v, now)
      return
    }
    const patch: Record<string, unknown> = {}
    const heavyWrites: Array<() => Promise<void>> = []
    for (const k of o.changed) {
      if (k in light) patch[k] = light[k]
      else if (k in heavy) {
        if (!o.lightOnly) heavyWrites.push(() => this.writeHeavy(uid, k, heavy[k], now))
      } else {
        // Gone locally: drop the light field; a heavy document is deleted too.
        patch[k] = F.deleteField()
        if (isHeavy(k, '') ) heavyWrites.push(() => this.guard(F.deleteDoc(F.doc(db, 'users', uid, 'settings', 'heavy', 'keys', safeId(k)))).then(() => {}))
      }
    }
    await this.guard(F.setDoc(lightRef, { v: 1, data: patch, heavy: heavyList, ...stamp }, { merge: true }))
    for (const w of heavyWrites) await w()
  }

  /** One heavy key: one document, or an index document plus chunk documents when it is too big for one. */
  private async writeHeavy(uid: string, key: string, value: string, now: number): Promise<void> {
    const { db, F } = await this.firestore()
    const ref = F.doc(db, 'users', uid, 'settings', 'heavy', 'keys', safeId(key))
    const parts = chunk(value)
    if (parts.length === 1) {
      await this.guard(F.setDoc(ref, { key, v: value, updated_ms: now }))
      return
    }
    for (let i = 0; i < parts.length; i++) await this.guard(F.setDoc(F.doc(ref, 'parts', String(i)), { v: parts[i] }))
    await this.guard(F.setDoc(ref, { key, parts: parts.length, updated_ms: now }))
  }

  // ---- profile -------------------------------------------------------------------

  async captureProfile(u: BackendUser, googleToken: string | null): Promise<{ profile: UserProfile | null; error: string }> {
    try {
      const { db, F } = await this.firestore()
      const ref = F.doc(db, 'users', u.id)
      const snap = await this.guard(F.getDoc(ref))
      const existing = snap.exists() ? (snap.data() as Record<string, unknown>) : null
      const patch = await profilePatch(u, googleToken, typeof existing?.name === 'string' ? (existing.name as string) : null)
      await this.guard(F.setDoc(ref, { ...patch, updated_at: new Date().toISOString() }, { merge: true }))
      return { profile: profileFrom(u.id, { ...(existing ?? {}), ...patch }), error: '' }
    } catch (e) {
      return { profile: null, error: e instanceof Error ? e.message : String(e) }
    }
  }

  async saveProfile(uid: string, e: ProfileEdit): Promise<UserProfile> {
    const { db, F } = await this.firestore()
    const ref = F.doc(db, 'users', uid)
    const { user_id: _uid, ...row } = editRow(uid, e)
    await this.guard(F.setDoc(ref, row, { merge: true }))
    const snap = await this.guard(F.getDoc(ref))
    return profileFrom(uid, snap.exists() ? (snap.data() as Record<string, unknown>) : row)!
  }

  // ---- push targets ----------------------------------------------------------------
  // Unlike the SQL functions, a client cannot move a token off another user's
  // account (the rules keep each user to their own documents); the evaluator
  // keeps the newest registration of a token and ignores older ones
  // (radar-worker/src/push/firestore.ts).

  async registerPushDevice(token: string, version: string): Promise<void> {
    const { db, F } = await this.firestore()
    const uid = await this.requireUid()
    await this.guard(
      F.setDoc(F.doc(db, 'users', uid, 'devices', safeId(token)), {
        token,
        user_id: uid,
        platform: 'android',
        app_version: version || null,
        enabled: true,
        last_seen: Date.now(),
        updated_at: new Date().toISOString(),
      }),
    )
  }

  async deleteDevice(token: string): Promise<void> {
    const { db, F } = await this.firestore()
    const uid = await this.requireUid()
    await this.guard(F.deleteDoc(F.doc(db, 'users', uid, 'devices', safeId(token))))
  }

  async registerWebPush(row: RegisterRow): Promise<void> {
    const { db, F } = await this.firestore()
    const uid = await this.requireUid()
    await this.guard(
      F.setDoc(F.doc(db, 'users', uid, 'webpush', await endpointHash(row.p_endpoint)), {
        endpoint: row.p_endpoint,
        p256dh: row.p_p256dh,
        auth: row.p_auth,
        ua: row.p_ua.slice(0, 200),
        user_id: uid,
        enabled: true,
        last_seen: Date.now(),
        updated_at: new Date().toISOString(),
      }),
    )
  }

  async unregisterWebPush(endpoint: string): Promise<void> {
    const { db, F } = await this.firestore()
    const uid = await this.requireUid()
    await this.guard(F.deleteDoc(F.doc(db, 'users', uid, 'webpush', await endpointHash(endpoint))))
  }

  async alertStates(uid: string): Promise<ServerRuleState[]> {
    const { db, F } = await this.firestore()
    const docs = await this.guard(F.getDocs(F.collection(db, 'users', uid, 'alertState')))
    return docs.docs.map((d) => {
      const f = d.data() as Partial<ServerRuleState> & { alert_id?: string }
      const s = (k: keyof ServerRuleState) => (typeof f[k] === 'string' ? (f[k] as string) : null)
      return {
        alert_id: typeof f.alert_id === 'string' ? f.alert_id : decodeURIComponent(d.id),
        last_checked_at: s('last_checked_at'),
        last_fired_at: s('last_fired_at'),
        last_message: s('last_message'),
        fire_count: Number(f.fire_count) || 0,
      }
    })
  }

  private async requireUid(): Promise<string> {
    const { auth } = await this.load()
    const uid = auth.currentUser?.uid
    if (!uid) throw new Error('Sign in first')
    return uid
  }
}
