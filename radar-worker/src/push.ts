// Background push alerts: the alerts users set in the app reach their phone
// (Firebase, the Android app) or browser (Web Push, the website) as a push
// notification while the app is closed (src/push/*).
//
//   npm run push        always on: a pass every PUSH_INTERVAL_MS (10 s), so a
//                       push lands seconds after the price crosses
//   npm run push:once   one pass and exit (the scheduled GitHub workflow,
//                       every ~5-15 min); skipped while the always-on worker's
//                       heartbeat is fresh, so the two never double up
//
// Env: the store — SUPABASE_URL (or VITE_WHALE_DB_URL) + SUPABASE_SERVICE_ROLE_KEY,
// or PUSH_STORE=firestore (+ FIREBASE_PROJECT_ID, else the service account's
// project) when the accounts live in Firebase (src/push/firestore.ts) — and
// at least one channel: FCM_SERVICE_ACCOUNT_JSON or FCM_SERVICE_ACCOUNT_B64
// (phones; also the Firestore credential), VAPID_PUBLIC_KEY +
// VAPID_PRIVATE_KEY + VAPID_SUBJECT (browsers). Without them it logs "push
// disabled" and exits 0: nothing else in the worker depends on it.
// Optional (all have defaults): PINE_LIB_BASE (site URL whose /api/pine-lib
// relays TradingView libraries for Pine scripts that import them),
// PUSH_PINE_MAX_RUNS (Pine runs per pass, 40), PUSH_PINE_MAX_MS (budget per
// script run, 4000), PUSH_FAPI_REST / PUSH_BYBIT_REST / PUSH_HL_REST (test
// stand-ins for the derivatives venues).
import { DerivFeed } from './push/deriv.ts'
import { Fcm, serviceAccountFrom } from './push/fcm.ts'
import { MarketData } from './push/market.ts'
import { PineRunner } from './push/pine.ts'
import { newMemory, runPass } from './push/run.ts'
import { FirestoreStore, firestoreFrom } from './push/firestore.ts'
import { Store, supaFrom } from './push/store.ts'
import type { PushStore } from './push/store.ts'
import { WebPush, vapidFrom } from './push/webpush.ts'
import { existsSync } from 'node:fs'

if (existsSync('.env')) process.loadEnvFile('.env')

const once = process.argv.includes('--once')
const force = process.env.PUSH_FORCE === '1'
const interval = Math.max(3000, Number(process.env.PUSH_INTERVAL_MS) || 10_000)
const HEARTBEAT_STALE_MS = 3 * 60_000
/** Comma-separated hosts (test stand-ins only; Binance's own by default). */
const hostsFrom = (v: string | undefined) => (v ? v.split(',').map((h) => h.trim()).filter(Boolean) : undefined)

async function main(): Promise<void> {
  let sa
  try {
    sa = serviceAccountFrom(process.env)
  } catch (e) {
    console.error('[push] push disabled:', e instanceof Error ? e.message : e)
    return
  }
  // A broken VAPID key is loud but does not take the phones down with it.
  let vapid = null
  try {
    vapid = vapidFrom(process.env)
  } catch (e) {
    console.error('[push] web push disabled:', e instanceof Error ? e.message : e)
  }
  // Where the accounts live: Firestore when asked for (needs the service account), else Supabase.
  const fsCfg = firestoreFrom(process.env, sa)
  const supa = fsCfg ? null : supaFrom(process.env)
  const wantFirestore = String(process.env.PUSH_STORE || '').toLowerCase() === 'firestore'
  if ((!supa && !fsCfg) || (!sa && !vapid)) {
    console.log(
      '[push] push disabled: missing ' +
        [
          !supa && !fsCfg && (wantFirestore ? 'FCM_SERVICE_ACCOUNT_JSON / _B64 (PUSH_STORE=firestore reads Firestore with it)' : 'SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY'),
          !sa && !vapid && 'FCM_SERVICE_ACCOUNT_JSON / _B64 or VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY + VAPID_SUBJECT',
        ]
          .filter(Boolean)
          .join(' and '),
    )
    return
  }
  const store: PushStore = fsCfg ? new FirestoreStore(fsCfg, fetch, Date.now, process.env.FIRESTORE_API_BASE || undefined) : new Store(supa!)
  const market = new MarketData(fetch, { spot: hostsFrom(process.env.PUSH_SPOT_REST), perp: hostsFrom(process.env.PUSH_PERP_REST) })
  const num = (v: string | undefined) => (v && Number(v) > 0 ? Number(v) : undefined)
  const deps = {
    store,
    market,
    fcm: sa ? new Fcm(sa, fetch, Date.now, process.env.FCM_API_BASE || undefined) : null,
    web: vapid ? new WebPush(vapid) : null,
    pine: new PineRunner({
      libBase: process.env.PINE_LIB_BASE || undefined,
      maxRuns: num(process.env.PUSH_PINE_MAX_RUNS),
      maxMs: num(process.env.PUSH_PINE_MAX_MS),
      klines: (m, tf, l) => market.klines(m, tf, l),
      log: console.log,
    }),
    deriv: new DerivFeed(fetch, { fapi: process.env.PUSH_FAPI_REST, bybit: process.env.PUSH_BYBIT_REST, hl: process.env.PUSH_HL_REST }),
  }
  const channels =
    [sa && 'fcm (project ' + sa.project_id + ')', vapid && 'web push (' + vapid.subject + ')'].filter(Boolean).join(', ') +
    ' · store: ' +
    (fsCfg ? 'firestore (' + fsCfg.projectId + ')' : 'supabase')
  const mem = newMemory()

  if (once) {
    if (!force) {
      const hb = await deps.store.meta('heartbeat').catch(() => null)
      const age = hb ? Date.now() - Date.parse(hb.updated_at) : Infinity
      if (age < HEARTBEAT_STALE_MS) {
        console.log(`[push] the always-on worker is running (heartbeat ${Math.round(age / 1000)}s ago): nothing to do`)
        return
      }
    }
    console.log('[push] one pass · channels: ' + channels)
    const r = await runPass(deps, mem)
    console.log('[push] pass:', JSON.stringify(r))
    return
  }

  console.log(`[push] always on: a pass every ${interval / 1000}s · channels: ${channels}`)
  let stop = false
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => (stop = true))
  let lastBeat = 0
  while (!stop) {
    const t0 = Date.now()
    try {
      const r = await runPass(deps, mem, { flushMs: 60_000 })
      if (r.fired || r.errors) console.log('[push] pass:', JSON.stringify(r))
      if (t0 - lastBeat > 60_000) {
        await deps.store.setMeta('heartbeat', {
          at: new Date().toISOString(),
          users: r.users,
          rules: r.rules,
          channels: [sa && 'fcm', vapid && 'web'].filter(Boolean),
        })
        lastBeat = t0
      }
    } catch (e) {
      // A database or network hiccup: keep going; memory is reloaded next pass.
      console.error('[push] pass failed:', e instanceof Error ? e.message : e)
      mem.states = null
    }
    const wait = Math.max(500, interval - (Date.now() - t0))
    await new Promise((res) => setTimeout(res, wait))
  }
  // Save what moved since the last flush before leaving.
  await runPass(deps, mem).catch(() => {})
}

main().catch((e) => {
  // Never a crash loop for the rest of the worker: log and exit cleanly.
  console.error('[push] stopped:', e instanceof Error ? e.message : e)
  // The scheduled run shows red (missing tables, bad key); the always-on one never crash-loops.
  if (once) process.exitCode = 1
})
