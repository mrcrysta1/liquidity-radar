// Large resting orders ("walls"), CoinGlass-style, tracked on the deep local
// order book (services/orderbook/localBook).
//
// An L2 book has no order ids, so a wall is a price level: it opens when the
// level's resting value reaches the coin's threshold, follows the level's
// size while it stays above CLOSE_RATIO of it, and ends when it shrinks below
// that or vanishes. Why it ended is read off the tape: the taker trades
// printed at that exact price against that side (sells hit bids, buys lift
// asks). If they account for at least half of what disappeared it was
// FILLED, otherwise PULLED (cancelled). The verdict waits SETTLE_MS after the
// level goes, because the trade that ate a level can arrive after the depth
// frame that removed it.
//
// Thresholds follow CoinGlass's large-order defaults: futures BTC ≥ $1M,
// ETH ≥ $500K, others ≥ $50K; spot BTC ≥ $350K, ETH ≥ $250K, others ≥ $10K.
//
// Pure: no DOM, no store, no clock — scripts/test-engines.mjs runs it.
import type { BookMarket, BookView } from '../../services/orderbook/bookCore.ts'

export type WallSide = 'bid' | 'ask'
export type WallState = 'open' | 'closing' | 'filled' | 'pulled'

export interface Wall {
  id: string
  side: WallSide
  price: number
  /** When the level first reached the threshold while watched (ms). */
  startT: number
  /** Last time its size changed. */
  lastChangeT: number
  /** When it fell below the threshold or vanished; 0 while open. */
  endT: number
  startUsd: number
  peakUsd: number
  curUsd: number
  /** Taker volume printed against it at its price since it opened (USD). */
  execUsd: number
  state: WallState
  /** It was already this big when first seen (in the snapshot, or beyond its depth): its real age is unknown, at least now − startT. */
  preexisting: boolean
}

/** A wall stays a wall until it shrinks below this share of the threshold. */
export const CLOSE_RATIO = 0.8
/** Trades for a level that just went still count toward its verdict for this long. */
export const SETTLE_MS = 1500
/** Ended walls are kept (drawn faded) this long. */
export const KEEP_MS = 30 * 60_000
const MAX_HISTORY = 300

/** CoinGlass's default large-order threshold for a coin (USD). */
export function defaultWallThreshold(base: string, market: BookMarket): number {
  const b = String(base || '').toUpperCase()
  if (market === 'perp') return b === 'BTC' ? 1_000_000 : b === 'ETH' ? 500_000 : 50_000
  return b === 'BTC' ? 350_000 : b === 'ETH' ? 250_000 : 10_000
}

/** Size tier 1–5: ×1, ×2, ×4, ×8, ×16+ the threshold. */
export function wallTier(usd: number, threshold: number): number {
  if (!(threshold > 0) || !(usd > 0)) return 1
  return Math.max(1, Math.min(5, 1 + Math.floor(Math.log2(usd / threshold))))
}

/** "45s", "12m", "2h05m". */
export function fmtAge(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return s + 's'
  const m = Math.floor(s / 60)
  if (m < 60) return m + 'm'
  const h = Math.floor(m / 60)
  return h + 'h' + String(m % 60).padStart(2, '0')
}

/** "$1.2M" without the trailing zero noise of cfmt's two decimals. */
export function fmtWallUsd(v: number): string {
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(1) + 'B'
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + 'M'
  if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'K'
  return '$' + Math.round(v)
}

export function createWallTracker(threshold: number) {
  let th = threshold
  const open = { bid: new Map<number, Wall>(), ask: new Map<number, Wall>() }
  let history: Wall[] = []
  let seq = 0

  function finalize(w: Wall, crossed: boolean): void {
    const removed = Math.max(0, w.peakUsd - w.curUsd)
    const filled = w.execUsd >= removed * 0.5 || (crossed && w.execUsd >= removed * 0.2)
    w.state = filled ? 'filled' : 'pulled'
  }

  function close(w: Wall, usd: number, now: number): void {
    w.curUsd = usd
    w.endT = now
    w.lastChangeT = now
    w.state = 'closing'
    open[w.side].delete(w.price)
    history.push(w)
  }

  return {
    /** Fold in a new view of the book. */
    update(view: BookView, now: number): void {
      const keepAt = th * CLOSE_RATIO
      const bestBid = view.bids[0]?.price ?? 0
      const bestAsk = view.asks[0]?.price ?? Infinity
      for (const side of ['bid', 'ask'] as const) {
        const levels = side === 'bid' ? view.bids : view.asks
        const seen = new Map<number, { usd: number; born: number }>()
        for (const l of levels) {
          const usd = l.price * l.qty
          if (usd >= keepAt) seen.set(l.price, { usd, born: l.born })
        }
        open[side].forEach((w) => {
          const lv = seen.get(w.price)
          if (lv) {
            if (lv.usd !== w.curUsd) {
              w.curUsd = lv.usd
              w.lastChangeT = now
              if (lv.usd > w.peakUsd) w.peakUsd = lv.usd
            }
            return
          }
          // Out of the view's range (price ran away from it): not a verdict
          // anyone can read, so it is simply dropped.
          if (w.price < view.coverLo || w.price > view.coverHi) {
            open[side].delete(w.price)
            return
          }
          const still = levels.find((l) => l.price === w.price)
          close(w, still ? still.price * still.qty : 0, now)
        })
        seen.forEach((lv, price) => {
          if (lv.usd < th || open[side].has(price)) return
          open[side].set(price, {
            id: side + ':' + price + ':' + ++seq,
            side,
            price,
            startT: now,
            lastChangeT: now,
            endT: 0,
            startUsd: lv.usd,
            peakUsd: lv.usd,
            curUsd: lv.usd,
            execUsd: 0,
            state: 'open',
            preexisting: lv.born === 0,
          })
        })
      }
      for (const w of history) {
        if (w.state !== 'closing' || now - w.endT < SETTLE_MS) continue
        // A bid wall is behind the market once the best bid sits below it.
        finalize(w, w.side === 'bid' ? bestBid < w.price : bestAsk > w.price)
      }
      if (history.length) {
        history = history.filter((w) => now - w.endT <= KEEP_MS)
        if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY)
      }
    },

    /** One taker trade: credited to the wall it printed against, open or settling. */
    trade(price: number, qty: number, buyerMaker: boolean, now: number): void {
      const side: WallSide = buyerMaker ? 'bid' : 'ask'
      const usd = price * qty
      const w = open[side].get(price)
      if (w) {
        w.execUsd += usd
        return
      }
      for (let i = history.length - 1; i >= 0; i--) {
        const h = history[i]
        if (now - h.endT > SETTLE_MS) break
        if (h.state === 'closing' && h.side === side && h.price === price) {
          h.execUsd += usd
          return
        }
      }
    },

    setThreshold(n: number): void {
      if (n > 0 && n !== th) {
        th = n
        open.bid.clear()
        open.ask.clear()
        history = []
      }
    },

    get threshold(): number {
      return th
    },

    /** Open walls, best price first per side. */
    openWalls(): Wall[] {
      return Array.from(open.ask.values())
        .sort((a, b) => b.price - a.price)
        .concat(Array.from(open.bid.values()).sort((a, b) => b.price - a.price))
    },

    /** Ended walls, oldest first. */
    history(): Wall[] {
      return history
    },

    reset(): void {
      open.bid.clear()
      open.ask.clear()
      history = []
    },
  }
}

export type WallTracker = ReturnType<typeof createWallTracker>
