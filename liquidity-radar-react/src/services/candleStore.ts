// Persistent candle store: the last few hundred bars of every series the
// user has looked at lately, kept on the device so the chart paints the
// moment it opens — before the first REST answer — on every open and on
// every switch back to a coin seen before (marketData.fetchKlines). The
// in-memory caches in services/market.ts do not survive a reload; the
// snapshot (services/snapshot.ts) only ever held the one chart on screen.
//
// Layout: one localStorage entry per series (`lr-candles-v1:SYMBOL|tf`, or
// `…|tf|perp` for the perpetual,
// bars packed as [t,o,h,l,c,v,tb?] rows) plus an index entry with each
// series' write time, last use and size. The index is what the budget and
// the LRU work on; the planning functions are pure and unit-tested
// (candleStore.test.ts). The whole store stays well under 1 MB.
import type { CandleFlat } from './market'
import { sourceSuffix } from './priceRoute'
import type { PriceSource } from './priceRoute'

/** Series kept at most; the least recently used go first. */
export const CANDLE_STORE_MAX_SERIES = 12
/** Total characters of stored bars (a localStorage unit), all series together. */
export const CANDLE_STORE_MAX_CHARS = 800_000
/** Bars kept per series: enough to fill any screen; the live load adds the rest. */
export const CANDLE_STORE_MAX_BARS = 300
/** Older than this, a copy is too far from the market to be worth drawing. */
export const CANDLE_STORE_MAX_AGE_MS = 7 * 24 * 3600_000

const PREFIX = 'lr-candles-v1:'
const INDEX_KEY = 'lr-candles-v1'

export interface StoreMeta {
  /** When the bars were last fetched or streamed (ms). */
  at: number
  /** Last read or write (ms); the LRU order. */
  used: number
  /** Serialized size (characters). */
  size: number
  /** Bars in the entry. */
  n: number
}
export type StoreIndex = Record<string, StoreMeta>

type Packed = Array<[number, number, number, number, number, number] | [number, number, number, number, number, number, number]>
interface Entry {
  v: 1
  at: number
  bars: Packed
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** The last `max` bars as compact rows, oldest first, strictly ascending in time. */
export function packBars(bars: CandleFlat[], max = CANDLE_STORE_MAX_BARS): Packed {
  const out: Packed = []
  for (const b of bars.slice(-max)) {
    if (!b || !finite(b.t) || !finite(b.o) || !finite(b.h) || !finite(b.l) || !finite(b.c)) continue
    if (out.length && b.t <= out[out.length - 1][0]) continue
    const row: Packed[number] = [b.t, b.o, b.h, b.l, b.c, finite(b.v) ? b.v : 0]
    if (finite(b.tb)) row.push(b.tb)
    out.push(row)
  }
  return out
}

/** Bars from stored rows; malformed rows are dropped, times must ascend. */
export function unpackBars(raw: unknown): CandleFlat[] {
  if (!Array.isArray(raw)) return []
  const out: CandleFlat[] = []
  for (const r of raw) {
    if (!Array.isArray(r) || r.length < 6) continue
    const [t, o, h, l, c, v, tb] = r as number[]
    if (![t, o, h, l, c].every(finite)) continue
    if (out.length && t <= out[out.length - 1].t) continue
    const bar: CandleFlat = { t, o, h, l, c, v: finite(v) ? v : 0 }
    if (finite(tb)) bar.tb = tb
    out.push(bar)
  }
  return out
}

/** A stored entry, or null when it is missing, malformed, too old or from the future. */
export function parseEntry(
  raw: unknown,
  now: number,
  maxAge = CANDLE_STORE_MAX_AGE_MS,
): { at: number; bars: CandleFlat[] } | null {
  const e = raw as Partial<Entry> | null
  if (!e || typeof e !== 'object' || e.v !== 1 || !finite(e.at)) return null
  if (now - e.at > maxAge || e.at > now + 60_000) return null
  const bars = unpackBars(e.bars)
  return bars.length >= 2 ? { at: e.at, bars } : null
}

/** A stored index, or an empty one when it is missing or malformed. */
export function parseIndex(raw: unknown): StoreIndex {
  const out: StoreIndex = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [k, m] of Object.entries(raw as Record<string, Partial<StoreMeta>>)) {
    if (m && finite(m.at) && finite(m.used) && finite(m.size) && finite(m.n)) {
      out[k] = { at: m.at, used: m.used, size: m.size, n: m.n }
    }
  }
  return out
}

export interface StoreLimits {
  maxSeries: number
  maxChars: number
}
const LIMITS: StoreLimits = { maxSeries: CANDLE_STORE_MAX_SERIES, maxChars: CANDLE_STORE_MAX_CHARS }

/**
 * The index after writing `key` (size `size`, now `at`), and the keys to
 * evict so that at most `maxSeries` series and `maxChars` characters remain:
 * least recently used first, never `key` itself. Null when the entry alone
 * is over the budget (it must not be written).
 */
export function planWrite(
  index: StoreIndex,
  key: string,
  size: number,
  n: number,
  at: number,
  limits: StoreLimits = LIMITS,
): { index: StoreIndex; evict: string[] } | null {
  if (size > limits.maxChars) return null
  const next: StoreIndex = { ...index, [key]: { at, used: at, size, n } }
  const evict: string[] = []
  const others = Object.keys(next)
    .filter((k) => k !== key)
    .sort((a, b) => next[a].used - next[b].used)
  let count = others.length + 1
  let total = others.reduce((s, k) => s + next[k].size, 0) + size
  for (const k of others) {
    if (count <= limits.maxSeries && total <= limits.maxChars) break
    evict.push(k)
    delete next[k]
    count--
    total -= index[k].size
  }
  return { index: next, evict }
}

/** The index with `key` marked as just used (unchanged when absent). */
export function touch(index: StoreIndex, key: string, now: number): StoreIndex {
  if (!index[key]) return index
  return { ...index, [key]: { ...index[key], used: now } }
}

// ---- Storage-backed ----------------------------------------------------

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? null : JSON.parse(raw)
  } catch {
    return null
  }
}
function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
function remove(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

/** Every series key under the prefix that the index does not know (leftovers). */
function orphans(index: StoreIndex): string[] {
  const out: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(PREFIX) && !index[k.slice(PREFIX.length)]) out.push(k)
    }
  } catch {
    /* ignore */
  }
  return out
}

/**
 * The series key for a symbol/interval and price source: `BTCUSDT|15m` for
 * spot (the key every stored copy has always had), `BTCUSDT|15m|perp` for the
 * perpetual (services/priceRoute), so spot and perp bars are never read back
 * as each other.
 */
export function candleStoreKey(sym: string, tf: string, source: PriceSource = 'spot'): string {
  return sym + '|' + tf + sourceSuffix(source)
}

/**
 * The stored bars for `key`, oldest first, with when they were fetched —
 * or null when there are none worth drawing (missing, malformed, older
 * than CANDLE_STORE_MAX_AGE_MS). Reading marks the series as used.
 */
export function candleStoreGet(key: string, now = Date.now()): { at: number; bars: CandleFlat[] } | null {
  const got = parseEntry(read(PREFIX + key), now)
  if (!got) {
    // A stale or broken copy is dropped so it is not read again next time.
    remove(PREFIX + key)
    return null
  }
  const index = parseIndex(read(INDEX_KEY))
  if (index[key]) write(INDEX_KEY, touch(index, key, now))
  return got
}

/**
 * Keep the last CANDLE_STORE_MAX_BARS of `bars` for `key`, fetched/streamed at
 * `at`, evicting the least recently used series so the store stays within
 * its budget. Fewer than two bars is nothing to keep. Returns true when written.
 */
export function candleStorePut(key: string, bars: CandleFlat[], at = Date.now()): boolean {
  const packed = packBars(bars)
  if (packed.length < 2) return false
  const entry: Entry = { v: 1, at, bars: packed }
  const json = JSON.stringify(entry)
  const index = parseIndex(read(INDEX_KEY))
  const plan = planWrite(index, key, json.length, packed.length, at)
  if (!plan) return false
  for (const k of plan.evict) remove(PREFIX + k)
  for (const k of orphans(plan.index)) remove(k)
  try {
    localStorage.setItem(PREFIX + key, json)
  } catch {
    // Quota: make room by dropping every other series, then try once more.
    for (const k of Object.keys(plan.index)) if (k !== key) remove(PREFIX + k)
    const only: StoreIndex = { [key]: plan.index[key] }
    if (!write(PREFIX + key, entry)) return false
    write(INDEX_KEY, only)
    return true
  }
  write(INDEX_KEY, plan.index)
  return true
}

/** Drop the whole store (tests and a corrupt-state reset). */
export function candleStoreClear(): void {
  const index = parseIndex(read(INDEX_KEY))
  for (const k of Object.keys(index)) remove(PREFIX + k)
  for (const k of orphans({})) remove(k)
  remove(INDEX_KEY)
}

/** Interval between saves of the live series. */
export const CANDLE_STORE_SAVE_MS = 10_000

/**
 * Save the live series (`current()` — the key, its bars and when they were
 * last updated, or null when the chart holds nothing of its own) every
 * CANDLE_STORE_SAVE_MS and whenever the page is hidden or unloaded.
 */
export function startCandleStoreSaver(
  current: () => { key: string; bars: CandleFlat[]; at: number } | null,
): () => void {
  const save = (): void => {
    const s = current()
    if (s) candleStorePut(s.key, s.bars, s.at)
  }
  const timer = setInterval(save, CANDLE_STORE_SAVE_MS)
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') save()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', save)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', save)
  }
}
