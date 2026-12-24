// The service worker's push handlers (public/sw.js), run as a script inside
// a stand-in worker global: a push shows the payload's notification, a tap
// focuses an open app window and tells it the market, or opens the app on it.
import { describe, expect, it, vi } from 'vitest'
// The worker's source as text (Vite's ?raw), run below as a plain script.
import SW from '../../../public/sw.js?raw'

/** The worker's `self` with what sw.js touches; returns the registered listeners. */
function boot(windows: Array<{ url: string; focus?: () => void; postMessage?: (m: unknown) => void }> = []) {
  const listeners: Record<string, (e: unknown) => void> = {}
  const showNotification = vi.fn(async () => {})
  const openWindow = vi.fn(async () => null)
  const self = {
    location: { origin: 'https://liquidity-radar-seven.vercel.app' },
    registration: { showNotification },
    clients: { matchAll: async () => windows, openWindow, claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      listeners[type] = fn
    },
  }
  // sw.js reaches its globals as `self.…`, `caches` and `fetch`: hand them in as parameters.
  new Function('self', 'caches', 'fetch', SW)(self, { open: async () => ({}), keys: async () => [], match: async () => undefined }, async () => new Response(''))
  return { listeners, showNotification, openWindow }
}

const pushEvent = (payload: unknown) => {
  const waits: Promise<unknown>[] = []
  const data = payload === null ? null : { json: () => JSON.parse(String(payload)), text: () => String(payload) }
  return { e: { data, waitUntil: (p: Promise<unknown>) => waits.push(p) }, done: () => Promise.all(waits) }
}

describe('sw.js push', () => {
  it('shows the server payload with its tag, data and renotify', async () => {
    const w = boot()
    const payload = { title: 'BTCUSDT crosses above 100', body: 'now $101', tag: 'alert-r1', data: { sym: 'BTCUSDT', url: '/?sym=BTCUSDT' } }
    const p = pushEvent(JSON.stringify(payload))
    w.listeners.push(p.e)
    await p.done()
    expect(w.showNotification).toHaveBeenCalledTimes(1)
    const [title, opts] = w.showNotification.mock.calls[0] as unknown as [string, NotificationOptions & { renotify: boolean }]
    expect(title).toBe(payload.title)
    expect(opts).toMatchObject({ body: 'now $101', tag: 'alert-r1', renotify: true, icon: '/icon-192.png', data: payload.data })
  })
  it('falls back to a plain-text body and a default title when the payload is not JSON', async () => {
    const w = boot()
    const p = pushEvent('hello')
    w.listeners.push(p.e)
    await p.done()
    const [title, opts] = w.showNotification.mock.calls[0] as unknown as [string, NotificationOptions]
    expect(title).toBe('Liquidity Radar')
    expect(opts.body).toBe('hello')
    expect(opts.tag).toBe('lr-alert')
    const w2 = boot()
    const p2 = pushEvent(null)
    w2.listeners.push(p2.e)
    await p2.done()
    expect(w2.showNotification).toHaveBeenCalledTimes(1)
  })
})

describe('sw.js notificationclick', () => {
  const click = (data: unknown) => {
    const waits: Promise<unknown>[] = []
    const close = vi.fn()
    return { e: { notification: { data, close }, waitUntil: (p: Promise<unknown>) => waits.push(p) }, done: () => Promise.all(waits), close }
  }
  it('focuses an open app window and tells it the market', async () => {
    const focus = vi.fn(async () => {})
    const postMessage = vi.fn()
    const w = boot([
      { url: 'https://other.example/' , focus, postMessage },
      { url: 'https://liquidity-radar-seven.vercel.app/?x=1', focus, postMessage },
    ])
    const c = click({ sym: 'ETHUSDT', url: '/?sym=ETHUSDT' })
    w.listeners.notificationclick(c.e)
    await c.done()
    expect(c.close).toHaveBeenCalled()
    expect(postMessage).toHaveBeenCalledWith({ type: 'lr:open', sym: 'ETHUSDT', url: '/?sym=ETHUSDT' })
    expect(focus).toHaveBeenCalledTimes(1)
    expect(w.openWindow).not.toHaveBeenCalled()
  })
  it('opens the app on the alert’s own path when no window is left; foreign URLs fall back to /', async () => {
    const w = boot()
    const c = click({ sym: 'ETHUSDT', url: '/?sym=ETHUSDT' })
    w.listeners.notificationclick(c.e)
    await c.done()
    expect(w.openWindow).toHaveBeenCalledWith('/?sym=ETHUSDT')
    const w2 = boot()
    const c2 = click({ url: 'https://evil.example/' })
    w2.listeners.notificationclick(c2.e)
    await c2.done()
    expect(w2.openWindow).toHaveBeenCalledWith('/')
    const w3 = boot()
    const c3 = click(undefined)
    w3.listeners.notificationclick(c3.e)
    await c3.done()
    expect(w3.openWindow).toHaveBeenCalledWith('/')
  })
})
