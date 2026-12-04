// The chart's right-click menu (long-press on touch), as on TradingView: on a
// drawing it lists that drawing's actions (clone, stacking order, lock, hide,
// remove), elsewhere on the plot the chart's (reset view, undo, remove all
// drawings). chartRender decides where it opens; this only renders it.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import {
  clearAllDrawings,
  closeDrawingMenu,
  deleteSelectedDrawing,
  drawingCommand,
  drawingCount,
  drawingHistory,
  drawingMenu,
  drawToolDef,
  redoDrawing,
  selectedDrawing,
  subscribeDrawTools,
  undoDrawing,
} from '../../features/charts/drawTools'
import { resetChartView } from '../../features/charts/scaleNav'

const isMac = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl+'

interface Item {
  label: string
  kbd?: string
  danger?: boolean
  disabled?: boolean
  run: () => void
}

export function DrawingContextMenu() {
  const menu = useSyncExternalStore(subscribeDrawTools, drawingMenu)
  const sel = useSyncExternalStore(subscribeDrawTools, selectedDrawing)
  const count = useSyncExternalStore(subscribeDrawTools, drawingCount)
  const hist = useSyncExternalStore(subscribeDrawTools, drawingHistory)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  // Any press outside, Esc, a scroll or a resize closes it.
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeDrawingMenu()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeDrawingMenu()
      }
    }
    const close = () => closeDrawingMenu()
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('wheel', close)
    }
  }, [menu])

  // Kept inside the viewport: flips left / up near the right / bottom edge.
  useLayoutEffect(() => {
    if (!menu || !ref.current) {
      setPos(null)
      return
    }
    const r = ref.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const left = menu.x + r.width + 4 > vw ? Math.max(4, menu.x - r.width) : menu.x
    const top = menu.y + r.height + 4 > vh ? Math.max(4, menu.y - r.height) : menu.y
    setPos({ left, top })
  }, [menu])

  if (!menu) return null
  const onDrawing = menu.onDrawing && !!sel
  const items: Array<Item | null> = onDrawing
    ? [
        ...(drawToolDef(sel.type)?.text
          ? [{ label: 'Edit text', run: () => drawingCommand({ kind: 'editText' }) }]
          : []),
        { label: 'Clone', kbd: MOD + 'D', run: () => drawingCommand({ kind: 'clone' }) },
        null,
        { label: 'Bring to front', run: () => drawingCommand({ kind: 'order', to: 'front' }) },
        { label: 'Send to back', run: () => drawingCommand({ kind: 'order', to: 'back' }) },
        null,
        {
          label: sel.locked ? 'Unlock' : 'Lock',
          run: () => drawingCommand({ kind: 'toggle', flag: 'locked' }),
        },
        { label: 'Hide', run: () => drawingCommand({ kind: 'toggle', flag: 'hidden' }) },
        null,
        { label: 'Remove', kbd: 'Del', danger: true, run: deleteSelectedDrawing },
      ]
    : [
        { label: 'Reset chart view', kbd: 'Alt+R', run: resetChartView },
        null,
        { label: 'Undo', kbd: MOD + 'Z', disabled: !hist.undo, run: undoDrawing },
        { label: 'Redo', kbd: MOD + 'Y', disabled: !hist.redo, run: redoDrawing },
        null,
        {
          label: count ? `Remove ${count} drawing${count === 1 ? '' : 's'}` : 'Remove drawings',
          danger: true,
          disabled: !count,
          run: clearAllDrawings,
        },
      ]
  // On <body>: a transformed or clipped chart container can't misplace it.
  return createPortal(
    <div
      ref={ref}
      className="sn-menu dctx-menu"
      role="menu"
      aria-label={onDrawing ? 'Drawing' : 'Chart'}
      style={{ left: pos ? pos.left : menu.x, top: pos ? pos.top : menu.y, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((it, k) =>
        it ? (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            className={'sn-mi' + (it.danger ? ' dctx-danger' : '')}
            disabled={it.disabled}
            onClick={() => {
              closeDrawingMenu()
              it.run()
            }}
          >
            <span className="sn-mi-label">{it.label}</span>
            {it.kbd && <span className="sn-kbd">{it.kbd}</span>}
          </button>
        ) : (
          <div key={'sep' + k} className="sn-msep" role="separator" />
        ),
      )}
    </div>,
    document.body,
  )
}
