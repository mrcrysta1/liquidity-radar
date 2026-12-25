// Pine Script (v5 subset) — lexer and parser, ported from the Pro terminal
// (pro-terminal/src/core/pine/parser.ts).
//
// Supports: indicator()/study(), var/varip, =, :=, += -= *= /=, tuples
// [a, b] = f(), if / else if / else, switch (with and without a subject;
// both also as expressions, `x = if …` / `x = switch …`), for … to … by,
// for x in coll / for [i, x] in coll, while, break / continue, user
// functions (single-line `f(x) => expr` and multi-line, default parameter
// values), `type` declarations with fields, `method` declarations,
// ternary, and/or/not,
// comparisons, arithmetic, history `x[1]`, named args, `//` comments, line
// continuation, dotted namespaces (ta.sma, input.int, color.red, math.max),
// #RRGGBB(AA) colour literals, `enum` declarations, `export` and
// `import Author/Library/N as alias` (linked by ./link before a run).
//
// Kept free of runtime imports from the app so the engine tests can load it
// straight under Node (type stripping only — no parameter properties/enums).

export type TokKind = 'num' | 'str' | 'id' | 'op' | 'nl' | 'indent' | 'dedent' | 'eof'
export interface Tok {
  t: TokKind
  v: string
  line: number
  col: number
}

const OPS = [
  '==',
  '!=',
  '<=',
  '>=',
  ':=',
  '=>',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
  '=',
  '(',
  ')',
  '[',
  ']',
  ',',
  '?',
  ':',
]

/** A compile or runtime error, located when the position is known. */
export class PineError extends Error {
  line?: number
  col?: number
  constructor(msg: string, line?: number, col?: number) {
    super(line ? `Line ${line}${col ? ', col ' + col : ''}: ${msg}` : msg)
    this.name = 'PineError'
    this.line = line
    this.col = col
  }
}

function inString(line: string, idx: number): boolean {
  let q: string | null = null
  for (let i = 0; i < idx; i++) {
    const c = line[i]
    if (q) {
      if (c === '\\') i++
      else if (c === q) q = null
    } else if (c === '"' || c === "'") q = c
  }
  return q !== null
}

export function lex(src: string): Tok[] {
  const lines = src.replace(/\r/g, '').split('\n')
  const out: Tok[] = []
  const indents = [0]
  let parenDepth = 0
  let contLine = false
  for (let ln = 0; ln < lines.length; ln++) {
    let line = lines[ln]
    const cm = line.indexOf('//')
    if (cm >= 0 && !inString(line, cm)) line = line.slice(0, cm)
    if (!line.trim()) continue
    const lead = line.match(/^\s*/)![0]
    const ind = lead.replace(/\t/g, '    ').length
    const L = ln + 1
    const top = indents[indents.length - 1]
    if (
      parenDepth === 0 &&
      !contLine &&
      ind > top &&
      (ind - top) % 4 !== 0 &&
      out.at(-1)?.t === 'nl'
    ) {
      // Pine's line wrapping: a line indented by a non-multiple of four
      // continues the previous one.
      out.pop()
    } else if (parenDepth === 0 && !contLine) {
      if (ind > top) {
        indents.push(ind)
        out.push({ t: 'indent', v: '', line: L, col: 1 })
      } else
        while (ind < indents[indents.length - 1]) {
          indents.pop()
          out.push({ t: 'dedent', v: '', line: L, col: 1 })
        }
      if (ind !== indents[indents.length - 1])
        throw new PineError('Inconsistent indentation', L, ind + 1)
    }
    let s = line
    let i = lead.length
    while (i < s.length) {
      const ch = s[i]
      const col = i + 1
      if (ch === ' ' || ch === '\t') {
        i++
        continue
      }
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(s[i + 1] ?? ''))) {
        // `0.` and `365.` (a trailing dot) are numbers too — real libraries write them.
        const m = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(s.slice(i))!
        out.push({ t: 'num', v: m[0], line: L, col })
        i += m[0].length
        continue
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1
        let v = ''
        while (j < s.length && s[j] !== ch) {
          if (s[j] === '\\') {
            const e = s[j + 1] ?? ''
            v += e === 'n' ? '\n' : e === 't' ? '\t' : e
            j += 2
          } else v += s[j++]
        }
        if (j >= s.length) {
          // Pine wraps long strings over the following line(s) when they are
          // indented at least as far: the break becomes one space.
          const nxt = lines[ln + 1]
          if (nxt !== undefined && nxt.match(/^\s*/)![0].replace(/\t/g, '    ').length >= ind) {
            ln++
            let merged = s + ' ' + nxt.trimStart()
            for (let k = merged.indexOf('//', s.length); k >= 0; k = merged.indexOf('//', k + 1))
              if (!inString(merged, k)) {
                merged = merged.slice(0, k)
                break
              }
            s = merged
            continue
          }
          throw new PineError('Unterminated string', L, col)
        }
        out.push({ t: 'str', v, line: L, col })
        i = j + 1
        continue
      }
      if (ch === '#') {
        const m = /^#([0-9a-f]{8}|[0-9a-f]{6})\b/i.exec(s.slice(i))
        if (!m) throw new PineError(`Bad colour literal`, L, col)
        out.push({ t: 'str', v: m[0], line: L, col })
        i += m[0].length
        continue
      }
      if (/[A-Za-z_]/.test(ch)) {
        const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(s.slice(i))!
        let v = m[0]
        let used = v.length
        // Generic type arguments — `array<float>` as a type, `array.new<int>(…)`
        // — stay part of the name, so they never parse as comparisons.
        if (/^(array|matrix|map)$|\.new$/.test(v)) {
          const g = /^<\s*[A-Za-z_][\w.]*(\s*,\s*[A-Za-z_][\w.]*)?\s*>/.exec(s.slice(i + v.length))
          if (g) {
            v += g[0].replace(/\s+/g, '')
            used += g[0].length
          }
        }
        // `float[] a` is Pine's shorthand for `array<float> a` (an index
        // always has an expression between the brackets, so this is unambiguous).
        if (s.startsWith('[]', i + used)) {
          v = 'array<' + v + '>'
          used += 2
        }
        out.push({ t: 'id', v, line: L, col })
        i += used
        continue
      }
      // `.name` after a call or index: a method call or field on its result
      // (`a.last().width()`, `pivots.get(0).price`).
      if (ch === '.' && /[A-Za-z_]/.test(s[i + 1] ?? '')) {
        out.push({ t: 'op', v: '.', line: L, col })
        i++
        continue
      }
      const op = OPS.find((o) => s.startsWith(o, i))
      if (!op) throw new PineError(`Unexpected character '${ch}'`, L, col)
      if (op === '(' || op === '[') parenDepth++
      if (op === ')' || op === ']') parenDepth = Math.max(0, parenDepth - 1)
      out.push({ t: 'op', v: op, line: L, col })
      i += op.length
    }
    const trimmed = s.trim()
    const last = out[out.length - 1]
    contLine =
      parenDepth > 0 ||
      (/[+\-*/%,?:=<>]$/.test(trimmed) && !trimmed.endsWith('=>')) ||
      (last?.t === 'id' && ['and', 'or', 'not'].includes(last.v))
    if (!contLine) out.push({ t: 'nl', v: '', line: L, col: s.length + 1 })
  }
  const end = lines.length
  while (indents.length > 1) {
    indents.pop()
    out.push({ t: 'dedent', v: '', line: end, col: 1 })
  }
  out.push({ t: 'eof', v: '', line: end, col: 1 })
  return out
}

// ---- AST ----
export type Expr =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'id'; v: string; line: number; col: number }
  | { k: 'un'; op: string; e: Expr }
  | { k: 'bin'; op: string; l: Expr; r: Expr }
  | { k: 'tern'; c: Expr; a: Expr; b: Expr }
  | {
      k: 'call'
      f: string
      args: Expr[]
      named: Record<string, Expr>
      id: number
      line: number
      col: number
      /** A method call on an expression's value (`a.last().width()`); f is '.width'. */
      recv?: Expr
      /** Set by ./link: the module prefixes whose methods this call site can see ('' = the script). */
      mods?: string[]
    }
  | { k: 'idx'; e: Expr; i: Expr; id: number }
  /** A field of an expression's value (`a.get(0).price`). */
  | { k: 'get'; e: Expr; name: string; line: number; col: number }
  | { k: 'tuple'; items: Expr[] }
  /** `if` / `switch` used as an expression: the value of the branch taken. */
  | { k: 'block'; s: Stmt }
export interface FnParam {
  name: string
  def?: Expr
  /** A type field's declared type (`line`, `Pivot`, `array<float>`). */
  type?: string
}
export type Stmt =
  | { k: 'assign'; name: string; e: Expr; mode: 'var' | 'varip' | 'let' | 'reassign'; line: number }
  | { k: 'tassign'; names: string[]; e: Expr; mode: 'var' | 'let'; line: number }
  | { k: 'expr'; e: Expr; line: number }
  | { k: 'if'; branches: Array<{ c: Expr | null; body: Stmt[] }>; line: number }
  | { k: 'for'; v: string; from: Expr; to: Expr; step?: Expr; body: Stmt[]; line: number }
  | { k: 'while'; c: Expr; body: Stmt[]; line: number }
  | {
      k: 'fn'
      name: string
      params: string[]
      /** Default values, by parameter position. */
      defaults?: Array<Expr | undefined>
      /** A `method` declaration: callable as `x.name(…)` on its first argument. */
      method?: boolean
      /** Declared parameter types (`array<float>`, `Pattern`), by position — picks
       *  between overloads that share a name. */
      types?: Array<string | undefined>
      body: Stmt[]
      line: number
    }
  | { k: 'switch'; subj: Expr | null; cases: Array<{ c: Expr | null; body: Stmt[] }>; line: number }
  | { k: 'forin'; v: string; idx?: string; coll: Expr; body: Stmt[]; line: number }
  | { k: 'break' | 'continue'; line: number }
  | { k: 'type'; name: string; fields: FnParam[]; line: number }
  /** `enum Theme` with its members (`DARK`, `LIGHT = "Light"`), in order. */
  | { k: 'enum'; name: string; members: Array<{ key: string; title: string }>; line: number }
  /** `import Author/Library/Version [as alias]` (resolved by ./link before a run). */
  | { k: 'import'; path: string; alias: string; line: number }

const TYPE_NAMES = [
  'float',
  'int',
  'bool',
  'string',
  'color',
  'series',
  'simple',
  'const',
  'input',
  'line',
  'label',
  'box',
  'table',
  'linefill',
  'polyline',
  'chart.point',
]
const QUALIFIER = /^(series|simple|const)$/
/** Words that start a statement, so never a type before a name. */
const KEYWORDS = new Set([
  'if',
  'else',
  'for',
  'while',
  'switch',
  'var',
  'varip',
  'method',
  'type',
  'enum',
  'export',
  'import',
  'return',
  'and',
  'or',
  'not',
  'in',
  'to',
  'by',
])

export function parse(src: string): Stmt[] {
  const toks = lex(src)
  // User-defined types (`type Pivot`) are type names from their declaration on.
  const userTypes = new Set<string>()
  const isTypeName = (v: string) =>
    TYPE_NAMES.includes(v) || userTypes.has(v) || /^(array|matrix|map)</.test(v)
  /**
   * Skip a declaration's qualifier and type (`series float`, `Pivot`,
   * `lib.Type`) before its name; returns the type, if one was written. Two
   * names in a row can only be a type then a name.
   */
  const skipType = (): string | undefined => {
    let ty: string | undefined
    while (is('id') && at(1).t === 'id' && !KEYWORDS.has(peek().v)) {
      const v = next().v
      if (!QUALIFIER.test(v)) ty = v
    }
    return ty
  }
  let p = 0
  let nodeId = 0
  const peek = () => toks[p]
  const next = () => toks[p++]
  const is = (t: TokKind, v?: string) => peek().t === t && (v === undefined || peek().v === v)
  const at = (k: number) => toks[Math.min(p + k, toks.length - 1)]
  const fail = (msg: string, tok = peek()): never => {
    throw new PineError(msg, tok.line, tok.col)
  }
  const describe = (tok: Tok) =>
    tok.t === 'nl' ? 'end of line' : tok.t === 'eof' ? 'end of script' : `'${tok.v || tok.t}'`
  const expect = (t: TokKind, v?: string) => {
    if (!is(t, v)) fail(`Expected ${v ?? t} but found ${describe(peek())}`)
    return next()
  }
  const skipNl = () => {
    while (is('nl')) next()
  }

  function block(): Stmt[] {
    if (is('nl')) next()
    if (is('indent')) {
      next()
      const body: Stmt[] = []
      while (!is('dedent') && !is('eof')) {
        skipNl()
        if (is('dedent') || is('eof')) break
        body.push(statement())
      }
      if (is('dedent')) next()
      return body
    }
    if (is('dedent') || is('eof')) fail('Expected an indented block')
    return inlineBody()
  }

  function names(): string[] {
    next() // [
    const out: string[] = []
    while (!is('op', ']')) {
      out.push(expect('id').v)
      if (is('op', ',')) next()
      else if (!is('op', ']')) fail(`Expected ',' or ']' but found ${describe(peek())}`)
    }
    next()
    return out
  }

  function ifStmt(): Stmt {
    const line = peek().line
    next()
    const branches: Array<{ c: Expr | null; body: Stmt[] }> = [{ c: expr(), body: block() }]
    for (;;) {
      const save = p
      skipNl()
      if (is('id', 'else')) {
        next()
        if (is('id', 'if')) {
          next()
          branches.push({ c: expr(), body: block() })
        } else {
          branches.push({ c: null, body: block() })
          break
        }
      } else {
        p = save
        break
      }
    }
    return { k: 'if', branches, line }
  }

  /** `switch [subject]` then one `value => …` (or `=> …` default) per line. */
  function switchStmt(): Stmt {
    const line = next().line
    const subj = is('nl') ? null : expr()
    expect('nl')
    if (!is('indent')) fail('Expected the switch cases on indented lines')
    next()
    const cases: Array<{ c: Expr | null; body: Stmt[] }> = []
    while (!is('dedent') && !is('eof')) {
      skipNl()
      if (is('dedent') || is('eof')) break
      const c = is('op', '=>') ? null : expr()
      expect('op', '=>')
      cases.push({ c, body: is('nl') ? block() : inlineBody() })
    }
    if (is('dedent')) next()
    return { k: 'switch', subj, cases, line }
  }

  /** A parameter list `(a, float b = 2)`, or null when this is not one. */
  function params(): {
    params: string[]
    defaults: Array<Expr | undefined>
    types: Array<string | undefined>
  } | null {
    const ps: string[] = []
    const defaults: Array<Expr | undefined> = []
    const types: Array<string | undefined> = []
    next() // (
    while (!is('op', ')')) {
      if (!is('id')) return null
      types[ps.length] = skipType()
      ps.push(next().v)
      if (is('op', '=')) {
        next()
        defaults[ps.length - 1] = expr()
      }
      if (is('op', ',')) next()
      else if (!is('op', ')')) return null
    }
    next()
    return { params: ps, defaults, types }
  }

  function statement(): Stmt {
    const line = peek().line
    if (is('id', 'if')) return ifStmt()
    if (is('id', 'switch')) return switchStmt()
    if (
      (is('id', 'break') || is('id', 'continue')) &&
      (at(1).t === 'nl' || at(1).t === 'dedent' || at(1).t === 'eof')
    ) {
      const k = next().v as 'break' | 'continue'
      endStmt()
      return { k, line }
    }
    // A library's `export` changes nothing here: every name is reachable.
    if (is('id', 'export') && at(1).t === 'id') next()
    // An author or library name may start with a digit (`0xjc/lib/1`), which
    // lexes as a number glued to a name: a path segment is the adjacent
    // number/name tokens up to the `/`.
    const segment = (): string => {
      if (!is('id') && !is('num')) fail(`Expected a library author or name but found ${describe(peek())}`)
      const t = next()
      let v = t.v
      while ((is('id') || is('num')) && peek().line === t.line && peek().col === t.col + v.length) v += next().v
      return v
    }
    if (
      is('id', 'import') &&
      (at(1).t === 'id' || at(1).t === 'num') &&
      ((at(2).t === 'op' && at(2).v === '/') || (at(2).t === 'id' && at(3).t === 'op' && at(3).v === '/'))
    ) {
      next()
      const author = segment()
      expect('op', '/')
      const lib = segment()
      expect('op', '/')
      const ver = expect('num').v
      let alias = lib
      if (is('id', 'as')) {
        next()
        alias = expect('id').v
      }
      endStmt()
      return { k: 'import', path: author + '/' + lib + '/' + ver, alias, line }
    }
    if (is('id', 'enum') && at(1).t === 'id' && at(2).t === 'nl') {
      next()
      const name = next().v
      userTypes.add(name)
      next() // nl
      if (!is('indent')) fail(`Expected the members of enum '${name}' on indented lines`)
      next()
      const members: Array<{ key: string; title: string }> = []
      while (!is('dedent') && !is('eof')) {
        skipNl()
        if (is('dedent') || is('eof')) break
        const key = expect('id').v
        let title = key
        if (is('op', '=')) {
          next()
          title = expect('str').v
        }
        members.push({ key, title })
        endStmt()
      }
      if (is('dedent')) next()
      return { k: 'enum', name, members, line }
    }
    if (is('id', 'type') && at(1).t === 'id' && at(2).t === 'nl') {
      next()
      const name = next().v
      userTypes.add(name)
      next() // nl
      if (!is('indent')) fail(`Expected the fields of type '${name}' on indented lines`)
      next()
      const fields: FnParam[] = []
      while (!is('dedent') && !is('eof')) {
        skipNl()
        if (is('dedent') || is('eof')) break
        if (is('id', 'varip')) next()
        let ty: string | undefined
        while (is('id') && at(1).t === 'id') ty = next().v // the field's type
        const f: FnParam = { name: expect('id').v, type: ty }
        if (is('op', '=')) {
          next()
          f.def = expr()
        }
        fields.push(f)
        endStmt()
      }
      if (is('dedent')) next()
      return { k: 'type', name, fields, line }
    }
    if (is('id', 'method') && at(1).t === 'id' && at(2).t === 'op' && at(2).v === '(') {
      next()
      const name = next().v
      const ps = params()
      if (!ps || !is('op', '=>')) return fail(`Expected '=>' after method ${name}(…)`)
      next()
      return { k: 'fn', name, ...ps, method: true, body: block(), line }
    }
    if (is('id', 'for')) {
      next()
      // for x in coll / for [i, x] in coll
      if (is('op', '[') || (is('id') && at(1).t === 'id' && at(1).v === 'in')) {
        let v: string
        let idx: string | undefined
        if (is('op', '[')) {
          const ns = names()
          if (ns.length !== 2) fail('Expected [index, value] in a for … in loop')
          idx = ns[0]
          v = ns[1]
        } else v = next().v
        expect('id', 'in')
        const coll = expr()
        return { k: 'forin', v, idx, coll, body: block(), line }
      }
      const v = expect('id').v
      expect('op', '=')
      const from = expr()
      expect('id', 'to')
      const to = expr()
      let step: Expr | undefined
      if (is('id', 'by')) {
        next()
        step = expr()
      }
      return { k: 'for', v, from, to, step, body: block(), line }
    }
    if (is('id', 'while')) {
      next()
      const c = expr()
      return { k: 'while', c, body: block(), line }
    }
    if (is('op', '[')) {
      const save = p
      try {
        const ns = names()
        if (is('op', '=')) {
          next()
          const e = expr()
          endStmt()
          return { k: 'tassign', names: ns, e, mode: 'let', line }
        }
      } catch (e) {
        /* not a destructure — parse as an expression below */
      }
      p = save
    }
    if (is('id', 'var') || is('id', 'varip')) {
      const mode = next().v as 'var' | 'varip'
      if (is('op', '[')) {
        const ns = names()
        expect('op', '=')
        const e = expr()
        endStmt()
        return { k: 'tassign', names: ns, e, mode: 'var', line }
      }
      skipType()
      const name = expect('id').v
      expect('op', '=')
      const e = expr()
      endStmt()
      return { k: 'assign', name, e, mode, line }
    }
    if (
      is('id') &&
      QUALIFIER.test(peek().v) &&
      at(1).t === 'id' &&
      !KEYWORDS.has(at(1).v) &&
      at(2).t === 'id'
    )
      next()
    if (
      is('id') &&
      (isTypeName(peek().v) || !KEYWORDS.has(peek().v)) &&
      at(1).t === 'id' &&
      at(2).t === 'op' &&
      at(2).v === '='
    ) {
      next()
      const name = next().v
      next()
      const e = expr()
      endStmt()
      return { k: 'assign', name, e, mode: 'let', line }
    }
    if (is('id') && at(1).t === 'op') {
      const op = at(1).v
      if (op === '=' || op === ':=') {
        const name = next().v
        next()
        const e = expr()
        endStmt()
        return { k: 'assign', name, e, mode: op === '=' ? 'let' : 'reassign', line }
      }
      if (op === '+=' || op === '-=' || op === '*=' || op === '/=' || op === '%=') {
        const t = next()
        next()
        const r = expr()
        endStmt()
        const l: Expr = { k: 'id', v: t.v, line: t.line, col: t.col }
        return { k: 'assign', name: t.v, e: { k: 'bin', op: op[0], l, r }, mode: 'reassign', line }
      }
    }
    // function definition: name(params) =>
    if (is('id') && !peek().v.includes('.') && at(1).t === 'op' && at(1).v === '(') {
      const save = p
      const name = next().v
      let ps: ReturnType<typeof params>
      try {
        ps = params()
      } catch {
        ps = null
      }
      if (ps && is('op', '=>')) {
        next()
        const body = block()
        return { k: 'fn', name, ...ps, body, line }
      }
      p = save
    }
    const e = expr()
    endStmt()
    return { k: 'expr', e, line }
  }

  function endStmt() {
    if (is('nl')) next()
    // `a = 1, b := a` — Pine lets a comma separate statements on one line.
    else if (is('op', ',')) next()
    // An `if` / `switch` expression ends with its own block's dedent.
    else if (!is('dedent') && !is('eof') && toks[p - 1]?.t !== 'dedent')
      fail(`Unexpected ${describe(peek())}`)
  }
  /** Did the statement just parsed end at a comma (more statements follow on its line)? */
  const afterComma = () => toks[p - 1]?.t === 'op' && toks[p - 1].v === ','
  /** A one-line body: the statement(s) up to the end of the line. */
  function inlineBody(): Stmt[] {
    const out = [statement()]
    while (afterComma() && !is('nl') && !is('eof')) out.push(statement())
    return out
  }

  function expr(): Expr {
    return ternary()
  }
  function ternary(): Expr {
    const c = or()
    if (is('op', '?')) {
      next()
      const a = ternary()
      expect('op', ':')
      const b = ternary()
      return { k: 'tern', c, a, b }
    }
    return c
  }
  function or(): Expr {
    let l = and()
    while (is('id', 'or')) {
      next()
      l = { k: 'bin', op: 'or', l, r: and() }
    }
    return l
  }
  function and(): Expr {
    let l = not()
    while (is('id', 'and')) {
      next()
      l = { k: 'bin', op: 'and', l, r: not() }
    }
    return l
  }
  function not(): Expr {
    if (is('id', 'not')) {
      next()
      return { k: 'un', op: 'not', e: not() }
    }
    return cmp()
  }
  function cmp(): Expr {
    let l = add()
    while (is('op') && ['==', '!=', '<', '>', '<=', '>='].includes(peek().v)) {
      const op = next().v
      l = { k: 'bin', op, l, r: add() }
    }
    return l
  }
  function add(): Expr {
    let l = mul()
    while (is('op', '+') || is('op', '-')) {
      const op = next().v
      l = { k: 'bin', op, l, r: mul() }
    }
    return l
  }
  function mul(): Expr {
    let l = unary()
    while (is('op', '*') || is('op', '/') || is('op', '%')) {
      const op = next().v
      l = { k: 'bin', op, l, r: unary() }
    }
    return l
  }
  function unary(): Expr {
    if (is('op', '-')) {
      next()
      return { k: 'un', op: '-', e: unary() }
    }
    if (is('op', '+')) {
      next()
      return unary()
    }
    return postfix()
  }
  function postfix(): Expr {
    let e = primary()
    for (;;) {
      // `[a, b] = …` on the line after an `x = switch …` block is a new
      // statement, not an index on the block's value.
      if (is('op', '[') && toks[p - 1]?.t !== 'dedent') {
        next()
        const i = expr()
        expect('op', ']')
        e = { k: 'idx', e, i, id: nodeId++ }
      } else if (is('op', '.') && at(1).t === 'id') {
        next()
        const t = next()
        const parts = t.v.split('.')
        const last = parts.pop()!
        for (const name of parts) e = { k: 'get', e, name, line: t.line, col: t.col }
        if (is('op', '(')) {
          next()
          const { args, named } = callArgs(t)
          e = {
            k: 'call',
            f: '.' + last,
            recv: e,
            args,
            named,
            id: nodeId++,
            line: t.line,
            col: t.col,
          }
        } else e = { k: 'get', e, name: last, line: t.line, col: t.col }
      } else return e
    }
  }
  /** A call's arguments, after its '(' and up to and including its ')'. */
  function callArgs(t: Tok): { args: Expr[]; named: Record<string, Expr> } {
    const args: Expr[] = []
    const named: Record<string, Expr> = {}
    while (!is('op', ')')) {
      if (is('nl') || is('indent') || is('dedent')) {
        next()
        continue
      }
      if (is('eof')) fail(`Missing ')' for ${t.v}(`, t)
      if (is('id') && at(1).t === 'op' && at(1).v === '=') {
        const n = next().v
        next()
        named[n] = expr()
      } else args.push(expr())
      if (is('op', ',')) next()
      else if (is('eof')) fail(`Missing ')' for ${t.v}(`, t)
      else if (!is('op', ')')) fail(`Expected ',' or ')' but found ${describe(peek())}`)
    }
    next()
    return { args, named }
  }
  function primary(): Expr {
    const t = peek()
    if (t.t === 'num') {
      next()
      return { k: 'num', v: parseFloat(t.v) }
    }
    if (t.t === 'str') {
      next()
      return { k: 'str', v: t.v }
    }
    if (t.t === 'op' && t.v === '(') {
      next()
      const e = expr()
      expect('op', ')')
      return e
    }
    if (t.t === 'op' && t.v === '[') {
      next()
      const items: Expr[] = []
      while (!is('op', ']')) {
        items.push(expr())
        if (is('op', ',')) next()
        else if (!is('op', ']')) fail(`Expected ',' or ']' but found ${describe(peek())}`)
      }
      next()
      return { k: 'tuple', items }
    }
    if (t.t === 'id' && t.v === 'if') return { k: 'block', s: ifStmt() }
    if (t.t === 'id' && t.v === 'switch') return { k: 'block', s: switchStmt() }
    if (t.t === 'id') {
      next()
      if (is('op', '(')) {
        next()
        const { args, named } = callArgs(t)
        return { k: 'call', f: t.v, args, named, id: nodeId++, line: t.line, col: t.col }
      }
      return { k: 'id', v: t.v, line: t.line, col: t.col }
    }
    return fail(`Unexpected ${describe(t)}`, t)
  }

  const prog: Stmt[] = []
  skipNl()
  while (!is('eof')) {
    skipNl()
    if (is('eof')) break
    if (is('indent')) fail('Unexpected indentation')
    if (is('dedent')) {
      next()
      continue
    }
    prog.push(statement())
  }
  return prog
}
