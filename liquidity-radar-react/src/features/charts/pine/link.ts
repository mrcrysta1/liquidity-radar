// TradingView libraries for the Pine engine: `import Author/Library/Version
// as alias` pulls in a published library's source, and this file links it
// into the script so the runtime sees one program.
//
// Each library's own top-level names (functions, methods, types, enums,
// variables) are renamed to `Author/Library/Version::name`, so two libraries
// never clash and `alias.name` in the importing code points at exactly one of
// them. A method keeps working as `x.name(…)`: the runtime also registers it
// under its short name, and every call site carries the module prefixes it
// can see (`mods`), so `x.push(…)` inside library A resolves to A's push and
// a script importing two libraries with a same-named method gets the one
// whose declared receiver type fits (its own module first on a tie).
//
// Sources come from the caller (./libraries fetches them through
// /api/pine-lib); a missing one is a LibraryMissingError naming every path
// still needed.
//
// Kept free of runtime imports from the app so the engine tests can load it
// straight under Node.
import { parse, PineError } from './parser.ts'
import type { Expr, Stmt } from './parser.ts'

/** `import Author/Library/Version [as alias]` lines in a source, in order (authors may start with a digit: `0xjc`). */
const IMPORT_RE = /^[ \t]*import[ \t]+(\w+)\/(\w+)\/(\d+)/gm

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
  const re = /^[ \t]*import[ \t]+(\w+)\/(\w+)\/(\d+)(?:[ \t]+as[ \t]+([A-Za-z_]\w*))?/gm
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
  /** alias → the imported module. */
  aliases: Map<string, Module>
  /** Aliases that are also built-in namespaces (`as ta`): the library wins only for names it exports. */
  shadowing: Set<string>
  /** Top-level types, enums and variables this module declares (renamed with its prefix). */
  own: Set<string>
  /** Top-level functions and methods it declares (renamed too; a dotted `fn.x` is a namespace, not a field). */
  fns: Set<string>
  /** The module prefixes whose methods code in this module can call: its own first, then its imports'. */
  mods: string[]
  stmts: Stmt[]
}

/** Library paths are typed by people: refuse anything but the documented shape. */
const PATH_RE = /^\w+\/\w+\/\d+$/
const MAX_LIBRARIES = 24

/** Pine's built-in namespaces: an import alias spelt like one is ambiguous. */
export const BUILTIN_NAMESPACES = new Set(
  'ta math str array matrix map color input request ticker timeframe syminfo barstate line label box table linefill polyline strategy chart log runtime display plot shape location size format xloc yloc extend text font position order currency session dayofweek adjustment alert scale splits dividends earnings hline barmerge'.split(
    ' ',
  ),
)

/**
 * The program `prog` (parsed from the main script) with its imported
 * libraries linked in front of it. A program without imports comes back
 * as is. `warn` receives advice that does not stop the run (an alias that
 * shadows a built-in namespace, a library pulled in twice in two versions).
 */
export function linkProgram(prog: Stmt[], libs: LibrarySource = {}, warn?: (msg: string) => void): Stmt[] {
  if (!prog.some((s) => s.k === 'import')) return prog
  const get = typeof libs === 'function' ? libs : (p: string) => libs[p]
  const modules = new Map<string, Module>()
  const order: Module[] = []
  const missing: string[] = []
  const loading = new Set<string>()
  /** author/library (lower-case) → the first version seen and who imported it. */
  const versions = new Map<string, { version: string; via: string }>()

  const load = (path: string, line: number, via: string): Module | null => {
    const done = modules.get(path)
    if (done) return done
    if (!PATH_RE.test(path)) throw new PineError(`Bad library path '${path}'`, line)
    if (loading.has(path)) throw new PineError(`Library ${path} imports itself`, line)
    const [author, lib, version] = path.split('/')
    const key = (author + '/' + lib).toLowerCase()
    const first = versions.get(key)
    if (!first) versions.set(key, { version, via })
    else if (first.version !== version)
      warn?.(
        `Library ${author}/${lib} is used in two versions: ${first.version} (${first.via}) and ${version} (${via}); objects of one version cannot be passed to the other`,
      )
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
    const m = module(path + '::', stmts, `library ${path}`)
    loading.delete(path)
    modules.set(path, m)
    order.push(m)
    m.path = path
    return m
  }

  /** Resolve a module's imports (loading them first) and collect its names. */
  const module = (prefix: string, stmts: Stmt[], who: string): Module => {
    const aliases = new Map<string, Module>()
    const shadowing = new Set<string>()
    const own = new Set<string>()
    const fns = new Set<string>()
    const mods = [prefix]
    /** author/library → the version this module imports: two versions in one module is a mistake. */
    const mine = new Map<string, { version: string; line: number }>()
    for (const s of stmts) {
      if (s.k === 'import') {
        const [author, lib, version] = s.path.split('/')
        const key = (author + '/' + lib).toLowerCase()
        const earlier = mine.get(key)
        if (earlier && earlier.version !== version)
          throw new PineError(
            `Library ${author}/${lib} is imported twice, as version ${earlier.version} (line ${earlier.line}) and version ${version}: keep one import line`,
            s.line,
          )
        mine.set(key, { version, line: s.line })
        const dep = load(s.path, s.line, who)
        if (!dep) continue
        aliases.set(s.alias, dep)
        if (!mods.includes(dep.prefix)) mods.push(dep.prefix)
        if (BUILTIN_NAMESPACES.has(s.alias)) {
          shadowing.add(s.alias)
          warn?.(
            `Library alias '${s.alias}' (import ${s.path}) is also a built-in namespace: '${s.alias}.x' means the library's export when it has one, the built-in otherwise — write 'import ${s.path} as ${s.alias}Lib' to keep them apart`,
          )
        }
      } else if (prefix) {
        if (s.k === 'fn') fns.add(s.name)
        else if (s.k === 'type' || s.k === 'enum') own.add(s.name)
        else if (s.k === 'assign' && s.mode !== 'reassign') own.add(s.name)
        else if (s.k === 'tassign') s.names.forEach((n) => own.add(n))
      }
    }
    return { path: '', prefix, aliases, shadowing, own, fns, mods, stmts }
  }

  const main = module('', prog, 'your script')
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
      if (target !== undefined) {
        const rest = name.slice(dot + 1)
        const exported = rest.split('.')[0]
        // `ta.sma` with `import TradingView/ta/7` (alias `ta`): the library's
        // own export when it has one, else the built-in of that name.
        if (m.shadowing.has(head) && !target.own.has(exported) && !target.fns.has(exported)) return name
        return target.prefix + rest
      }
      // A field, `.new` or an enum member of this module's own type/enum/variable.
      if (m.own.has(head)) return m.prefix + name
      // An own *function* name before a dot is a namespace it shadows
      // (`display(show) => …` then `display.data_window`): leave it.
      return name
    }
    if (m.own.has(head) || m.fns.has(head)) return m.prefix + name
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
          mods: m.mods,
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
          // A method is prefixed like a function (the runtime also knows it by its short name).
          name: m.prefix + s.name,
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
  // An imported library contributes its declarations only. Its global-scope
  // code is the example that runs when the library is opened on its own —
  // plots, inputs, tables — and Pine does not run it for importers (library
  // functions may only read const globals). So: functions, types, enums, and
  // the globals those actually reference.
  const used = isLib ? globalsUsed(m.stmts) : null
  for (const s of m.stmts) {
    if (s.k === 'import') continue
    if (isLib) {
      if (s.k === 'assign') {
        if (s.mode === 'reassign' || !used!.has(s.name)) continue
      } else if (s.k === 'tassign') {
        if (!s.names.some((n) => used!.has(n))) continue
      } else if (s.k !== 'fn' && s.k !== 'type' && s.k !== 'enum') continue
    }
    out.push(stmt(s, NONE))
  }
  return out
}

/**
 * The global names a library's functions and type defaults read, closed over
 * the globals those globals read in turn (a constant built from a constant).
 */
function globalsUsed(stmts: Stmt[]): Set<string> {
  const byName = new Map<string, Expr>()
  for (const s of stmts) {
    if (s.k === 'assign' && s.mode !== 'reassign') byName.set(s.name, s.e)
    else if (s.k === 'tassign') s.names.forEach((n) => byName.set(n, s.e))
  }
  const used = new Set<string>()
  const seen = new Set<string>()
  const expr = (e: Expr | null | undefined): void => {
    if (!e) return
    switch (e.k) {
      case 'id':
        name(e.v)
        break
      case 'un':
        expr(e.e)
        break
      case 'bin':
        expr(e.l)
        expr(e.r)
        break
      case 'tern':
        expr(e.c)
        expr(e.a)
        expr(e.b)
        break
      case 'call':
        name(e.f)
        expr(e.recv)
        e.args.forEach(expr)
        for (const k in e.named) expr(e.named[k])
        break
      case 'idx':
        expr(e.e)
        expr(e.i)
        break
      case 'get':
        expr(e.e)
        break
      case 'tuple':
        e.items.forEach(expr)
        break
      case 'block':
        body([e.s])
        break
    }
  }
  const name = (v: string) => {
    const dot = v.indexOf('.')
    const head = dot < 0 ? v : v.slice(0, dot)
    if (!byName.has(head) || seen.has(head)) return
    seen.add(head)
    used.add(head)
    expr(byName.get(head))
  }
  const body = (ss: Stmt[]): void => {
    for (const s of ss) {
      switch (s.k) {
        case 'assign':
          expr(s.e)
          break
        case 'tassign':
          expr(s.e)
          break
        case 'expr':
          expr(s.e)
          break
        case 'if':
          s.branches.forEach((b) => {
            expr(b.c)
            body(b.body)
          })
          break
        case 'for':
          expr(s.from)
          expr(s.to)
          expr(s.step)
          body(s.body)
          break
        case 'forin':
          expr(s.coll)
          body(s.body)
          break
        case 'while':
          expr(s.c)
          body(s.body)
          break
        case 'switch':
          expr(s.subj)
          s.cases.forEach((c) => {
            expr(c.c)
            body(c.body)
          })
          break
        case 'fn':
          s.defaults?.forEach(expr)
          body(s.body)
          break
        case 'type':
          s.fields.forEach((f) => expr(f.def))
          break
      }
    }
  }
  body(stmts.filter((s) => s.k === 'fn' || s.k === 'type'))
  return used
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
