// Autocomplete for the Pine editor: what word is being typed, which names
// match it and in what order. Pure functions; the candidate list comes from
// ../builtinsList (loaded on demand) plus the script's own names.
import { PINE_KEYWORDS, PINE_TYPES, PINE_VARS, PINE_BUILTINS, BUILTIN_DOCS } from '../builtinsList.ts'

export interface CompletionItem {
  name: string
  /** One-line signature / description when known. */
  doc?: string
  /** Declared in the script being edited. */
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
 * Ranked matches for `word`: script names first on equal score, then the
 * best score, then the shortest, then alphabetical. At most `limit`.
 */
export function complete(word: string, user: string[] = [], limit = 12): CompletionItem[] {
  const seen = new Set<string>()
  const scored: Array<{ it: CompletionItem; score: number }> = []
  for (const n of user) {
    const s = matchScore(word, n)
    if (s > 0) {
      scored.push({ it: { name: n, user: true }, score: s + 5 })
      seen.add(n)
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
    !item.user &&
    item.doc != null &&
    item.doc.startsWith(item.name + '(') &&
    !/^(if|for|while|switch|var|varip|import|export|type|enum|method)$/.test(item.name)
  return fnLike && nextChar !== '(' ? item.name + '(' : item.name
}
