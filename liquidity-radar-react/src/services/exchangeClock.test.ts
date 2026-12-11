import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_OFFSET_MS,
  TIME_URL,
  __resetExchangeClock,
  acceptOffset,
  clockKnown,
  clockOffset,
  exchangeNow,
  offsetFrom,
  offsetLabel,
  sampleClock,
  serverTimeOf,
} from './exchangeClock'

afterEach(() => {
  __resetExchangeClock()
  vi.useRealTimers()
})

describe('offsetFrom', () => {
  it('reads the server against the middle of the round trip', () => {
    // Sent at 1000, answered at 1200 (rtt 200): the server's 1 100 000 was
    // taken at device time 1100.
    expect(offsetFrom(1000, 1200, 1_100_000)).toBe(1_098_900)
  })
  it('is zero when the device agrees with the server', () => {
    expect(offsetFrom(5000, 5100, 5050)).toBe(0)
  })
  it('is negative when the device runs fast', () => {
    expect(offsetFrom(20_000, 20_000, 0)).toBe(-20_000)
  })
})

describe('acceptOffset', () => {
  it('rounds a plausible sample', () => {
    expect(acceptOffset(0, 1234.6)).toBe(1235)
    expect(acceptOffset(99, -3.2)).toBe(-3)
  })
  it('keeps the previous offset on an absurd answer', () => {
    expect(acceptOffset(250, MAX_OFFSET_MS + 1)).toBe(250)
    expect(acceptOffset(250, -(MAX_OFFSET_MS + 1))).toBe(250)
    expect(acceptOffset(250, MAX_OFFSET_MS)).toBe(MAX_OFFSET_MS)
  })
  it('keeps the previous offset on a non-number', () => {
    expect(acceptOffset(250, NaN)).toBe(250)
    expect(acceptOffset(250, Infinity)).toBe(250)
    expect(acceptOffset(250, '12')).toBe(250)
    expect(acceptOffset(250, undefined)).toBe(250)
  })
})

describe('serverTimeOf', () => {
  it('reads Binance’s reply', () => {
    expect(serverTimeOf({ serverTime: 1_700_000_000_000 })).toBe(1_700_000_000_000)
  })
  it('rejects anything else', () => {
    expect(serverTimeOf(null)).toBeNull()
    expect(serverTimeOf('x')).toBeNull()
    expect(serverTimeOf({})).toBeNull()
    expect(serverTimeOf({ serverTime: '1' })).toBeNull()
    expect(serverTimeOf({ serverTime: 0 })).toBeNull()
    expect(serverTimeOf({ serverTime: NaN })).toBeNull()
  })
})

describe('sampleClock', () => {
  it('starts at offset 0, unknown', () => {
    expect(clockOffset()).toBe(0)
    expect(clockKnown()).toBe(false)
    const d = Date.now()
    expect(Math.abs(exchangeNow() - d)).toBeLessThan(50)
  })

  it('measures the offset and exchangeNow follows it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    // The device is 20 s fast: the server reads 20 s less, after a 100 ms trip.
    const fetchTime = vi.fn(async (url: string) => {
      expect(url).toBe(TIME_URL)
      vi.setSystemTime(1_000_100)
      return { serverTime: 1_000_050 - 20_000 }
    })
    expect(await sampleClock(fetchTime)).toBe(true)
    expect(clockOffset()).toBe(-20_000)
    expect(clockKnown()).toBe(true)
    expect(exchangeNow()).toBe(1_000_100 - 20_000)
  })

  it('keeps the previous offset when the request fails', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    await sampleClock(async () => ({ serverTime: 1_000_000 + 300 }))
    expect(clockOffset()).toBe(300)
    expect(await sampleClock(async () => Promise.reject(new Error('HTTP 503')))).toBe(false)
    expect(clockOffset()).toBe(300)
    expect(clockKnown()).toBe(true)
  })

  it('keeps the previous offset on a malformed body', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    await sampleClock(async () => ({ serverTime: 1_000_000 + 300 }))
    expect(await sampleClock(async () => ({ code: -1 }))).toBe(false)
    expect(await sampleClock(async () => 'nope')).toBe(false)
    expect(clockOffset()).toBe(300)
  })

  it('ignores an answer more than an hour off and stays unknown', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    expect(await sampleClock(async () => ({ serverTime: 1_000_000 + 2 * MAX_OFFSET_MS }))).toBe(false)
    expect(clockOffset()).toBe(0)
    expect(clockKnown()).toBe(false)
  })
})

describe('offsetLabel', () => {
  it('says unknown before a sample', () => {
    expect(offsetLabel(0, false)).toBe('unknown')
  })
  it('signs and rounds to a tenth', () => {
    expect(offsetLabel(0, true)).toBe('0.0 s')
    expect(offsetLabel(340, true)).toBe('+0.3 s')
    expect(offsetLabel(-20_000, true)).toBe('−20.0 s')
    expect(offsetLabel(123_456, true)).toBe('+123 s')
  })
})
