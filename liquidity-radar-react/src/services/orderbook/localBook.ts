// The charted symbol's deep local order book: one REST snapshot plus the
// `<sym>@depth@100ms` diff stream (./bookCore keeps it in sequence), shared
// by every order-book view — book imbalance, the large-order walls and the
// depth heatmap read this one book rather than polling their own.
//
// It follows the chart's price route (services/priceSource): spot books come
// from /api/v3/depth?limit=5000 (about ±3% of price on BTC, ±9% on ETH), the
// perpetual's from /fapi/v1/depth?limit=1000 (Binance's maximum there — only
// about ±0.3% on BTC, so wider perp levels fill in as the stream reports them).
//
// services/streams starts it on every connect (the diff stream rides the
// same multiplexed socket as the ticker, klines and trades) and hands it each
// frame. Views are published at most every PUBLISH_MS, and not at all while
// the page is hidden; the book itself stays current underneath.
import { jget } from '../../api/client'
import { createBookCore } from './bookCore.ts'
import type { BookCore, BookMarket, BookSnapshot, BookView, DiffEvent } from './bookCore.ts'

export type { BookView, BookLevel, BookMarket } from './bookCore.ts'

/** A view of ~10 000 levels costs ~3 ms to build: twice a second is plenty for every consumer. */
const PUBLISH_MS = 500
/** An unchanged book is re-published this often while its stream is alive... */
const REPUBLISH_MS = 2000
/** ...which it counts as for this long after the last diff. */
const QUIET_MS = 60_000
/** Half-width (fraction of mid) a published view covers. */
const VIEW_RANGE = 0.1
/** Rebuilds after a sequence gap are spaced at least this far apart. */
const RESYNC_GAP_MS = 3000
/** A drifted book is refreshed (to re-centre its full-depth range) at most this often. */
const RECENTRE_MS = 180_000

export interface BookKey {
  /** The app symbol (BTCUSDT, XAUUSD). */
  sym: string
  /** The exchange symbol the book is for (BTCUSDT on spot or fapi, XAUUSDT). */
  exSym: string
  market: BookMarket
  /** Added to every price (gold's perpetual → spot basis); 0 elsewhere. */
  basis: () => number
}

export interface BookStatus {
  state: 'idle' | 'syncing' | 'live' | 'error'
  sym: string
  market: BookMarket
  /** When this symbol's book first went live (ms), 0 before. */
  since: number
  /** Snapshot rebuilds after a sequence gap or drift, this symbol. */
  resyncs: number
  /** Levels held. */
  levels: number
}

let key: BookKey | null = null
let core: BookCore | null = null
let gen = 0
let fetching = false
let since = 0
let resyncs = 0
let lastSnapAt = 0
let snapHalf = 0
let failed = false
let dirty = false
let lastDiffAt = 0
let view: BookView | null = null
let viewAt = 0
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<(v: BookView) => void>()

function snapshotUrls(k: BookKey): string[] {
  const s = encodeURIComponent(k.exSym)
  return k.market === 'perp'
    ? ['https://fapi.binance.com/fapi/v1/depth?symbol=' + s + '&limit=1000']
    : [
        'https://data-api.binance.vision/api/v3/depth?symbol=' + s + '&limit=5000',
        'https://api.binance.com/api/v3/depth?symbol=' + s + '&limit=5000',
      ]
}

async function fetchSnapshot(k: BookKey): Promise<BookSnapshot> {
  let err: unknown = null
  for (const url of snapshotUrls(k)) {
    try {
      const d = (await jget(url, { to: 10_000 })) as BookSnapshot
      if (d && Array.isArray(d.bids) && d.bids.length) return d
      err = new Error('empty book')
    } catch (e) {
      err = e
    }
  }
  throw err instanceof Error ? err : new Error('depth snapshot failed')
}

/** Fetch a snapshot and lay the buffered diffs over it (retrying a stale one). */
async function sync(myGen: number): Promise<void> {
  if (fetching || !key || !core) return
  fetching = true
  const k = key
  try {
    // Let the first diffs arrive so the snapshot can be joined to them.
    for (let i = 0; i < 20 && core.buffered === 0 && gen === myGen; i++) await new Promise((r) => setTimeout(r, 100))
    for (let attempt = 0; attempt < 4 && gen === myGen; attempt++) {
      const snap = await fetchSnapshot(k)
      if (gen !== myGen || !core) return
      const res = core.load(snap, Date.now())
      lastSnapAt = Date.now()
      if (res === 'synced') {
        failed = false
        lastDiffAt = Date.now()
        if (!since) since = Date.now()
        const v = core.view(VIEW_RANGE)
        snapHalf = v ? Math.min(v.mid - v.coverLo, v.coverHi - v.mid) / v.mid : 0
        dirty = true
        publish()
        return
      }
      // 'stale': the snapshot predates the buffered diffs; 'gap': they do not
      // join. Either way a newer snapshot fixes it.
      await new Promise((r) => setTimeout(r, 400 + attempt * 400))
    }
  } catch (e) {
    if (gen === myGen) {
      failed = true
      console.warn('localBook', k.exSym, e)
    }
  } finally {
    if (gen === myGen) fetching = false
  }
}

function publish(): void {
  if (!core || !key) return
  // A quiet market sends no diffs for seconds at a time: its book is still
  // right, so the view is re-sent now and then — but not for a stream gone
  // silent for a minute (a blocked or dead socket), whose book is stale.
  const now = Date.now()
  if (!dirty && !(now - viewAt > REPUBLISH_MS && now - lastDiffAt < QUIET_MS)) return
  if (typeof document !== 'undefined' && document.hidden) return
  dirty = false
  const v = core.view(VIEW_RANGE)
  if (!v) return
  const b = key.basis()
  if (b) {
    for (const l of v.bids) l.price += b
    for (const l of v.asks) l.price += b
    v.mid += b
    v.coverLo += b
    v.coverHi += b
  }
  view = v
  viewAt = Date.now()
  listeners.forEach((fn) => {
    try {
      fn(v)
    } catch (e) {
      console.warn('localBook listener', e)
    }
  })
  // Price has walked toward the edge of the snapshot's full-depth range:
  // re-centre it with a fresh snapshot, now and then.
  if (snapHalf > 0 && Date.now() - lastSnapAt > RECENTRE_MS) {
    const left = Math.min(v.mid - v.coverLo, v.coverHi - v.mid) / v.mid
    if (left < snapHalf * 0.5) resync()
  }
}

function resync(): void {
  if (!core || fetching || Date.now() - lastSnapAt < RESYNC_GAP_MS) return
  resyncs++
  core.reset()
  void sync(gen)
}

/** Start (or restart) the book for the charted market. Called by services/streams on every connect. */
export function startLocalBook(k: BookKey): void {
  if (!timer) timer = setInterval(publish, PUBLISH_MS)
  // The same market again (a timeframe switch): the diff stream stays
  // subscribed through it (services/streamMux keeps a stream that is still
  // wanted), so the book carries on — no new 5000-level snapshot (weight
  // 250) per switch. A real interruption shows up as a sequence gap.
  if (key && core && key.exSym === k.exSym && key.market === k.market) {
    key = k
    return
  }
  gen++
  key = k
  core = createBookCore(k.market)
  fetching = false
  failed = false
  dirty = false
  view = null
  viewAt = 0
  since = 0
  resyncs = 0
  snapHalf = 0
  lastSnapAt = 0
  void sync(gen)
}

/** No book for this market (instruments, ratios): views go away. */
export function stopLocalBook(): void {
  gen++
  key = null
  core = null
  view = null
  viewAt = 0
  since = 0
}

/** One frame of the diff stream. */
export function feedBookDiff(d: unknown): void {
  if (!core || !key || !d || typeof d !== 'object') return
  const ev = d as DiffEvent & { s?: unknown }
  if (!Array.isArray(ev.b) || !Array.isArray(ev.a)) return
  // A late frame of the market just left must not land in this one's book.
  if (typeof ev.s === 'string' && ev.s.toUpperCase() !== key.exSym) return
  const res = core.push(ev, Date.now())
  if (res === 'applied') {
    dirty = true
    lastDiffAt = Date.now()
  }
  else if (res === 'gap') {
    if (Date.now() - lastSnapAt < RESYNC_GAP_MS) {
      // Too soon after the last rebuild: try again on a later frame.
      return
    }
    resyncs++
    void sync(gen)
  } else if (res === 'buffered' && !fetching && !core.synced && Date.now() - lastSnapAt > RESYNC_GAP_MS) {
    void sync(gen)
  }
}

/** The last published view, or null when there is no live book (or it is older than `maxAgeMs`). */
export function getBookView(maxAgeMs = 5000): BookView | null {
  if (!view || Date.now() - viewAt > maxAgeMs) return null
  return view
}

/** Called with each published view (at most every PUBLISH_MS). */
export function onBookView(fn: (v: BookView) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function bookStatus(): BookStatus {
  return {
    state: !key ? 'idle' : view && core?.synced ? 'live' : failed ? 'error' : 'syncing',
    sym: key?.sym ?? '',
    market: key?.market ?? 'spot',
    since,
    resyncs,
    levels: core?.size ?? 0,
  }
}
