import { describe, expect, it } from 'vitest'
import { complete, completionContext, insertion, matchScore, userNames } from './complete'
import { BUILTIN_DOCS, PINE_BUILTINS } from '../builtinsList'

describe('Pine autocomplete: context', () => {
  it('opens after a namespace dot or two identifier characters', () => {
    expect(completionContext('x = ta.', 7)).toEqual({ from: 4, word: 'ta.' })
    expect(completionContext('x = cl', 6)).toEqual({ from: 4, word: 'cl' })
    expect(completionContext('x = c', 5)).toBeNull()
    expect(completionContext('x = 1.', 6)).toBeNull()
    expect(completionContext('x = ta.s', 8)).toEqual({ from: 4, word: 'ta.s' })
  })
  it('stays closed inside strings and comments', () => {
    expect(completionContext('s = "ta.', 8)).toBeNull()
    expect(completionContext('// ta.', 6)).toBeNull()
    expect(completionContext('s = "a" + ta.', 13)).toEqual({ from: 10, word: 'ta.' })
  })
})

describe('Pine autocomplete: ranking', () => {
  it('lists a namespace after its dot, members first', () => {
    const names = complete('ta.', [], 50).map((i) => i.name)
    expect(names.length).toBe(50)
    expect(names.every((n) => n.startsWith('ta.'))).toBe(true)
  })
  it('puts exact prefix matches before case-insensitive and member matches', () => {
    expect(matchScore('ta.s', 'ta.sma')).toBeGreaterThan(matchScore('ta.s', 'ta.supertrend') - 1)
    expect(matchScore('sma', 'ta.sma')).toBeGreaterThan(0)
    expect(matchScore('ta.s', 'ta.rsi')).toBe(0)
    expect(matchScore('ta.sma', 'ta.sma')).toBe(0)
    const names = complete('sma').map((i) => i.name)
    expect(names[0]).toBe('ta.sma')
    expect(complete('stoch').map((i) => i.name)).toContain('ta.stoch')
  })
  it('ranks the shorter name first on equal score and prefers script names', () => {
    const names = complete('ta.s').map((i) => i.name)
    expect(names.indexOf('ta.sma')).toBeLessThan(names.indexOf('ta.stoch'))
    const withUser = complete('my', ['myLen', 'myOther']).map((i) => i.name)
    expect(withUser.slice(0, 2)).toEqual(['myLen', 'myOther'])
    expect(complete('ta.', ['ta.custom'])[0]).toEqual({ name: 'ta.custom', user: true })
  })
  it('caps the list and matches keywords', () => {
    expect(complete('a', [], 5).length).toBeLessThanOrEqual(5)
    expect(complete('var').map((i) => i.name)).toContain('varip')
    expect(complete('plot').map((i) => i.name)).toEqual(expect.arrayContaining(['plotshape', 'plotchar']))
  })
})

describe('Pine autocomplete: script names', () => {
  it('finds assignments, functions, types and tuples', () => {
    const src = `//@version=5
indicator("t")
len = input.int(14)
var float acc = na
myFn(a, b) =>
    a + b
export type Point
    float x
[ma, up, lo] = ta.bb(close, 20, 2)
acc := acc + 1
if len == 1
    x = 2
`
    const names = userNames(src)
    expect(names).toEqual(expect.arrayContaining(['len', 'acc', 'myFn', 'Point', 'ma', 'up', 'lo', 'x']))
    expect(names).not.toContain('var')
    expect(names).not.toContain('if')
  })
})

describe('Pine autocomplete: insertion', () => {
  it('adds "(" for functions unless one follows', () => {
    const sma = { name: 'ta.sma', doc: BUILTIN_DOCS['ta.sma'] }
    expect(insertion(sma, '')).toBe('ta.sma(')
    expect(insertion(sma, '(')).toBe('ta.sma')
    expect(insertion({ name: 'close', doc: BUILTIN_DOCS.close }, '')).toBe('close')
    expect(insertion({ name: 'myFn', user: true }, '')).toBe('myFn')
    expect(insertion({ name: 'if', doc: BUILTIN_DOCS.if }, '')).toBe('if')
  })
  it('documents the common builtins', () => {
    const documented = Object.keys(BUILTIN_DOCS)
    expect(documented.length).toBeGreaterThanOrEqual(150)
    for (const n of ['ta.sma', 'ta.rsi', 'plot', 'input.int', 'strategy.entry', 'request.security', 'array.push'])
      expect(BUILTIN_DOCS[n]).toMatch(new RegExp('^' + n.replace(/\./g, '\\.') + '\\('))
    // no duplicate names in the list
    expect(new Set(PINE_BUILTINS).size).toBe(PINE_BUILTINS.length)
  })
})
