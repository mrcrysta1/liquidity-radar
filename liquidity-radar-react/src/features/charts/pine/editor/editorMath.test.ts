import { describe, expect, it } from 'vitest'
import {
  countMatches,
  findNext,
  indent,
  lineOf,
  newline,
  offsetOfLine,
  opensBlock,
  toggleComment,
} from './editorMath'
import { formatDocument } from './format'

describe('format document', () => {
  it('leaves a 4-space script alone except trailing spaces', () => {
    const src = '//@version=5\nindicator("t")  \nf(x) =>\n    if x > 1\n        x\n    else\n        0\nplot(f(close))\n'
    expect(formatDocument(src)).toBe(src.replace('indicator("t")  ', 'indicator("t")'))
  })
  it('turns 2-space and tab indentation into 4 spaces per level', () => {
    const two = 'f(x) =>\n  if x > 1\n    x\n  else\n    0\nplot(1)'
    const tabs = 'f(x) =>\n\tif x > 1\n\t\tx\n\telse\n\t\t0\nplot(1)'
    const want = 'f(x) =>\n    if x > 1\n        x\n    else\n        0\nplot(1)'
    expect(formatDocument(two)).toBe(want)
    expect(formatDocument(tabs)).toBe(want)
    // idempotent
    expect(formatDocument(want)).toBe(want)
  })
  it('keeps line continuations offset from their statement', () => {
    const src = 'x = ta.sma(close,\n     14) +\n     open\nif x > 0\n  plot(x,\n       color = color.red)\n'
    expect(formatDocument(src)).toBe('x = ta.sma(close,\n     14) +\n     open\nif x > 0\n    plot(x,\n         color = color.red)\n')
  })
  it('blank lines come back empty', () => {
    expect(formatDocument('a\n   \n  b')).toBe('a\n\n    b')
  })
})

describe('Pine editor keys', () => {
  it('Tab inserts four spaces at the caret and indents a selection', () => {
    expect(indent('ab', 1, 1, false)).toEqual({ value: 'a    b', start: 5, end: 5 })
    const r = indent('a\nb\nc', 0, 3, false)
    expect(r.value).toBe('    a\n    b\nc')
    expect([r.start, r.end]).toEqual([0, 11])
    // a selection ending right after a newline leaves the next line alone
    expect(indent('a\nb\nc', 0, 2, false).value).toBe('    a\nb\nc')
  })
  it('Shift+Tab outdents up to four spaces or a tab', () => {
    expect(indent('    a\n\tb\n  c', 0, 12, true).value).toBe('a\nb\nc')
    expect(indent('    x', 5, 5, true)).toEqual({ value: 'x', start: 1, end: 1 })
  })
  it('Ctrl+/ comments and uncomments at the block indentation', () => {
    const c = toggleComment('    a\n    b', 0, 11)
    expect(c.value).toBe('    // a\n    // b')
    expect(toggleComment(c.value, 0, c.value.length).value).toBe('    a\n    b')
    expect(toggleComment('a\n\nb', 0, 4).value).toBe('// a\n\n// b')
    expect(toggleComment('x = 1', 3, 3)).toEqual({ value: '// x = 1', start: 6, end: 6 })
  })
  it('Enter keeps indentation and deepens after a block opener', () => {
    expect(opensBlock('f(x) =>')).toBe(true)
    expect(opensBlock('if close > open // c')).toBe(true)
    expect(opensBlock('else')).toBe(true)
    expect(opensBlock('for i = 0 to 9')).toBe(true)
    expect(opensBlock('type Point')).toBe(true)
    expect(opensBlock('x = plot(close,')).toBe(true)
    expect(opensBlock('x = 1')).toBe(false)
    expect(opensBlock('iffy = 2')).toBe(false)
    expect(newline('    if a', 8)).toEqual({ value: '    if a\n        ', start: 17, end: 17 })
    expect(newline('  x = 1', 7).value).toBe('  x = 1\n  ')
  })
  it('find wraps and ignores case', () => {
    const v = 'Close\nclose\nx'
    expect(findNext(v, 'close', 0)).toBe(0)
    expect(findNext(v, 'close', 1)).toBe(6)
    expect(findNext(v, 'close', 7)).toBe(0)
    expect(findNext(v, 'close', 6, true)).toBe(0)
    expect(findNext(v, 'close', 0, true)).toBe(6)
    expect(findNext(v, 'zz', 0)).toBe(-1)
    expect(findNext(v, '', 0)).toBe(-1)
    expect(countMatches(v, 'CLOSE')).toBe(2)
  })
  it('maps offsets and lines', () => {
    const v = 'a\nbb\nccc'
    expect(lineOf(v, 0)).toBe(1)
    expect(lineOf(v, 3)).toBe(2)
    expect(lineOf(v, 8)).toBe(3)
    expect(offsetOfLine(v, 1)).toBe(0)
    expect(offsetOfLine(v, 3)).toBe(5)
    expect(offsetOfLine(v, 9)).toBe(5)
  })
})
