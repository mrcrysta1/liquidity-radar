// The pane menu: a small popover inside the chart (⋯ on a legend row, a
// right-click or long-press on a pane legend). Plain DOM like the legends it
// opens from; the entries come from ./indicators/paneMath paneMenuEntries.
//
// Keyboard: focus lands on the first item; ArrowUp/ArrowDown/Home/End walk
// the enabled items, Enter/Space pick, Escape (or Tab) closes and gives the
// focus back to what opened it. A press outside closes it.
import type { PaneMenuAction, PaneMenuEntry } from './indicators/paneMath'

interface OpenMenu {
  el: HTMLElement
  back: HTMLElement | null
  off: () => void
}
let open: OpenMenu | null = null

export function paneMenuOpen(): boolean {
  return !!open
}

export function closePaneMenu(focusBack = true): void {
  const m = open
  if (!m) return
  open = null
  m.off()
  m.el.remove()
  if (!focusBack || !m.back) return
  // The legend rows are rebuilt with live values: the opener may have been
  // replaced by an identical button meanwhile.
  let back: HTMLElement | null = m.back
  if (!back.isConnected) {
    const { act, uid } = back.dataset
    back = act && uid ? document.querySelector<HTMLElement>('[data-act="' + act + '"][data-uid="' + uid + '"]') : null
  }
  back?.focus()
}

export interface PaneMenuOptions {
  /** The positioned element the menu goes in (#chartWrap). */
  container: HTMLElement
  /** Where to open: a point (client px) or under an element. */
  at: { x: number; y: number } | HTMLElement
  entries: PaneMenuEntry[]
  label: string
  onPick(id: PaneMenuAction): void
  /** Focused again when the menu closes by keyboard. */
  returnFocus?: HTMLElement | null
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The menu's markup (exported for tests). */
export function paneMenuHtml(entries: PaneMenuEntry[]): string {
  return entries
    .map((e) => {
      if ('heading' in e) return '<div class="pane-menu-lbl" role="presentation">' + esc(e.heading) + '</div>'
      if ('sep' in e) return '<div class="sn-msep" role="separator"></div>'
      const check = e.checked !== undefined
      return (
        '<button type="button" tabindex="-1" role="' +
        (check ? 'menuitemcheckbox' : 'menuitem') +
        '" data-id="' +
        e.id +
        '"' +
        (check ? ' aria-checked="' + !!e.checked + '"' : '') +
        (e.disabled ? ' disabled aria-disabled="true"' : '') +
        ' class="sn-mi' +
        (e.checked ? ' on' : '') +
        (e.danger ? ' dctx-danger' : '') +
        '"><span class="sn-check" aria-hidden="true">' +
        (e.checked ? '✓' : '') +
        '</span><span class="sn-mi-label">' +
        esc(e.label) +
        '</span>' +
        (e.hint ? '<kbd class="sn-kbd">' + esc(e.hint) + '</kbd>' : '') +
        '</button>'
      )
    })
    .join('')
}

export function openPaneMenu(o: PaneMenuOptions): HTMLElement {
  closePaneMenu(false)
  const el = document.createElement('div')
  el.className = 'sn-menu pane-menu'
  el.setAttribute('role', 'menu')
  el.setAttribute('aria-label', o.label)
  el.innerHTML = paneMenuHtml(o.entries)
  el.style.visibility = 'hidden'
  o.container.appendChild(el)
  place(el, o.container, o.at)
  el.style.visibility = ''

  const items = () => Array.from(el.querySelectorAll<HTMLButtonElement>('button.sn-mi:not([disabled])'))
  const focusAt = (k: number) => {
    const list = items()
    if (!list.length) return
    list[(k + list.length) % list.length].focus()
  }
  el.addEventListener('keydown', (e) => {
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') focusAt(at + 1)
    else if (e.key === 'ArrowUp') focusAt(at < 0 ? -1 : at - 1)
    else if (e.key === 'Home') focusAt(0)
    else if (e.key === 'End') focusAt(-1)
    else if (e.key === 'Escape') closePaneMenu(true)
    else if (e.key === 'Tab') {
      closePaneMenu(true)
      return
    } else return
    e.preventDefault()
    e.stopPropagation()
  })
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button[data-id]') as HTMLButtonElement | null
    if (!b || b.disabled) return
    e.stopPropagation()
    const id = b.dataset.id as PaneMenuAction
    closePaneMenu(true)
    o.onPick(id)
  })
  // The chart behind must not pan or open its own menu from inside this one.
  el.addEventListener('pointerdown', (e) => e.stopPropagation())
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  const outside = (e: Event) => {
    if (!el.contains(e.target as Node)) closePaneMenu(false)
  }
  const onResize = () => closePaneMenu(false)
  document.addEventListener('pointerdown', outside, true)
  window.addEventListener('resize', onResize)
  open = {
    el,
    back: o.returnFocus ?? (o.at instanceof HTMLElement ? o.at : null),
    off: () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', onResize)
    },
  }
  focusAt(0)
  return el
}

/** Under the anchor (or at the point), kept inside the container; scrolls when taller. */
function place(el: HTMLElement, box: HTMLElement, at: PaneMenuOptions['at']): void {
  const r = box.getBoundingClientRect()
  const pad = 4
  el.style.maxHeight = Math.max(120, r.height - pad * 2) + 'px'
  let x: number
  let y: number
  if (at instanceof HTMLElement) {
    const a = at.getBoundingClientRect()
    x = a.left - r.left
    y = a.bottom - r.top + 2
  } else {
    x = at.x - r.left
    y = at.y - r.top
  }
  const w = el.offsetWidth
  const h = el.offsetHeight
  x = Math.max(pad, Math.min(x, r.width - w - pad))
  if (y + h > r.height - pad) y = Math.max(pad, r.height - h - pad)
  el.style.left = Math.round(x) + 'px'
  el.style.top = Math.round(y) + 'px'
}
