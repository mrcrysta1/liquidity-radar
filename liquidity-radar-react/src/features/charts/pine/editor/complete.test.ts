import { describe, expect, it } from 'vitest'
import {
  complete,
  completionContext,
  insertion,
  libraryItems,
  matchScore,
  typeItems,
  userNames,
  userTypes,
} from './complete'
import { BUILTIN_DOCS, PINE_BUILTINS } from '../builtinsList'

const ZZ = `library("ZigZag")
// @function Finds the pivots.
export calculate(series float src, int left = 5) =>
    src
export type Pivot
    float price
export method isHigh(Pivot this) =>
    true
`

describe('Pine autocomplete: imported libraries', () => {
  const src = 'import user/ZigZag/3 as zz\nimport other/Lib/1\np = zz.'
  it('offers "alias." members with the library signature', () => {
    let calls = 0
    const get = (p: string) => {
      calls++
      return p === 'user/ZigZag/3' ? ZZ : undefined
    }
    const items = libraryItems(src, get)
    expect(items.map((i) => i.name)).toEqual(['zz.calculate', 'zz.Pivot', 'zz.isHigh'])
    expect(items[0].doc).toBe('zz.calculate(series float src, int left = 5) — Finds the pivots.')
    expect(items[1].doc).toContain('zz.Pivot.new(')
    expect(items[2].doc).toContain('— method')
    // the still-missing library adds nothing; the loaded one is parsed once per path
    libraryItems(src, get)
    expect(calls).toBe(4)
  })
  it('ranks them in the popup and inserts "(" for functions', () => {
    const items = libraryItems(src, (p) => (p === 'user/ZigZag/3' ? ZZ : undefined))
    const names = complete('zz.', [...userNames(src), ...items]).map((i) => i.name)
    expect(names.slice(0, 3)).toEqual(['zz.Pivot', 'zz.isHigh', 'zz.calculate'])
    const calc = complete('zz.ca', items)[0]
    expect(calc.user).toBe(true)
    expect(insertion(calc, '')).toBe('zz.calculate(')
    expect(insertion(complete('zz.Pi', items)[0], '')).toBe('zz.Pivot')
  })
})

describe('Pine autocomplete: user-defined types', () => {
  const src = `//@version=5
indicator("t")
type Zone
    float top
    float bottom = na
    int   bars
method width(Zone this) =>
    this.top - this.bottom
method shift(Zone this, int by) =>
    this.bars + by
var Zone z = Zone.new(high, low, 0)
q = Zone.new(1, 2, 3)
x = z.
`
  it('reads type fields and methods', () => {
    const t = userTypes(src).get('Zone')!
    expect(t.fields.map((f) => f.name)).toEqual(['top', 'bottom', 'bars'])
    expect(t.methods.map((m) => [m.name, m.params])).toEqual([
      ['width', ''],
      ['shift', 'int by'],
    ])
  })
  it('completes "obj." with fields and methods, and Name.new', () => {
    const items = typeItems(src)
    const names = items.map((i) => i.name)
    expect(names).toContain('Zone.new')
    expect(names).toEqual(expect.arrayContaining(['z.top', 'z.bottom', 'z.bars', 'z.width', 'z.shift', 'q.top']))
    expect(items.find((i) => i.name === 'Zone.new')!.doc).toBe('Zone.new(top, bottom, bars) → Zone')
    const picks = complete('z.', items).map((i) => i.name)
    expect(picks.slice(0, 5)).toEqual(['z.top', 'z.bars', 'z.shift', 'z.width', 'z.bottom'])
    expect(insertion(complete('z.wi', items)[0], '')).toBe('z.width(')
    expect(insertion(complete('z.to', items)[0], '')).toBe('z.top')
  })
  it('is empty for a script without types', () => {
    expect(typeItems('indicator("x")\nplot(close)')).toEqual([])
  })
})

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
