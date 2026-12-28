# Sign-in setup (Firebase, with Supabase as the fallback)

Accounts (email + password, Google) and the settings that follow a user
between devices run on one of two free backends. The app picks the one the
deployment is configured for (`liquidity-radar-react/src/features/auth/config.ts`):

| Backend | Auth | Data | Why |
|---|---|---|---|
| **Firebase** (preferred) | Firebase Auth (Spark plan: free, no egress cap) | Firestore, Native mode (50k reads / 20k writes / 1 GB free per day) | Not tied to the Supabase project's 5 GB/month egress, which ran out in December 2026 (HTTP 402 `exceed_egress_quota` on `/auth/v1` and `/rest/v1`: Google sign-in dead, sessions dropped after an hour). |
| Supabase (fallback) | Supabase Auth | `user_settings`, `user_profiles`, `push_*` tables (`radar-worker/sql/003`, `014`, `016`, `017`) | The original. Still used when no Firebase config is set, or when `AUTH_BACKEND=supabase`. |

Until one of them is configured the site works exactly as before, signed out.
The switch is a Vercel environment variable: the website follows it on the next
load (no rebuild), and the Android app follows it without a new APK (both read
`/api/public-config`, cached for an hour; `src/features/auth/config.ts`).

**Old Supabase users get new accounts.** Firebase issues new user ids, so a
user who signs in with the same Google account or email on Firebase starts
with the settings of the device they sign in from (see "Migration" below).
Nothing is copied from Supabase automatically.

---

## A. Firebase (the owner's exact steps)

All in the Firebase console, project **liquidity-radar-push** (the project that
already sends the Android push notifications; account `hitechcoder.6at@gmail.com`).

### A1. Authentication

1. **Build → Authentication → Get started** (if not yet enabled).
2. **Sign-in method** tab:
   - **Email/Password** → Enable → Save.
   - **Google** → Enable → *Project support email*: pick yours → Save.
     (Firebase creates or reuses a Google OAuth client for the project; no
     client id to copy anywhere.)
3. **Settings** tab → **Authorized domains** → Add domain:
   - `liquidity-radar-seven.vercel.app`
   - `localhost` is already there (dev).
4. Optional but recommended — **Templates** → *Password reset* → **Customize
   action URL** → `https://liquidity-radar-seven.vercel.app/`. The reset link
   then opens the site's own "new password" form; without it Firebase's hosted
   page handles the reset (also fine).

### A2. Firestore

1. **Build → Firestore Database → Create database** → **Native mode** (not
   Datastore) → region: pick one close to you (e.g. `eur3` / `europe-west`) →
   start in **production mode** → Create.
2. **Rules** tab → replace everything with the contents of
   [`/firestore.rules`](../firestore.rules) → **Publish**.
   (Or from a machine with the Firebase CLI: `firebase deploy --only
   firestore:rules` — `/firebase.json` points at the file.)
3. No indexes to create: the server reads use unfiltered collection-group
   queries, which need none.

Layout the app writes (`src/features/auth/firebase/settings.ts`):

```
users/{uid}                               profile
users/{uid}/settings/light                the small settings (theme, layout, alerts, favourites …)
users/{uid}/settings/heavy/keys/{key}     drawings, Pine scripts, trade records — one document each
                                          (…/parts/{i} when a value is over ~900 KB)
users/{uid}/devices/{token}               the phone's FCM token
users/{uid}/webpush/{sha256(endpoint)}    a browser's Web Push subscription
users/{uid}/alertState/{ruleId}           the push evaluator's memory per rule
meta/{key}                                evaluator heartbeat etc. (service account only)
```

### A3. The web app config → Vercel

1. **Project settings (gear) → General → Your apps**. If there is no **Web
   app** (`</>` icon) yet: **Add app → Web**, nickname "Liquidity Radar web",
   *no* Firebase Hosting → Register.
2. Under the web app, **SDK setup and configuration → Config** shows:

   ```js
   const firebaseConfig = { apiKey: "AIza…", authDomain: "liquidity-radar-push.firebaseapp.com",
     projectId: "liquidity-radar-push", storageBucket: "…", messagingSenderId: "…", appId: "1:…:web:…" };
   ```

3. Vercel → project → **Settings → Environment Variables** (Production + Preview):

   | Variable | Value |
   |---|---|
   | `FIREBASE_WEB_CONFIG` | that object as **one line of JSON** with double-quoted keys, e.g. `{"apiKey":"AIza…","authDomain":"liquidity-radar-push.firebaseapp.com","projectId":"liquidity-radar-push","appId":"1:…:web:…","messagingSenderId":"…"}` |
   | `AUTH_BACKEND` | `firebase` (optional: this is the default once `FIREBASE_WEB_CONFIG` is set; set `supabase` to switch back without removing the config) |

   These are public values (every Firebase web app ships them); what they can
   do is decided by the rules and the authorized-domains list. Then **Redeploy**.
   Check: `https://liquidity-radar-seven.vercel.app/api/public-config` shows
   `"firebase": {…}` and `"authBackend": "firebase"`.

   Optional, build-time only: `VITE_FIREBASE_WEB_CONFIG` (same JSON) bakes the
   config into the bundle so the first sign-in needs no `/api/public-config`
   round trip. Not required.

### A4. Google Cloud OAuth consent screen

The consent screen "Liquidity Radar" already exists from the Supabase setup
(Google Cloud Console → APIs & Services → OAuth consent screen). Firebase's
Google provider uses the project's own OAuth client; check **Credentials** →
the *Web client (auto created by Google Service)* has, under **Authorized
redirect URIs**:

```
https://liquidity-radar-push.firebaseapp.com/__/auth/handler
```

(Firebase adds it when the provider is enabled; add it if missing. The
`authDomain` in the web config must match this host.) Keep the consent screen
published, or add testers while it is in testing. Only the basic scopes
(name, email, photo) are requested — no verification needed.

### A5. The server side (push alerts + the "Send test" button)

Vercel (server-only, never `VITE_`):

| Variable | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_B64` | the same base64 service-account JSON as the GitHub secret `FCM_SERVICE_ACCOUNT_B64` (Firebase → Project settings → Service accounts → Generate new private key; `base64 -w0 key.json`). Used by `/api/push-test` to read `users/{uid}/webpush` and verify Firebase ID tokens. |
| `FIREBASE_PROJECT_ID` | `liquidity-radar-push` (optional: taken from `FIREBASE_WEB_CONFIG` or the service account otherwise) |

GitHub → repository → **Settings → Secrets and variables → Actions**:

| Kind | Name | Value |
|---|---|---|
| **Variable** | `PUSH_STORE` | `firestore` |
| **Variable** | `FIREBASE_PROJECT_ID` | `liquidity-radar-push` (optional, see above) |
| Secret | `FCM_SERVICE_ACCOUNT_B64` | already set (phones) — it is also the Firestore credential; the service account has the *Firebase Admin SDK* role, which includes Datastore access |

With `PUSH_STORE=firestore` the evaluator (`.github/workflows/push-alerts.yml`,
`radar-worker/src/push.ts`) no longer needs `SUPABASE_URL` /
`SUPABASE_SERVICE_ROLE_KEY`. The always-on Fly/Render worker, if running, needs
the same two variables in its environment.

### A6. Content-Security-Policy

`liquidity-radar-react/vercel.json` allows what the Firebase popup flow
needs: `script-src https://apis.google.com` and `frame-src
https://*.firebaseapp.com https://accounts.google.com`.

### A7. The redirect flow (Android hand-off) — first-party auth domain

Chrome 115+, Safari and Firefox partition third-party storage, so Firebase's
`signInWithRedirect` loses its result when `authDomain` is another host: the
browser came back to the website instead of handing the token to the app
(seen 2026-12-28). The site therefore serves Firebase's sign-in helper
itself, per Firebase's "redirect best practices", option 3:

1. `vercel.json` proxies `/__/auth/:path*` to
   `https://liquidity-radar-push.firebaseapp.com/__/auth/:path*` (a transparent
   rewrite, not a 302) and leaves the site CSP off those paths.
2. On the site the client initialises Firebase with
   `authDomain = liquidity-radar-seven.vercel.app`
   (`features/auth/config.ts` `withSiteAuthDomain`); the Android app and other
   hosts keep the config's domain. `FIREBASE_WEB_CONFIG` stays as Firebase gave it.
3. **Google Cloud Console → APIs & Services → Credentials → Web client (auto
   created by Google Service) → Authorized redirect URIs** must also contain
   `https://liquidity-radar-seven.vercel.app/__/auth/handler` (next to the
   firebaseapp.com one). Without it Google answers `redirect_uri_mismatch`.
4. `liquidity-radar-seven.vercel.app` is in Authentication → Authorized domains (A1).

Check: open `https://liquidity-radar-seven.vercel.app/__/auth/handler` — it
must answer Firebase's blank helper page (HTTP 200), not the app.

---

## How sign-in works on Firebase

- **Website:** `signInWithPopup` (Google); a blocked popup falls back to
  `signInWithRedirect`. Email + password, sign-up and password reset through
  Firebase Auth. Sessions persist in IndexedDB (Firebase's default) and
  refresh themselves.
- **Android app:** Google refuses sign-in inside a WebView, so the app opens
  the **website** in the phone's browser (`…/?nativeAuth=1`). The site runs
  the Google round trip, signs its own browser session out again and lands on
  `/auth/native/?id_token=…&access_token=…`, which Android hands to the app
  (App Link / `com.liquidityradar.app://auth`). The app calls
  `signInWithCredential(GoogleAuthProvider.credential(idToken, accessToken))`.
  No native plugin and no SHA-1 to register. The Google ID token in the link
  is short-lived (about an hour), bound to this project's OAuth client, and
  used once, at once; the link is not reusable later.
- **Outages (either backend):** a 402 / 5xx while refreshing a token does
  **not** sign the user out or reload the page. The user stays signed in on
  the device, the dialog shows "Accounts are temporarily unavailable (service
  quota). Your settings are kept on this device." with **Retry**, saving
  continues locally, and the session is retried with backoff (30 s → 10 min).
  While the service is restricted the sign-in buttons are disabled with the
  reason; `/auth/v1/health` is probed at most once per five minutes
  (`getAuthServiceState()` / `onAuthServiceState()` in
  `src/features/auth/serviceState.ts`, for a status banner).

## Migration (first Firebase sign-in)

A device that has local settings and signs in to a **new** Firebase account
keeps them: the light settings are uploaded at once, the heavy ones
(drawings, Pine scripts, trade records) after the user taps **Upload now** in
the dialog's notice — "Signed in with the new account system; your settings
on this device were kept." Accounts that already have settings load them, as
before. Supabase accounts are not migrated; their rows stay in Supabase.

## What is saved per user

Theme and palette, chart indicators (new accounts without local settings
start with none), chart layout, timeframe and overlay toggles, favourite
coins, price alerts, and the paper-trading / self-learning records
(`SYNC_KEYS` in `src/features/auth/sync.ts`). On Firebase the heavy keys are
fetched only on a device that has not seen the account before; after that
only changed keys are written.

---

## B. Supabase (the fallback, unchanged)

Accounts use the same Supabase project as the whale history. The table and
its security rules are already created (`radar-worker/sql/003_user_settings.sql`):
each signed-in user can read and write only their own settings row.

### B1. Public keys → Vercel

Supabase dashboard → **Project Settings → API**:

| Vercel variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | Project URL, e.g. `https://abcd.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the **anon / publishable** key (never the service_role / secret key) |

(`VITE_WHALE_DB_URL` / `VITE_WHALE_DB_KEY`, already set, are the fallback.)
To force Supabase while a Firebase config exists: `AUTH_BACKEND=supabase`.

### B2. Allowed addresses

Supabase → **Authentication → URL Configuration**:

- **Site URL:** `https://liquidity-radar-seven.vercel.app`
- **Redirect URLs:** `https://liquidity-radar-seven.vercel.app/**` and, for
  local testing, `http://localhost:5173/**`

### B3. Email + password

On by default (Authentication → Providers → Email). New users get a
confirmation email; turn off **Confirm email** there if you want sign-up to
work instantly.

### B4. Google

1. Google Cloud Console → APIs & Services → **Credentials** → Create
   credentials → **OAuth client ID** → Web application.
2. **Authorized redirect URI:** `https://<project-ref>.supabase.co/auth/v1/callback`
   (Supabase shows the exact value on its Google provider page).
3. Copy the Client ID and Client secret into Supabase → Authentication →
   Providers → **Google**, and enable it.
4. OAuth consent screen: app name "Liquidity Radar", your support email;
   publish it (or add test users while it is in testing).
