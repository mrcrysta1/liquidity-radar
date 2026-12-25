// Autocomplete for the Pine editor: what word is being typed, which names
// match it and in what order. Pure functions; the candidate list comes from
// ../builtinsList (loaded on demand) plus the script's own names, the
// members of its imported libraries ("alias.") and the fields / methods of
// its user-defined types ("obj.").
import { PINE_KEYWORDS, PINE_TYPES, PINE_VARS, PINE_BUILTINS, BUILTIN_DOCS } from '../builtinsList.ts'
import { exportsOf, importAliases } from '../link.ts'
import type { LibraryExport } from '../link.ts'
import { librarySource } from '../libraries.ts'

export interface CompletionItem {
  name: string
  /** One-line signature / description when known. */
  doc?: string
  /** Declared in the script being edited (or one of its libraries). */
  user?: boolean
}

export interface CompletionContext {
  /** Where the word starts (replace text[from, cursor) with the pick). */
  from: number
  word: string
}

const WORD_RE = /[A-Za-z_][\w.]*$/

/**
 * The word under the cursor when the popup should show: after a namespace
 * dot ("ta."), or once two identifier characters are typed. Null otherwise
 * (inside a string or comment too).
 */
export function completionContext(text: string, cursor: number): CompletionContext | null {
  const ls = text.lastIndexOf('\n', cursor - 1) + 1
  const line = text.slice(ls, cursor)
  if (inStringOrComment(line)) return null
  const m = WORD_RE.exec(line)
  if (!m) return null
  const word = m[0]
  const dot = word.lastIndexOf('.')
  if (dot === -1 && word.length < 2) return null
  // "1.5" is a number, not a member access
  if (/^\d/.test(word)) return null
  return { from: cursor - word.length, word }
}

function inStringOrComment(line: string): boolean {
  let q: string | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) {
      if (c === '\\') i++
      else if (c === q) q = null
    } else if (c === '"' || c === "'") q = c
    else if (c === '/' && line[i + 1] === '/') return true
  }
  return q != null
}

const KW = new Set(PINE_KEYWORDS)

/**
 * Names the script declares: assignments (`x = …`, `var float x = …`),
 * functions (`f(a, b) =>`), types / enums and tuple destructuring. A cheap
 * regex pass, good enough for a popup.
 */
export function userNames(src: string): string[] {
  const out = new Set<string>()
  const add = (n: string) => {
    if (n && !KW.has(n) && !/^\d/.test(n)) out.add(n)
  }
  const ASSIGN = /^[ \t]*(?:(?:var|varip)\s+)?(?:(?:[A-Za-z_][\w.]*(?:<[^>\n]*>)?)\s+)?([A-Za-z_]\w*)\s*:?=(?!=|>)/gm
  const FN = /^[ \t]*(?:export\s+)?(?:method\s+)?([A-Za-z_]\w*)\s*\([^)\n]*\)\s*=>/gm
  const TYPE = /^[ \t]*(?:export\s+)?(?:type|enum)\s+([A-Za-z_]\w*)/gm
  const TUPLE = /^[ \t]*\[([^\]\n]+)\]\s*=(?!=)/gm
  let m: RegExpExecArray | null
  while ((m = ASSIGN.exec(src))) add(m[1])
  while ((m = FN.exec(src))) add(m[1])
  while ((m = TYPE.exec(src))) add(m[1])
  while ((m = TUPLE.exec(src))) m[1].split(',').forEach((p) => add(p.trim()))
  return [...out]
}

// ---- imported libraries: "alias." members ----
/** A library version never changes: its exports are worked out once per path. */
const libCache = new Map<string, { src: string; exports: LibraryExport[] }>()

function libraryExports(path: string, src: string): LibraryExport[] {
  const hit = libCache.get(path)
  if (hit && hit.src === src) return hit.exports
  const exports = exportsOf(src)
  libCache.set(path, { src, exports })
  return exports
}

/** "alias.name(params) — doc" for a library member, the way the popup shows it. */
function libraryDoc(alias: string, e: LibraryExport): string {
  const head =
    e.kind === 'type'
      ? `${alias}.${e.name}.new(…) — type`
      : e.kind === 'enum'
        ? `${alias}.${e.name} — enum`
        : `${alias}.${e.name}(${e.params})${e.kind === 'method' ? ' — method' : ''}`
  return e.doc ? `${head} — ${e.doc}` : head
}

/**
 * Completion items for every `alias.member` of the libraries `src` imports
 * whose source is at hand (`getSource`; the page's cache by default). A
 * library still downloading adds nothing until the next keystroke.
 */
export function libraryItems(src: string, getSource: (path: string) => string | undefined = librarySource): CompletionItem[] {
  const out: CompletionItem[] = []
  for (const { alias, path } of importAliases(src)) {
    const lib = getSource(path)
    if (lib == null) continue
    for (const e of libraryExports(path, lib)) out.push({ name: alias + '.' + e.name, doc: libraryDoc(alias, e), user: true })
  }
  return out
}

// ---- user-defined types: "obj." fields and methods ----
interface UserType {
  fields: Array<{ type: string; name: string }>
  methods: Array<{ name: string; params: string }>
}

/** `type Name` blocks (their indented `type name [= default]` lines) and `method m(Name this, …)` declarations. */
export function userTypes(src: string): Map<string, UserType> {
  const types = new Map<string, UserType>()
  const lines = src.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:export\s+)?type\s+([A-Za-z_]\w*)\s*$/.exec(lines[i])
    if (!m) continue
    const t: UserType = { fields: [], methods: [] }
    for (let k = i + 1; k < lines.length; k++) {
      const l = lines[k]
      if (!l.trim()) continue
      if (!/^[ \t]/.test(l)) break
      const f = /^[ \t]+(?:(?:const|simple|series)\s+)?([A-Za-z_][\w.]*(?:<[^>]*>|\[\])?)\s+([A-Za-z_]\w*)/.exec(l)
      if (f) t.fields.push({ type: f[1], name: f[2] })
    }
    types.set(m[1], t)
  }
  const METHOD = /^[ \t]*(?:export\s+)?method\s+([A-Za-z_]\w*)\s*\(\s*(?:(?:const|simple|series)\s+)?([A-Za-z_]\w*)\s+\w+\s*,?\s*([^)\n]*)\)/gm
  for (const m of src.matchAll(METHOD)) {
    const t = types.get(m[2])
    if (t) t.methods.push({ name: m[1], params: m[3].trim() })
  }
  return types
}

/** Variables declared with a user type: `Name x = …`, `var Name x = …`, `x = Name.new(…)`. */
function typedVars(src: string, types: Map<string, UserType>): Map<string, string> {
  const out = new Map<string, string>()
  const DECL = /^[ \t]*(?:(?:var|varip)\s+)?([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*=(?!=|>)/gm
  const NEW = /^[ \t]*(?:(?:var|varip)\s+)?(?:[A-Za-z_]\w*\s+)?([A-Za-z_]\w*)\s*:?=\s*([A-Za-z_]\w*)\.new\b/gm
  for (const m of src.matchAll(DECL)) if (types.has(m[1])) out.set(m[2], m[1])
  for (const m of src.matchAll(NEW)) if (types.has(m[2])) out.set(m[1], m[2])
  return out
}

/**
 * Completion items for the script's own types: `Name.new(fields)` and, for
 * each variable of such a type, `obj.field` and `obj.method(…)`.
 */
export function typeItems(src: string): CompletionItem[] {
  const types = userTypes(src)
  if (!types.size) return []
  const out: CompletionItem[] = []
  for (const [name, t] of types) {
    const sig = t.fields.map((f) => f.name).join(', ')
    out.push({ name: name + '.new', doc: `${name}.new(${sig}) → ${name}`, user: true })
  }
  for (const [v, tn] of typedVars(src, types)) {
    const t = types.get(tn)!
    for (const f of t.fields) out.push({ name: v + '.' + f.name, doc: `${f.type} ${f.name} — field of ${tn}`, user: true })
    for (const m of t.methods) out.push({ name: v + '.' + m.name, doc: `${v}.${m.name}(${m.params}) — method of ${tn}`, user: true })
  }
  return out
}

const ALL: CompletionItem[] = [
  ...PINE_KEYWORDS,
  ...PINE_TYPES,
  ...PINE_VARS,
  ...PINE_BUILTINS,
].map((name) => ({ name, doc: BUILTIN_DOCS[name] }))

/** 0 = no match; higher is better. */
export function matchScore(word: string, name: string): number {
  if (name === word) return 0 // nothing to complete
  if (name.startsWith(word)) {
    // "ta." lists the namespace; "ta.s" its members starting with s
    const rest = name.slice(word.length)
    return rest.indexOf('.') === -1 ? 100 : 60
  }
  const lw = word.toLowerCase()
  const ln = name.toLowerCase()
  if (ln.startsWith(lw)) return 50
  if (word.indexOf('.') === -1) {
    // a bare word also matches the member after the dot: "sma" → ta.sma
    const dot = name.lastIndexOf('.')
    if (dot !== -1) {
      const member = ln.slice(dot + 1)
      if (member.startsWith(lw)) return 30
    }
    if (ln.indexOf(lw) !== -1 && lw.length >= 3) return 10
  }
  return 0
}

/**
 * Ranked matches for `word`: script names (bare names, or items carrying a
 * doc) first on equal score, then the best score, then the shortest, then
 * alphabetical. At most `limit`.
 */
export function complete(word: string, user: Array<string | CompletionItem> = [], limit = 12): CompletionItem[] {
  const seen = new Set<string>()
  const scored: Array<{ it: CompletionItem; score: number }> = []
  for (const u of user) {
    const it: CompletionItem = typeof u === 'string' ? { name: u, user: true } : { ...u, user: true }
    if (seen.has(it.name)) continue
    const s = matchScore(word, it.name)
    if (s > 0) {
      scored.push({ it, score: s + 5 })
      seen.add(it.name)
    }
  }
  for (const it of ALL) {
    if (seen.has(it.name)) continue
    const s = matchScore(word, it.name)
    if (s > 0) scored.push({ it, score: s })
  }
  scored.sort(
    (a, b) =>
      b.score - a.score || a.it.name.length - b.it.name.length || (a.it.name < b.it.name ? -1 : 1),
  )
  return scored.slice(0, limit).map((x) => x.it)
}

/** The text to insert for a pick: functions get "(" when the next char is not one. */
export function insertion(item: CompletionItem, nextChar: string): string {
  const fnLike =
    item.doc != null &&
    item.doc.startsWith(item.name + '(') &&
    !/^(if|for|while|switch|var|varip|import|export|type|enum|method)$/.test(item.name)
  return fnLike && nextChar !== '(' ? item.name + '(' : item.name
}
