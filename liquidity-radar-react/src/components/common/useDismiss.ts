// Closes a popover / menu / dock on a press outside it or on Escape.
//
// Every chart picker, the data menu, the drawing menus, the AI dock and the
// calendar's currency filter carried this same effect. Listeners go on the
// capture phase of `document`, so a handler inside the page that stops
// propagation cannot trap a menu open, and the Escape is swallowed
// (stopPropagation) before the engine's global Escape — which exits full
// screen — sees it: closing the menu is the whole gesture.
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

export interface DismissOptions {
  /** A press inside any of these elements is not a dismissal (the trigger and, for floating menus, the menu). */
  inside: ReadonlyArray<RefObject<Element | null>>
  /**
   * Escape handling. Default: swallow the key and `close`. `false`: Escape is
   * not listened for. A function replaces the default entirely (it decides
   * whether to stop propagation, and what to do).
   */
  escape?: boolean | ((e: KeyboardEvent) => void)
  /** Runs for a press outside instead of `close`, where closing needs extra steps. */
  onOutside?: (e: PointerEvent) => void
  /** Where the Escape listener goes; `window` fires before `document` in the capture phase. */
  keyTarget?: 'document' | 'window'
}

export function useDismiss(open: boolean, close: () => void, opts: DismissOptions): void {
  // The newest callbacks and refs, read when an event fires: the listeners
  // are registered once per opening and must not restart on every render.
  const latest = useRef({ close, opts })
  useEffect(() => {
    latest.current = { close, opts }
  })
  const keyTarget = opts.keyTarget ?? 'document'
  const listenForEscape = opts.escape !== false

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const { close, opts } = latest.current
      const t = e.target as Node
      if (opts.inside.some((r) => r.current?.contains(t))) return
      if (opts.onOutside) opts.onOutside(e)
      else close()
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const { close, opts } = latest.current
      if (typeof opts.escape === 'function') {
        opts.escape(e)
        return
      }
      e.stopPropagation()
      close()
    }
    const keyEl: EventTarget = keyTarget === 'window' ? window : document
    document.addEventListener('pointerdown', onDown, true)
    if (listenForEscape) keyEl.addEventListener('keydown', onEsc as EventListener, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      if (listenForEscape) keyEl.removeEventListener('keydown', onEsc as EventListener, true)
    }
  }, [open, keyTarget, listenForEscape])
}
