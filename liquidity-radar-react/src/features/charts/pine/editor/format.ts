// "Format document" for the Pine editor. Its own module, loaded when the
// button (or Shift+Alt+F) is used, so the editor chunk stays small.
import { IND } from './editorMath'

/**
 * Every indentation level becomes four spaces (tabs and 2- or 3-space
 * scripts included), trailing spaces go. Levels are read from the indent
 * widths themselves — a wider line opens a level, a narrower one returns to
 * the level that width had — so continuation lines (inside brackets or after
 * a trailing operator) keep their extra offset past the level they belong
 * to. A 4-space script comes back unchanged.
 */
export function formatDocument(value: string): string {
  const lines = value.split('\n')
  // widths of the open levels: stack[k] = indent width of level k
  const stack: number[] = [0]
  let inContinuation = false
  return lines
    .map((raw) => {
      const line = raw.replace(/\s+$/, '')
      if (!line.trim()) return ''
      const lead = /^[ \t]*/.exec(line)![0]
      const width = lead.replace(/\t/g, IND).length
      const body = line.slice(lead.length)
      if (inContinuation) {
        // not a block level: keep its offset from the level it hangs under
        inContinuation = opensContinuation(body)
        const base = stack.findIndex((w) => w > width)
        const level = base === -1 ? stack.length - 1 : Math.max(0, base - 1)
        return IND.repeat(level) + ' '.repeat(Math.max(1, width - stack[level])) + body
      }
      let level: number
      if (width > stack[stack.length - 1]) {
        stack.push(width)
        level = stack.length - 1
      } else {
        while (stack.length > 1 && stack[stack.length - 1] > width) stack.pop()
        level = stack.length - 1
      }
      inContinuation = opensContinuation(body)
      return IND.repeat(level) + body
    })
    .join('\n')
}

/** Does the line end mid-expression (open bracket, trailing operator or comma)? */
export function opensContinuation(body: string): boolean {
  const t = body.replace(/\/\/.*$/, '').trimEnd()
  if (!t) return false
  let depth = 0
  let q: string | null = null
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) {
      if (c === '\\') i++
      else if (c === q) q = null
    } else if (c === '"' || c === "'") q = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
  }
  if (depth > 0) return true
  return /(?:[+\-*/%?:,]|\b(?:and|or|not)|==|!=|<=|>=|<|>|=)$/.test(t) && !/=>$/.test(t)
}
