// sync.ts: the light / heavy split of the synced keys, the database helpers
// with their whole-row fallback, and the write hook's debounce.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let hook: ((key: string) => void) | null = null
vi.mock('../../services/storage', () => ({
  setStorageWriteHook: (fn: ((key: string) => void) | null) => {
    hook = fn
  },
}))

import * as sync from './sync'
import type { DbError, DbResult, SettingsClient } from './sync'

const MISSING: DbError = { code: 'PGRST202', message: 'Could not find the function public.user_settings_light(keys) in the schema cache' }

/** A client stub recording rpc / select / upsert calls. */
function stubClient(o: { rpc?: (fn: string, args: Record<string, unknown>) => DbResult; row?: unknown; upsertError?: DbError | null }) {
  const log: Array<{ kind: string; fn?: string; args?: Record<string, unknown>; row?: Record<string, unknown> }> = []
  const c: SettingsClient = {
    rpc: async (fn, args = {}) => {
      log.push({ kind: 'rpc', fn, args })
      return o.rpc ? o.rpc(fn, args) : { data: null, error: MISSING }
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => (log.push({ kind: 'select' }), { data: o.row ?? null, error: null }) }) }),
      upsert: async (row) => (log.push({ kind: 'upsert', row }), { error: o.upsertError ?? null }),
    }),
  }
  return { c, log }
}

beforeEach(() => {
  localStorage.clear()
  hook = null
})
afterEach(() => {
  sync.stopSyncing()
  vi.useRealTimers()
})

describe('key split', () => {
  it('light and heavy keys are disjoint and together are SYNC_KEYS', () => {
    const light = new Set<string>(sync.LIGHT_SYNC_KEYS)
    for (const k of sync.HEAVY_SYNC_KEYS) expect(light.has(k)).toBe(false)
    expect(sync.SYNC_KEYS.length).toBe(sync.LIGHT_SYNC_KEYS.length + sync.HEAVY_SYNC_KEYS.length)
    expect(new Set(sync.SYNC_KEYS).size).toBe(sync.SYNC_KEYS.length)
  })

  it('the records that grow without bound are heavy', () => {
    for (const k of ['lr-drawings-v1', 'lr-pineScripts', 'lr-sl-models-v1', 'lr-sl-trades-v1', 'lr-paperTrades', 'lr-sl-log-v1']) {
      expect(sync.isHeavyKey(k)).toBe(true)
      expect(sync.heavySyncKeys()).toContain(k)
    }
    for (const k of ['lr-theme', 'lr-chartIndicators', 'lr-favCoins', 'lr_alerts_v1', 'lr-savedLayouts-v1', 'lr-sl-config-v1']) {
      expect(sync.isLightKey(k)).toBe(true)
      expect(sync.isHeavyKey(k)).toBe(false)
    }
  })

  it('collect / apply / pick respect the scope and leave the other scope alone', () => {
    localStorage.setItem('lr-theme', 'dark')
    localStorage.setItem('lr-drawings-v1', '[big]')
    expect(sync.collect('light')).toEqual({ 'lr-theme': 'dark' })
    expect(sync.collectHeavy()).toEqual({ 'lr-drawings-v1': '[big]' })
    expect(sync.collect()).toEqual({ 'lr-theme': 'dark', 'lr-drawings-v1': '[big]' })
    // A light apply replaces the light keys only: the local drawings survive a light pull.
    sync.apply({ 'lr-palette-v3': 'p' }, 'light')
    expect(localStorage.getItem('lr-theme')).toBeNull()
    expect(localStorage.getItem('lr-palette-v3')).toBe('p')
    expect(localStorage.getItem('lr-drawings-v1')).toBe('[big]')
    expect(sync.pick({ 'lr-theme': 'a', 'lr-pineScripts': 'b', other: 'c' }, 'heavy')).toEqual({ 'lr-pineScripts': 'b' })
  })
})

describe('pullSettings', () => {
  it('reads the light keys through user_settings_light', async () => {
    const { c, log } = stubClient({ rpc: () => ({ data: [{ data: { 'lr-theme': 'dark' }, updated_at: '2026-12-25T00:00:00Z' }], error: null }) })
    const r = await sync.pullSettings(c, 'u1')
    expect(r).toEqual({ data: { 'lr-theme': 'dark' }, at: Date.parse('2026-12-25T00:00:00Z'), scope: 'light' })
    expect(log).toEqual([{ kind: 'rpc', fn: 'user_settings_light', args: { keys: [...sync.LIGHT_SYNC_KEYS] } }])
  })

  it('a user without a row reads as null', async () => {
    const { c } = stubClient({ rpc: () => ({ data: [], error: null }) })
    expect(await sync.pullSettings(c, 'u1')).toBeNull()
  })

  it('falls back to the whole row when the function is not installed', async () => {
    const { c, log } = stubClient({ row: { data: { 'lr-theme': 'dark', 'lr-drawings-v1': 'x' }, updated_at: '2026-12-25T00:00:00Z' } })
    const r = await sync.pullSettings(c, 'u1')
    expect(r?.scope).toBe('all')
    expect(r?.data['lr-drawings-v1']).toBe('x')
    expect(log.map((l) => l.kind)).toEqual(['rpc', 'select'])
  })

  it('a Restore asks for the whole row directly', async () => {
    const { c, log } = stubClient({ row: { data: { 'lr-pineScripts': 's' }, updated_at: '2026-12-25T00:00:00Z' } })
    localStorage.setItem('lr-theme', 'keep')
    expect(await sync.restoreHeavy(c, 'u1')).toBe(1)
    expect(localStorage.getItem('lr-pineScripts')).toBe('s')
    expect(localStorage.getItem('lr-theme')).toBe('keep')
    expect(log.map((l) => l.kind)).toEqual(['select'])
  })

  it('any other database error is thrown, not hidden by the fallback', async () => {
    const { c, log } = stubClient({ rpc: () => ({ data: null, error: { code: 'PGRST301', message: 'JWT expired', status: 401 } }) })
    await expect(sync.pullSettings(c, 'u1')).rejects.toMatchObject({ code: 'PGRST301' })
    expect(log.map((l) => l.kind)).toEqual(['rpc'])
  })

  it('fnMissing recognises PostgREST and Postgres "no such function"', () => {
    expect(sync.fnMissing(MISSING)).toBe(true)
    expect(sync.fnMissing({ code: '42883', message: 'function does not exist' })).toBe(true)
    expect(sync.fnMissing({ message: 'x', status: 404 })).toBe(true)
    expect(sync.fnMissing({ code: 'PGRST301', message: 'JWT expired' })).toBe(false)
    expect(sync.fnMissing(null)).toBe(false)
  })
})

describe('pushSettings', () => {
  it('merges a light patch through user_settings_merge, dropping reset keys', async () => {
    const { c, log } = stubClient({ rpc: () => ({ data: null, error: null }) })
    localStorage.setItem('lr-theme', 'dark')
    localStorage.setItem('lr-drawings-v1', '[big]')
    const at = new Date('2026-12-25T00:00:00Z')
    await sync.pushLight(c, 'u1', at)
    expect(log.length).toBe(1)
    expect(log[0]).toMatchObject({ kind: 'rpc', fn: 'user_settings_merge' })
    const args = log[0].args!
    expect(args.patch).toEqual({ 'lr-theme': 'dark' })
    expect(args.at).toBe(at.toISOString())
    expect(args.drop_keys).toContain('lr-palette-v3')
    expect(args.drop_keys).not.toContain('lr-theme')
    expect(args.drop_keys).not.toContain('lr-drawings-v1')
  })

  it('a heavy backup sends only the heavy keys', async () => {
    const { c, log } = stubClient({ rpc: () => ({ data: null, error: null }) })
    localStorage.setItem('lr-theme', 'dark')
    localStorage.setItem('lr-sl-models-v1', 'weights')
    await sync.pushHeavy(c, 'u1')
    expect(log[0].args!.patch).toEqual({ 'lr-sl-models-v1': 'weights' })
    expect(log[0].args!.drop_keys).toEqual([])
  })

  it('writes the whole row as before when the function is not installed', async () => {
    const { c, log } = stubClient({})
    localStorage.setItem('lr-theme', 'dark')
    localStorage.setItem('lr-drawings-v1', '[big]')
    await sync.pushSettings(c, 'u1', { 'lr-theme': 'dark' }, new Date('2026-12-25T00:00:00Z'))
    expect(log.map((l) => l.kind)).toEqual(['rpc', 'upsert'])
    expect(log[1].row).toEqual({ user_id: 'u1', data: { 'lr-theme': 'dark', 'lr-drawings-v1': '[big]' }, updated_at: '2026-12-25T00:00:00.000Z' })
  })

  it('an upsert error is thrown', async () => {
    const { c } = stubClient({ upsertError: { message: 'nope' } })
    await expect(sync.pushSettings(c, 'u1', {}, new Date())).rejects.toMatchObject({ message: 'nope' })
  })
})

describe('startSyncing', () => {
  it('a light key saves in 1.5 s; a heavy key only when heavy sync is on, after five minutes', () => {
    vi.useFakeTimers()
    const push = vi.fn(async () => {})
    sync.startSyncing(push)
    expect(hook).toBeTypeOf('function')
    // Heavy, sync off: noted for the next backup, never scheduled.
    hook!('lr-paperTrades')
    vi.advanceTimersByTime(sync.HEAVY_DEBOUNCE_MS + 1000)
    expect(push).not.toHaveBeenCalled()
    expect(sync.heavyDue()).toEqual(['lr-paperTrades'])
    sync.markHeavySaved()
    expect(sync.heavyDue()).toEqual([])
    // Heavy, sync on: debounced to five minutes.
    sync.setHeavySync(true)
    expect(sync.heavySyncEnabled()).toBe(true)
    hook!('lr-drawings-v1')
    vi.advanceTimersByTime(60_000)
    expect(push).not.toHaveBeenCalled()
    vi.advanceTimersByTime(sync.HEAVY_DEBOUNCE_MS - 60_000)
    expect(push).toHaveBeenCalledTimes(1)
    // Light: 1.5 s, and a pending heavy save is pulled forward with it.
    hook!('lr-theme')
    vi.advanceTimersByTime(1500)
    expect(push).toHaveBeenCalledTimes(2)
    // Keys outside the sync set do nothing.
    hook!('lr-some-cache')
    vi.advanceTimersByTime(10 * 60_000)
    expect(push).toHaveBeenCalledTimes(2)
    sync.setHeavySync(false)
    expect(sync.heavySyncEnabled()).toBe(false)
  })
})
