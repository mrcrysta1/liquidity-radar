// What the deep local order book says, computed once for every view that
// shows it: per-band imbalance (features/orderbook/imbalance) and the
// large-order walls (features/orderbook/walls), both fed from the one book
// in services/orderbook/localBook, the walls' fill/pull verdicts from the
// trade tape (services/streams onTradePrint).
//
// Anything else may read these too: getImbalance() exposes every band.
import { state } from '../../services/store'
import { onTradePrint } from '../../services/streams'
import { bookStatus, getBookView, onBookView } from '../../services/orderbook/localBook'
import type { BookMarket, BookView } from '../../services/orderbook/localBook'
import { createImbalanceTracker } from './imbalance.ts'
import type { BandState, ImbalancePoint } from './imbalance.ts'
import { createWallTracker } from './walls.ts'
import type { Wall } from './walls.ts'
import { onWallSettingsChange, wallThreshold } from './wallSettings'

/** Imbalance is recomputed at most this often: every view (published each 500 ms), allowing for timer jitter. */
const IMB_EVERY_MS = 400

const imb = createImbalanceTracker({ span: 20, historyMs: 5 * 60_000, everyMs: 2000, minAgeMs: 3000 })
const walls = createWallTracker(1e12)
let key = ''
let base = ''
let market: BookMarket = 'spot'
let imbAt = 0
let started = false
const listeners = new Set<() => void>()

const baseOf = (sym: string): string => sym.replace(/(USDT|USDC|USD)$/i, '') || sym

function rekey(): void {
  const st = bookStatus()
  const k = st.sym + '|' + st.market
  if (k === key) return
  key = k
  base = baseOf(st.sym)
  market = st.market
  imb.reset()
  walls.reset()
  walls.setThreshold(wallThreshold(base, market))
}

function onView(v: BookView): void {
  rekey()
  const now = Date.now()
  walls.update(v, now)
  if (now - imbAt >= IMB_EVERY_MS) {
    imbAt = now
    imb.update(v, now)
  }
  listeners.forEach((fn) => fn())
}

/** Start listening to the book (idempotent). */
export function initBookSignals(): void {
  if (started) return
  started = true
  onBookView(onView)
  onTradePrint((sym, price, info) => {
    if (!info || sym !== state.symbol) return
    walls.trade(price, info.qty, info.buyerMaker, Date.now())
  })
  onWallSettingsChange(() => {
    walls.setThreshold(wallThreshold(base, market))
    listeners.forEach((fn) => fn())
  })
}

export function onBookSignals(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export interface ImbalanceRead {
  bands: BandState[]
  history: ImbalancePoint[]
  market: BookMarket
  sym: string
}

/** Every band's imbalance from the deep book; null until the book is live for the charted symbol. */
export function getImbalance(): ImbalanceRead | null {
  const st = bookStatus()
  if (st.state !== 'live' || st.sym !== state.symbol || !getBookView()) return null
  rekey()
  if (!imb.bands.length) return null
  return { bands: imb.bands, history: imb.history, market: st.market, sym: st.sym }
}

export interface WallsRead {
  open: Wall[]
  history: Wall[]
  threshold: number
  base: string
  market: BookMarket
  mid: number
  /** When this book went live (ms): walls older than that show as "since load". */
  since: number
}

export function getWalls(): WallsRead | null {
  const st = bookStatus()
  const v = getBookView()
  if (st.sym !== state.symbol || !v) return null
  rekey()
  return {
    open: walls.openWalls(),
    history: walls.history(),
    threshold: walls.threshold,
    base,
    market,
    mid: v.mid,
    since: st.since,
  }
}
