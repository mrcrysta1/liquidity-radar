// A local order book kept from a REST snapshot plus the exchange's diff
// stream, following Binance's "How to manage a local order book correctly":
//
// Spot (<sym>@depth@100ms + /api/v3/depth):
//   buffer events until the snapshot arrives; a snapshot older than the first
//   buffered event is refetched; events with u <= lastUpdateId are dropped;
//   the first applied event must straddle lastUpdateId + 1; after that every
//   event must start at the previous u + 1, else the book is rebuilt.
// USDⓈ-M futures (<sym>@depth@100ms + /fapi/v1/depth):
//   events with u < lastUpdateId are dropped; the first applied event must
//   straddle lastUpdateId; after that every event's pu must equal the
//   previous event's u, else the book is rebuilt.
//
// A diff carries the level's new absolute quantity (0 = remove), so a level
// outside the snapshot's depth that later changes is known exactly from then
// on: coverage widens while the stream stays continuous, and is cut back to
// the snapshot's own range on every rebuild.
//
// Each level also remembers when it appeared, so consumers can ignore
// liquidity that has only just been placed (spoof filter). Levels that were
// already in the snapshot, or first heard of beyond its depth, are "born" at
// 0: their age is unknown.
//
// Pure: no DOM, no network, no clock — scripts/test-engines.mjs runs it.

export type BookMarket = 'spot' | 'perp'

/** One depth diff as the socket sends it (strings straight from the frame). */
export interface DiffEvent {
  U: number
  u: number
  /** Futures only: the previous event's u. */
  pu?: number
  b: Array<[string | number, string | number]>
  a: Array<[string | number, string | number]>
}

export interface BookSnapshot {
  lastUpdateId: number
  bids: Array<[string | number, string | number]>
  asks: Array<[string | number, string | number]>
}

/** One resting level, sorted best first in a view. */
export interface BookLevel {
  price: number
  qty: number
  /** When the level appeared (ms); 0 = it was already there at the snapshot. */
  born: number
}

export interface BookView {
  /** Best first. */
  bids: BookLevel[]
  asks: BookLevel[]
  mid: number
  /** Price range the book is known to be complete over (the snapshot's depth). */
  coverLo: number
  coverHi: number
}

export type PushResult = 'buffered' | 'applied' | 'dropped' | 'gap'
export type SnapshotResult = 'synced' | 'stale' | 'gap'

/** Buffered diffs before a snapshot lands; a slow REST answer must not grow this forever. */
const MAX_BUFFER = 600

export function createBookCore(market: BookMarket) {
  const bids = new Map<number, number>()
  const asks = new Map<number, number>()
  const bornB = new Map<number, number>()
  const bornA = new Map<number, number>()
  let lastId = 0
  let synced = false
  let first = true
  let buffer: DiffEvent[] = []
  let coverLo = 0
  let coverHi = Infinity

  function setLevel(
    side: Map<number, number>,
    born: Map<number, number>,
    p: number,
    q: number,
    now: number,
  ): void {
    if (!(p > 0) || !isFinite(q)) return
    if (q <= 0) {
      side.delete(p)
      born.delete(p)
      return
    }
    // A level first heard of outside the snapshot's depth may have rested
    // there for hours: its age is unknown, like a snapshot level's.
    if (!side.has(p)) born.set(p, p < coverLo || p > coverHi ? 0 : now)
    side.set(p, q)
  }

  function apply(ev: DiffEvent, now: number): void {
    for (const r of ev.b) setLevel(bids, bornB, +r[0], +r[1], now)
    for (const r of ev.a) setLevel(asks, bornA, +r[0], +r[1], now)
    lastId = ev.u
  }

  /** Is `ev` the right next event for the book as it stands? */
  function inSequence(ev: DiffEvent, prevU: number): boolean {
    if (market === 'perp') {
      if (first) return ev.U <= lastId && ev.u >= lastId
      return ev.pu === prevU
    }
    if (first) return ev.U <= lastId + 1 && ev.u >= lastId + 1
    return ev.U === prevU + 1
  }

  /** Drop the book and wait for a new snapshot. */
  function reset(): void {
    bids.clear()
    asks.clear()
    bornB.clear()
    bornA.clear()
    lastId = 0
    synced = false
    first = true
    buffer = []
    coverLo = 0
    coverHi = Infinity
  }

  function stale(ev: DiffEvent): boolean {
    return market === 'perp' ? ev.u < lastId : ev.u <= lastId
  }

  /** Feed one diff. 'gap' means the book was dropped and needs a new snapshot. */
  function push(ev: DiffEvent, now: number): PushResult {
    if (!ev || typeof ev.u !== 'number' || typeof ev.U !== 'number') return 'dropped'
    if (!synced) {
      buffer.push(ev)
      if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER)
      return 'buffered'
    }
    if (stale(ev)) return 'dropped'
    if (!inSequence(ev, lastId)) {
      reset()
      buffer.push(ev)
      return 'gap'
    }
    apply(ev, now)
    first = false
    return 'applied'
  }

  /**
   * Load a REST snapshot and replay the buffered diffs on top. 'stale': the
   * snapshot predates the first buffered event, fetch another (the buffer is
   * kept). 'gap': the buffer does not join the snapshot; start over.
   */
  function load(snap: BookSnapshot, now: number): SnapshotResult {
    const id = Number(snap?.lastUpdateId)
    if (!snap || !isFinite(id) || !Array.isArray(snap.bids) || !Array.isArray(snap.asks)) return 'gap'
    if (buffer.length && id < buffer[0].U - (market === 'perp' ? 0 : 1)) return 'stale'
    const pending = buffer
    reset()
    lastId = id
    for (const r of snap.bids) setLevel(bids, bornB, +r[0], +r[1], 0)
    for (const r of snap.asks) setLevel(asks, bornA, +r[0], +r[1], 0)
    // The snapshot is complete down to its deepest level on each side.
    const lo = snap.bids.length ? +snap.bids[snap.bids.length - 1][0] : 0
    const hi = snap.asks.length ? +snap.asks[snap.asks.length - 1][0] : Infinity
    coverLo = lo > 0 ? lo : 0
    coverHi = hi > 0 ? hi : Infinity
    synced = true
    for (const ev of pending) {
      if (stale(ev)) continue
      if (!inSequence(ev, lastId)) {
        reset()
        return 'gap'
      }
      apply(ev, now)
      first = false
    }
    return 'synced'
  }

  /** Every price on one side, ascending (a typed sort: no comparator, no objects). */
  function prices(side: Map<number, number>): Float64Array {
    const ps = new Float64Array(side.size)
    let n = 0
    side.forEach((_q, p) => {
      ps[n++] = p
    })
    return ps.sort()
  }

  /**
   * The book within ±`range` (a fraction) of mid, best first. Levels further
   * out than `prune` are forgotten so the maps stay bounded as price drifts.
   */
  function view(range = 0.1, prune = 0.2): BookView | null {
    if (!synced || !bids.size || !asks.size) return null
    const bp = prices(bids)
    const ap = prices(asks)
    const bb = bp[bp.length - 1]
    const ba = ap[0]
    // A crossed book (an exchange glitch or a missed event) has no honest mid.
    if (!(bb > 0) || !(ba > bb)) return null
    const mid = (bb + ba) / 2
    const lo = mid * (1 - range)
    const hi = mid * (1 + range)
    const plo = mid * (1 - prune)
    const phi = mid * (1 + prune)
    const outB: BookLevel[] = []
    for (let i = bp.length - 1; i >= 0; i--) {
      const p = bp[i]
      if (p < lo) {
        // Sorted: everything from here down is out of range, and what is
        // past the prune line is dropped from the book.
        for (let j = 0; j <= i && bp[j] < plo; j++) {
          bids.delete(bp[j])
          bornB.delete(bp[j])
        }
        break
      }
      outB.push({ price: p, qty: bids.get(p)!, born: bornB.get(p) ?? 0 })
    }
    const outA: BookLevel[] = []
    for (let i = 0; i < ap.length; i++) {
      const p = ap[i]
      if (p > hi) {
        for (let j = ap.length - 1; j >= i && ap[j] > phi; j--) {
          asks.delete(ap[j])
          bornA.delete(ap[j])
        }
        break
      }
      outA.push({ price: p, qty: asks.get(p)!, born: bornA.get(p) ?? 0 })
    }
    return {
      bids: outB,
      asks: outA,
      mid,
      coverLo: Math.max(coverLo, lo),
      coverHi: Math.min(coverHi, hi),
    }
  }

  return {
    push,
    load,
    reset,
    view,
    get synced() {
      return synced
    },
    get lastUpdateId() {
      return lastId
    },
    get buffered() {
      return buffer.length
    },
    get size() {
      return bids.size + asks.size
    },
  }
}

export type BookCore = ReturnType<typeof createBookCore>
