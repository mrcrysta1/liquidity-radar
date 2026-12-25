// The Pine code editor: a transparent textarea over a <pre> that carries the
// syntax colours (same font, padding and line height, so the glyphs line up),
// line numbers with error markers, an autocomplete popup and a find bar. Only
// the lines on screen are highlighted, so a 96 KB script types as fast as a
// short one. The text edits themselves are pure (features/charts/pine/editor).
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { Ref } from 'react'
import { lineHtml } from '../../../features/charts/pine/editor/tokenize'
import {
  countMatches,
  findNext,
  indent,
  lineEnd,
  lineOf,
  lineStart,
  newline,
  offsetOfLine,
  toggleComment,
} from '../../../features/charts/pine/editor/editorMath'
import type { Edit } from '../../../features/charts/pine/editor/editorMath'
import type { CompletionItem } from '../../../features/charts/pine/editor/complete'

export interface Problem {
  level: 'error' | 'warn'
  msg: string
  /** 1-based, when known. */
  line?: number
  col?: number
}

export interface CodeEditorHandle {
  /** Select a line and scroll it into view. */
  jumpTo(line: number): void
  focus(): void
  openFind(): void
  /** Format document: 4-space indentation, no trailing spaces (Shift+Alt+F). */
  format(): void
}

interface Props {
  value: string
  onChange(v: string): void
  problems: Problem[]
  /** Ctrl+Enter. */
  onRun(): void
  ref?: Ref<CodeEditorHandle>
}

/** Line height, px — matches .pine-editor in index.css. */
const LH = 18
/** Lines rendered beyond the visible ones, each side. */
const OVERSCAN = 12

type Completer = typeof import('../../../features/charts/pine/editor/complete')
let completer: Completer | null = null
let completerLoading: Promise<Completer> | null = null
/** The builtins list is a few KB: fetched on the first keystroke, not with the panel. */
function loadCompleter(): Promise<Completer> {
  if (completer) return Promise.resolve(completer)
  completerLoading ??= import('../../../features/charts/pine/editor/complete').then((m) => (completer = m))
  return completerLoading
}

/** The popup's max height (px) — matches .pe-popup in index.css. */
const POPUP_H = 200

interface Popup {
  items: CompletionItem[]
  from: number
  index: number
  /** px within the editor body: `top` when it opens below the line, `bottom` when above. */
  top?: number
  bottom?: number
  left: number
}

export function CodeEditor({ value, onChange, problems, onRun, ref }: Props) {
  const taRef = useRef<HTMLTextAreaElement>(null)
  const hlRef = useRef<HTMLDivElement>(null)
  const gutterRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const [win, setWin] = useState({ from: 0, to: 40 })
  const [popup, setPopup] = useState<Popup | null>(null)
  const [find, setFind] = useState<{ open: boolean; q: string; at: number }>({ open: false, q: '', at: -1 })
  const findRef = useRef<HTMLInputElement>(null)

  const lines = useMemo(() => value.split('\n'), [value])
  const byLine = useMemo(() => {
    const m = new Map<number, Problem>()
    // the first error on a line wins over a warning
    for (const p of problems) if (p.line && (!m.has(p.line) || m.get(p.line)!.level === 'warn')) m.set(p.line, p)
    return m
  }, [problems])

  /** Mirror the textarea's scroll onto the colour layer and gutter, and re-window when needed. */
  const sync = useCallback(() => {
    const ta = taRef.current
    if (!ta) return
    if (hlRef.current) hlRef.current.style.transform = `translate(${-ta.scrollLeft}px,${-ta.scrollTop}px)`
    if (gutterRef.current) gutterRef.current.style.transform = `translateY(${-ta.scrollTop}px)`
    const first = Math.floor(ta.scrollTop / LH)
    const visible = Math.ceil(ta.clientHeight / LH) + 1
    setWin((w) => {
      if (first >= w.from + OVERSCAN / 2 && first + visible <= w.to - OVERSCAN / 2) return w
      return { from: Math.max(0, first - OVERSCAN), to: first + visible + OVERSCAN }
    })
  }, [])
  // A loaded script can be shorter than the scroll position: re-window on every text change.
  useEffect(() => {
    sync()
  }, [value, sync])

  const apply = (e: Edit) => {
    const ta = taRef.current
    if (!ta) return
    onChange(e.value)
    // React sets .value on render; the selection has to wait for it.
    requestAnimationFrame(() => {
      ta.setSelectionRange(e.start, e.end)
      // A textarea keeps its horizontal scroll when the caret lands at the
      // start of a new line (1px in is "visible"): bring the caret's column
      // back into view, as every code editor does.
      const col = e.start - lineStart(e.value, e.start)
      const x = col * ((measureRef.current?.getBoundingClientRect().width || 72) / 10)
      if (x < ta.scrollLeft + 8) ta.scrollLeft = Math.max(0, x - 8)
      sync()
    })
  }

  const jumpTo = (line: number) => {
    const ta = taRef.current
    if (!ta) return
    const pos = offsetOfLine(ta.value, line)
    ta.focus()
    ta.setSelectionRange(pos, lineEnd(ta.value, pos))
    ta.scrollTop = Math.max(0, (line - 4) * LH)
    sync()
  }
  // ---- autocomplete
  const closePopup = () => setPopup(null)
  const showCompletions = (ta: HTMLTextAreaElement) => {
    const run = (m: Completer) => {
      const cursor = ta.selectionStart
      if (ta.selectionEnd !== cursor || document.activeElement !== ta) return setPopup(null)
      const ctx = m.completionContext(ta.value, cursor)
      if (!ctx) return setPopup(null)
      // Script names, plus "alias." library members and "obj." type fields once a dot is typed.
      const own: Array<string | CompletionItem> = m.userNames(ta.value)
      if (ctx.word.includes('.')) own.push(...m.libraryItems(ta.value), ...m.typeItems(ta.value))
      const items = m.complete(ctx.word, own)
      if (!items.length) return setPopup(null)
      const line = lineOf(ta.value, cursor)
      const col = cursor - lineStart(ta.value, cursor) - ctx.word.length
      const charW = (measureRef.current?.getBoundingClientRect().width || 72) / 10
      const bodyW = bodyRef.current?.clientWidth || 300
      const bodyH = bodyRef.current?.clientHeight || 200
      const lineTop = (line - 1) * LH + 6 - ta.scrollTop
      // Below the caret line when it fits, else above it (the editor box clips).
      const room = bodyH - (lineTop + LH)
      const above = room < POPUP_H && lineTop > room
      setPopup({
        items,
        from: ctx.from,
        index: 0,
        top: above ? undefined : lineTop + LH,
        bottom: above ? bodyH - lineTop : undefined,
        left: Math.max(0, Math.min(bodyW - 240, 8 + col * charW - ta.scrollLeft)),
      })
    }
    if (completer) run(completer)
    else void loadCompleter().then(run, () => {})
  }
  const accept = (p: Popup, item: CompletionItem) => {
    const ta = taRef.current
    if (!ta || !completer) return
    const cursor = ta.selectionStart
    const ins = completer.insertion(item, ta.value[cursor] || '')
    const next = ta.value.slice(0, p.from) + ins + ta.value.slice(cursor)
    setPopup(null)
    apply({ value: next, start: p.from + ins.length, end: p.from + ins.length })
  }

  // ---- find
  const openFind = () => {
    setFind((f) => ({ ...f, open: true }))
    requestAnimationFrame(() => {
      findRef.current?.focus()
      findRef.current?.select()
    })
  }
  const format = () => {
    // the formatter is its own small chunk, fetched on first use
    void import('../../../features/charts/pine/editor/format').then(({ formatDocument }) => {
      const ta = taRef.current
      if (!ta) return
      const next = formatDocument(ta.value)
      if (next === ta.value) return
      // keep the caret on the same line
      const line = lineOf(ta.value, ta.selectionStart)
      const pos = offsetOfLine(next, line)
      apply({ value: next, start: pos, end: pos })
    })
  }
  useImperativeHandle(ref, () => ({
    jumpTo,
    focus: () => taRef.current?.focus(),
    openFind,
    format,
  }))
  const select = (at: number, len: number) => {
    const ta = taRef.current
    if (!ta || at < 0) return
    ta.setSelectionRange(at, at + len)
    const line = lineOf(ta.value, at)
    const top = (line - 1) * LH
    if (top < ta.scrollTop || top > ta.scrollTop + ta.clientHeight - LH * 2) ta.scrollTop = Math.max(0, top - LH * 3)
    sync()
  }
  const findStep = (q: string, backwards: boolean, fromCur = true) => {
    const ta = taRef.current
    if (!ta || !q) return
    const from = fromCur ? (backwards ? ta.selectionStart : ta.selectionEnd) : 0
    const at = findNext(ta.value, q, from, backwards)
    setFind((f) => ({ ...f, q, at }))
    select(at, q.length)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget
    const { selectionStart: a, selectionEnd: b, value: v } = ta
    const mod = e.ctrlKey || e.metaKey
    if (popup) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const d = e.key === 'ArrowDown' ? 1 : -1
        setPopup({ ...popup, index: (popup.index + d + popup.items.length) % popup.items.length })
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        accept(popup, popup.items[popup.index])
        return
      }
      if (e.key === 'Escape') {
        // Only the completion list closes; the indicator menu around the
        // editor also binds Escape and would otherwise close as well.
        e.preventDefault()
        e.stopPropagation()
        closePopup()
        return
      }
    }
    if (mod && e.key === 'Enter') {
      e.preventDefault()
      onRun()
      return
    }
    if (mod && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault()
      openFind()
      return
    }
    if (mod && e.key === '/') {
      e.preventDefault()
      apply(toggleComment(v, a, b))
      return
    }
    if (e.shiftKey && e.altKey && (e.key === 'F' || e.key === 'f')) {
      e.preventDefault()
      format()
      return
    }
    if (mod && e.key === ' ') {
      e.preventDefault()
      showCompletions(ta)
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      apply(indent(v, a, b, e.shiftKey))
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && a === b) {
      e.preventDefault()
      apply(newline(v, a))
      return
    }
    if (e.key === 'Escape' && find.open) {
      e.stopPropagation()
      setFind((f) => ({ ...f, open: false }))
    }
  }

  const onInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget
    onChange(ta.value)
    // Typing a letter or a dot (re)opens the list; deleting closes it.
    const ev = e.nativeEvent as InputEvent
    const data = typeof ev.data === 'string' ? ev.data : ''
    if (/^[\w.]$/.test(data) || popup) showCompletions(ta)
  }

  // The textarea covers the colour layer, so hovering a marked line shows its
  // message through the textarea's own tooltip (set for the line under the mouse).
  const onHover = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget
    if (!byLine.size) {
      if (ta.title) ta.title = ''
      return
    }
    const y = e.clientY - ta.getBoundingClientRect().top + ta.scrollTop - 6
    const p = byLine.get(Math.floor(y / LH) + 1)
    const next = p ? (p.level === 'error' ? 'Error: ' : 'Warning: ') + p.msg : ''
    if (ta.title !== next) ta.title = next
  }

  const total = lines.length
  const from = Math.min(win.from, Math.max(0, total - 1))
  const to = Math.min(win.to, total)
  const visible = lines.slice(from, to)
  const matches = find.open ? countMatches(value, find.q) : 0

  return (
    // data-esc-own: while the completion list or the find bar is up, the first
    // Escape is theirs — the indicator menu's dismiss hook checks for it.
    <div className="pe" data-esc-own={popup || find.open ? '' : undefined}>
      {find.open ? (
        <div className="pe-find" role="search">
          <input
            ref={findRef}
            className="ind-search"
            placeholder="Find…"
            aria-label="Find in script"
            value={find.q}
            onChange={(e) => findStep(e.target.value, false, false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                findStep(find.q, e.shiftKey)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setFind((f) => ({ ...f, open: false }))
                taRef.current?.focus()
              }
            }}
          />
          <span className="pe-find-n">{find.q ? (matches ? matches + ' found' : 'none') : ''}</span>
          <button type="button" className="pine-btn sm" onClick={() => findStep(find.q, true)} aria-label="Previous">
            ↑
          </button>
          <button type="button" className="pine-btn sm" onClick={() => findStep(find.q, false)} aria-label="Next">
            ↓
          </button>
          <button
            type="button"
            className="pine-btn sm"
            onClick={() => {
              setFind((f) => ({ ...f, open: false }))
              taRef.current?.focus()
            }}
            aria-label="Close find"
          >
            ✕
          </button>
        </div>
      ) : null}
      <div className="pine-editor pe-box">
        <div className="pine-gutter pe-gutter" aria-hidden="true">
          <div ref={gutterRef} className="pe-gutter-in">
            <div style={{ height: from * LH }} />
            {visible.map((_, i) => {
              const n = from + i + 1
              const p = byLine.get(n)
              return (
                <div key={n} className={p ? (p.level === 'error' ? 'err' : 'warn') : undefined} title={p?.msg}>
                  {n}
                </div>
              )
            })}
            <div style={{ height: Math.max(0, total - to) * LH }} />
          </div>
        </div>
        <div className="pe-body" ref={bodyRef}>
          <pre className="pe-hl" aria-hidden="true">
            <div ref={hlRef} className="pe-hl-in">
              <div style={{ height: from * LH }} />
              {visible.map((l, i) => {
                const n = from + i + 1
                const p = byLine.get(n)
                return (
                  <div
                    key={n}
                    className={'pe-line' + (p ? (p.level === 'error' ? ' pe-err' : ' pe-warn') : '')}
                    dangerouslySetInnerHTML={{ __html: lineHtml(l) }}
                  />
                )
              })}
              <span ref={measureRef} className="pe-measure">
                MMMMMMMMMM
              </span>
            </div>
          </pre>
          <textarea
            ref={taRef}
            className="pine-code pe-ta"
            value={value}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            wrap="off"
            aria-label="Pine Script source"
            aria-autocomplete="list"
            aria-expanded={!!popup}
            onChange={onInput}
            onKeyDown={onKeyDown}
            onScroll={sync}
            onMouseMove={onHover}
            onBlur={() => setTimeout(closePopup, 150)}
            onClick={closePopup}
          />
          {popup ? (
            <div
              className="pe-popup"
              role="listbox"
              style={{ top: popup.top, bottom: popup.bottom, left: popup.left }}
            >
              {popup.items.map((it, i) => (
                <div
                  key={it.name}
                  role="option"
                  aria-selected={i === popup.index}
                  // keyboard moves keep the pick in view inside the scrolling list
                  ref={i === popup.index ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                  className={'pe-opt' + (i === popup.index ? ' on' : '')}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    accept(popup, it)
                  }}
                  onMouseEnter={() => setPopup({ ...popup, index: i })}
                >
                  <span className={'pe-opt-name' + (it.user ? ' user' : '')}>{it.name}</span>
                  {i === popup.index && it.doc ? <span className="pe-opt-doc">{it.doc}</span> : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
