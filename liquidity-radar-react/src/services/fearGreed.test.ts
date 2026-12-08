// services/fearGreed: one alternative.me request feeds the header (today) and
// the Home history (30 days). The getter is injected through resetFearGreed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FNG_TTL_MS, FNG_URL, fearGreed, parseFng, resetFearGreed } from './fearGreed'

const answer = (n = 30, first = 61) => ({
  name: 'Fear and Greed Index',
  data: Array.from({ length: n }, (_, i) => ({
    value: String(first - i),
    value_classification: 'Greed',
    timestamp: String(1_700_000_000 - i * 86_400),
  })),
})

describe('fearGreed', () => {
  let getter: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    getter = vi.fn(() => Promise.resolve(answer()))
    resetFearGreed(getter as unknown as (url: string) => Promise<unknown>)
  })
  afterEach(() => {
    resetFearGreed()
  })

  it('parseFng keeps the data rows and rejects anything else', () => {
    expect(parseFng(answer(3))).toHaveLength(3)
    expect(parseFng({ data: [{ value: '1', timestamp: '2' }, null, 3] })).toHaveLength(1)
    expect(parseFng(null)).toEqual([])
    expect(parseFng({ data: 'x' })).toEqual([])
    expect(parseFng(undefined)).toEqual([])
  })

  it('asks for 30 days once; today is the first row', async () => {
    const rows = await fearGreed()
    expect(getter).toHaveBeenCalledTimes(1)
    expect(getter).toHaveBeenCalledWith(FNG_URL)
    expect(FNG_URL).toContain('limit=30')
    expect(rows).toHaveLength(30)
    expect(rows[0].value).toBe('61')
  })

  it('shares one in-flight request and the cached answer afterwards', async () => {
    const [a, b] = await Promise.all([fearGreed(), fearGreed()])
    expect(getter).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
    const c = await fearGreed()
    expect(getter).toHaveBeenCalledTimes(1)
    expect(c).toBe(a)
  })

  it('refetches after the TTL and when a caller wants fresher data', async () => {
    await fearGreed()
    vi.advanceTimersByTime(FNG_TTL_MS - 1)
    await fearGreed()
    expect(getter).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2)
    await fearGreed()
    expect(getter).toHaveBeenCalledTimes(2)
    await fearGreed(0)
    expect(getter).toHaveBeenCalledTimes(3)
  })

  it('returns an empty answer without caching it', async () => {
    getter.mockImplementationOnce(() => Promise.resolve({ data: [] }))
    expect(await fearGreed()).toEqual([])
    const rows = await fearGreed()
    expect(getter).toHaveBeenCalledTimes(2)
    expect(rows).toHaveLength(30)
  })

  it('rejects on a network failure and recovers on the next call', async () => {
    getter.mockImplementationOnce(() => Promise.reject(new Error('network')))
    await expect(fearGreed()).rejects.toThrow('network')
    expect(await fearGreed()).toHaveLength(30)
    expect(getter).toHaveBeenCalledTimes(2)
  })
})
