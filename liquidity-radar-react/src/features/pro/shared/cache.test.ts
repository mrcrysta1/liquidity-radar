// The Pro Desk's shared TTL + in-flight cache: one fetch per key per window,
// concurrent callers share the promise, failures are not pinned.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../api/client', () => ({
  jget: vi.fn((url: string) => Promise.resolve({ url })),
}))

import { jget } from '../../../api/client'
import { cacheStats, cached, cachedGet, clearCache } from './cache'

// Microtasks only: timers are faked below, so the rejection bookkeeping
// (a .then on the load promise) is what has to settle, not a timer.
const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

describe('pro shared cache', () => {
  beforeEach(() => {
    clearCache()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs the loader once per TTL and shares the promise with concurrent callers', async () => {
    const load = vi.fn(() => Promise.resolve(42))
    const a = cached('k', 1000, load)
    const b = cached('k', 1000, load)
    expect(a).toBe(b)
    expect(await a).toBe(42)
    expect(load).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(999)
    expect(await cached('k', 1000, load)).toBe(42)
    expect(load).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2)
    await cached('k', 1000, load)
    expect(load).toHaveBeenCalledTimes(2)
    expect(cacheStats()).toEqual({ hits: 2, misses: 2, keys: 1 })
  })

  it('does not keep a rejection, so the next caller retries at once', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('ok')
    await expect(cached('k', 60_000, load)).rejects.toThrow('down')
    await flush()
    expect(await cached('k', 60_000, load)).toBe('ok')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('with failTtlMs a rejection is served until that window ends', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('ok')
    const opts = { failTtlMs: 5000 }
    await expect(cached('k', 60_000, load, opts)).rejects.toThrow('down')
    await flush()
    await expect(cached('k', 60_000, load, opts)).rejects.toThrow('down')
    expect(load).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5001)
    expect(await cached('k', 60_000, load, opts)).toBe('ok')
  })

  it('a loader that throws synchronously rejects instead of escaping', async () => {
    await expect(
      cached('k', 1000, () => {
        throw new Error('sync')
      }),
    ).rejects.toThrow('sync')
  })

  it('keys are independent', async () => {
    const load = vi.fn((v: number) => () => Promise.resolve(v))
    expect(await cached('a', 1000, load(1))).toBe(1)
    expect(await cached('b', 1000, load(2))).toBe(2)
  })

  it('cachedGet goes through jget once per URL per TTL and passes the options on', async () => {
    const url = 'https://fapi.binance.com/fapi/v1/ticker/24hr'
    await cachedGet(url, 30_000, { to: 20_000 })
    await cachedGet(url, 30_000, { to: 20_000 })
    expect(jget).toHaveBeenCalledTimes(1)
    expect(jget).toHaveBeenCalledWith(url, { to: 20_000 })
  })
})
