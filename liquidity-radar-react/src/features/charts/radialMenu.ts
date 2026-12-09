// MetaTrader-style radial quick menu: double-tap (finger) or double-click
// (mouse) anywhere on a chart's plot opens a ring centred on that point —
// timeframes on the outer ring, Indicators / Draw / Style / Alert on the
// inner one, the symbol and current interval in the hub. A single tap keeps
// doing what it does today.
//
// Hosts: the main chart (#chartWrap, wherever it is parked — the Radar tab or
// the Charts tab) and the workspace cells (.mc-body). Layout companion cells
// are not hosts: their first tap makes them the main chart.
//
// It stays out of the way of the existing double-click uses: the price and
// time axes (scale reset, ./scaleNav), an armed drawing tool (finishing
// open-ended shapes) and text drawings (caption edit).
import { $ } from '../../utils/dom'
import { getDrawTool } from './drawTools'
import { getTimeframe, setTimeframe, tfLabel } from './timeframes'
import { isDoubleTap, ringLayout, ringPoint, type Tap } from './radialMenuMath'

/** Outer ring on the main chart. */
const MAIN_TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']
/** Outer ring on a workspace cell (its <select> carries the same six). */
const CELL_TFS = ['1m', '5m', '15m', '1h', '4h', '1d']

interface Action {
  key: string
  glyph: string
  label: string
  run: (host: HTMLElement) => void
}

const click = (sel: string, root: ParentNode = document) => {
  const b = root.querySelector<HTMLElement>(sel)
  if (b) b.click()
  return !!b
}
const narrow = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width:640px)').matches : false)

const MAIN_ACTIONS: Action[] = [
  {
    key: 'ind',
    glyph: 'ƒx',
    label: 'Indicators',
    run: () => void click('#radarChartCard .ind-open'),
  },
  {
    key: 'draw',
    glyph: '✎',
    label: 'Draw',
    run: () => {
      // Phones keep the drawing strip behind a toggle; desktop opens the tool list.
      if (narrow() && click('#radarChartCard .tvb-draw-toggle')) return
      click('#radarChartCard .draw-picker > button')
    },
  },
  {
    key: 'style',
    glyph: '⧗',
    label: 'Style',
    run: () => void click('#radarChartCard .style-picker > button'),
  },
  {
    key: 'alert',
    glyph: '🔔',
    label: 'Alert',
    run: () => void click('#alertBtn'),
  },
]

const CELL_ACTIONS: Action[] = [
  {
    key: 'ind',
    glyph: 'ƒx',
    label: 'Indicators',
    run: (host) => void click('[data-ind-slot] button', host.closest('.multi-chart-cell') || document),
  },
  {
    key: 'alert',
    glyph: '🔔',
    label: 'Alert',
    run: () => void click('#alertBtn'),
  },
]

interface HostInfo {
  el: HTMLElement
  kind: 'main' | 'cell'
  tfs: string[]
  current: string
  title: string
  actions: Action[]
  pick: (tf: string) => void
}

function hostAt(target: EventTarget | null): HostInfo | null {
  const t = target instanceof Element ? target : null
  if (!t) return null
  const wrap = t.closest<HTMLElement>('#chartWrap')
  if (wrap) {
    const sym = (document.getElementById('symSelect') as HTMLSelectElement | null)?.value || ''
    return {
      el: wrap,
      kind: 'main',
      tfs: MAIN_TFS,
      current: getTimeframe(),
      title: sym.replace(/USDT$/, '') || 'Chart',
      actions: MAIN_ACTIONS,
      pick: (tf) => setTimeframe(tf),
    }
  }
  const body = t.closest<HTMLElement>('.mc-body')
  if (body) {
    const cell = body.closest<HTMLElement>('.multi-chart-cell')
    const sel = cell?.querySelector<HTMLSelectElement>('select[aria-label="Interval"]') || null
    const sym = cell?.querySelector<HTMLElement>('[data-ind-label]')?.getAttribute('data-ind-label')?.split(/\s+/)[0] || ''
    return {
      el: body,
      kind: 'cell',
      tfs: CELL_TFS,
      current: sel?.value || '',
      title: sym || 'Chart',
      actions: CELL_ACTIONS,
      pick: (tf) => {
        if (!sel || sel.value === tf) return
        // Through the React-controlled <select>, so the grid's own handler runs.
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
        if (setter) setter.call(sel, tf)
        else sel.value = tf
        sel.dispatchEvent(new Event('change', { bubbles: true }))
      },
    }
  }
  return null
}

/**
 * Lightweight Charts lays the pane out as a table: the last cell of a row is
 * the right price scale, the last row is the time scale. Both keep their own
 * double-click (scale reset).
 */
function onAxis(target: EventTarget | null): boolean {
  const td = target instanceof Element ? target.closest('td') : null
  const tr = td?.parentElement
  if (!td || !tr || !tr.parentElement) return false
  return tr.parentElement.lastElementChild === tr || tr.lastElementChild === td
}

/** Not the plot: the menu must not open from controls that live over it. */
const BLOCKED = 'button,a,select,input,textarea,.legend,.leg-toggle,.rq,.rq-scrim,.chart-draw-hint,.dctx,.dprops,.rc-head,.mc-head'

let openEl: HTMLElement | null = null
let scrimEl: HTMLElement | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null
let lastOpenAt = 0

function buzz(ms: number): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(ms)
  } catch {
    /* no haptics */
  }
}

export function closeRadialMenu(): void {
  if (!openEl) return
  const el = openEl
  const scrim = scrimEl
  openEl = null
  scrimEl = null
  el.classList.add('rq-out')
  scrim?.classList.add('rq-out')
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = setTimeout(() => {
    el.remove()
    scrim?.remove()
  }, 150)
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('scroll', closeRadialMenu, true)
  window.removeEventListener('resize', closeRadialMenu)
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation()
    closeRadialMenu()
  }
}

function openRadialMenu(info: HostInfo, clientX: number, clientY: number, focus: boolean): void {
  closeRadialMenu()
  const host = info.el
  const r = host.getBoundingClientRect()
  const small = info.kind === 'cell' || narrow()
  const L = ringLayout(r.width, r.height, clientX - r.left, clientY - r.top, small ? {} : { rOut: 150, rIn: 74, btn: 48, btnIn: 46 })
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative'

  const scrim = document.createElement('div')
  scrim.className = 'rq-scrim'
  scrim.style.setProperty('--x', L.cx + 'px')
  scrim.style.setProperty('--y', L.cy + 'px')
  scrim.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    closeRadialMenu()
  })

  const root = document.createElement('div')
  root.className = 'rq'
  root.setAttribute('role', 'menu')
  root.setAttribute('aria-label', 'Chart quick menu')
  root.style.setProperty('--x', L.cx + 'px')
  root.style.setProperty('--y', L.cy + 'px')
  root.style.setProperty('--s', String(L.scale))
  const place = (el: HTMLElement, dx: number, dy: number) => {
    el.style.setProperty('--dx', dx.toFixed(1) + 'px')
    el.style.setProperty('--dy', dy.toFixed(1) + 'px')
  }
  const ring = (rad: number) => {
    const i = document.createElement('i')
    i.className = 'rq-ring'
    i.style.width = i.style.height = rad * 2 + 'px'
    root.appendChild(i)
  }
  ring(L.rOut)
  ring(L.rIn)

  const n = info.tfs.length
  info.tfs.forEach((tf, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'rq-b rq-tf' + (tf === info.current ? ' on' : '')
    b.setAttribute('role', 'menuitemradio')
    b.setAttribute('aria-checked', tf === info.current ? 'true' : 'false')
    b.style.width = b.style.height = L.btn + 'px'
    b.textContent = tfLabel(tf)
    const p = ringPoint(i, n, L.rOut)
    place(b, p.dx, p.dy)
    b.addEventListener('click', () => {
      buzz(8)
      closeRadialMenu()
      info.pick(tf)
    })
    root.appendChild(b)
  })

  const m = info.actions.length
  info.actions.forEach((a, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'rq-b rq-act rq-' + a.key
    b.setAttribute('role', 'menuitem')
    b.setAttribute('aria-label', a.label)
    b.style.width = b.style.height = L.btnIn + 'px'
    b.textContent = a.glyph
    const p = ringPoint(i, m, L.rIn, 360 / m / 2)
    place(b, p.dx, p.dy)
    b.addEventListener('click', () => {
      buzz(8)
      closeRadialMenu()
      a.run(host)
    })
    root.appendChild(b)
    // Caption sits radially outside its button so it never crosses the hub.
    const l = document.createElement('span')
    l.className = 'rq-l'
    const q = ringPoint(i, m, L.rIn + L.btnIn / 2 + 9 * L.scale, 360 / m / 2)
    place(l, q.dx, q.dy)
    l.textContent = a.label
    root.appendChild(l)
  })

  const hub = document.createElement('button')
  hub.type = 'button'
  hub.className = 'rq-c'
  hub.setAttribute('aria-label', 'Close quick menu')
  hub.style.width = hub.style.height = L.btnIn + 8 * L.scale + 'px'
  hub.innerHTML = '<b></b><small></small>'
  hub.querySelector('b')!.textContent = info.title
  hub.querySelector('small')!.textContent = info.current ? tfLabel(info.current) : ''
  hub.addEventListener('click', closeRadialMenu)
  root.appendChild(hub)

  host.appendChild(scrim)
  host.appendChild(root)
  openEl = root
  scrimEl = scrim
  lastOpenAt = Date.now()
  buzz(10)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('scroll', closeRadialMenu, true)
  window.addEventListener('resize', closeRadialMenu)
  // Mouse / keyboard users land on the current timeframe; a finger does not
  // want a focus ring.
  if (focus) {
    const on = root.querySelector<HTMLElement>('.rq-tf.on') || root.querySelector<HTMLElement>('.rq-b')
    on?.focus({ preventScroll: true })
  }
}

/** The gesture, if it should open the menu here. */
function tryOpen(target: EventTarget | null, x: number, y: number, focus = false): boolean {
  if (openEl) return false
  if (getDrawTool()) return false
  const t = target instanceof Element ? target : null
  if (!t || t.closest(BLOCKED) || onAxis(t)) return false
  const info = hostAt(t)
  if (!info) return false
  openRadialMenu(info, x, y, focus)
  return true
}

let lastTap: Tap | null = null
let wired = false

/** Document-level wiring; safe to call more than once. */
export function attachRadialMenu(): void {
  if (wired || typeof document === 'undefined') return
  wired = true
  // Finger / pen: our own double-tap, since the chart swallows touch events
  // and browsers are inconsistent about synthesising dblclick from taps.
  document.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerType === 'mouse') return
      const tap: Tap = { t: e.timeStamp, x: e.clientX, y: e.clientY }
      if (isDoubleTap(lastTap, tap)) {
        lastTap = null
        if (tryOpen(e.target, e.clientX, e.clientY)) e.preventDefault()
        return
      }
      lastTap = tap
    },
    { capture: true, passive: false },
  )
  document.addEventListener(
    'dblclick',
    (e) => {
      // A touch double-tap that the browser also reports as dblclick.
      if (Date.now() - lastOpenAt < 600) return
      if (tryOpen(e.target, e.clientX, e.clientY, true)) {
        e.preventDefault()
        e.stopPropagation()
      }
    },
    true,
  )
  // Closing the menu when the chart card is rebuilt or the tab changes.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closeRadialMenu()
  })
}

/** Exposed for tests and the console. */
export const radialMenuDebug = { open: () => openEl, hostAt, onAxis, $ }
