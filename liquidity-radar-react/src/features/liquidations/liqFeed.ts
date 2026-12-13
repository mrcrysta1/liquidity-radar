// Liquidations for the chart: a rolling buffer (6 h, per USDⓈ-M symbol) fed by
// the app's one all-market forceOrder socket (features/advanced/liquidations
// — no second socket is opened here). Binance has no public history of
// liquidations, so the buffer starts when the stream does; the legend says
// "since HH:MM". The buffer survives a reload in the same tab
// (sessionStorage) when the reload was quick enough not to leave a hole.
//
// Binance pushes at most one liquidation per symbol per second on this
// stream (the latest), so the totals are a lower bound on what was liquidated.
import { initLiquidations, liqStreamOpenedAt, onForceOrder, type Liq } from '../advanced/liquidations'
import { state } from '../../services/store'
import { LIQ_KEEP_MS, insertLiq, parseForceOrder, type LiqEvent } from './liqMath'

const STORE_KEY = 'lr-liqs-v1'
/** A reload longer than this left a hole: start the buffer afresh. */
const RESTORE_GAP_MS = 120_000
const SAVE_MS = 10_000
const MAX_SAVED = 20_000

const book = new Map<string, LiqEvent[]>()
/** Start of unbroken coverage this session (restored from the tab, or the socket's first open). */
let since = 0
let started = false
let saveTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<(e: LiqEvent | null) => void>()

export function onLiqFeed(fn: (e: LiqEvent | null) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Liquidations kept for a USDⓈ-M symbol, oldest first. */
export function getLiqs(perpSym: string): LiqEvent[] {
  return book.get(perpSym) ?? []
}

/** Start of the buffer's coverage (0 until the stream has opened). */
export function liqSince(): number {
  const opened = liqStreamOpenedAt()
  if (!since && opened) since = opened
  return since
}

/** Add one forced order (a raw frame or its `o` object). Exported for tests and recorded-frame checks. */
export function ingestLiqFrame(frame: unknown, now = Date.now()): LiqEvent | null {
  const e = parseForceOrder(frame)
  if (!e) return null
  let list = book.get(e.sym)
  if (!list) book.set(e.sym, (list = []))
  if (!insertLiq(list, e, now)) return null
  if (!since) since = Math.min(e.t, liqStreamOpenedAt() || e.t)
  listeners.forEach((fn) => fn(e))
  scheduleSave()
  return e
}

type Saved = { at: number; since: number; e: Array<[string, number, number, number, 0 | 1]> }

function restore(now: number): void {
  try {
    const raw = sessionStorage.getItem(STORE_KEY)
    if (!raw) return
    const d = JSON.parse(raw) as Saved
    if (!d || !(now - d.at < RESTORE_GAP_MS) || !Array.isArray(d.e)) return
    for (const [sym, t, price, qty, long] of d.e) {
      if (t < now - LIQ_KEEP_MS) continue
      let list = book.get(sym)
      if (!list) book.set(sym, (list = []))
      list.push({ sym, t, price, qty, usd: price * qty, side: long ? 'long' : 'short' })
    }
    book.forEach((l) => l.sort((a, b) => a.t - b.t))
    since = d.since || 0
  } catch {
    /* storage unavailable or malformed: start empty */
  }
}

function scheduleSave(): void {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    save()
  }, SAVE_MS)
}

function save(): void {
  const all: LiqEvent[] = []
  book.forEach((l) => all.push(...l))
  all.sort((a, b) => a.t - b.t)
  const keep = all.slice(-MAX_SAVED)
  const d: Saved = {
    at: Date.now(),
    since: liqSince(),
    e: keep.map((e) => [e.sym, e.t, e.price, e.qty, e.side === 'long' ? 1 : 0]),
  }
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(d))
  } catch {
    /* quota / private mode: the in-memory buffer still works */
  }
}

/** Start listening (idempotent): restores this tab's buffer and makes sure the shared socket runs. */
export function startLiqFeed(): void {
  if (started) return
  started = true
  restore(Date.now())
  // What the shared socket already received before the chart asked.
  for (const l of (state.liqs as Liq[]) ?? []) ingestLiqFrame({ s: l.symbol, S: l.side, p: l.price, q: l.qty, T: l.ts })
  onForceOrder((o) => ingestLiqFrame(o))
  initLiquidations()
  // The legend shows "since": save on leaving too, so a quick reload keeps it.
  if (typeof window !== 'undefined') window.addEventListener('pagehide', save)
}
