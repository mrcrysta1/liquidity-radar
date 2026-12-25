// The Firestore layout of a user's settings (features/auth/firebase/settings.ts):
// light / heavy split, chunking, diffs and ids.
import { describe, expect, it } from 'vitest'
import { CHUNK_CHARS, HEAVY_MIN_CHARS, chunk, diffKeys, endpointHash, isHeavy, kbOf, lightFrom, safeId, split, userFrom } from './settings'

describe('split', () => {
  it('known heavy keys and oversized values go heavy, the rest light', () => {
    const big = 'x'.repeat(HEAVY_MIN_CHARS + 1)
    const { light, heavy } = split({ 'lr-theme': 'dark', 'lr-drawings-v1': '[]', 'lr-chartPrefs': big, 'lr-tf': '1h' })
    expect(Object.keys(light).sort()).toEqual(['lr-tf', 'lr-theme'])
    expect(Object.keys(heavy).sort()).toEqual(['lr-chartPrefs', 'lr-drawings-v1'])
    expect(isHeavy('lr-paperTrades', '')).toBe(true)
    expect(isHeavy('lr-theme', 'dark')).toBe(false)
  })
})

describe('chunk', () => {
  it('leaves small values whole and cuts big ones into < 1 MiB pieces that join back', () => {
    expect(chunk('abc')).toEqual(['abc'])
    const v = 'é'.repeat(CHUNK_CHARS * 2 + 5)
    const parts = chunk(v)
    expect(parts.length).toBe(3)
    expect(parts.every((p) => p.length <= CHUNK_CHARS)).toBe(true)
    expect(new TextEncoder().encode(parts[0]).length).toBeLessThan(1_000_000)
    expect(parts.join('')).toBe(v)
  })
})

describe('diffKeys', () => {
  it('lists added, changed and removed keys; everything when there is no previous snapshot', () => {
    expect(diffKeys(null, { a: '1', b: '2' }).sort()).toEqual(['a', 'b'])
    expect(diffKeys({ a: '1', b: '2', c: '3' }, { a: '1', b: 'x', d: '4' }).sort()).toEqual(['b', 'c', 'd'])
    expect(diffKeys({ a: '1' }, { a: '1' })).toEqual([])
  })
  it('kbOf sizes the payload for the migration notice', () => {
    expect(kbOf({ a: 'x'.repeat(2048) })).toBe(2)
    expect(kbOf({})).toBe(0)
  })
})

describe('ids', () => {
  it('safeId never contains a slash or a bare dot and survives FCM-token characters', () => {
    expect(safeId('a/b')).toBe('a%2Fb')
    expect(safeId('.')).toBe('%2E')
    expect(safeId('..')).toBe('%2E%2E')
    expect(safeId('')).toBe('_')
    const token = 'dXyZ:APA91b-Hg_q.9'
    expect(decodeURIComponent(safeId(token))).toBe(token)
  })
  it('endpointHash is the SHA-256 hex of the endpoint', async () => {
    const h = await endpointHash('https://push.example/one')
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(await endpointHash('https://push.example/one')).toBe(h)
    expect(await endpointHash('https://push.example/two')).not.toBe(h)
  })
})

describe('users and documents', () => {
  it('userFrom maps a Firebase user, naming Google accounts by their provider', () => {
    expect(userFrom({ uid: 'u1', email: 'a@b.c', displayName: 'Ann', photoURL: 'https://p/x.png', emailVerified: true, providerData: [{ providerId: 'google.com' }] })).toEqual({
      id: 'u1',
      email: 'a@b.c',
      name: 'Ann',
      avatar: 'https://p/x.png',
      provider: 'google',
      emailVerified: true,
    })
    expect(userFrom({ uid: 'u2', email: 'bob@b.c', displayName: null, photoURL: null, emailVerified: false, providerData: [{ providerId: 'password' }] })).toMatchObject({ name: 'bob', provider: 'email', avatar: null })
  })
  it('lightFrom reads the light document, ignoring non-string values, and dates the save', () => {
    expect(lightFrom(undefined)).toBeNull()
    const d = lightFrom({ data: { 'lr-theme': 'dark', junk: 5 }, heavy: ['lr-drawings-v1', 7], updated_ms: 1700000000000 })
    expect(d).toEqual({ data: { 'lr-theme': 'dark' }, heavy: ['lr-drawings-v1'], at: 1700000000000 })
    expect(lightFrom({ data: {}, updated_at: '2026-12-25T00:00:00.000Z' })!.at).toBe(Date.parse('2026-12-25T00:00:00.000Z'))
    expect(lightFrom({})!.at).toBe(0)
  })
})
