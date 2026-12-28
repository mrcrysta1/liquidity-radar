// Which account backend the app picks, from the build and from the live
// /api/public-config (features/auth/config.ts).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RUNTIME_CFG_KEY, SITE_HOST, chooseBackend, configFrom, knownConfig, parseFirebaseConfig, resolveAuthConfig, withSiteAuthDomain } from './config'

describe('withSiteAuthDomain', () => {
  const cfg = { apiKey: 'k', authDomain: 'lr-test.firebaseapp.com', projectId: 'lr-test', appId: '1:2:web:3' }
  it('makes the site its own auth domain (the /__/auth proxy serves the helper first-party)', () => {
    expect(withSiteAuthDomain(cfg, SITE_HOST).authDomain).toBe(SITE_HOST)
    expect(withSiteAuthDomain(cfg, SITE_HOST.toUpperCase()).authDomain).toBe(SITE_HOST)
  })
  it('leaves other hosts (the Android app, previews, localhost) on the config domain', () => {
    expect(withSiteAuthDomain(cfg, '')).toBe(cfg)
    expect(withSiteAuthDomain(cfg, 'localhost:5173')).toBe(cfg)
    expect(withSiteAuthDomain(cfg, 'liquidity-radar-abc123.vercel.app')).toBe(cfg)
  })
})

const FB = { apiKey: 'AIzaSyTest', authDomain: 'lr-test.firebaseapp.com', projectId: 'lr-test', appId: '1:2:web:3', messagingSenderId: '2' }

const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

afterEach(() => {
  localStorage.clear()
})

describe('parseFirebaseConfig', () => {
  it('reads the console JSON (string or object) and keeps only the known fields', () => {
    expect(parseFirebaseConfig(JSON.stringify({ ...FB, storageBucket: 'x' }))).toEqual(FB)
    expect(parseFirebaseConfig(FB)).toEqual(FB)
  })
  it('refuses incomplete or odd configs', () => {
    expect(parseFirebaseConfig('')).toBeNull()
    expect(parseFirebaseConfig('not json')).toBeNull()
    expect(parseFirebaseConfig({ ...FB, projectId: '' })).toBeNull()
    expect(parseFirebaseConfig({ ...FB, authDomain: 'evil.com/path' })).toBeNull()
    expect(parseFirebaseConfig({ ...FB, apiKey: 'has space' })).toBeNull()
  })
})

describe('chooseBackend', () => {
  it('prefers Firebase when present, else Supabase, else nothing', () => {
    expect(chooseBackend({ firebase: true, supabase: true })).toBe('firebase')
    expect(chooseBackend({ firebase: false, supabase: true })).toBe('supabase')
    expect(chooseBackend({ firebase: false, supabase: false })).toBeNull()
  })
  it('honours an explicit choice only when that backend is configured', () => {
    expect(chooseBackend({ authBackend: 'supabase', firebase: true, supabase: true })).toBe('supabase')
    expect(chooseBackend({ authBackend: 'SUPABASE ', firebase: true, supabase: true })).toBe('supabase')
    expect(chooseBackend({ authBackend: 'supabase', firebase: true, supabase: false })).toBe('firebase')
    expect(chooseBackend({ authBackend: 'firebase', firebase: false, supabase: true })).toBe('supabase')
    expect(chooseBackend({ authBackend: 'nonsense', firebase: true, supabase: true })).toBe('firebase')
  })
})

describe('runtime config', () => {
  it('folds a fetched public-config into a choice and caches it', async () => {
    vi.stubGlobal('fetch', vi.fn(json({ supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon', firebase: FB, authBackend: 'firebase' })))
    const cfg = await resolveAuthConfig({ now: 1000 })
    expect(cfg.backend).toBe('firebase')
    expect(cfg.firebase).toEqual(FB)
    expect(cfg.supabase).toEqual({ url: 'https://abc.supabase.co', key: 'anon' })
    const cached = JSON.parse(localStorage.getItem(RUNTIME_CFG_KEY)!)
    expect(cached.at).toBe(1000)
    expect(cached.firebase.projectId).toBe('lr-test')
    // Known without a round trip from now on.
    expect(knownConfig().backend).toBe('firebase')
    // Fresh cache: no second fetch.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network') }))
    expect((await resolveAuthConfig({ now: 1000 + 60_000 })).backend).toBe('firebase')
  })
  it('a Supabase-only public-config picks Supabase; AUTH_BACKEND=supabase keeps it even with Firebase present', () => {
    expect(configFrom({ supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon' }).backend).toBe('supabase')
    expect(configFrom({ supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon', firebase: FB, authBackend: 'supabase' }).backend).toBe('supabase')
    expect(configFrom({ supabaseUrl: 'http://insecure', supabaseAnonKey: 'anon' }).backend).toBeNull()
    expect(configFrom(null).backend).toBeNull()
  })
  it('a failed fetch falls back to what is known and never throws', async () => {
    localStorage.setItem(RUNTIME_CFG_KEY, JSON.stringify({ at: 0, firebase: FB }))
    vi.stubGlobal('fetch', vi.fn(json({ error: 'nope' }, 503)))
    const cfg = await resolveAuthConfig({ now: 10 * 60 * 60_000 })
    expect(cfg.backend).toBe('firebase')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    expect((await resolveAuthConfig({ now: 20 * 60 * 60_000 })).backend).toBe('firebase')
  })
  it('an expired cache is refetched', async () => {
    localStorage.setItem(RUNTIME_CFG_KEY, JSON.stringify({ at: 0, supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon' }))
    const f = vi.fn(json({ firebase: FB }))
    vi.stubGlobal('fetch', f)
    const cfg = await resolveAuthConfig({ now: 2 * 60 * 60_000 })
    expect(f).toHaveBeenCalledTimes(1)
    expect(cfg.backend).toBe('firebase')
  })
})
