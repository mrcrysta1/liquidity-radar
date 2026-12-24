// Pure text edits behind the Pine editor's keys: indent / outdent, comment
// toggling, auto-indent on Enter, find. Each returns the new value and the
// selection to set, so the component only applies them.
export const IND = '    '

export interface Edit {
  value: string
  start: number
  end: number
}

/** Start offset of the line containing `pos`. */
export function lineStart(value: string, pos: number): number {
  return value.lastIndexOf('\n', pos - 1) + 1
}
/** End offset (before the newline) of the line containing `pos`. */
export function lineEnd(value: string, pos: number): number {
  const i = value.indexOf('\n', pos)
  return i === -1 ? value.length : i
}
/** 1-based line number of `pos`. */
export function lineOf(value: string, pos: number): number {
  let n = 1
  for (let i = 0; i < pos && i < value.length; i++) if (value.charCodeAt(i) === 10) n++
  return n
}
/** Offset of the first character of 1-based `line` (clamped). */
export function offsetOfLine(value: string, line: number): number {
  let pos = 0
  for (let i = 1; i < line; i++) {
    const nl = value.indexOf('\n', pos)
    if (nl === -1) return pos
    pos = nl + 1
  }
  return pos
}

/** The block of whole lines a selection touches: [from, to) without the trailing newline. */
function blockOf(value: string, a: number, b: number): [number, number] {
  const from = lineStart(value, a)
  // a selection ending right after a newline does not include the next line
  const to = lineEnd(value, b > a && value[b - 1] === '\n' ? b - 1 : b)
  return [from, to]
}

/** Tab: four spaces at the caret, or every selected line indented; Shift+Tab outdents. */
export function indent(value: string, a: number, b: number, outdent: boolean): Edit {
  if (a === b && !outdent) {
    return { value: value.slice(0, a) + IND + value.slice(a), start: a + IND.length, end: a + IND.length }
  }
  const [from, to] = blockOf(value, a, b)
  const lines = value.slice(from, to).split('\n')
  let firstDelta = 0
  const next = lines.map((l, i) => {
    const r = outdent ? l.replace(/^( {1,4}|\t)/, '') : IND + l
    if (i === 0) firstDelta = r.length - l.length
    return r
  })
  const block = next.join('\n')
  const start = Math.max(from, a + firstDelta)
  return {
    value: value.slice(0, from) + block + value.slice(to),
    start: a === b ? start : from,
    end: a === b ? start : from + block.length,
  }
}

/** Ctrl+/: comment every selected line, or uncomment when all of them are. */
export function toggleComment(value: string, a: number, b: number): Edit {
  const [from, to] = blockOf(value, a, b)
  const lines = value.slice(from, to).split('\n')
  const code = lines.filter((l) => l.trim())
  const allCommented = code.length > 0 && code.every((l) => /^\s*\/\//.test(l))
  const minIndent = Math.min(...code.map((l) => /^\s*/.exec(l)![0].length), Infinity)
  const pad = isFinite(minIndent) ? minIndent : 0
  const next = lines.map((l) => {
    if (!l.trim()) return l
    if (allCommented) return l.replace(/^(\s*)\/\/ ?/, '$1')
    return l.slice(0, pad) + '// ' + l.slice(pad)
  })
  const block = next.join('\n')
  const firstDelta = next[0].length - lines[0].length
  if (a === b) {
    const start = Math.max(from, a + firstDelta)
    return { value: value.slice(0, from) + block + value.slice(to), start, end: start }
  }
  return { value: value.slice(0, from) + block + value.slice(to), start: from, end: from + block.length }
}

/** Does a line open a block (its next line is indented one step)? */
export function opensBlock(line: string): boolean {
  const t = line.replace(/\/\/.*$/, '').trim()
  if (!t) return false
  return (
    /=>\s*$/.test(t) ||
    /^(if|else|for|while|switch|type|enum)\b/.test(t) ||
    /^(export\s+)?(type|enum|method)\b/.test(t) ||
    /[([{,]\s*$/.test(t)
  )
}

/** Enter: keep the indentation, one step deeper after a block opener. */
export function newline(value: string, a: number): Edit {
  const ls = lineStart(value, a)
  const line = value.slice(ls, a)
  let lead = /^\s*/.exec(line)![0]
  if (opensBlock(line)) lead += IND
  const ins = '\n' + lead
  return { value: value.slice(0, a) + ins + value.slice(a), start: a + ins.length, end: a + ins.length }
}

/**
 * Next match of `needle` at or after `from` (wrapping), case-insensitive;
 * `backwards` searches before `from`. -1 when absent or empty.
 */
export function findNext(value: string, needle: string, from: number, backwards = false): number {
  if (!needle) return -1
  const hay = value.toLowerCase()
  const n = needle.toLowerCase()
  if (backwards) {
    const i = from > 0 ? hay.lastIndexOf(n, from - 1) : -1
    return i !== -1 ? i : hay.lastIndexOf(n)
  }
  const i = hay.indexOf(n, from)
  return i !== -1 ? i : hay.indexOf(n)
}

/** How many times `needle` occurs (case-insensitive). */
export function countMatches(value: string, needle: string): number {
  if (!needle) return 0
  const hay = value.toLowerCase()
  const n = needle.toLowerCase()
  let c = 0
  for (let i = hay.indexOf(n); i !== -1; i = hay.indexOf(n, i + n.length)) c++
  return c
}
