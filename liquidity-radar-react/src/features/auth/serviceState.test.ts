// The account service's health (features/auth/serviceState.ts): what counts
// as "restricted", the fetch observer, the throttled probe and the backoff.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PROBE_EVERY_MS,
  backoffMs,
  getAuthServiceState,
  isRestrictedFirebaseCode,
  isRestrictedStatus,
  noteAuthResponse,
  observedFetch,
  onAuthServiceState,
  probeAuthService,
  resetAuthServiceState,
} from './serviceState'
import { guardedStorage } from './supabase'

afterEach(() => resetAuthServiceState())

describe('service state', () => {
  it('402 (egress quota), 429 and 5xx are the service; other 4xx are the request', () => {
    expect(isRestrictedStatus(402)).toBe(true)
    expect(isRestrictedStatus(429)).toBe(true)
    expect(isRestrictedStatus(503)).toBe(true)
    expect(isRestrictedStatus(401)).toBe(false)
    expect(isRestrictedStatus(400)).toBe(false)
    expect(isRestrictedStatus(200)).toBe(false)
  })
  it('moves between ok and restricted and tells listeners once per change', () => {
    const seen: string[] = []
    const off = onAuthServiceState((s) => seen.push(s))
    expect(getAuthServiceState()).toBe('unknown')
    noteAuthResponse(402, '{"message":"exceed_egress_quota"}')
    noteAuthResponse(402)
    expect(getAuthServiceState()).toBe('restricted')
    noteAuthResponse(401)
    expect(getAuthServiceState()).toBe('ok')
    noteAuthResponse(200)
    expect(seen).toEqual(['restricted', 'restricted', 'ok'])
    off()
  })
  it('Firebase quota / availability codes count, user mistakes do not', () => {
    expect(isRestrictedFirebaseCode('auth/quota-exceeded')).toBe(true)
    expect(isRestrictedFirebaseCode('resource-exhausted')).toBe(true)
    expect(isRestrictedFirebaseCode('firestore/unavailable')).toBe(true)
    expect(isRestrictedFirebaseCode('auth/wrong-password')).toBe(false)
    expect(isRestrictedFirebaseCode('permission-denied')).toBe(false)
  })
  it('backs off 30 s → 1 → 2 → 4 → 8 min and caps at 10', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000])
  })
})

describe('observedFetch', () => {
  it('reports Supabase auth / rest answers and leaves other hosts alone', async () => {
    const base = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/auth/v1/token')) return new Response('{"message":"exceed_egress_quota"}', { status: 402 })
      if (url.includes('/storage/v1/')) return new Response('', { status: 500 })
      return new Response('{}', { status: 200 })
    })
    const f = observedFetch(base as unknown as typeof fetch)
    await f('https://abc.supabase.co/storage/v1/object')
    expect(getAuthServiceState()).toBe('unknown')
    const r = await f('https://abc.supabase.co/auth/v1/token?grant_type=refresh_token')
    expect(r.status).toBe(402)
    // The body is still readable by the caller (we read a clone).
    expect(await r.text()).toContain('exceed_egress_quota')
    expect(getAuthServiceState()).toBe('restricted')
    await f(new URL('https://abc.supabase.co/rest/v1/user_settings'))
    expect(getAuthServiceState()).toBe('ok')
  })
})

describe('probeAuthService', () => {
  it('asks /auth/v1/health at most once per five minutes, unless forced', async () => {
    const urls: string[] = []
    const f = vi.fn(async (url: RequestInfo | URL) => {
      urls.push(String(url))
      return new Response('{"message":"exceed_egress_quota"}', { status: 402 })
    })
    expect(await probeAuthService('https://abc.supabase.co/', 'anon', { fetchFn: f as unknown as typeof fetch, now: 1000 })).toBe('restricted')
    expect(f).toHaveBeenCalledTimes(1)
    expect(urls[0]).toBe('https://abc.supabase.co/auth/v1/health')
    await probeAuthService('https://abc.supabase.co', 'anon', { fetchFn: f as unknown as typeof fetch, now: 1000 + PROBE_EVERY_MS - 1 })
    expect(f).toHaveBeenCalledTimes(1)
    const ok = vi.fn(async () => new Response('{"name":"GoTrue"}', { status: 200 }))
    // Forced: probes now (and restarts the five-minute clock).
    expect(await probeAuthService('https://abc.supabase.co', 'anon', { fetchFn: ok, now: 1000 + PROBE_EVERY_MS - 1, force: true })).toBe('ok')
    expect(await probeAuthService('https://abc.supabase.co', 'anon', { fetchFn: ok, now: 1000 + PROBE_EVERY_MS + 1 })).toBe('ok')
    expect(ok).toHaveBeenCalledTimes(1)
    expect(await probeAuthService('https://abc.supabase.co', 'anon', { fetchFn: ok, now: 1000 + 2 * PROBE_EVERY_MS })).toBe('ok')
    expect(ok).toHaveBeenCalledTimes(2)
  })
  it('a network error says nothing about the service; no URL answers the current state', async () => {
    noteAuthResponse(402)
    const f = vi.fn(async () => { throw new TypeError('offline') })
    expect(await probeAuthService('https://abc.supabase.co', '', { fetchFn: f, force: true })).toBe('restricted')
    expect(await probeAuthService('', '', { fetchFn: f, force: true })).toBe('restricted')
    expect(f).toHaveBeenCalledTimes(1)
  })
})

describe('guardedStorage (the Supabase session during an outage)', () => {
  it('keeps the stored session while the service is restricted, unless the user signs out', () => {
    let userSignOut = false
    const s = guardedStorage(() => userSignOut || getAuthServiceState() !== 'restricted')
    s.setItem('sb-abc-auth-token', '{"refresh_token":"r"}')
    noteAuthResponse(402)
    s.removeItem('sb-abc-auth-token')
    expect(s.getItem('sb-abc-auth-token')).toBe('{"refresh_token":"r"}')
    userSignOut = true
    s.removeItem('sb-abc-auth-token')
    expect(s.getItem('sb-abc-auth-token')).toBeNull()
    // Healthy service: a real sign-out (expired refresh token) is honoured.
    userSignOut = false
    s.setItem('sb-abc-auth-token', 'x')
    noteAuthResponse(400)
    s.removeItem('sb-abc-auth-token')
    expect(s.getItem('sb-abc-auth-token')).toBeNull()
  })
})
