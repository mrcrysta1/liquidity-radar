// Where the other charts read drawings from. The main chart owns the coin it
// shows (its set lives in memory and is being edited); every other coin's set
// is the one saved in storage. Layout cells and grid panels showing a coin
// read it here and repaint when it changes.
//
// Every change carries the key of the chart that made it (./sync
// DrawingsEvent), and a listener registered with its own key is not told
// about its own changes — so a chart that both publishes and mirrors can
// never echo a change back onto itself.
import { storageGet } from '../../../services/storage'
import type { Drawing } from './geometry'
import { acceptsEvent } from './sync'
import type { DrawingsEvent } from './sync'

export const DRAWINGS_KEY = 'lr-drawings-v1'
/** The main chart's key in drawing events. */
export const MAIN_ORIGIN = 'main'

let liveSym = ''
let liveList: Drawing[] = []
let liveKey = ''
let stored: Record<string, Drawing[]> | null = null

type Listener = () => void
interface Sub {
  fn: Listener
  /** The listener's own chart key; its own events are skipped. */
  self: string
  /** The symbol it shows now; '' listens to every symbol. */
  sym: () => string
}
const subs: Sub[] = []

/**
 * Repaint when a symbol's drawings change. `self` is the listening chart's
 * key ('c2', 'mc1'); `sym` the symbol it shows, so a BTC cell is not woken
 * by an ETH change. Without them, every change is delivered.
 */
export function subscribeSharedDrawings(
  fn: Listener,
  self = '',
  sym: () => string = () => '',
): () => void {
  const s: Sub = { fn, self, sym }
  subs.push(s)
  return () => {
    const i = subs.indexOf(s)
    if (i !== -1) subs.splice(i, 1)
  }
}

const queue: DrawingsEvent[] = []
let pending = false
function emitSoon(e: DrawingsEvent): void {
  queue.push(e)
  if (pending) return
  pending = true
  const run = () => {
    pending = false
    const events = queue.splice(0)
    subs.slice().forEach((s) => {
      const sym = s.sym()
      if (events.some((e) => (sym ? acceptsEvent(e, s.self, sym) : e.origin !== s.self))) s.fn()
    })
  }
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
  else setTimeout(run, 16)
}

/**
 * The main chart's coin and its drawings, called on every repaint. Only a real
 * change (a drawing added, moved, restyled) reaches the listeners, and only
 * when someone listens — a live tick repaints the main chart, not the cells.
 */
export function publishLiveDrawings(sym: string, list: Drawing[], origin = MAIN_ORIGIN): void {
  const prevSym = liveSym
  liveSym = sym
  liveList = list
  if (!subs.length) return
  const key = sym + '\u0000' + JSON.stringify(list)
  if (key === liveKey) return
  liveKey = key
  // The coin the main chart left goes back to its saved set on the cells.
  if (prevSym && prevSym !== sym) emitSoon({ sym: prevSym, origin })
  emitSoon({ sym, origin })
}

/** A set was written to storage: re-read it next time. */
export function storedDrawingsChanged(sym = ''): void {
  stored = null
  // No symbol known: wake every listener (an empty symbol matches none, so
  // deliver it as a change to each listener's own symbol).
  if (sym) emitSoon({ sym, origin: 'storage' })
  else subs.slice().forEach((s) => emitSoon({ sym: s.sym(), origin: 'storage' }))
}

/** The drawings for `sym`: the main chart's live set, else the saved one. */
export function drawingsForSymbol(sym: string): Drawing[] {
  if (!sym) return []
  if (sym === liveSym) return liveList
  if (!stored) {
    const all = storageGet<Record<string, Drawing[]>>(DRAWINGS_KEY, {})
    stored = all && typeof all === 'object' ? all : {}
  }
  const list = stored[sym]
  return Array.isArray(list)
    ? list.filter((d) => !!d && typeof d.type === 'string' && Array.isArray(d.points))
    : []
}
