// TradingView libraries for the Pine engine: `import Author/Library/Version
// as alias` pulls in a published library's source, and this file links it
// into the script so the runtime sees one program.
//
// Each library's own top-level names (functions, types, enums, variables)
// are renamed to `Author/Library/Version::name`, so two libraries never
// clash and `alias.name` in the importing code points at exactly one of
// them. Methods keep their names: Pine makes an imported library's methods
// callable on its objects (`zigzag.calculate(…)`), and the runtime picks
// between same-named methods by their declared parameter types.
//
// Sources come from the caller (./libraries fetches them through
// /api/pine-lib); a missing one is a LibraryMissingError naming every path
// still needed.
//
// Kept free of runtime imports from the app so the engine tests can load it
// straight under Node.
import { parse, PineError } from './parser.ts'
import type { Expr, Stmt } from './parser.ts'

/** `import Author/Library/Version [as alias]` lines in a source, in order. */
const IMPORT_RE = /^[ \t]*import[ \t]+([A-Za-z_]\w*)\/([A-Za-z_]\w*)\/(\d+)/gm

/** The library paths (`Author/Library/Version`) a source imports. */
export function importsOf(src: string): string[] {
  const out: string[] = []
  for (const m of src.matchAll(IMPORT_RE)) {
    const p = m[1] + '/' + m[2] + '/' + m[3]
    if (!out.includes(p)) out.push(p)
  }
  return out
}

/** `import A/B/N [as alias]` lines with the alias each one binds (the library name by default). */
export function importAliases(src: string): Array<{ alias: string; path: string }> {
  const out: Array<{ alias: string; path: string }> = []
  const re = /^[ \t]*import[ \t]+([A-Za-z_]\w*)\/([A-Za-z_]\w*)\/(\d+)(?:[ \t]+as[ \t]+([A-Za-z_]\w*))?/gm
  for (const m of src.matchAll(re)) out.push({ alias: m[4] || m[2], path: m[1] + '/' + m[2] + '/' + m[3] })
  return out
}

/** One thing a library exports, for the editor's autocomplete. */
export interface LibraryExport {
  name: string
  kind: 'function' | 'method' | 'type' | 'enum'
  /** The parameter list as written, whitespace collapsed ('' for a type/enum). */
  params: string
  /** The `// @function` / `// @type` description above it, when there is one. */
  doc?: string
}

/**
 * What a library source exports: `export f(…) =>`, `export method m(…) =>`,
 * `export type T`, `export enum E`. A cheap regex pass over the text (no
 * parse), so it also works on a half-typed or slightly broken library.
 */
export function exportsOf(src: string): LibraryExport[] {
  const out: LibraryExport[] = []
  const seen = new Set<string>()
  const lines = src.split('\n')
  /** The annotation (`// @function …`, `// @type …`) in the comment block right above `i`. */
  const docAbove = (i: number): string | undefined => {
    for (let k = i - 1; k >= 0 && k >= i - 12; k--) {
      const t = lines[k].trim()
      if (!t.startsWith('//')) break
      const m = /^\/\/\s*@(?:function|type|enum|method)\s+(.+)$/.exec(t)
      if (m) return m[1].trim().slice(0, 110)
    }
    return undefined
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!/^export\b/.test(line)) continue
    const te = /^export\s+(?:type|enum)\s+([A-Za-z_]\w*)/.exec(line)
    if (te) {
      const kind = /^export\s+type/.test(line) ? 'type' : 'enum'
      if (!seen.has(te[1])) {
        seen.add(te[1])
        out.push({ name: te[1], kind, params: '', doc: docAbove(i) })
      }
      continue
    }
    const fn = /^export\s+(method\s+)?([A-Za-z_]\w*)\s*\(/.exec(line)
    if (!fn) continue
    // the parameter list may run over several lines: read up to its `=>`
    let text = line
    for (let k = i + 1; k < lines.length && k < i + 40 && !/\)\s*=>/.test(text); k++) text += ' ' + lines[k]
    const close = text.indexOf(')', fn[0].length)
    if (close === -1) continue
    const params = text
      .slice(fn[0].length, close)
      .replace(/\s+/g, ' ')
      .trim()
    const name = fn[2]
    if (seen.has(name)) continue
    seen.add(name)
    out.push({ name, kind: fn[1] ? 'method' : 'function', params, doc: docAbove(i) })
  }
  return out
}

/** Thrown when an imported library's source is not at hand yet. */
export class LibraryMissingError extends PineError {
  paths: string[]
  constructor(paths: string[]) {
    super(
      (paths.length === 1 ? 'Loading TradingView library ' : 'Loading TradingView libraries ') +
        paths.join(', ') +
        '…',
    )
    this.name = 'LibraryMissingError'
    this.paths = paths
  }
}

/** Library sources by path, or a lookup. */
export type LibrarySource = Record<string, string> | ((path: string) => string | undefined)

/**
 * Every library path `src` needs, its imports' imports included, that `libs`
 * does not have yet. Empty when the script can run.
 */
export function missingLibraries(src: string, libs: LibrarySource): string[] {
  const get = typeof libs === 'function' ? libs : (p: string) => libs[p]
  const missing: string[] = []
  const seen = new Set<string>()
  const walk = (s: string) => {
    for (const p of importsOf(s)) {
      if (seen.has(p)) continue
      seen.add(p)
      const lib = get(p)
      if (lib == null) missing.push(p)
      else walk(lib)
    }
  }
  walk(src)
  return missing
}

interface Module {
  path: string
  prefix: string
  /** alias → the imported module's prefix. */
  aliases: Map<string, string>
  /** Top-level names this module declares (renamed with its prefix). */
  own: Set<string>
  stmts: Stmt[]
}

/** Library paths are typed by people: refuse anything but the documented shape. */
const PATH_RE = /^[A-Za-z_]\w*\/[A-Za-z_]\w*\/\d+$/
const MAX_LIBRARIES = 24

/**
 * The program `prog` (parsed from the main script) with its imported
 * libraries linked in front of it. A program without imports comes back
 * as is.
 */
export function linkProgram(prog: Stmt[], libs: LibrarySource = {}): Stmt[] {
  if (!prog.some((s) => s.k === 'import')) return prog
  const get = typeof libs === 'function' ? libs : (p: string) => libs[p]
  const modules = new Map<string, Module>()
  const order: Module[] = []
  const missing: string[] = []
  const loading = new Set<string>()

  const load = (path: string, line: number): Module | null => {
    const done = modules.get(path)
    if (done) return done
    if (!PATH_RE.test(path)) throw new PineError(`Bad library path '${path}'`, line)
    if (loading.has(path)) throw new PineError(`Library ${path} imports itself`, line)
    const src = get(path)
    if (src == null) {
      if (!missing.includes(path)) missing.push(path)
      return null
    }
    if (modules.size >= MAX_LIBRARIES) throw new PineError('Too many imported libraries', line)
    loading.add(path)
    let stmts: Stmt[]
    try {
      stmts = parse(src)
    } catch (e) {
      throw new PineError(`In library ${path}: ${e instanceof Error ? e.message : String(e)}`, line)
    }
    const m = module(path + '::', stmts)
    loading.delete(path)
    modules.set(path, m)
    order.push(m)
    m.path = path
    return m
  }

  /** Resolve a module's imports (loading them first) and collect its names. */
  const module = (prefix: string, stmts: Stmt[]): Module => {
    const aliases = new Map<string, string>()
    const own = new Set<string>()
    for (const s of stmts) {
      if (s.k === 'import') {
        const dep = load(s.path, s.line)
        if (dep) aliases.set(s.alias, dep.prefix)
        else aliases.set(s.alias, s.path + '::')
      } else if (prefix) {
        if ((s.k === 'fn' && !s.method) || s.k === 'type' || s.k === 'enum') own.add(s.name)
        else if (s.k === 'assign' && s.mode !== 'reassign') own.add(s.name)
        else if (s.k === 'tassign') s.names.forEach((n) => own.add(n))
      }
    }
    return { path: '', prefix, aliases, own, stmts }
  }

  const main = module('', prog)
  if (missing.length) throw new LibraryMissingError(missing)
  const out: Stmt[] = []
  for (const m of order) out.push(...rename(m, true))
  out.push(...rename(main, false))
  return out
}

/** A module's statements with names rewritten (see the file comment). */
function rename(m: Module, isLib: boolean): Stmt[] {
  /** `name` (possibly dotted, possibly generic) as this module means it. */
  const ref = (name: string, shadow: ReadonlySet<string>): string => {
    // Type arguments: `array.new<p.Pattern>`, `map<int, Pivot>`.
    const lt = name.indexOf('<')
    if (lt > 0 && name.endsWith('>')) {
      const args = name
        .slice(lt + 1, -1)
        .split(',')
        .map((t) => ref(t.trim(), NONE))
      return ref(name.slice(0, lt), shadow) + '<' + args.join(',') + '>'
    }
    const dot = name.indexOf('.')
    const head = dot < 0 ? name : name.slice(0, dot)
    if (shadow.has(head)) return name
    if (dot > 0) {
      const target = m.aliases.get(head)
      if (target !== undefined) return target + name.slice(dot + 1)
    }
    if (m.own.has(head)) return m.prefix + name
    return name
  }
  const NONE: ReadonlySet<string> = new Set()

  const expr = (e: Expr, sh: ReadonlySet<string>): Expr => {
    switch (e.k) {
      case 'num':
      case 'str':
        return e
      case 'id':
        return { ...e, v: ref(e.v, sh) }
      case 'un':
        return { ...e, e: expr(e.e, sh) }
      case 'bin':
        return { ...e, l: expr(e.l, sh), r: expr(e.r, sh) }
      case 'tern':
        return { ...e, c: expr(e.c, sh), a: expr(e.a, sh), b: expr(e.b, sh) }
      case 'call': {
        const named: Record<string, Expr> = {}
        for (const k in e.named) named[k] = expr(e.named[k], sh)
        return {
          ...e,
          f: e.recv ? e.f : ref(e.f, sh),
          recv: e.recv ? expr(e.recv, sh) : undefined,
          args: e.args.map((x) => expr(x, sh)),
          named,
        }
      }
      case 'idx':
        return { ...e, e: expr(e.e, sh), i: expr(e.i, sh) }
      case 'get':
        return { ...e, e: expr(e.e, sh) }
      case 'tuple':
        return { ...e, items: e.items.map((x) => expr(x, sh)) }
      case 'block':
        return { ...e, s: stmt(e.s, sh) }
    }
  }

  const body = (ss: Stmt[], sh: ReadonlySet<string>) => ss.map((s) => stmt(s, sh))

  const stmt = (s: Stmt, sh: ReadonlySet<string>): Stmt => {
    switch (s.k) {
      case 'assign':
        return { ...s, name: ref(s.name, sh), e: expr(s.e, sh) }
      case 'tassign':
        return { ...s, names: s.names.map((n) => ref(n, sh)), e: expr(s.e, sh) }
      case 'expr':
        return { ...s, e: expr(s.e, sh) }
      case 'if':
        return {
          ...s,
          branches: s.branches.map((b) => ({ c: b.c && expr(b.c, sh), body: body(b.body, sh) })),
        }
      case 'for':
        return {
          ...s,
          from: expr(s.from, sh),
          to: expr(s.to, sh),
          step: s.step && expr(s.step, sh),
          body: body(s.body, sh),
        }
      case 'forin':
        return { ...s, coll: expr(s.coll, sh), body: body(s.body, sh) }
      case 'while':
        return { ...s, c: expr(s.c, sh), body: body(s.body, sh) }
      case 'switch':
        return {
          ...s,
          subj: s.subj && expr(s.subj, sh),
          cases: s.cases.map((c) => ({ c: c.c && expr(c.c, sh), body: body(c.body, sh) })),
        }
      case 'fn': {
        // Parameters and locals hide module names of the same spelling.
        const local = new Set<string>(sh)
        s.params.forEach((p) => local.add(p))
        declared(s.body, local)
        return {
          ...s,
          name: s.method ? s.name : ref(s.name, NONE),
          types: s.types?.map((t) => (t ? ref(t, NONE) : t)),
          defaults: s.defaults?.map((d) => d && expr(d, sh)),
          body: body(s.body, local),
        }
      }
      case 'type':
        return {
          ...s,
          name: ref(s.name, NONE),
          fields: s.fields.map((f) => ({
            ...f,
            type: f.type && ref(f.type, NONE),
            def: f.def && expr(f.def, NONE),
          })),
        }
      case 'enum':
        return { ...s, name: ref(s.name, NONE) }
      default:
        return s
    }
  }

  const out: Stmt[] = []
  for (const s of m.stmts) {
    if (s.k === 'import') continue
    // A library's own declaration is not an indicator() for the run.
    if (isLib && s.k === 'expr' && s.e.k === 'call' && s.e.f === 'library') continue
    out.push(stmt(s, NONE))
  }
  return out
}

/** Names a function body declares (`x = …`, `var x`, loop variables), any depth. */
function declared(ss: Stmt[], into: Set<string>): void {
  const exprs = (e: Expr | null | undefined): void => {
    if (!e) return
    if (e.k === 'block') declared([e.s], into)
    else if (e.k === 'un') exprs(e.e)
    else if (e.k === 'bin') {
      exprs(e.l)
      exprs(e.r)
    } else if (e.k === 'tern') {
      exprs(e.c)
      exprs(e.a)
      exprs(e.b)
    }
  }
  for (const s of ss) {
    switch (s.k) {
      case 'assign':
        if (s.mode !== 'reassign') into.add(s.name)
        exprs(s.e)
        break
      case 'tassign':
        s.names.forEach((n) => into.add(n))
        exprs(s.e)
        break
      case 'if':
        s.branches.forEach((b) => declared(b.body, into))
        break
      case 'for':
        into.add(s.v)
        declared(s.body, into)
        break
      case 'forin':
        into.add(s.v)
        if (s.idx) into.add(s.idx)
        declared(s.body, into)
        break
      case 'while':
        declared(s.body, into)
        break
      case 'switch':
        s.cases.forEach((c) => declared(c.body, into))
        break
      case 'expr':
        exprs(s.e)
        break
    }
  }
}
