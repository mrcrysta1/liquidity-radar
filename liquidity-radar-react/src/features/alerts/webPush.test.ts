// Background alerts, the browser half (webPush.ts): the state machine and the
// enable / disable / resume flows against stand-ins for the browser (PushEnv)
// and the server (PushIo) — no real permission prompt, worker or Supabase.
import { describe, expect, it, vi } from 'vitest'
import { NOT_SIGNED_IN, disable, enable, fetchVapidKey, getState, keyBytes, resume, rowFrom, sameKey, stateFrom } from './webPush'
import type { PushEnv, PushIo, RegisterRow } from './webPush'
import { serverJudged } from './serverJudged'

vi.mock('../auth/session', () => ({
  getAuth: () => ({ status: 'user', user: { id: 'u1' } }),
  subscribeAuth: () => () => {},
  getAccessToken: async () => null,
  registerWebPush: async () => {},
  unregisterWebPush: async () => {},
  loadAlertStates: async () => [],
}))

const KEY = 'B' + 'A'.repeat(86)
const OTHER = 'B' + 'B'.repeat(86)

/** A fake PushSubscription: endpoint, keys and the key it was made with. */
function fakeSub(endpoint = 'https://push.example/one', key: string | null = KEY) {
  const sub = {
    endpoint,
    options: { applicationServerKey: key ? keyBytes(key).buffer : null },
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint, keys: { p256dh: 'p'.repeat(87), auth: 'a'.repeat(22) } }),
  }
  return sub as unknown as PushSubscription & { unsubscribe: ReturnType<typeof vi.fn> }
}

/** A browser with a worker; `sub` is what pushManager already holds. */
function env(o: { permission?: NotificationPermission; sub?: PushSubscription | null; supported?: boolean; reg?: boolean; ask?: NotificationPermission } = {}) {
  let current: PushSubscription | null = o.sub ?? null
  let permission = o.permission ?? 'default'
  const subscribe = vi.fn(async (opts: PushSubscriptionOptionsInit) => {
    current = fakeSub('https://push.example/new', KEY)
    ;(current as unknown as { options: unknown }).options = opts
    return current
  })
  const reg = { active: {}, pushManager: { getSubscription: async () => current, subscribe } } as unknown as ServiceWorkerRegistration
  const e: PushEnv = {
    supported: o.supported ?? true,
    permission: () => permission,
    requestPermission: vi.fn(async () => (permission = o.ask ?? 'granted')),
    registration: async () => (o.reg === false ? null : reg),
    ua: 'TestBrowser/1',
  }
  return { env: e, subscribe, current: () => current }
}

function io(o: { signedIn?: boolean; key?: string | null } = {}) {
  const rows: RegisterRow[] = []
  const removed: string[] = []
  const i: PushIo = {
    signedIn: () => o.signedIn ?? true,
    vapidKey: async () => (o.key === undefined ? KEY : o.key),
    register: async (row) => {
      rows.push(row)
    },
    unregister: async (ep) => {
      removed.push(ep)
    },
  }
  return { io: i, rows, removed }
}

describe('state', () => {
  it('reads unsupported, denied, off, on from the three facts', () => {
    expect(stateFrom({ supported: false, permission: 'granted', subscribed: true })).toBe('unsupported')
    expect(stateFrom({ supported: true, permission: 'denied', subscribed: false })).toBe('denied')
    expect(stateFrom({ supported: true, permission: 'default', subscribed: false })).toBe('off')
    expect(stateFrom({ supported: true, permission: 'granted', subscribed: false })).toBe('off')
    expect(stateFrom({ supported: true, permission: 'granted', subscribed: true })).toBe('on')
  })
  it('getState asks the worker only once permission is granted', async () => {
    expect(await getState(env({ supported: false }).env)).toBe('unsupported')
    expect(await getState(env({ permission: 'denied', sub: fakeSub() }).env)).toBe('denied')
    expect(await getState(env({ permission: 'default', sub: fakeSub() }).env)).toBe('off')
    expect(await getState(env({ permission: 'granted' }).env)).toBe('off')
    expect(await getState(env({ permission: 'granted', sub: fakeSub() }).env)).toBe('on')
    expect(await getState(env({ permission: 'granted', sub: fakeSub(), reg: false }).env)).toBe('off')
  })
})

describe('keys and rows', () => {
  it('decodes a base64url key to 65 bytes starting with 0x04 and compares it to a subscription key', () => {
    const b = keyBytes('BA' + 'A'.repeat(85))
    expect(b.length).toBe(65)
    expect(b[0]).toBe(4)
    expect(sameKey(keyBytes(KEY).buffer as ArrayBuffer, KEY)).toBe(true)
    expect(sameKey(keyBytes(OTHER).buffer as ArrayBuffer, KEY)).toBe(false)
    expect(sameKey(null, KEY)).toBe(true)
  })
  it('turns a subscription into the register_web_push arguments, or null without keys', () => {
    expect(rowFrom({ endpoint: 'https://push.example/x', keys: { p256dh: 'P', auth: 'A' } }, 'UA ' + 'x'.repeat(300))).toEqual({
      p_endpoint: 'https://push.example/x',
      p_p256dh: 'P',
      p_auth: 'A',
      p_ua: ('UA ' + 'x'.repeat(300)).slice(0, 200),
    })
    expect(rowFrom({ endpoint: 'https://push.example/x' }, 'ua')).toBeNull()
    expect(rowFrom({ endpoint: 'http://plain', keys: { p256dh: 'P', auth: 'A' } }, 'ua')).toBeNull()
  })
  it('fetchVapidKey takes only a well-formed public key from /api/public-config', async () => {
    const f = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
    expect(await fetchVapidKey(f({ supabaseUrl: 'x', vapidPublicKey: KEY }))).toBe(KEY)
    expect(await fetchVapidKey(f({ supabaseUrl: 'x' }))).toBeNull()
    expect(await fetchVapidKey(f({ vapidPublicKey: 'short' }))).toBeNull()
    expect(await fetchVapidKey(f({ error: 'not_configured' }, 503))).toBeNull()
    expect(await fetchVapidKey((async () => { throw new TypeError('offline') }) as unknown as typeof fetch)).toBeNull()
  })
})

describe('enable', () => {
  it('needs a capable browser and a signed-in user before it asks for anything', async () => {
    const e = env({ supported: false })
    expect(await enable(e.env, io().io)).toEqual({ ok: false, reason: 'This browser cannot receive push notifications' })
    const e2 = env()
    expect(await enable(e2.env, io({ signedIn: false }).io)).toEqual({ ok: false, reason: NOT_SIGNED_IN })
    expect(e2.env.requestPermission).not.toHaveBeenCalled()
  })
  it('asks permission, subscribes with the server key and registers the row', async () => {
    const e = env()
    const s = io()
    expect(await enable(e.env, s.io)).toEqual({ ok: true })
    expect(e.env.requestPermission).toHaveBeenCalledTimes(1)
    expect(e.subscribe).toHaveBeenCalledTimes(1)
    const opts = e.subscribe.mock.calls[0][0]
    expect(opts.userVisibleOnly).toBe(true)
    expect(new Uint8Array(opts.applicationServerKey as ArrayBuffer)).toEqual(keyBytes(KEY))
    expect(s.rows).toEqual([{ p_endpoint: 'https://push.example/new', p_p256dh: 'p'.repeat(87), p_auth: 'a'.repeat(22), p_ua: 'TestBrowser/1' }])
  })
  it('stops on a refused prompt, a missing server key or no worker', async () => {
    expect((await enable(env({ ask: 'denied' }).env, io().io)) as { reason: string }).toMatchObject({ ok: false, reason: /blocked/ })
    expect(await enable(env({ permission: 'granted' }).env, io({ key: null }).io)).toMatchObject({ ok: false, reason: /no push key/ })
    expect(await enable(env({ permission: 'granted', reg: false }).env, io().io)).toMatchObject({ ok: false, reason: /service worker/ })
  })
  it('keeps a subscription made with the same key (re-registers it) and replaces one made with another key', async () => {
    const same = fakeSub('https://push.example/same', KEY)
    const e = env({ permission: 'granted', sub: same })
    const s = io()
    expect(await enable(e.env, s.io)).toEqual({ ok: true })
    expect(e.subscribe).not.toHaveBeenCalled()
    expect(same.unsubscribe).not.toHaveBeenCalled()
    expect(s.rows[0].p_endpoint).toBe('https://push.example/same')

    const old = fakeSub('https://push.example/old', OTHER)
    const e2 = env({ permission: 'granted', sub: old })
    const s2 = io()
    expect(await enable(e2.env, s2.io)).toEqual({ ok: true })
    expect(old.unsubscribe).toHaveBeenCalledTimes(1)
    expect(e2.subscribe).toHaveBeenCalledTimes(1)
    expect(s2.rows[0].p_endpoint).toBe('https://push.example/new')
  })
  it('reports a failed save as a reason, not a throw', async () => {
    const s = io()
    s.io.register = async () => {
      throw new Error('permission denied for table')
    }
    expect(await enable(env().env, s.io)).toMatchObject({ ok: false, reason: /Could not save.*permission denied/ })
  })
})

describe('disable and resume', () => {
  it('disable unsubscribes and deletes the row; nothing to do without a subscription', async () => {
    const sub = fakeSub('https://push.example/one')
    const e = env({ permission: 'granted', sub })
    const s = io()
    await disable(e.env, s.io)
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1)
    expect(s.removed).toEqual(['https://push.example/one'])
    const s2 = io()
    await disable(env({ permission: 'granted' }).env, s2.io)
    expect(s2.removed).toEqual([])
  })
  it('resume re-registers an existing subscription for the signed-in user, and only then', async () => {
    const e = env({ permission: 'granted', sub: fakeSub('https://push.example/kept') })
    const s = io()
    await resume(e.env, s.io)
    expect(s.rows.map((r) => r.p_endpoint)).toEqual(['https://push.example/kept'])
    const s2 = io()
    await resume(env({ permission: 'granted' }).env, s2.io)
    expect(s2.rows).toEqual([])
    const s3 = io()
    await resume(env({ permission: 'default', sub: fakeSub() }).env, s3.io)
    expect(s3.rows).toEqual([])
  })
})

describe('serverJudged (mirror of the worker’s serverJudges)', () => {
  it('price, technical, cond, deriv (not liquidation cascades) and watchlist rules on Binance markets', () => {
    const r = (o: Partial<Parameters<typeof serverJudged>[0]>) => serverJudged({ kind: 'price', sym: 'BTCUSDT', ...o })
    expect(r({})).toBe(true)
    expect(r({ kind: 'technical' })).toBe(true)
    expect(r({ sym: 'XAUUSD' })).toBe(true)
    expect(r({ sym: 'AAPL' })).toBe(false)
    expect(r({ sym: 'BTCUSDT/ETHUSDT' })).toBe(false)
    expect(r({ sym: undefined })).toBe(false)
    expect(r({ kind: 'watchlist', sym: undefined })).toBe(true)
    expect(r({ kind: 'cond' })).toBe(true)
    expect(r({ kind: 'deriv', condition: 'funding_above' })).toBe(true)
    expect(r({ kind: 'deriv', condition: 'liq_total' })).toBe(false)
    expect(r({ kind: 'deriv', sym: 'BTCUSDT/ETHUSDT' })).toBe(false)
  })
})
