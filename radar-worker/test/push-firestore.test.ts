// The evaluator's Firestore store (src/push/firestore.ts): the value codec
// both ways, and every PushStore method against a stubbed Firestore REST
// endpoint — document names, masks, collection-group reads, commits.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { FirestoreStore, decodeFields, encodeFields, firestoreFrom, fromValue, pathOf, safeId, stateFrom, toValue, uidOf } from '../src/push/firestore.ts'
import type { FsValue } from '../src/push/firestore.ts'
import type { ServiceAccount } from '../src/push/fcm.ts'
import type { AlertState } from '../src/push/engine.ts'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SA: ServiceAccount = {
  project_id: 'lr-test',
  client_email: 'push@lr-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  token_uri: 'https://oauth2.test/token',
}
const API = 'https://firestore.test'
const ROOT = 'projects/lr-test/databases/(default)/documents'

test('codec: every JS value type round-trips through Firestore values', () => {
  const sample = {
    s: 'text',
    i: 42,
    neg: -7,
    big: 2 ** 53, // not a safe integer: travels as a double
    f: 1.5,
    nan: Number.NaN,
    inf: Infinity,
    t: true,
    n: null,
    arr: ['a', 1, false, null, { k: 'v' }],
    nested: [[1, 2], ['x']],
    map: { a: { b: { c: 'deep' } }, 'hy-phen': 'ok' },
    date: new Date('2026-12-25T00:00:00.000Z'),
  }
  const enc = encodeFields(sample)
  assert.deepEqual(enc.i, { integerValue: '42' })
  assert.deepEqual(enc.f, { doubleValue: 1.5 })
  assert.deepEqual(enc.big, { doubleValue: 2 ** 53 })
  assert.deepEqual(enc.nan, { doubleValue: 'NaN' })
  assert.deepEqual(enc.n, { nullValue: null })
  assert.deepEqual(enc.date, { timestampValue: '2026-12-25T00:00:00.000Z' })
  assert.deepEqual(enc.s, { stringValue: 'text' })
  // Firestore forbids arrays inside arrays: the inner ones become marked maps.
  const nested = enc.nested as { arrayValue: { values: FsValue[] } }
  assert.ok('mapValue' in nested.arrayValue.values[0])
  const dec = decodeFields(enc) as typeof sample
  assert.equal(dec.s, 'text')
  assert.equal(dec.i, 42)
  assert.equal(dec.neg, -7)
  assert.equal(dec.big, 2 ** 53)
  assert.equal(dec.f, 1.5)
  assert.ok(Number.isNaN(dec.nan))
  assert.equal(dec.inf, Infinity)
  assert.equal(dec.t, true)
  assert.equal(dec.n, null)
  assert.deepEqual(dec.arr, ['a', 1, false, null, { k: 'v' }])
  assert.deepEqual(dec.nested, [[1, 2], ['x']])
  assert.deepEqual(dec.map, { a: { b: { c: 'deep' } }, 'hy-phen': 'ok' })
  assert.equal(dec.date, '2026-12-25T00:00:00.000Z')
  // undefined fields are left out, not written as null.
  assert.deepEqual(Object.keys(encodeFields({ a: undefined, b: 1 })), ['b'])
})

test('codec: what Firestore itself sends back (integers as strings, doubles as numbers or words)', () => {
  assert.equal(fromValue({ integerValue: '9007199254740991' }), 9007199254740991)
  assert.equal(fromValue({ doubleValue: 'Infinity' }), Infinity)
  assert.equal(fromValue({ doubleValue: '-Infinity' }), -Infinity)
  assert.equal(fromValue({ doubleValue: 0.25 }), 0.25)
  assert.deepEqual(fromValue({ arrayValue: {} }), [])
  assert.deepEqual(fromValue({ mapValue: {} }), {})
  assert.equal(fromValue(undefined), null)
  assert.equal(toValue(undefined).hasOwnProperty('nullValue'), true)
  assert.deepEqual(toValue(10n), { integerValue: '10' })
})

test('names: paths, uids and safe document ids', () => {
  const name = ROOT + '/users/u%401/alertState/r%2F1'
  assert.deepEqual(pathOf(name), ['users', 'u%401', 'alertState', 'r%2F1'])
  assert.equal(uidOf(name), 'u@1')
  assert.equal(uidOf(ROOT + '/meta/heartbeat'), '')
  assert.equal(safeId('a/b.c'), 'a%2Fb%2Ec')
  assert.equal(safeId(''), '_')
})

test('stateFrom: an alertState document → the engine row, numbers from strings, the uid from the path', () => {
  const s = stateFrom({
    name: ROOT + '/users/u1/alertState/r1',
    fields: encodeFields({ alert_id: 'r1', sym: 'BTCUSDT', last_price: 100.5, last_state: true, last_bar: 1700000000000, fire_count: 2, ack_count: null, last_matched: ['ETHUSDT'] }),
  })!
  assert.equal(s.user_id, 'u1')
  assert.equal(s.alert_id, 'r1')
  assert.equal(s.last_price, 100.5)
  assert.equal(s.last_bar, 1700000000000)
  assert.equal(s.fire_count, 2)
  assert.equal(s.ack_count, null)
  assert.deepEqual(s.last_matched, ['ETHUSDT'])
  // Without the column: left absent, as the Supabase store does before sql/017.
  assert.ok(!('last_matched' in stateFrom({ name: ROOT + '/users/u1/alertState/r2', fields: encodeFields({ alert_id: 'r2', fire_count: 0 }) })!))
  assert.equal(stateFrom({ name: ROOT + '/meta/x', fields: {} }), null)
})

test('firestoreFrom: only with PUSH_STORE=firestore and a service account; the project id falls back to the key\'s', () => {
  assert.equal(firestoreFrom({}, SA), null)
  assert.equal(firestoreFrom({ PUSH_STORE: 'firestore' }, null), null)
  assert.equal(firestoreFrom({ PUSH_STORE: 'firestore' }, SA)?.projectId, 'lr-test')
  assert.equal(firestoreFrom({ PUSH_STORE: 'Firestore', FIREBASE_PROJECT_ID: 'other' }, SA)?.projectId, 'other')
})

// ---- the store against a stubbed REST endpoint ------------------------------------

interface Call {
  url: string
  method: string
  body: any
  auth: string
}

/** A fake Firestore: records calls, answers by route. */
function fakeFirestore(docs: Record<string, Record<string, unknown>>) {
  const calls: Call[] = []
  let tokens = 0
  const doc = (name: string) => ({ name: ROOT + '/' + name, fields: encodeFields(docs[name]), updateTime: '2026-12-25T00:00:00Z' })
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = init?.method || 'GET'
    const raw = init?.body ? String(init.body) : ''
    const body = /^[[{]/.test(raw) ? JSON.parse(raw) : raw || null
    const auth = String((init?.headers as Record<string, string>)?.authorization || '')
    calls.push({ url, method, body, auth })
    if (url === SA.token_uri) {
      tokens++
      return new Response(JSON.stringify({ access_token: 'tok' + tokens, expires_in: 3600 }), { status: 200 })
    }
    const path = url.replace(API + '/v1/', '')
    if (path.endsWith(':runQuery')) {
      const col = body.structuredQuery.from[0].collectionId
      const hits = Object.keys(docs).filter((n) => n.split('/').at(-2) === col)
      return new Response(JSON.stringify(hits.map((n) => ({ document: doc(n) }))), { status: 200 })
    }
    if (path.endsWith(':batchGet')) {
      const out = (body.documents as string[]).map((full) => {
        const n = full.replace(ROOT + '/', '')
        if (!docs[n]) return { missing: full }
        const d = doc(n)
        if (body.mask?.fieldPaths) {
          // Apply the mask the way Firestore does: only the named (possibly nested) fields.
          const fields: Record<string, FsValue> = {}
          for (const fp of body.mask.fieldPaths as string[]) {
            const segs = fp.split('.').map((s: string) => s.replace(/^`|`$/g, ''))
            let src: any = d.fields
            let dst = fields
            for (let i = 0; i < segs.length; i++) {
              const v = src?.[segs[i]]
              if (!v) break
              if (i === segs.length - 1) dst[segs[i]] = v
              else {
                dst[segs[i]] ??= { mapValue: { fields: {} } }
                dst = (dst[segs[i]] as any).mapValue.fields
                src = v.mapValue?.fields
              }
            }
          }
          return { found: { ...d, fields } }
        }
        return { found: d }
      })
      return new Response(JSON.stringify(out), { status: 200 })
    }
    if (path.endsWith(':commit')) {
      for (const w of body.writes) {
        if (w.delete) delete docs[w.delete.replace(ROOT + '/', '')]
        else if (w.update) docs[w.update.name.replace(ROOT + '/', '')] = decodeFields(w.update.fields)
      }
      return new Response(JSON.stringify({ writeResults: body.writes.map(() => ({})) }), { status: 200 })
    }
    const n = decodeURIComponent(path.replace(ROOT + '/', ''))
    if (method === 'GET') return docs[n] ? new Response(JSON.stringify(doc(n)), { status: 200 }) : new Response('{}', { status: 404 })
    return new Response('{}', { status: 400 })
  }
  return { calls, fetchFn, docs }
}

const T = Date.UTC(2026, 11, 25, 12, 0)

test('store: devices and web subscriptions come from collection-group reads, newest registration of a token wins, disabled ones skipped', async () => {
  const fs = fakeFirestore({
    'users/u1/devices/tokA': { token: 'tokA', enabled: true, last_seen: 100 },
    'users/u2/devices/tokA': { token: 'tokA', enabled: true, last_seen: 200 }, // the phone moved to u2
    'users/u1/devices/tokB': { token: 'tokB', enabled: false, last_seen: 300 },
    'users/u3/devices/tokC': { token: 'tokC', enabled: true, last_seen: 50 },
    'users/u1/webpush/h1': { endpoint: 'https://push.example/1', p256dh: 'p'.repeat(60), auth: 'a'.repeat(12), enabled: true, last_seen: 1 },
    'users/u2/webpush/h2': { endpoint: 'http://plain', p256dh: 'p', auth: 'a', enabled: true },
  })
  const store = new FirestoreStore({ projectId: 'lr-test', sa: SA }, fs.fetchFn as any, () => T, API)
  const devices = await store.devices()
  assert.deepEqual(devices.sort((a, b) => a.fcm_token.localeCompare(b.fcm_token)), [
    { user_id: 'u2', fcm_token: 'tokA' },
    { user_id: 'u3', fcm_token: 'tokC' },
  ])
  const q = fs.calls.find((c) => c.url.endsWith(':runQuery'))!
  assert.deepEqual(q.body.structuredQuery.from, [{ collectionId: 'devices', allDescendants: true }])
  assert.equal(q.auth, 'Bearer tok1')
  // One access token for the whole session, asked for with the Datastore scope.
  const tokenCall = fs.calls.find((c) => c.url === SA.token_uri)!
  const assertion = /assertion=([^&]+)/.exec(String(tokenCall.body))![1]
  const claims = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString('utf8'))
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/datastore')
  assert.equal(claims.iss, SA.client_email)
  const subs = await store.webSubs()
  assert.deepEqual(subs, [{ user_id: 'u1', endpoint: 'https://push.example/1', p256dh: 'p'.repeat(60), auth: 'a'.repeat(12) }])
  // Dropping: the dead token's own document goes, the other user's copy stays.
  await store.dropDevice('tokA')
  assert.ok(!fs.docs['users/u2/devices/tokA'])
  assert.ok(fs.docs['users/u1/devices/tokA'])
  await store.dropWebSub('https://push.example/1')
  assert.ok(!fs.docs['users/u1/webpush/h1'])
  assert.equal(fs.calls.filter((c) => c.url === SA.token_uri).length, 1)
})

test('store: alerts and prefs read only the named fields of the light settings document (hyphenated paths quoted)', async () => {
  const fs = fakeFirestore({
    'users/u1/settings/light': {
      data: { lr_alerts_v1: '[{"id":"r1"}]', 'lr-favCoins': '["BTCUSDT"]', 'lr-pinCoin': 'ETHUSDT', 'lr-theme': 'dark', 'lr-drawings-v1': 'HUGE' },
      heavy: [],
      updated_at: '2026-12-25T10:00:00.000Z',
    },
    'users/u2/settings/light': { data: {}, updated_at: '2026-12-25T11:00:00.000Z' },
  })
  const store = new FirestoreStore({ projectId: 'lr-test', sa: SA }, fs.fetchFn as any, () => T, API)
  const alerts = await store.alerts(['u1', 'u2', 'u3'])
  assert.deepEqual(alerts, [
    { user_id: 'u1', updated_at: '2026-12-25T10:00:00.000Z', alerts: '[{"id":"r1"}]' },
    { user_id: 'u2', updated_at: '2026-12-25T11:00:00.000Z', alerts: null },
  ])
  const bg = fs.calls.find((c) => c.url.endsWith(':batchGet'))!
  assert.deepEqual(bg.body.mask.fieldPaths, ['data.lr_alerts_v1', 'updated_at'])
  assert.equal(bg.body.documents[2], ROOT + '/users/u3/settings/light')
  const prefs = await store.prefs(['u1'])
  assert.deepEqual(prefs, [{ user_id: 'u1', favs: '["BTCUSDT"]', pin: 'ETHUSDT', lists: null }])
  const bg2 = fs.calls.filter((c) => c.url.endsWith(':batchGet')).at(-1)!
  assert.deepEqual(bg2.body.mask.fieldPaths, ['data.`lr-favCoins`', 'data.`lr-pinCoin`', 'data.`lr-watchlists`'])
})

test('store: states round-trip through commit (upsert), drop by rule id, meta documents', async () => {
  const fs = fakeFirestore({})
  const store = new FirestoreStore({ projectId: 'lr-test', sa: SA }, fs.fetchFn as any, () => T, API)
  const row: AlertState = {
    user_id: 'u1',
    alert_id: 'r/1',
    sym: 'BTCUSDT',
    last_price: 101.25,
    last_state: true,
    last_bar: null,
    last_checked_at: '2026-12-25T12:00:00.000Z',
    last_fired_at: null,
    last_message: 'BTC above 100',
    fire_count: 1,
    ack_count: null,
    last_matched: ['BTCUSDT'],
  }
  await store.saveStates([row, { ...row, alert_id: 'r2', last_matched: undefined }])
  const commit = fs.calls.find((c) => c.url.endsWith(':commit'))!
  assert.equal(commit.body.writes[0].update.name, ROOT + '/users/u1/alertState/r%2F1')
  assert.deepEqual(commit.body.writes[0].update.fields.last_price, { doubleValue: 101.25 })
  assert.deepEqual(commit.body.writes[0].update.fields.last_bar, { nullValue: null })
  assert.equal(commit.body.writes[0].update.fields.updated_at.stringValue, new Date(T).toISOString())
  assert.ok(!('last_matched' in commit.body.writes[1].update.fields))
  const back = await store.states(['u1'])
  assert.equal(back.length, 2)
  const r1 = back.find((s) => s.alert_id === 'r/1')!
  assert.equal(r1.user_id, 'u1')
  assert.equal(r1.last_price, 101.25)
  assert.equal(r1.last_bar, null)
  assert.deepEqual(r1.last_matched, ['BTCUSDT'])
  assert.equal(r1.fire_count, 1)
  // Users not asked for are filtered out.
  assert.deepEqual(await store.states(['u9']), [])
  await store.dropStates('u1', ['r/1'])
  assert.ok(!fs.docs['users/u1/alertState/r%2F1'])
  assert.ok(fs.docs['users/u1/alertState/r2'])
  await store.dropStates('u1', [])
  // meta: absent → null; set → read back with the value intact (nested object with numbers).
  assert.equal(await store.meta('heartbeat'), null)
  await store.setMeta('heartbeat', { at: 'now', users: 3, channels: ['fcm', 'web'] })
  const hb = await store.meta('heartbeat')
  assert.deepEqual(hb?.value, { at: 'now', users: 3, channels: ['fcm', 'web'] })
  assert.equal(hb?.updated_at, new Date(T).toISOString())
})

test('store: a 401 gets one fresh token and a retry; other errors throw with the status', async () => {
  let first = true
  const inner = fakeFirestore({ 'meta/x': { value: 1 } })
  const fetchFn = async (url: string, init?: RequestInit) => {
    if (url.includes('/meta/x') && first) {
      first = false
      return new Response('expired', { status: 401 })
    }
    if (url.includes('/meta/boom')) return new Response('nope', { status: 500 })
    return inner.fetchFn(url, init)
  }
  const store = new FirestoreStore({ projectId: 'lr-test', sa: SA }, fetchFn as any, () => T, API)
  assert.equal((await store.meta('x'))?.value, 1)
  assert.equal(inner.calls.filter((c) => c.url === SA.token_uri).length, 2)
  await assert.rejects(() => store.meta('boom'), /HTTP 500/)
})
