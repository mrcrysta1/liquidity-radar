// Data for "Spot + Perp CVD": the charted coin's Binance spot klines and its
// USDⓈ-M perpetual's klines over the chart's range, kept fresh while the pane
// shows them. The maths is in ./spotPerpCvd.
//
// Requests go through api/client jget, so they share the app's Binance slot
// queue, weight budget and 429/418 cooldown. Spot asks api.binance.com (the
// host the chart's own klines use) and falls back to the public mirror
// data-api.binance.vision on a network failure (never during a cooldown);
// the perpetual asks fapi.binance.com. Bybit / OKX are no use here: their
// klines carry no taker-buy volume, so no delta.
//
// Forming bar: a REST poll of the newest rows of both markets every 5 s
// (services/pollScheduler, so it stops while the tab is hidden), not a second
// trade stream. The live tape only counts coins, for the charted market only;
// the notional needs Σ price × qty, and a perp aggTrade socket for one number
// would carry hundreds of messages a second on BTC. Two small kline requests
// (weight 2 each) every 5 s is ~50 weight a minute against the 3000 the app
// budgets for itself, and Binance's own kline rows give the exact quote
// volumes the closed bars use.
import { jget } from '../../api/client'
import { RateLimitedError, isRateLimited } from '../../api/rateLimit'
import { isInstrument } from '../../constants/instruments'
import { futuresSymbolOf } from '../../services/symbolScope'
import { isSynthetic } from '../../services/syntheticSymbol'
import { BASE_MS, tfDef } from '../../services/timeframe'
import { mdSym, mdTf } from '../../services/market'
import { poll } from '../../services/pollScheduler'
import { flowRowFromKline, mergeRows, type FlowRow } from './spotPerpCvd'

const SPOT_HOSTS = ['https://api.binance.com/api/v3/klines', 'https://data-api.binance.vision/api/v3/klines']
const PERP_URL = 'https://fapi.binance.com/fapi/v1/klines'
const POLL_MS = 5000
/** A load that failed for a passing reason (cooldown, network) is retried this often. */
const RETRY_MS = 30_000
const MONTH_MS = 30 * 86_400_000

export interface SpotPerpData {
  /** symbol|timeframe the rows belong to. */
  key: string
  spot: FlowRow[]
  perp: FlowRow[]
  /** The perpetual asked for (BTCUSDT, 1000PEPEUSDT), null when there is none. */
  perpSym: string | null
  /** Why a market is missing, for the pane legend; '' when it is there. */
  spotNote: string
  perpNote: string
  loading: boolean
}

/** True when the symbol has a Binance spot market to compare (not gold, FX, ratios). */
export function spotPerpSupported(sym: string): boolean {
  const s = String(mdSym(sym) ?? '')
  return !!s && !isInstrument(s) && !isSynthetic(s)
}

let data: SpotPerpData | null = null
/** Earliest open time a full load asked for (a refetch only when the chart pages further back). */
let askedFrom = Infinity
let loadRun = 0
/** When the last full load finished, for the retry back-off. */
let loadedAt = 0
let stopPoll: (() => void) | null = null
const listeners = new Set<() => void>()

export function onSpotPerpData(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function emit(): void {
  listeners.forEach((fn) => fn())
}

function baseMsOf(base: string): number {
  return BASE_MS[base] || MONTH_MS
}

async function getRows(url: string, isStale: () => boolean): Promise<FlowRow[]> {
  const rows = (await jget(url, { isStale })) as unknown[]
  return Array.isArray(rows) ? rows.map(flowRowFromKline).filter((r): r is FlowRow => !!r) : []
}

/** Spot rows: the chart's host, then the public mirror on a network failure. */
async function spotRows(query: string, isStale: () => boolean): Promise<FlowRow[]> {
  let err: unknown = null
  for (const host of SPOT_HOSTS) {
    try {
      return await getRows(host + query, isStale)
    } catch (e) {
      err = e
      // A cooldown or a "no such pair" is an answer, not an outage.
      if (e instanceof RateLimitedError || (e instanceof Error && e.message === 'HTTP 400')) break
    }
  }
  throw err
}

const perpRows = (query: string, isStale: () => boolean) => getRows(PERP_URL + query, isStale)

/** Page back from now until `from` is covered (or `maxPages` pages). */
async function pageBack(
  fetchPage: (q: string, isStale: () => boolean) => Promise<FlowRow[]>,
  sym: string,
  base: string,
  from: number,
  perPage: number,
  maxPages: number,
  isStale: () => boolean,
): Promise<FlowRow[]> {
  let out: FlowRow[] = []
  let endTime = 0
  for (let i = 0; i < maxPages; i++) {
    const q = '?symbol=' + sym + '&interval=' + base + '&limit=' + perPage + (endTime ? '&endTime=' + endTime : '')
    let page: FlowRow[]
    try {
      page = await fetchPage(q, isStale)
    } catch (e) {
      if (out.length) break // keep what is in hand
      throw e
    }
    if (!page.length) break
    out = page.concat(out)
    if (page[0].t <= from || page.length < perPage) break
    endTime = page[0].t - 1
  }
  return out
}

function noteFor(e: unknown, market: 'spot' | 'perp'): string {
  if (e instanceof RateLimitedError) return 'Binance rate limit, retrying'
  if (e instanceof Error && e.message === 'HTTP 400')
    return market === 'perp' ? 'No Binance USDT perpetual' : 'No Binance spot pair'
  return market === 'perp' ? 'Perp feed unreachable' : 'Spot feed unreachable'
}

/** True when a market came back empty for a passing reason (not "no such market"). */
function retryable(rows: FlowRow[], note: string): boolean {
  return !rows.length && /rate limit|unreachable/.test(note)
}

async function fullLoad(sym: string, tf: string, from: number): Promise<void> {
  const run = ++loadRun
  const key = sym + '|' + tf
  const isStale = () => run !== loadRun
  const def = tfDef(tf)
  const fut = futuresSymbolOf(sym)
  const perpSym = fut ? fut.sym : null
  const secondsBase = def.base.endsWith('s')
  askedFrom = from
  data = {
    key,
    spot: data?.key === key ? data.spot : [],
    perp: data?.key === key ? data.perp : [],
    perpSym,
    spotNote: '',
    perpNote: '',
    loading: true,
  }
  emit()
  const [s, p] = await Promise.allSettled([
    pageBack(spotRows, sym, def.base, from, 1000, 8, isStale),
    !perpSym
      ? Promise.reject(new Error('HTTP 400'))
      : secondsBase
        ? Promise.reject(new Error('seconds'))
        : pageBack(perpRows, perpSym, def.base, from, 1500, 6, isStale),
  ])
  if (isStale() || !data || data.key !== key) return
  data = {
    ...data,
    spot: s.status === 'fulfilled' ? s.value : data.spot,
    perp: p.status === 'fulfilled' ? p.value : [],
    spotNote: s.status === 'fulfilled' ? '' : noteFor(s.reason, 'spot'),
    perpNote:
      p.status === 'fulfilled'
        ? ''
        : p.reason instanceof Error && p.reason.message === 'seconds'
          ? 'Perp has no seconds bars'
          : noteFor(p.reason, 'perp'),
    loading: false,
  }
  loadedAt = Date.now()
  emit()
}

/** One poll: the newest rows of both markets, merged in (a gap since the last poll reloads in full). */
async function refresh(sym: string, tf: string): Promise<void> {
  const cur = data
  if (!cur || cur.loading || cur.key !== sym + '|' + tf) return
  const run = loadRun
  const isStale = () => run !== loadRun
  const def = tfDef(tf)
  // The forming chart bar is up to `factor` base rows; one more covers the
  // bar that just closed.
  const limit = Math.min(1000, def.factor + 1)
  const q = (s: string) => '?symbol=' + s + '&interval=' + def.base + '&limit=' + limit
  const step = baseMsOf(def.base)
  const gap = (store: FlowRow[], fresh: FlowRow[]) =>
    store.length > 0 && fresh.length > 0 && fresh[0].t > store[store.length - 1].t + step * 1.5
  const [s, p] = await Promise.allSettled([
    cur.spot.length ? spotRows(q(sym), isStale) : Promise.resolve([] as FlowRow[]),
    cur.perp.length && cur.perpSym ? perpRows(q(cur.perpSym), isStale) : Promise.resolve([] as FlowRow[]),
  ])
  if (isStale() || data !== cur) return
  const sf = s.status === 'fulfilled' ? s.value : []
  const pf = p.status === 'fulfilled' ? p.value : []
  if (gap(cur.spot, sf) || gap(cur.perp, pf)) {
    // Hidden for a while: rows in between are missing, and a hole would add 0.
    void fullLoad(sym, tf, askedFrom)
    return
  }
  if (!sf.length && !pf.length) return
  data = { ...cur, spot: mergeRows(cur.spot, sf), perp: mergeRows(cur.perp, pf) }
  emit()
}

/**
 * The rows for `sym` on `tf` covering bars from `firstT` (ms), loading them
 * if needed and keeping them fresh while called. Null until a load for this
 * symbol/timeframe has started.
 */
export function requestSpotPerp(sym: string, tf: string, firstT: number): SpotPerpData | null {
  const s = String(mdSym(sym) ?? '')
  const t = mdTf(tf)
  const key = s + '|' + t
  if (!data || data.key !== key) {
    void fullLoad(s, t, firstT)
  } else if (!data.loading && firstT < askedFrom) {
    // History paged in further back than the rows reach.
    void fullLoad(s, t, firstT)
  }
  if (!stopPoll) {
    stopPoll = poll(() => {
      if (data) {
        const [ps, pt] = data.key.split('|')
        // A market that failed for a passing reason: load again once the
        // cooldown is over, at most every RETRY_MS.
        if (
          !data.loading &&
          (retryable(data.spot, data.spotNote) || retryable(data.perp, data.perpNote)) &&
          Date.now() - loadedAt >= RETRY_MS &&
          !isRateLimited()
        )
          void fullLoad(ps, pt, askedFrom)
        else void refresh(ps, pt)
      }
    }, POLL_MS)
  }
  return data && data.key === key ? data : null
}

/** Stop polling and forget the rows (pane hidden or back to one market). */
export function stopSpotPerp(): void {
  stopPoll?.()
  stopPoll = null
  loadRun++
  data = null
  askedFrom = Infinity
}
