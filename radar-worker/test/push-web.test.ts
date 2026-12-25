// Web Push delivery (src/push/webpush.ts, store subscriptions, the DELIVERY
// half of run.ts and the 016 migration): VAPID config, the sender's answers,
// a pass that fires to phones and browsers alike, dead subscriptions removed,
// and the app's "judged on the server" mirror staying in step with engine.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { ALERT_TTL_SEC, WebPush, classifyWeb, vapidFrom } from '../src/push/webpush.ts'
import type { Sender, WebPayload } from '../src/push/webpush.ts'
import { Store, parseWebSubs } from '../src/push/store.ts'
import { alertUrl, newMemory, runPass } from '../src/push/run.ts'
import type { Deps } from '../src/push/run.ts'
import { serverJudges } from '../src/push/engine.ts'
import type { AlertRule, AlertState, Quote } from '../src/push/engine.ts'
import type { FcmMessage } from '../src/push/fcm.ts'
import { serverJudged } from '../../liquidity-radar-react/src/features/alerts/serverJudged.ts'

const T0 = Date.UTC(2026, 11, 24, 12, 0)
// A real-looking keypair shape (what `npx web-push generate-vapid-keys` prints): 87 + 43 base64url chars.
const PUB = 'B' + 'A'.repeat(86)
const PRIV = 'q'.repeat(43)
const ENV = { VAPID_PUBLIC_KEY: PUB, VAPID_PRIVATE_KEY: PRIV, VAPID_SUBJECT: 'mailto:alerts@example.com' }
const SUB = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) }
const PAYLOAD: WebPayload = { title: 'BTCUSDT crosses above 100', body: 'now $101', tag: 'alert-r1', data: { sym: 'BTCUSDT', url: '/?sym=BTCUSDT' } }

test('vapid: unset = off, complete = on, half or malformed = loud', () => {
  assert.equal(vapidFrom({}), null)
  assert.deepEqual(vapidFrom(ENV), { publicKey: PUB, privateKey: PRIV, subject: 'mailto:alerts@example.com' })
  assert.equal(vapidFrom({ ...ENV, VAPID_SUBJECT: 'https://liquidity-radar-seven.vercel.app' })!.subject, 'https://liquidity-radar-seven.vercel.app')
  assert.throws(() => vapidFrom({ VAPID_PUBLIC_KEY: PUB }), /VAPID_PRIVATE_KEY/)
  assert.throws(() => vapidFrom({ ...ENV, VAPID_PUBLIC_KEY: 'short' }), /VAPID_PUBLIC_KEY/)
  assert.throws(() => vapidFrom({ ...ENV, VAPID_SUBJECT: 'alerts@example.com' }), /VAPID_SUBJECT/)
})

test('push service answers: 404/410 drop the subscription, 429/5xx retry, 4xx keep', () => {
  assert.deepEqual(classifyWeb(410, 'gone'), { ok: false, drop: true, reason: 'HTTP 410: gone' })
  assert.equal((classifyWeb(404) as { drop: boolean }).drop, true)
  assert.deepEqual(classifyWeb(503), { ok: false, drop: false, reason: 'HTTP 503', retry: true })
  assert.equal((classifyWeb(429) as { retry: boolean }).retry, true)
  // A rejected VAPID key or an oversize payload is our problem, not the browser's.
  assert.deepEqual([(classifyWeb(403) as { drop: boolean; retry: boolean }).drop, (classifyWeb(403) as { retry: boolean }).retry], [false, false])
  assert.deepEqual([(classifyWeb(413) as { drop: boolean }).drop, (classifyWeb(413) as { retry: boolean }).retry], [false, false])
})

function fakeSender(answer: (endpoint: string) => number | Error) {
  const calls: Array<{ endpoint: string; keys: { p256dh: string; auth: string }; payload: string; options: Record<string, unknown> }> = []
  const sender: Sender = async (sub, payload, options) => {
    calls.push({ endpoint: sub.endpoint, keys: sub.keys, payload, options })
    const a = answer(sub.endpoint)
    if (a instanceof Error) throw a
    if (a >= 200 && a < 300) return { statusCode: a }
    // web-push rejects non-2xx with a WebPushError-like object.
    throw Object.assign(new Error('Received unexpected response code'), { statusCode: a, body: 'push service said no', endpoint: sub.endpoint })
  }
  return { sender, calls }
}

test('send: the subscription, JSON payload, TTL/urgency and our VAPID details reach web-push', async () => {
  const f = fakeSender(() => 201)
  const wp = new WebPush(vapidFrom(ENV)!, f.sender)
  assert.deepEqual(await wp.send(SUB, PAYLOAD), { ok: true })
  assert.equal(f.calls.length, 1)
  const c = f.calls[0]
  assert.equal(c.endpoint, SUB.endpoint)
  assert.deepEqual(c.keys, { p256dh: SUB.p256dh, auth: SUB.auth })
  assert.deepEqual(JSON.parse(c.payload), PAYLOAD)
  assert.equal(c.options.TTL, ALERT_TTL_SEC)
  assert.equal(c.options.urgency, 'high')
  assert.deepEqual(c.options.vapidDetails, { publicKey: PUB, privateKey: PRIV, subject: 'mailto:alerts@example.com' })
  assert.equal(wp.publicKey, PUB)
  // Options can be overridden (a test push is low-urgency and short-lived).
  await wp.send(SUB, PAYLOAD, { ttl: 60, urgency: 'normal' })
  assert.deepEqual([f.calls[1].options.TTL, f.calls[1].options.urgency], [60, 'normal'])
})

test('send: a WebPushError status is classified; a network failure is a retryable error', async () => {
  const gone = new WebPush(vapidFrom(ENV)!, fakeSender(() => 410).sender)
  const r = (await gone.send(SUB, PAYLOAD)) as { ok: boolean; drop?: boolean; reason: string }
  assert.deepEqual([r.ok, r.drop], [false, true])
  assert.match(r.reason, /HTTP 410: push service said no/)
  const down = new WebPush(vapidFrom(ENV)!, fakeSender(() => new Error('ECONNRESET')).sender)
  const e = (await down.send(SUB, PAYLOAD)) as { ok: boolean; drop?: boolean; retry?: boolean; reason: string }
  assert.deepEqual([e.ok, e.drop, e.retry, e.reason], [false, false, true, 'ECONNRESET'])
})

// ---------------------------------------------------------------- store

test('subscriptions: rows without an https endpoint, keys or owner are skipped; the store reads and deletes by endpoint', async () => {
  const good = { user_id: 'u1', endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/x', p256dh: 'k', auth: 'a' }
  assert.deepEqual(parseWebSubs([good, { ...good, endpoint: 'http://plain' }, { ...good, auth: '' }, { ...good, user_id: null }, 'junk']), [good])
  assert.deepEqual(parseWebSubs(null), [])
  const calls: Array<{ url: string; method: string }> = []
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method || 'GET' })
    return new Response(init?.method === 'DELETE' ? '' : JSON.stringify([good, { bad: true }]), { status: 200 })
  }
  const store = new Store({ url: 'https://abc.supabase.co', key: 'service' }, fetchFn as typeof fetch)
  assert.deepEqual(await store.webSubs(), [good])
  assert.match(calls[0].url, /push_web_subscriptions\?select=user_id,endpoint,p256dh,auth&enabled=eq\.true/)
  await store.dropWebSub(good.endpoint)
  assert.equal(calls[1].method, 'DELETE')
  assert.equal(calls[1].url, 'https://abc.supabase.co/rest/v1/push_web_subscriptions?endpoint=eq.' + encodeURIComponent(good.endpoint))
})

// ---------------------------------------------------------------- a whole pass, both channels

const rule = (o: Partial<AlertRule> = {}): AlertRule => ({
  id: 'r1',
  kind: 'price',
  sym: 'BTCUSDT',
  condition: 'crosses_above',
  value: 100,
  once: false,
  enabled: true,
  created: T0 - 3600_000,
  triggerCount: 0,
  ...o,
})
const q = (last: number): Quote => ({ last, pct: 0 })

function fakeDeps(o: {
  price: () => number
  devices?: Array<{ user_id: string; fcm_token: string }>
  subs?: Array<{ user_id: string; endpoint: string; p256dh: string; auth: string }>
  users?: Record<string, AlertRule[]>
  webAnswer?: (endpoint: string) => number
  fcm?: boolean
  web?: boolean
}) {
  const droppedTokens: string[] = []
  const droppedSubs: string[] = []
  const fcmSent: FcmMessage[] = []
  const webSent: Array<{ endpoint: string; payload: WebPayload }> = []
  const saved: AlertState[] = []
  let now = T0
  const users = o.users ?? { u1: [rule()] }
  const sender = fakeSender((ep) => (o.webAnswer ? o.webAnswer(ep) : 201)).sender
  const deps = {
    now: () => now,
    log: () => {},
    store: {
      devices: async () => o.devices ?? [],
      webSubs: async () => o.subs ?? [],
      alerts: async (ids: string[]) => ids.filter((u) => users[u]).map((u) => ({ user_id: u, updated_at: '', alerts: JSON.stringify(users[u]) })),
      states: async () => [],
      saveStates: async (rows: AlertState[]) => {
        saved.push(...rows)
      },
      dropStates: async () => {},
      dropDevice: async (t: string) => {
        droppedTokens.push(t)
      },
      dropWebSub: async (e: string) => {
        droppedSubs.push(e)
      },
    },
    market: { quote: async () => q(o.price()), klines: async () => [], rangeSince: async () => null },
    fcm:
      o.fcm === false
        ? null
        : {
            send: async (m: FcmMessage) => {
              fcmSent.push(m)
              return { ok: true as const }
            },
          },
    web:
      o.web === false
        ? null
        : {
            send: async (sub: { endpoint: string }, payload: WebPayload) => {
              webSent.push({ endpoint: sub.endpoint, payload })
              return new WebPush(vapidFrom(ENV)!, sender).send(sub as typeof SUB, payload)
            },
          },
  } as unknown as Deps
  return { deps, droppedTokens, droppedSubs, fcmSent, webSent, saved, tick: (ms: number) => (now += ms) }
}

test('pass: a crossing reaches every phone and every browser of the owner with the same text; a gone subscription is removed', async () => {
  let price = 99
  const f = fakeDeps({
    price: () => price,
    devices: [{ user_id: 'u1', fcm_token: 'tok-a' }],
    subs: [
      { user_id: 'u1', endpoint: 'https://push.example/one', p256dh: 'k1', auth: 'a1' },
      { user_id: 'u1', endpoint: 'https://push.example/gone', p256dh: 'k2', auth: 'a2' },
    ],
    webAnswer: (ep) => (ep.endsWith('/gone') ? 410 : 201),
  })
  const mem = newMemory()
  let r = await runPass(f.deps, mem)
  assert.deepEqual([r.users, r.rules, r.fired], [1, 1, 0], 'first sight: remembered, not fired')
  f.tick(10_000)
  price = 101
  r = await runPass(f.deps, mem)
  assert.equal(r.fired, 1)
  assert.deepEqual([r.sent, r.dropped, r.webSent, r.webDropped, r.errors], [1, 0, 1, 1, 0])
  assert.equal(f.fcmSent.length, 1)
  assert.deepEqual(f.webSent.map((w) => w.endpoint), ['https://push.example/one', 'https://push.example/gone'])
  const web = f.webSent[0].payload
  assert.equal(web.title, f.fcmSent[0].title)
  assert.equal(web.body, f.fcmSent[0].body)
  assert.equal(web.tag, 'alert-r1')
  assert.deepEqual(web.data, f.fcmSent[0].data)
  assert.deepEqual(web.data, { sym: 'BTCUSDT', tf: '', ruleId: 'r1', kind: 'alert', url: '/?sym=BTCUSDT' })
  assert.deepEqual(f.droppedSubs, ['https://push.example/gone'])
  assert.deepEqual(f.droppedTokens, [])
  assert.ok(f.saved.some((s) => s.alert_id === 'r1' && s.fire_count === 1), 'the fire is saved once, whatever the channels')
})

test('pass: a browser-only user is judged when only web push is configured; phones are not even loaded', async () => {
  let price = 99
  const f = fakeDeps({
    price: () => price,
    fcm: false,
    devices: [{ user_id: 'ghost', fcm_token: 'never-read' }],
    subs: [{ user_id: 'u1', endpoint: 'https://push.example/one', p256dh: 'k1', auth: 'a1' }],
  })
  const mem = newMemory()
  let r = await runPass(f.deps, mem)
  assert.equal(r.users, 1, 'the phone owner is not a user when FCM is off')
  f.tick(10_000)
  price = 101
  r = await runPass(f.deps, mem)
  assert.deepEqual([r.fired, r.sent, r.webSent], [1, 0, 1])
  assert.equal(f.fcmSent.length, 0)
})

test('pass: phones-only setup is unchanged — subscriptions are not read, counts stay zero', async () => {
  let price = 99
  const f = fakeDeps({
    price: () => price,
    web: false,
    devices: [{ user_id: 'u1', fcm_token: 'tok-a' }],
    subs: [{ user_id: 'u2', endpoint: 'https://push.example/x', p256dh: 'k', auth: 'a' }],
    users: { u1: [rule()], u2: [rule()] },
  })
  const mem = newMemory()
  let r = await runPass(f.deps, mem)
  assert.equal(r.users, 1)
  f.tick(10_000)
  price = 101
  r = await runPass(f.deps, mem)
  assert.deepEqual([r.sent, r.webSent, r.webDropped], [1, 0, 0])
  assert.equal(f.webSent.length, 0)
})

test('the tapped notification opens the app on the alert\'s market', () => {
  assert.equal(alertUrl('BTCUSDT'), '/?sym=BTCUSDT')
  assert.equal(alertUrl('XAU/USD'), '/?sym=XAU%2FUSD')
})

// ---------------------------------------------------------------- the app's mirror of serverJudges

test('the app\'s "judged on the server" mirror agrees with engine.serverJudges', () => {
  const cases: Array<Partial<AlertRule>> = [
    {},
    { kind: 'technical', condition: 'rsi_above', tf: '1h' },
    { sym: 'XAUUSD' },
    { sym: 'AAPL' },
    { sym: 'btcusdt' },
    { sym: 'BTCUSDT/ETHUSDT' },
    { sym: '' },
    { sym: undefined },
    { kind: 'watchlist', sym: undefined, condition: 'any_pct_24h_above' },
    { kind: 'cond', condition: 'cond' as AlertRule['condition'] },
    // Pine alert() calls and strategy fills are conditions operands: server-judged on Binance markets, like the rest.
    { kind: 'cond', condition: 'conditions', conds: [{ a: { t: 'pine_alert', uid: 'p1' }, op: 'true' }] },
    { kind: 'cond', condition: 'conditions', conds: [{ a: { t: 'strategy_fill', uid: 'p1' }, op: 'true' }] },
    { kind: 'cond', condition: 'conditions', sym: 'AAPL', conds: [{ a: { t: 'strategy_fill', uid: 'p1' }, op: 'true' }] },
    { kind: 'deriv', condition: 'funding_above' as AlertRule['condition'] },
    { sym: 'ETHUSDT', kind: 'technical' },
  ]
  for (const c of cases) {
    const r = rule(c)
    assert.equal(serverJudged(r), serverJudges(r), 'rule ' + JSON.stringify(c))
  }
  assert.ok(serverJudged(rule()))
  assert.ok(serverJudged(rule({ kind: 'watchlist', sym: undefined })))
  assert.ok(!serverJudged(rule({ kind: 'deriv', condition: 'liq_total' as AlertRule['condition'] })))
})

// ---------------------------------------------------------------- SQL

test('migration 016 runs (twice) after 014; register_web_push moves an endpoint between accounts and refuses junk', async () => {
  const pg = new PGlite()
  await pg.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `)
  await pg.exec(readFileSync(new URL('../sql/014_push_alerts.sql', import.meta.url), 'utf8'))
  const sql = readFileSync(new URL('../sql/016_web_push.sql', import.meta.url), 'utf8')
  await pg.exec(sql)
  await pg.exec(sql)
  const u1 = '11111111-1111-1111-1111-111111111111'
  const u2 = '22222222-2222-2222-2222-222222222222'
  await pg.exec(`insert into auth.users values ('${u1}'), ('${u2}')`)
  const ep = 'https://fcm.googleapis.com/fcm/send/' + 'e'.repeat(40)
  const reg = (uid: string, ua = 'Chrome') =>
    pg.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); select register_web_push('${ep}', '${'p'.repeat(87)}', '${'a'.repeat(22)}', '${ua}');`)
  await reg(u1)
  await reg(u2, 'Firefox')
  const rows = await pg.query<{ user_id: string; ua: string; enabled: boolean }>('select user_id, ua, enabled from push_web_subscriptions')
  assert.deepEqual(rows.rows, [{ user_id: u2, ua: 'Firefox', enabled: true }], 'the endpoint moved to whoever signed in last')
  await assert.rejects(pg.exec(`select set_config('request.jwt.claim.sub', '', false); select register_web_push('${ep}', 'p', 'a');`), /sign in first/)
  await assert.rejects(pg.exec(`select set_config('request.jwt.claim.sub', '${u1}', false); select register_web_push('http://plain/${'x'.repeat(30)}', '${'p'.repeat(87)}', '${'a'.repeat(22)}');`), /bad endpoint/)
  await assert.rejects(pg.exec(`select set_config('request.jwt.claim.sub', '${u1}', false); select register_web_push('${ep}', 'short', '${'a'.repeat(22)}');`), /bad keys/)
  // The policies exist for the four actions and anon has nothing.
  const pol = await pg.query<{ cmd: string }>("select cmd from pg_policies where tablename = 'push_web_subscriptions' order by cmd")
  assert.deepEqual(pol.rows.map((p) => p.cmd), ['DELETE', 'INSERT', 'SELECT', 'UPDATE'])
  const anon = await pg.query<{ ok: boolean }>("select has_table_privilege('anon', 'push_web_subscriptions', 'select') as ok")
  assert.equal(anon.rows[0].ok, false)
})
