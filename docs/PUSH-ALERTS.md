# Background push alerts (phones and browsers)

The alerts a signed-in user sets in the app are judged on the server too
(`radar-worker/src/push.ts`), so they fire while the app or tab is closed —
like TradingView's server-side alerts. Two delivery channels share one
evaluator:

| Channel | Who | Transport | Table |
|---|---|---|---|
| Phone | Android app | Firebase Cloud Messaging (`FCM_SERVICE_ACCOUNT_B64`) | `push_devices` (sql/014) |
| Browser | website, desktop browsers, installed PWA | Web Push with VAPID (`VAPID_*`) | `push_web_subscriptions` (sql/016) |

What is judged on the server: **price** and **technical** rules on Binance
markets (spot pairs; gold and other instruments through their perpetual).
Watchlist, chart-condition and derivatives rules still ring only while the
app is open. The app marks server-judged rules with "server" in the alert
list, and the Background alerts card shows when the server last checked and
fired each one (`push_alert_state`).

Everything here is free: GitHub Actions schedule, Supabase free tier, Vercel
functions, Web Push (no vendor account) and FCM.

## Setup

### 1. Database (once, Supabase SQL editor)

Run, in order, if not already done:

1. `radar-worker/sql/014_push_alerts.sql` — devices, per-rule state, heartbeat
2. `radar-worker/sql/016_web_push.sql` — browser subscriptions and `register_web_push`

Both are safe to run again.

### 2. VAPID keys (once)

```bash
cd radar-worker
npx web-push generate-vapid-keys --json
```

This prints `{ "publicKey": "B…" (87 chars), "privateKey": "…" (43 chars) }`.
Keep the private key out of the repo and out of Vercel. (The pair generated
during development was written to `%TEMP%\lr-vapid.json` on the owner's
machine only.) Rotating the key later invalidates every browser subscription:
browsers re-subscribe automatically the next time the site is opened with
notifications allowed.

### 3. Secrets

GitHub → repository → Settings → Secrets and variables → Actions (used by
`.github/workflows/push-alerts.yml` and by an always-on `npm run push`):

| Secret | Value |
|---|---|
| `SUPABASE_URL` (or `VITE_WHALE_DB_URL`) | project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | service-role / secret key |
| `FCM_SERVICE_ACCOUNT_B64` | base64 of the Firebase service-account JSON (phones; optional) |
| `VAPID_PUBLIC_KEY` | the 87-character public key |
| `VAPID_PRIVATE_KEY` | the 43-character private key |
| `VAPID_SUBJECT` | `mailto:you@example.com` (the push services' contact) |

At least one channel (FCM or the three VAPID values) must be set; the
workflow says which is missing and stays green.

Vercel → Project → Settings → Environment Variables (the website):

| Variable | Why |
|---|---|
| `VAPID_PUBLIC_KEY` | served by `/api/public-config` as `vapidPublicKey`; the browser subscribes with it (must equal the GitHub secret) |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | only for the "Send test" button (`/api/push-test`) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `/api/push-test` checks the caller's token and reads their subscriptions (already set for other functions) |

Redeploy after adding them.

### 4. Turn it on in a browser

Sign in → Alerts dialog (or Settings) → **Background alerts → Enable**. The
browser asks for notification permission, subscribes through the service
worker (`public/sw.js`) and saves the subscription for the account. **Send
test** rings every subscribed browser of the account right away through
`/api/push-test`. Set a price alert near the current price and close the
tab: the next evaluator pass delivers it.

## How it runs

- `npm run push:once` — one pass (the GitHub schedule, every 5 minutes;
  GitHub may delay it by several minutes under load).
- `npm run push` — always on, a pass every 10 s; the scheduled run skips
  itself while this heartbeat is fresh. Any free always-on host works
  (Fly.io free allowance, a home machine). The worker needs
  `npm ci --omit=dev` once (`pg`, `web-push`).
- A fired rule goes to every phone **and** every browser of its owner with the
  same title, body and `data` (`sym`, `tf`, `ruleId`, `url: /?sym=SYM`). The
  pass log shows both channels: `sent`/`dropped` (FCM) and
  `webSent`/`webDropped` (Web Push). Subscriptions the push service reports
  gone (404/410) are deleted.
- Tapping a browser notification focuses an open tab and switches it to the
  market, or opens the site on `/?sym=SYM`.

## Limits

- The free schedule is minutes, not seconds: expect a push 0–10 minutes after
  the crossing (an always-on worker brings this to seconds).
- Perpetual-only symbols (gold) cannot be judged from GitHub's US runners
  (Binance futures answers HTTP 451); the always-on worker elsewhere can.
- iPhone / iPad: Web Push works only after the site is added to the Home
  Screen (iOS 16.4+), and notifications must be allowed there.
- Browsers may throttle or drop pushes for sites the user rarely visits
  (Chrome's notification budget); the alert still fires in the app and is
  kept in `push_alert_state`.
- The Android app keeps using Firebase; a phone's Chrome browser can also
  subscribe to the website independently (two notifications then — turn one off).
- `push_alert_state` is the evaluator's memory. Deleting a rule in the app
  deletes its state on the next pass.

## Files

- Evaluator: `radar-worker/src/push.ts`, `src/push/{run,engine,market,fcm,webpush,store}.ts`
- SQL: `radar-worker/sql/014_push_alerts.sql`, `016_web_push.sql`
- Website: `public/sw.js` (push + click handlers), `src/features/alerts/webPush.ts`,
  `src/features/alerts/serverJudged.ts`, `src/components/alerts/BackgroundAlertsCard.tsx`,
  `api/public-config.mjs` (`vapidPublicKey`), `api/push-test.mjs`
- Schedule: `.github/workflows/push-alerts.yml`
- Tests: `radar-worker/test/push.test.ts`, `push-web.test.ts`;
  `liquidity-radar-react/src/features/alerts/{webPush,sw}.test.ts`, `scripts/test-api.mjs`
