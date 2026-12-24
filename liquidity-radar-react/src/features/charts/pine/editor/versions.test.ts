import { beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_VERSIONS,
  PINE_VERSIONS_KEY,
  deleteVersion,
  deleteVersions,
  lineDiff,
  pushVersion,
  setVersionNote,
  versionsOf,
} from './versions'

beforeEach(() => {
  // the module keeps its own copy: empty it through the API
  for (const id of ['a', 'b', 'big']) deleteVersions(id)
})

describe('Pine version history', () => {
  it('keeps versions newest first with notes, skipping identical text', () => {
    expect(pushVersion('a', 'v1', undefined, 1000)).toEqual({ t: 1000, script: 'v1' })
    expect(pushVersion('a', 'v1', undefined, 2000)).toBeNull()
    expect(pushVersion('a', 'v2', 'added rsi', 3000)).toEqual({ t: 3000, script: 'v2', note: 'added rsi' })
    expect(versionsOf('a').map((v) => v.script)).toEqual(['v2', 'v1'])
    setVersionNote('a', 1000, 'first')
    expect(versionsOf('a')[1].note).toBe('first')
    deleteVersion('a', 1000)
    expect(versionsOf('a').length).toBe(1)
    deleteVersions('a')
    expect(versionsOf('a')).toEqual([])
  })
  it('caps a script at 20 versions and persists under its own key', () => {
    for (let i = 0; i < 25; i++) pushVersion('b', 'v' + i, undefined, i)
    const list = versionsOf('b')
    expect(list.length).toBe(MAX_VERSIONS)
    expect(list[0].script).toBe('v24')
    expect(list.at(-1)!.script).toBe('v5')
    const raw = JSON.parse(localStorage.getItem(PINE_VERSIONS_KEY) || '{}')
    expect(raw.b.length).toBe(MAX_VERSIONS)
    // My scripts' own key is untouched by the history
    expect(localStorage.getItem('lr-pineScripts')).toBeNull()
  })
  it('drops the oldest versions when the history outgrows its budget', () => {
    const big = 'x'.repeat(200_000)
    for (let i = 0; i < 6; i++) pushVersion('big', big + i, undefined, i)
    expect(versionsOf('big').length).toBeLessThan(6)
    expect(versionsOf('big')[0].script.endsWith('5')).toBe(true)
  })
})

describe('line diff', () => {
  const kinds = (a: string, b: string) => lineDiff(a, b).map((r) => r.kind + r.text)
  it('marks added, removed and unchanged lines', () => {
    expect(kinds('a\nb\nc', 'a\nx\nc')).toEqual(['=a', '-b', '+x', '=c'])
    expect(kinds('a\nb', 'a\nb\nc')).toEqual(['=a', '=b', '+c'])
    expect(kinds('a\nb\nc', 'b\nc')).toEqual(['-a', '=b', '=c'])
    expect(kinds('same', 'same')).toEqual(['=same'])
  })
  it('numbers lines on both sides', () => {
    const rows = lineDiff('a\nb\nc', 'a\nc\nd')
    expect(rows).toEqual([
      { kind: '=', text: 'a', a: 1, b: 1 },
      { kind: '-', text: 'b', a: 2 },
      { kind: '=', text: 'c', a: 3, b: 2 },
      { kind: '+', text: 'd', b: 3 },
    ])
  })
  it('stays fast on long scripts', () => {
    const a = Array.from({ length: 3000 }, (_, i) => 'line ' + i).join('\n')
    const b = a.replace('line 1500', 'changed')
    const t0 = performance.now()
    const rows = lineDiff(a, b)
    expect(rows.filter((r) => r.kind !== '=').length).toBe(2)
    expect(performance.now() - t0).toBeLessThan(300)
  })
})
