// Pure whale-order maths, kept free of imports so the engine tests can load it
// directly: rebuilding taker orders from aggTrades, the default size threshold
// and sweep clustering. Bubble tiers and display merging: ./whaleDisplay.

/** A Binance aggTrade as the REST API and websocket deliver it. */
export type Agg = { a: number; p: string; q: string; T: number; m: boolean }

export interface WhaleOrder {
  /** First and last aggTrade id in the order. */
  a0: number
  a1: number
  t: number
  /** Volume-weighted average fill price. */
  p: number
  usd: number
  q: number
  side: 'buy' | 'sell'
  /** Number of aggTrades (price levels) the order filled across. */
  n: number
}

// ---- thresholds -----------------------------------------------------------

function nice(v: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(v)))
  const f = v / e
  return (f < 1.5 ? 1 : f < 3.5 ? 2.5 : f < 7.5 ? 5 : 10) * e
}

/**
 * The same dollar figure means very different things on BTC and on a small
 * cap, so the default scales with the pair's 24h turnover: about 1/20,000 of
 * a day's volume — $100k on BTC, $50k on ETH — kept within $10k–$1M.
 */
export function autoThreshold(quoteVol24h: number): number {
  if (!(quoteVol24h > 0)) return 50_000
  return Math.min(1_000_000, Math.max(10_000, nice(quoteVol24h / 20_000)))
}

/**
 * The chart's data-driven default: what counts as a whale on this coin, read
 * from its own tape. Taker orders (aggTrades grouped as groupAggTrades does)
 * over the loaded window are ranked by notional and the cut-off is the top
 * WHALE_TOP_SHARE of them, rounded to a clean figure and never below the
 * coin's floor. Only the size cut-off changes: the orders shown are still
 * exactly what Binance printed.
 */
export const WHALE_TOP_SHARE = 0.005
/** Fewer orders than this is too thin a sample to rank: use the fallback. */
export const WHALE_MIN_SAMPLE = 500
export const WHALE_MAX_THRESHOLD = 1_000_000

/** Per-coin floors (USD): the most traded coins print many mid-size orders. */
const COIN_FLOORS: Record<string, number> = { BTC: 50_000, ETH: 25_000 }
/** Large caps that get the $15K floor; every other coin keeps the old $10K minimum. */
const MAJORS = new Set(['SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'TRX', 'AVAX', 'LINK', 'TON', 'SUI', 'LTC', 'BCH', 'DOT'])
export const MAJOR_FLOOR = 15_000
export const MINOR_FLOOR = 10_000

/** Base asset of a pair: "ETHUSDT" → "ETH". */
export function baseAsset(sym: string): string {
  const u = sym.toUpperCase()
  return u.replace(/(USDT|USDC|FDUSD|BUSD|TUSD|USD)$/, '') || u
}

/** Smallest default whale threshold for a pair: BTC $50K, ETH $25K, majors $15K, others $10K. */
export function coinFloor(sym: string): number {
  const b = baseAsset(sym)
  return COIN_FLOORS[b] ?? (MAJORS.has(b) ? MAJOR_FLOOR : MINOR_FLOOR)
}

/** Coins whose default stays the 24h-volume one (autoThreshold), not ranked from the tape. */
export function keepsVolumeDefault(sym: string): boolean {
  return baseAsset(sym) === 'BTC'
}

/** A stored / server default under the coin's floor (BTC's volume default is left as it was). */
export function flooredAuto(v: number, sym: string): number {
  if (!(v > 0)) return 0
  return keepsVolumeDefault(sym) ? v : Math.max(v, coinFloor(sym))
}

/** The value at quantile q (0..1) of `values`, nearest-rank on a sorted copy; NaN when empty. */
export function quantile(values: number[], q: number): number {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!v.length) return NaN
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))]
}

/** Nearest clean figure on the 1 / 2.5 / 5 ladder ($10K, $25K, $50K, $100K…), nearest by ratio. */
export function cleanThreshold(v: number): number {
  if (!(v > 0) || !Number.isFinite(v)) return 0
  const e = Math.pow(10, Math.floor(Math.log10(v)))
  let best = e
  for (const f of [2.5, 5, 10]) if (Math.abs(Math.log(v / (f * e))) < Math.abs(Math.log(v / best))) best = f * e
  return best
}

/**
 * Default whale threshold for `sym` from the notional of its recent taker
 * orders: the top WHALE_TOP_SHARE, rounded to a clean figure, at least the
 * coin's floor and at most $1M. With too few orders to rank, `fallback` (the
 * 24h-volume default or the history server's) is used under the same floor.
 */
export function dataThreshold(orderUsd: number[], sym: string, fallback = 0): number {
  // BTC keeps the 24h-volume default it always had (about $100K): its tape is
  // deep enough that the old cut-off never crowded the chart.
  if (keepsVolumeDefault(sym)) return fallback > 0 ? fallback : coinFloor(sym)
  const raw = orderUsd.length >= WHALE_MIN_SAMPLE ? cleanThreshold(quantile(orderUsd, 1 - WHALE_TOP_SHARE)) : fallback
  return Math.min(WHALE_MAX_THRESHOLD, Math.max(coinFloor(sym), raw > 0 ? raw : 0))
}

// ---- grouping ---------------------------------------------------------------

/** Group ascending aggTrades into taker orders (same time + side + consecutive ids). */
export function groupAggTrades(trades: Agg[]): WhaleOrder[] {
  const out: WhaleOrder[] = []
  let cur: WhaleOrder | null = null
  for (const t of trades) {
    const p = +t.p
    const q = +t.q
    if (!(p > 0) || !(q > 0)) continue
    const side = t.m ? 'sell' : 'buy'
    if (cur && cur.t === t.T && cur.side === side && t.a === cur.a1 + 1) {
      cur.usd += p * q
      cur.q += q
      cur.a1 = t.a
      cur.n++
      cur.p = cur.usd / cur.q
    } else {
      cur = { a0: t.a, a1: t.a, t: t.T, p, usd: p * q, q, side, n: 1 }
      out.push(cur)
    }
  }
  return out
}

// ---- clustering ---------------------------------------------------------------

/** One bubble: a taker order, or several same-side orders fired together. */
export interface WhaleCluster extends WhaleOrder {
  /** Taker orders merged into it (1 = a single order). */
  k: number
}

/**
 * Merge same-side orders that start within `windowMs` of the first order of
 * a run into one parent "sweep" (Aggr / Bookmap style): an algorithm slicing
 * a $3M buy into ten $300k market orders over 60 ms reads as one $3M bubble.
 * Totals are exact sums of the orders merged (usd, qty, fills), the price is
 * their volume-weighted average and the time is the first order's. Buys and
 * sells are clustered separately, so interleaved opposite prints never merge.
 * `windowMs` 0 returns every order as its own cluster.
 */
export function clusterOrders(orders: WhaleOrder[], windowMs: number): WhaleCluster[] {
  const sorted = orders.slice().sort((x, y) => x.t - y.t || x.a0 - y.a0)
  if (!(windowMs > 0)) return sorted.map((o) => ({ ...o, k: 1 }))
  const out: WhaleCluster[] = []
  const open: Record<'buy' | 'sell', WhaleCluster | null> = { buy: null, sell: null }
  for (const o of sorted) {
    const cur = open[o.side]
    if (cur && o.t - cur.t <= windowMs) {
      cur.usd += o.usd
      cur.q += o.q
      cur.n += o.n
      cur.k++
      cur.a0 = Math.min(cur.a0, o.a0)
      cur.a1 = Math.max(cur.a1, o.a1)
      cur.p = cur.usd / cur.q
    } else {
      const c: WhaleCluster = { ...o, k: 1 }
      open[o.side] = c
      out.push(c)
    }
  }
  return out
}

// ---- unscanned-gap label and legend layout ---------------------------------

/** Where to draw the label of an unscanned stretch, in pane pixels. */
export interface GapLabelSpot {
  x: number
  y: number
  align: 'center' | 'right'
}

const GAP_LABEL_MIN_W = 130
// Clear of the OHLC legend at the top and of the whale legend and the
// zoom/reset buttons at the bottom of the pane.
const GAP_LABEL_TOP = 64
const GAP_LABEL_BOTTOM = 100

/**
 * The "no whale data scanned" label for one unscanned stretch of the pane, or
 * null to leave it shaded but unlabelled.
 *
 * - While the backfill is still running the stretch is being scanned, not
 *   missing: the legend already shows that progress ("Scanned from …" with a
 *   spinner), so a label claiming there is no data would contradict it.
 * - The symbol watermark is centred in the pane, so the label sits just below
 *   (or, in a short pane, above) its band rather than on top of it.
 * - When the stretch ends inside the pane, the label is right-aligned against
 *   that edge — the dashed line where scanning starts.
 */
export function gapLabelSpot(g: {
  left: number
  width: number
  /** The stretch ends inside the pane (its right edge is drawn). */
  edge: boolean
  paneH: number
  loading: boolean
}): GapLabelSpot | null {
  if (g.loading || !(g.width >= GAP_LABEL_MIN_W)) return null
  const mid = g.paneH / 2
  const y = [mid + 36, mid - 48].find((v) => v >= GAP_LABEL_TOP && v + 12 <= g.paneH - GAP_LABEL_BOTTOM)
  if (y === undefined) return null
  return g.edge
    ? { x: g.left + g.width - 8, y, align: 'right' }
    : { x: g.left + g.width / 2, y, align: 'center' }
}

/** Chart widths under this collapse the whale legend into a one-line chip. */
export const WHALE_LEGEND_COMPACT_W = 520

export function whaleLegendCompact(chartWidth: number): boolean {
  return chartWidth > 0 && chartWidth < WHALE_LEGEND_COMPACT_W
}

/** Collector heartbeat silence that counts as "offline" (it beats every ~10s). */
export const COLLECTOR_OFFLINE_MS = 120_000
/** Past this the collector is not coming back soon: no stale date is shown. */
export const COLLECTOR_GONE_MS = 48 * 3600_000

/**
 * The history collector's state for the whale legend: 'none' when this
 * symbol has no server history, 'live', 'offline' (silent for minutes — the
 * last-seen time is worth showing), or 'unavailable' (silent for days — a
 * "last seen" date that old only alarms, so the legend just says history is
 * unavailable).
 */
export function collectorState(
  server: boolean,
  updated: number,
  now: number,
): 'none' | 'live' | 'offline' | 'unavailable' {
  if (!server) return 'none'
  const age = Math.max(now, updated) - updated
  if (!(updated > 0) || age > COLLECTOR_GONE_MS) return 'unavailable'
  return age > COLLECTOR_OFFLINE_MS ? 'offline' : 'live'
}
