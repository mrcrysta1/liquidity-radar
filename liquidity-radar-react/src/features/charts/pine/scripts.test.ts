// pine/scripts: saved scripts keep working from copies saved before stars existed.
import { describe, expect, it, vi } from 'vitest'

// The Pine entry module pulls the runtime and worker plumbing; only two
// constants are needed here.
vi.mock('./indicator', () => ({
  MAX_SCRIPT: 96000,
  cleanTitle: (s: string) => (s || 'Untitled').trim().slice(0, 60) || 'Untitled',
}))

import { sanitizeScripts, sortScripts } from './scripts'

describe('sanitizeScripts (storage migration)', () => {
  it('reads a copy saved before stars existed as unstarred', () => {
    const old = [
      { id: 'a', name: 'RSI', script: '//@version=5', updatedAt: 1 },
      { id: 'b', name: 'MACD', script: 'x', updatedAt: 2, fav: true },
      { id: 'c', name: 'junk', script: 'x', fav: 'yes' },
    ]
    const out = sanitizeScripts(old)
    expect(out.map((s) => [s.id, s.fav])).toEqual([
      ['a', false],
      ['b', true],
      ['c', false],
    ])
  })
  it('drops rows without an id or script, and duplicates', () => {
    expect(sanitizeScripts([{ id: 'a' }, { script: 'x' }, { id: 'a', script: 'x' }, { id: 'a', script: 'y' }, null])).toHaveLength(1)
    expect(sanitizeScripts('nope')).toEqual([])
  })
})

describe('sortScripts', () => {
  it('lists starred scripts first and keeps the saved order otherwise', () => {
    const list = sanitizeScripts([
      { id: 'n1', script: 'x', fav: false },
      { id: 'f1', script: 'x', fav: true },
      { id: 'n2', script: 'x' },
      { id: 'f2', script: 'x', fav: true },
    ])
    expect(sortScripts(list).map((s) => s.id)).toEqual(['f1', 'f2', 'n1', 'n2'])
    // The stored order is untouched.
    expect(list.map((s) => s.id)).toEqual(['n1', 'f1', 'n2', 'f2'])
  })
})
