// Order-book imbalance on the deep local book (services/orderbook/localBook),
// the way Hyblock and the order-flow terminals read it:
//
//   ratio = (bids − asks) / (bids + asks), in USD, within ±band of mid
//
// for several bands at once (±0.5 / 1 / 2 / 5 %), plus a distance-weighted
// variant (a dollar at the touch counts fully, one at the band's edge not at
// all). Two anti-spoof rules: liquidity placed less than `minAgeMs` ago is
// ignored, and no single level may count for more than the band's p95 level
// or 5% of the band, whichever is larger — one fat order cannot swing the
// read on its own. The tracker smooths each
// band with an EMA (~20 samples) and keeps a few minutes of history for the
// gauge's sparkline.
//
// Pure: no DOM, no store, no clock — scripts/test-engines.mjs runs it.
import type { BookView } from '../../services/orderbook/bookCore.ts'

/** No level is capped below this share of its band's total. */
export const CAP_SHARE = 0.05

export const IMB_BANDS = [0.005, 0.01, 0.02, 0.05] as const
export type ImbBand = (typeof IMB_BANDS)[number]

export interface BandRead {
  band: number
  /** USD resting within the band, after the anti-spoof rules. */
  bidUsd: number
  askUsd: number
  /** −1 (all asks) … +1 (all bids). */
  ratio: number
  /** The same, each level weighted by its closeness to mid. */
  weighted: number
  /** Plain ratio of every level in the band: no age filter, no cap. */
  raw: number
  rawBidUsd: number
  rawAskUsd: number
  /** The band reaches past the depth the book is known to be complete for. */
  partial: boolean
}

export interface ImbalanceOpts {
  now: number
  /** Liquidity younger than this is left out (ms). 0 counts everything. */
  minAgeMs?: number
  /** Per-level cap percentile (0–1); 1 disables the cap. */
  capPct?: number
}

/**
 * The `p` percentile of `a` and `b` together, read off an even sample of at
 * most SAMPLE values: the ±5% band of a fine-tick book holds ~10 000 levels,
 * and this runs for four bands twice a second.
 */
const SAMPLE = 1024
function pct2(a: number[], b: number[], p: number): number {
  const n = a.length + b.length
  if (!n) return 0
  const stride = Math.max(1, Math.ceil(n / SAMPLE))
  const s = new Float64Array(Math.ceil(n / stride))
  let k = 0
  for (let i = 0; i < n; i += stride) s[k++] = i < a.length ? a[i] : b[i - a.length]
  const v = s.subarray(0, k).sort()
  return v[Math.min(k - 1, Math.floor(p * (k - 1)))]
}

export function bandImbalance(view: BookView, band: number, opts: ImbalanceOpts): BandRead {
  const mid = view.mid
  const lo = mid * (1 - band)
  const hi = mid * (1 + band)
  const minAge = opts.minAgeMs ?? 0
  const capPct = opts.capPct ?? 0.95
  const old = (born: number): boolean => born === 0 || opts.now - born >= minAge
  let rawB = 0
  let rawA = 0
  const bidN: number[] = []
  const bidD: number[] = []
  const askN: number[] = []
  const askD: number[] = []
  for (const l of view.bids) {
    if (l.price < lo) break
    rawB += l.price * l.qty
    if (!old(l.born)) continue
    bidN.push(l.price * l.qty)
    bidD.push((mid - l.price) / mid)
  }
  for (const l of view.asks) {
    if (l.price > hi) break
    rawA += l.price * l.qty
    if (!old(l.born)) continue
    askN.push(l.price * l.qty)
    askD.push((l.price - mid) / mid)
  }
  // Cap from both sides together, so it is one yardstick for the band. On a
  // fine-tick book (BTC spot: thousands of 0.01 levels) the p95 level is
  // small enough to flatten every real wall, so the cap never falls below
  // CAP_SHARE of the band's total: it stops one order from dominating the
  // read without throwing away ordinary depth.
  let sum = 0
  for (const v of bidN) sum += v
  for (const v of askN) sum += v
  const cap =
    capPct < 1 && bidN.length + askN.length >= 20 ? Math.max(pct2(bidN, askN, capPct), sum * CAP_SHARE) : Infinity
  let bidUsd = 0
  let askUsd = 0
  let bidW = 0
  let askW = 0
  for (let i = 0; i < bidN.length; i++) {
    const v = Math.min(cap, bidN[i])
    bidUsd += v
    bidW += v * Math.max(0, 1 - bidD[i] / band)
  }
  for (let i = 0; i < askN.length; i++) {
    const v = Math.min(cap, askN[i])
    askUsd += v
    askW += v * Math.max(0, 1 - askD[i] / band)
  }
  const tot = bidUsd + askUsd
  const totW = bidW + askW
  return {
    band,
    bidUsd,
    askUsd,
    ratio: tot > 0 ? (bidUsd - askUsd) / tot : 0,
    weighted: totW > 0 ? (bidW - askW) / totW : 0,
    raw: rawB + rawA > 0 ? (rawB - rawA) / (rawB + rawA) : 0,
    rawBidUsd: rawB,
    rawAskUsd: rawA,
    partial: lo < view.coverLo || hi > view.coverHi,
  }
}

export interface BandState extends BandRead {
  /** EMA of `ratio`. */
  ema: number
}

export interface ImbalancePoint {
  t: number
  /** EMA per band, in IMB_BANDS order. */
  v: number[]
}

export interface ImbalanceTracker {
  update(view: BookView, now: number): BandState[]
  reset(): void
  readonly bands: BandState[]
  readonly history: ImbalancePoint[]
}

export function createImbalanceTracker(
  o: { span?: number; historyMs?: number; everyMs?: number; minAgeMs?: number; capPct?: number } = {},
): ImbalanceTracker {
  const alpha = 2 / ((o.span ?? 20) + 1)
  const historyMs = o.historyMs ?? 5 * 60_000
  const everyMs = o.everyMs ?? 2000
  let bands: BandState[] = []
  let history: ImbalancePoint[] = []
  return {
    update(view, now) {
      const prev = bands
      bands = IMB_BANDS.map((b, i) => {
        const r = bandImbalance(view, b, { now, minAgeMs: o.minAgeMs ?? 3000, capPct: o.capPct })
        const p = prev[i]
        return { ...r, ema: p ? p.ema + alpha * (r.ratio - p.ema) : r.ratio }
      })
      const last = history[history.length - 1]
      if (!last || now - last.t >= everyMs) {
        history.push({ t: now, v: bands.map((b) => b.ema) })
        while (history.length && now - history[0].t > historyMs) history.shift()
      }
      return bands
    },
    reset() {
      bands = []
      history = []
    },
    get bands() {
      return bands
    },
    get history() {
      return history
    },
  }
}
