import { describe, expect, it } from 'vitest'
import { lineHtml, tokenize, tokenizeLine } from './tokenize'

const kinds = (line: string) => tokenizeLine(line).filter((t) => t.k !== 'ws').map((t) => t.k + ':' + t.s)

describe('Pine tokenizer', () => {
  it('splits a dotted builtin into namespace and member', () => {
    expect(kinds('x = ta.sma(close, 14)')).toEqual([
      'id:x',
      'op:=',
      'ns:ta',
      'punc:.',
      'fn:sma',
      'punc:(',
      'var:close',
      'punc:,',
      'num:14',
      'punc:)',
    ])
  })
  it('knows keywords, types, strings, colours and comments', () => {
    expect(kinds('var float v = na // note')).toEqual([
      'kw:var',
      'type:float',
      'id:v',
      'op:=',
      'kw:na',
      'cmt:// note',
    ])
    expect(kinds('c = color.new(#ff0000, 50)')).toContain('color:#ff0000')
    expect(kinds('s = "a // not a comment"')).toEqual(['id:s', 'op:=', 'str:"a // not a comment"'])
    expect(kinds("t = 'x'")).toContain("str:'x'")
  })
  it('marks //@version as an annotation and top-level builtins as calls', () => {
    expect(kinds('//@version=5')).toEqual(['ann://@version=5'])
    expect(kinds('indicator("t", overlay=true)')).toEqual([
      'fn:indicator',
      'punc:(',
      'str:"t"',
      'punc:,',
      'id:overlay',
      'op:=',
      'kw:true',
      'punc:)',
    ])
    // the same name without "(" is just an identifier
    expect(kinds('plot = 1')[0]).toBe('id:plot')
  })
  it('handles nested namespaces, user dotted names and operators', () => {
    expect(kinds('strategy.direction.long')).toEqual(['ns:strategy', 'punc:.', 'ns:direction', 'punc:.', 'fn:long'])
    expect(kinds('p.price')).toEqual(['id:p', 'punc:.', 'id:price'])
    expect(kinds('a := b >= 2 ? x : y')).toEqual([
      'id:a',
      'op::=',
      'id:b',
      'op:>=',
      'num:2',
      'op:?',
      'id:x',
      'op::',
      'id:y',
    ])
    expect(kinds('f(x) => x[1]')).toContain('op:=>')
  })
  it('keeps every character (the overlay must line up with the textarea)', () => {
    const line = '  if close > open and not na(x) // c "q" #abc'
    expect(tokenizeLine(line).map((t) => t.s).join('')).toBe(line)
    expect(tokenizeLine('').length).toBe(0)
    expect(tokenize('a\nb\n').length).toBe(3)
  })
  it('escapes HTML and carries a colour swatch', () => {
    const html = lineHtml('s = "<b>" // a & b')
    expect(html).toContain('&lt;b&gt;')
    expect(html).toContain('&amp;')
    expect(html).not.toContain('<b>')
    expect(lineHtml('c = #00ff00')).toContain('class="tk-color" style="--sw:#00ff00"')
    expect(lineHtml('')).toBe(' ')
  })
  it('tokenizes a 96 KB script quickly', () => {
    const src = Array.from({ length: 2400 }, (_, i) => `v${i} = ta.ema(close, ${i % 50}) * math.abs(x) // c`).join(
      '\n',
    )
    expect(src.length).toBeGreaterThan(90_000)
    const t0 = performance.now()
    const lines = tokenize(src)
    expect(lines.length).toBe(2400)
    expect(performance.now() - t0).toBeLessThan(400)
  })
})
