// Intra-line highlighting for the History tab's diff: which characters
// changed inside a removed / added line pair. Loaded with the diff view, not
// with the editor, so the Pine panel chunk stays small.
import type { DiffLine, DiffPart } from './versions'

/** Character-level LCS above this many cells falls back to prefix/suffix only. */
const CHAR_LCS_CELLS = 40_000

/**
 * Character diff of two lines: runs of `=`, `-` (only in a) and `+` (only in
 * b). Common prefix and suffix are peeled first; the middle goes through an
 * LCS table when small enough, else it is one changed run per side.
 */
export function charDiff(a: string, b: string): Array<{ kind: '=' | '+' | '-'; text: string }> {
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  let s = 0
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const ma = a.slice(p, a.length - s)
  const mb = b.slice(p, b.length - s)
  const out: Array<{ kind: '=' | '+' | '-'; text: string }> = []
  const push = (kind: '=' | '+' | '-', text: string) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last && last.kind === kind) last.text += text
    else out.push({ kind, text })
  }
  push('=', a.slice(0, p))
  if (ma.length * mb.length > CHAR_LCS_CELLS) {
    push('-', ma)
    push('+', mb)
  } else {
    const n = ma.length
    const m = mb.length
    const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        L[i][j] = ma[i] === mb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (ma[i] === mb[j]) {
        push('=', ma[i])
        i++
        j++
      } else if (L[i + 1][j] >= L[i][j + 1]) push('-', ma[i++])
      else push('+', mb[j++])
    }
    push('-', ma.slice(i))
    push('+', mb.slice(j))
  }
  push('=', a.slice(a.length - s))
  return out
}

/**
 * Pair each run of removed lines with the added lines right after it (first
 * with first) and mark the characters that differ inside each pair. Pairs
 * that share under 40% of their characters stay plain, as they are
 * rewrites rather than edits.
 */
export function withIntraLine(rows: DiffLine[]): DiffLine[] {
  const out = rows.slice()
  let i = 0
  while (i < out.length) {
    if (out[i].kind !== '-') {
      i++
      continue
    }
    let j = i
    while (j < out.length && out[j].kind === '-') j++
    let k = j
    while (k < out.length && out[k].kind === '+') k++
    const pairs = Math.min(j - i, k - j)
    for (let q = 0; q < pairs; q++) {
      const del = out[i + q]
      const add = out[j + q]
      const d = charDiff(del.text, add.text)
      const same = d.filter((x) => x.kind === '=').reduce((n, x) => n + x.text.length, 0)
      const longest = Math.max(del.text.length, add.text.length)
      if (!longest || same / longest < 0.4) continue
      const parts = (keep: '-' | '+'): DiffPart[] =>
        d.filter((x) => x.kind === '=' || x.kind === keep).map((x) => ({ text: x.text, hl: x.kind === keep }))
      out[i + q] = { ...del, parts: parts('-') }
      out[j + q] = { ...add, parts: parts('+') }
    }
    i = k
  }
  return out
}
