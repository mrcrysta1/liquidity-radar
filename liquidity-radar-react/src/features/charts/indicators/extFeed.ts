// External series for indicators that read more than the klines — today
// open interest (the Open Interest indicator). Modelled on ./mtfFeed: one
// cached copy per symbol + kind + period, shared by every chart; a read never
// waits (null until the first fetch lands) and listeners hear when new
// samples arrive so the charts redraw.
//
// Open interest history: Binance USDⓈ-M `futures/data/openInterestHist`
// (5m…1d periods, 500 samples, the last 30 days), falling back to Bybit's
// linear `v5/market/open-interest` (5min…1d, 200 samples) when Binance does
// not list the symbol. Both are free and keyless. A symbol neither venue
// lists is remembered as having none, so the chart can say so.
import type { ExtSeries } from './mathExtra'

export type ExtKind = 'oi'

interface Entry {
  series: ExtSeries | null
  at: number
  busy: boolean
  used: number
}

const MAX_ENTRIES = 16
const cache = new Map<string, Entry>()
const listeners = new Set<() => void>()
let version = 0
const MIN = 60_000

/** Bumped whenever fetched samples land: part of the indicator memo key. */
export const extVersion = (): number => version

export function subscribeExt(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** OI periods: [ms, Binance name, Bybit name ('' = Bybit has none)]. */
const OI_PERIODS: Array<[number, string, string]> = [
  [5 * MIN, '5m', '5min'],
  [15 * MIN, '15m', '15min'],
  [30 * MIN, '30m', '30min'],
  [60 * MIN, '1h', '1h'],
  [120 * MIN, '2h', ''],
  [240 * MIN, '4h', '4h'],
  [360 * MIN, '6h', ''],
  [720 * MIN, '12h', ''],
  [1440 * MIN, '1d', '1d'],
]

/** The largest OI period that fits the chart's bar interval (5m at least). */
export function oiPeriod(stepMs: number, bybit = false): [number, string] {
  let best = OI_PERIODS[0]
  for (const p of OI_PERIODS) if (p[0] <= stepMs && (!bybit || p[2])) best = p
  return [best[0], bybit ? best[2] : best[1]]
}

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : NaN
}

/** Samples sorted by time, deduplicated, as an ExtSeries. */
export function toExtSeries(rows: Array<{ t: number; v: number }>): ExtSeries {
  rows.sort((a, b) => a.t - b.t)
  const t: number[] = []
  const v: number[] = []
  for (const r of rows) {
    if (!Number.isFinite(r.t) || !Number.isFinite(r.v)) continue
    if (t.length && t[t.length - 1] === r.t) v[v.length - 1] = r.v
    else {
      t.push(r.t)
      v.push(r.v)
    }
  }
  return { t, v }
}

async function fetchOi(sym: string, stepMs: number): Promise<ExtSeries> {
  const { jget } = await import('../../../api/client')
  const [, bp] = oiPeriod(stepMs)
  try {
    const raw = (await jget(
      'https://fapi.binance.com/futures/data/openInterestHist?symbol=' + encodeURIComponent(sym) + '&period=' + bp + '&limit=500',
    )) as Array<Record<string, unknown>>
    if (Array.isArray(raw) && raw.length) {
      const s = toExtSeries(raw.map((r) => ({ t: num(r.timestamp), v: num(r.sumOpenInterest) })))
      if (s.t.length) return s
    }
  } catch {
    /* not on Binance futures (HTTP 400) or blocked: try Bybit */
  }
  const [, yp] = oiPeriod(stepMs, true)
  try {
    const raw = (await jget(
      'https://api.bybit.com/v5/market/open-interest?category=linear&symbol=' + encodeURIComponent(sym) + '&intervalTime=' + yp + '&limit=200',
    )) as { retCode?: number; result?: { list?: Array<Record<string, unknown>> } }
    const list = raw?.result?.list
    if (Array.isArray(list) && list.length) {
      const s = toExtSeries(list.map((r) => ({ t: num(r.timestamp), v: num(r.openInterest) })))
      if (s.t.length) return s
    }
  } catch {
    /* no perp on Bybit either */
  }
  return { t: [], v: [], none: true }
}

function evict(): void {
  if (cache.size <= MAX_ENTRIES) return
  let oldKey = ''
  let old = Infinity
  cache.forEach((e, k) => {
    if (!e.busy && e.used < old) {
      old = e.used
      oldKey = k
    }
  })
  if (oldKey) cache.delete(oldKey)
}

async function load(key: string, kind: ExtKind, sym: string, stepMs: number): Promise<void> {
  const e = cache.get(key)
  if (!e) return
  e.busy = true
  try {
    const s = kind === 'oi' ? await fetchOi(sym, stepMs) : null
    if (s) {
      e.series = s
      version++
      listeners.forEach((fn) => fn())
    }
  } catch (err) {
    console.warn('ext feed', kind, sym, err)
  } finally {
    e.busy = false
    e.at = Date.now()
  }
}

/**
 * Cached external samples of `kind` for `sym` at the chart's bar interval
 * (null until the first fetch lands; `none` when no venue has them).
 * Refreshes every half period, two minutes at least; a symbol with none is
 * not asked again this session.
 */
export function extSeries(kind: ExtKind, sym: string, stepMs: number): ExtSeries | null {
  if (!sym || !stepMs) return null
  const [pms] = oiPeriod(stepMs)
  const key = kind + '|' + sym + '|' + pms
  const now = Date.now()
  let e = cache.get(key)
  if (!e) {
    e = { series: null, at: 0, busy: false, used: now }
    cache.set(key, e)
    evict()
  }
  e.used = now
  const due = !e.series?.none && now - e.at > Math.max(2 * MIN, pms / 2)
  if (!e.busy && due) void load(key, kind, sym, stepMs)
  return e.series
}
