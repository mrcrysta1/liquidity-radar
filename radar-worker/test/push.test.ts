// Background push alerts (src/push/*): judging, cooldowns, the FCM JWT and
// error handling, a whole pass against fakes, and the SQL migration.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { judge, marketOf, rulesFromSettings, serverJudges } from '../src/push/engine.ts'
import type { AlertRule, AlertState, Candle, Quote } from '../src/push/engine.ts'
import { Fcm, classify, makeJwt, serviceAccountFrom } from '../src/push/fcm.ts'
import type { FcmMessage, SendResult } from '../src/push/fcm.ts'
import { ALERT_CHANNEL, newMemory, runPass } from '../src/push/run.ts'
import { supaFrom } from '../src/push/store.ts'
import type { Deps } from '../src/push/run.ts'

const T0 = Date.UTC(2026, 11, 13, 12, 0)
const MIN = 60_000
const rule = (o: Partial<AlertRule> = {}): AlertRule => ({
  id: 'r1',
  kind: 'price',
  sym: 'BTCUSDT',
  condition: 'crosses_above',
  value: 100,
  once: true,
  enabled: true,
  created: T0 - 3600_000,
  triggerCount: 0,
  ...o,
})
const q = (last: number, o: Partial<Quote> = {}): Quote => ({ last, pct: 0, ...o })

/** Feed prices one check at a time, carrying the state like the evaluator does. */
function walk(r: AlertRule, prices: Array<number | Quote>, step = 10_000, start: AlertState | null = null) {
  let s = start
  const fires: number[] = []
  prices.forEach((p, i) => {
    const v = judge(r, { quote: typeof p === 'number' ? q(p) : p }, s, 'u1', T0 + i * step)
    if (!v) return
    if (v.fire) fires.push(i)
    s = v.state
  })
  return { fires, state: s }
}

test('markets: spot pairs, instruments via their perpetual, nothing for Yahoo-only or synthetic symbols', () => {
  assert.deepEqual(marketOf('BTCUSDT'), { market: 'spot', symbol: 'BTCUSDT' })
  assert.deepEqual(marketOf('XAUUSD'), { market: 'perp', symbol: 'XAUUSDT' })
  assert.equal(marketOf('AAPL'), null)
  assert.equal(marketOf('BTCUSDT/ETHUSDT'), null)
  assert.ok(serverJudges(rule()))
  assert.ok(serverJudges(rule({ kind: 'technical', condition: 'rsi_above', tf: '1h' })))
  // Watchlist rules are judged since the server expands the synced favourites; liquidation cascades stay app-only.
  assert.ok(serverJudges(rule({ kind: 'watchlist', sym: undefined, condition: 'any_pct_24h_above' })))
  assert.ok(!serverJudges(rule({ kind: 'deriv', condition: 'liq_total', value2: 5 })))
})

test('rules come from the synced settings string; disabled and app-only kinds are skipped', () => {
  const saved = JSON.stringify([
    rule(),
    rule({ id: 'off', enabled: false }),
    { ...rule({ id: 'liq' }), kind: 'deriv', condition: 'liq_total', value: 1e6, value2: 5 },
    rule({ id: 't', kind: 'technical', condition: 'rsi_below', value: 30, tf: '4h' }),
  ])
  assert.deepEqual(rulesFromSettings(saved).map((r) => r.id), ['r1', 't'])
  assert.deepEqual(rulesFromSettings('not json'), [])
  assert.deepEqual(rulesFromSettings(null), [])
})

test('crossing: first sight only remembers, then exactly one fire per cross', () => {
  // 99 (first sight) → 99.5 → 101 (cross) → 102 → 103: one fire, at index 2.
  const { fires, state } = walk(rule({ once: false }), [99, 99.5, 101, 102, 103])
  assert.deepEqual(fires, [2])
  assert.equal(state!.fire_count, 1)
  assert.equal(state!.last_price, 103)
  // Already above at first sight: never fires (the app judged it when it was made).
  assert.deepEqual(walk(rule(), [105, 106, 107]).fires, [])
  // Cross below.
  assert.deepEqual(walk(rule({ condition: 'crosses_below' }), [101, 100.5, 99]).fires, [2])
})

test('crossing between two checks far apart: a wick through the level counts', () => {
  // 99 → 99.2 with a high of 100.4 in between (from 1m bars) → fires.
  assert.deepEqual(walk(rule(), [99, q(99.2, { range: { hi: 100.4, lo: 98.9 } })]).fires, [1])
  assert.deepEqual(walk(rule(), [99, q(99.2, { range: { hi: 99.9, lo: 98.9 } })]).fires, [])
})

test('once: fired by the server = spent until the app catches up; re-armed = judged afresh', () => {
  const r = rule()
  const a = walk(r, [99, 101, 99, 101])
  assert.deepEqual(a.fires, [1], 'no second fire while the app still shows it enabled')
  assert.equal(a.state!.ack_count, 1)
  // The app marked it fired (triggerCount 1) and the user re-armed it: baseline, then a new cross fires.
  const rearmed = rule({ triggerCount: 1 })
  const b = walk(rearmed, [99, 101], 10_000, a.state)
  assert.deepEqual(b.fires, [1])
  assert.equal(b.state!.ack_count, 2)
})

test('cooldown: a repeating rule is held to its cooldown, then fires on the held edge', () => {
  const r = rule({ once: false, cooldownMin: 15, condition: 'above' })
  // Minute steps: 99 (seed) → 101 fire → 99 → 101 (inside 15 min: held) … → still above at 17 min: fires.
  const prices = [99, 101, 99, 101, ...Array.from({ length: 14 }, () => 101)]
  const { fires } = walk(r, prices, MIN)
  assert.deepEqual(fires, [1, 16])
  // The app's own last fire counts too: no push right after the app rang.
  const recent = rule({ once: false, cooldownMin: 15, condition: 'above', lastTriggered: T0 + 30_000 })
  assert.deepEqual(walk(recent, [99, 101], MIN).fires, [], 'app fired 30 s ago')
})

test('24h change and level rules use the same edge rule as the app', () => {
  const r = rule({ condition: 'pct_change_24h_above', value: 5, once: false })
  assert.deepEqual(walk(r, [q(1, { pct: 4 }), q(1, { pct: 6 }), q(1, { pct: 7 })]).fires, [1])
})

test('technical: judged on the candles with the app code, once per edge', () => {
  const bars = (closes: number[]): Candle[] => closes.map((c, i) => ({ t: T0 + i * 3600_000, o: c, h: c, l: c, c, v: 1 }))
  const r = rule({ kind: 'technical', condition: 'close_above_sma', value: 20, tf: '1h', once: false })
  const flat = Array.from({ length: 80 }, () => 100)
  let s: AlertState | null = null
  const run = (closes: number[], t: number) => {
    const v = judge(r, { candles: bars(closes) }, s, 'u1', t)
    s = v ? v.state : s
    return v?.fire ?? null
  }
  assert.equal(run(flat, T0), false, 'seed')
  assert.equal(run([...flat.slice(1), 110], T0 + MIN), true)
  assert.equal(run([...flat.slice(2), 110, 111], T0 + 2 * MIN), false, 'still above: no repeat')
  assert.equal(judge(r, { candles: bars(flat.slice(0, 30)) }, s, 'u1', T0), null, 'too few bars: not judged')
})

// ---------------------------------------------------------------- FCM

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SA = {
  type: 'service_account',
  project_id: 'demo-proj',
  client_email: 'push@demo-proj.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  token_uri: 'https://oauth2.googleapis.com/token',
}

test('service account: JSON or base64, and a broken one is reported', () => {
  assert.equal(serviceAccountFrom({}), null)
  assert.equal(serviceAccountFrom({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(SA) })!.project_id, 'demo-proj')
  const b64 = Buffer.from(JSON.stringify(SA)).toString('base64')
  assert.equal(serviceAccountFrom({ FCM_SERVICE_ACCOUNT_B64: b64 })!.client_email, SA.client_email)
  assert.throws(() => serviceAccountFrom({ FCM_SERVICE_ACCOUNT_JSON: '{nope' }), /not valid JSON/)
  assert.throws(() => serviceAccountFrom({ FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"x"}' }), /needs/)
})

test('JWT: RS256 over header.claims, verifiable with the public key, one-hour expiry', () => {
  const sa = serviceAccountFrom({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(SA) })!
  const jwt = makeJwt(sa, 1_800_000_000)
  const [h, c, sig] = jwt.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' })
  assert.deepEqual(JSON.parse(Buffer.from(c, 'base64url').toString()), {
    iss: SA.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: 1_800_000_000,
    exp: 1_800_003_600,
  })
  assert.ok(createVerify('RSA-SHA256').update(h + '.' + c).verify(publicKey, Buffer.from(sig, 'base64url')))
})

test('FCM errors: dead tokens are dropped, the rest kept (retry when transient)', () => {
  const err = (status: string, code?: string, message = '') => ({
    error: { status, message, details: code ? [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: code }] : [] },
  })
  assert.deepEqual(classify(404, err('NOT_FOUND', 'UNREGISTERED')).ok, false)
  assert.equal((classify(404, err('NOT_FOUND', 'UNREGISTERED')) as { drop: boolean }).drop, true)
  assert.equal((classify(403, err('PERMISSION_DENIED', 'SENDER_ID_MISMATCH')) as { drop: boolean }).drop, true)
  assert.equal((classify(400, err('INVALID_ARGUMENT', 'INVALID_ARGUMENT', 'The registration token is not a valid FCM registration token')) as { drop: boolean }).drop, true)
  const badMsg = classify(400, err('INVALID_ARGUMENT', 'INVALID_ARGUMENT', 'Invalid value at message.android.priority')) as { drop: boolean; retry: boolean }
  assert.deepEqual([badMsg.drop, badMsg.retry], [false, false], 'a malformed message is not the token\'s fault')
  const busy = classify(503, err('UNAVAILABLE', 'UNAVAILABLE')) as { drop: boolean; retry: boolean }
  assert.deepEqual([busy.drop, busy.retry], [false, true])
  assert.deepEqual([(classify(429, null) as { retry: boolean }).retry], [true])
})

function mockGoogle(sendStatuses: number[], sendBodies: unknown[] = []) {
  const calls: Array<{ url: string; body: string; auth?: string }> = []
  let tokens = 0
  const fetchFn = async (url: string, init?: RequestInit) => {
    const body = String(init?.body ?? '')
    calls.push({ url, body, auth: (init?.headers as Record<string, string> | undefined)?.authorization })
    if (url === SA.token_uri) {
      tokens++
      return new Response(JSON.stringify({ access_token: 'at-' + tokens, expires_in: 3600 }), { status: 200 })
    }
    const i = calls.filter((c) => c.url !== SA.token_uri).length - 1
    const st = sendStatuses[Math.min(i, sendStatuses.length - 1)]
    return new Response(JSON.stringify(st === 200 ? { name: 'projects/demo-proj/messages/1' } : (sendBodies[i] ?? {})), { status: st })
  }
  return { fetchFn, calls }
}

const MSG: FcmMessage = { token: 'tok-1', title: 'BTCUSDT crosses above 100', body: 'now $101', data: { sym: 'BTCUSDT' }, channel: ALERT_CHANNEL, tag: 'alert-r1' }

test('FCM send: token from the JWT grant, cached; v1 payload on the app channel', async () => {
  const sa = serviceAccountFrom({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(SA) })!
  const g = mockGoogle([200])
  const fcm = new Fcm(sa, g.fetchFn as typeof fetch, () => T0)
  assert.deepEqual(await fcm.send(MSG), { ok: true })
  assert.deepEqual(await fcm.send(MSG), { ok: true })
  const grants = g.calls.filter((c) => c.url === SA.token_uri)
  assert.equal(grants.length, 1, 'access token reused')
  assert.match(grants[0].body, /^grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=[\w-]+\.[\w-]+\.[\w-]+$/)
  const send = g.calls.find((c) => c.url.includes('/messages:send'))!
  assert.equal(send.url, 'https://fcm.googleapis.com/v1/projects/demo-proj/messages:send')
  assert.equal(send.auth, 'Bearer at-1')
  const m = JSON.parse(send.body).message
  assert.equal(m.token, 'tok-1')
  assert.equal(m.android.notification.channel_id, 'lr-alerts')
  assert.equal(m.android.priority, 'HIGH')
  assert.deepEqual(m.data, { sym: 'BTCUSDT' })
})

test('FCM send: 401 refreshes the token once; UNREGISTERED says drop', async () => {
  const sa = serviceAccountFrom({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(SA) })!
  const g = mockGoogle([401, 200])
  assert.deepEqual(await new Fcm(sa, g.fetchFn as typeof fetch, () => T0).send(MSG), { ok: true })
  assert.equal(g.calls.filter((c) => c.url === SA.token_uri).length, 2)
  const dead = mockGoogle([404], [{ error: { status: 'NOT_FOUND', message: 'Requested entity was not found.', details: [{ errorCode: 'UNREGISTERED' }] } }])
  const r = (await new Fcm(sa, dead.fetchFn as typeof fetch, () => T0).send(MSG)) as SendResult & { drop?: boolean }
  assert.equal(r.ok, false)
  assert.equal(r.drop, true)
})

// ---------------------------------------------------------------- a whole pass

function fakeDeps(o: { price: () => number; devices?: Array<{ user_id: string; fcm_token: string }>; send?: (m: FcmMessage) => SendResult }) {
  const saved: AlertState[] = []
  const dropped: string[] = []
  const sent: FcmMessage[] = []
  const states: AlertState[] = []
  let now = T0
  const deps = {
    now: () => now,
    log: () => {},
    store: {
      devices: async () => o.devices ?? [{ user_id: 'u1', fcm_token: 'tok-a' }, { user_id: 'u1', fcm_token: 'tok-b' }],
      alerts: async () => [{ user_id: 'u1', updated_at: '', alerts: JSON.stringify([rule({ once: false })]) }],
      states: async () => states,
      saveStates: async (rows: AlertState[]) => {
        saved.push(...rows)
      },
      dropStates: async () => {},
      dropDevice: async (t: string) => {
        dropped.push(t)
      },
    },
    market: {
      quote: async () => q(o.price()),
      klines: async () => [],
      rangeSince: async () => null,
    },
    fcm: {
      send: async (m: FcmMessage) => {
        sent.push(m)
        return o.send ? o.send(m) : { ok: true }
      },
    },
  } as unknown as Deps
  return { deps, saved, dropped, sent, tick: (ms: number) => (now += ms) }
}

test('pass: a crossing sends exactly one push to each of the owner\'s devices; a dead token is removed', async () => {
  let price = 99
  const f = fakeDeps({ price: () => price, send: (m) => (m.token === 'tok-b' ? { ok: false, drop: true, reason: 'UNREGISTERED' } : { ok: true }) })
  const mem = newMemory()
  let r = await runPass(f.deps, mem)
  assert.deepEqual([r.rules, r.fired, f.sent.length], [1, 0, 0], 'first sight')
  f.tick(10_000)
  price = 101
  r = await runPass(f.deps, mem)
  assert.equal(r.fired, 1)
  assert.deepEqual(f.sent.map((m) => m.token), ['tok-a', 'tok-b'])
  assert.deepEqual(f.dropped, ['tok-b'])
  assert.equal(f.sent[0].data.sym, 'BTCUSDT')
  assert.equal(f.sent[0].tag, 'alert-r1')
  f.tick(10_000)
  price = 102
  r = await runPass(f.deps, mem)
  assert.equal(r.fired, 0, 'no repeat while above')
  assert.equal(f.sent.length, 2)
  assert.ok(f.saved.some((s) => s.alert_id === 'r1' && s.fire_count === 1 && s.last_fired_at), 'the fire is saved')
})

test('pass: nobody with a device = nothing fetched', async () => {
  const f = fakeDeps({ price: () => { throw new Error('should not fetch') }, devices: [] })
  assert.deepEqual(await runPass(f.deps, newMemory()), { users: 0, rules: 0, fired: 0, sent: 0, dropped: 0, webSent: 0, webDropped: 0, errors: 0, skipped: 0 })
})

// ---------------------------------------------------------------- SQL

test('migration 014 runs (twice) on Postgres with a stand-in auth schema', async () => {
  const pg = new PGlite()
  await pg.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `)
  const sql = readFileSync(new URL('../sql/014_push_alerts.sql', import.meta.url), 'utf8')
  await pg.exec(sql)
  await pg.exec(sql)
  const u1 = '11111111-1111-1111-1111-111111111111'
  const u2 = '22222222-2222-2222-2222-222222222222'
  await pg.exec(`insert into auth.users values ('${u1}'), ('${u2}')`)
  const tok = 'fcm-token-' + 'x'.repeat(40)
  await pg.exec(`select set_config('request.jwt.claim.sub', '${u1}', false); select register_push_device('${tok}', 'android', '2.0.99');`)
  await pg.exec(`select set_config('request.jwt.claim.sub', '${u2}', false); select register_push_device('${tok}', 'android', '2.0.99');`)
  const rows = await pg.query<{ user_id: string }>('select user_id from push_devices')
  assert.deepEqual(rows.rows.map((x) => x.user_id), [u2], 'the token moved to whoever signed in last')
  await assert.rejects(pg.exec(`select set_config('request.jwt.claim.sub', '', false); select register_push_device('${tok}');`), /sign in first/)
})

test('supaFrom accepts the project URL with or without /rest/v1', () => {
  const key = 'k'
  for (const u of ['https://abc.supabase.co', 'https://abc.supabase.co/', 'https://abc.supabase.co/rest/v1', 'https://abc.supabase.co/rest/v1/']) {
    assert.equal(supaFrom({ SUPABASE_URL: u, SUPABASE_SERVICE_ROLE_KEY: key })?.url, 'https://abc.supabase.co')
  }
  assert.equal(supaFrom({ SUPABASE_URL: 'https://abc.supabase.co' }), null)
})
