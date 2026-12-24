// Pure logic for the two Pro-Desk-fed chart overlays (Panes & overlays →
// "Liquidation levels" and "Options levels"): which symbols qualify, which
// clusters / strikes become lines, and their labels. Nothing here fetches or
// draws, so it is unit tested (proLevelsMath.test.ts). The numbers come from
// the same functions the Pro Desk sections use (liqmap/mapMath,
// options/optionsMath), so a level on the chart is a level in the desk.
import { fmtUsd } from '../../pro/derivatives/derivMath'
import type { Bucket, MapView, Side } from '../../pro/liqmap/mapMath'
import {
  gexByStrike,
  gexFlip,
  isMonthlyExpiry,
  listExpiries,
  maxPain,
  oiByStrike,
  type ExpiryInfo,
  type OptionRow,
  type StrikeOi,
} from '../../pro/options/optionsMath'

// ---------------------------------------------------------------- symbols

/** Deribit lists options for BTC and ETH only; quote currency does not matter. */
export function optionsCoinOf(symbol: string): 'BTC' | 'ETH' | null {
  const m = /^(BTC|ETH)(USDT|USDC|FDUSD|BUSD|USD)?$/.exec(String(symbol || '').toUpperCase())
  return m ? (m[1] as 'BTC' | 'ETH') : null
}

/** "BTCUSDT" → "BTC": the plain coin fetchMapData wants (it maps 1000x contracts itself). */
export function liqCoinOf(symbol: string): string {
  return String(symbol || '')
    .toUpperCase()
    .replace(/(USDT|USDC|FDUSD|BUSD)$/, '')
}

// --------------------------------------------------------- liquidations

export const LIQ_TOP_DEFAULT = 6
export const LIQ_TOP_MIN = 1
export const LIQ_TOP_MAX = 12
export const clampLiqTop = (n: number): number =>
  Number.isFinite(n) ? Math.min(LIQ_TOP_MAX, Math.max(LIQ_TOP_MIN, Math.round(n))) : LIQ_TOP_DEFAULT

export type LiqCluster = {
  side: Side
  lo: number
  hi: number
  /** Bucket midpoint — where the line goes. */
  price: number
  usd: number
  /** Size relative to the biggest bucket on the map, 0..1 (drives width/opacity). */
  share: number
  /** Leverage mix, biggest tier first: [{ lev: 50, pct: 45 }, …]. */
  mix: Array<{ lev: number; pct: number }>
}

/**
 * The `topN` biggest buckets on each side of price from a bucketized map,
 * biggest first. Long clusters sit below price, short clusters above
 * (bucketize guarantees the halves), so the caller colours by side.
 */
export function liqClusters(view: MapView, topN: number, tierLevs: number[]): LiqCluster[] {
  const n = clampLiqTop(topN)
  const max = view.maxBucket > 0 ? view.maxBucket : 1
  const pick = (side: Side): LiqCluster[] =>
    view.buckets
      .filter((b) => b.side === side && b.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, n)
      .map((b) => toCluster(b, max, tierLevs))
  return [...pick('long'), ...pick('short')]
}

function toCluster(b: Bucket, max: number, tierLevs: number[]): LiqCluster {
  const mix = tierLevs
    .map((lev, k) => ({ lev, pct: b.total > 0 ? (100 * (b.byTier[k] ?? 0)) / b.total : 0 }))
    .filter((m) => m.pct > 0)
    .sort((a, b) => b.pct - a.pct)
  return { side: b.side, lo: b.lo, hi: b.hi, price: (b.lo + b.hi) / 2, usd: b.total, share: b.total / max, mix }
}

/** "$12.3M · 50x 45% · 100x 30%": size, then the tiers holding ≥ 15% (at most `maxTiers`, two by default; one on phones). */
export function liqClusterLabel(c: LiqCluster, maxTiers = 2): string {
  const tiers = c.mix
    .filter((m) => m.pct >= 15)
    .slice(0, Math.max(0, maxTiers))
    .map((m) => m.lev + 'x ' + Math.round(m.pct) + '%')
  return [fmtUsd(c.usd), ...tiers].join(' · ')
}

// -------------------------------------------------------------- options

export type OptExpiryMode = 'nearest' | 'monthly' | 'all'
export const OPT_MODES: Array<{ id: OptExpiryMode; label: string }> = [
  { id: 'nearest', label: 'Nearest expiry' },
  { id: 'monthly', label: 'Nearest monthly' },
  { id: 'all', label: 'All expiries' },
]
export const isOptMode = (v: unknown): v is OptExpiryMode => v === 'nearest' || v === 'monthly' || v === 'all'

/** Band of strikes considered, as a multiple of spot (the Pro Desk uses the same). */
export const OPT_BAND = [0.5, 1.6] as const
const inBand = (k: number, spot: number) => k >= spot * OPT_BAND[0] && k <= spot * OPT_BAND[1]

/**
 * Which expiry (or expiries) a mode means. 'monthly' is the nearest
 * last-Friday expiry, falling back to the nearest expiry when none is listed.
 * 'all' returns null: every expiry together.
 */
export function pickExpiry(expiries: ExpiryInfo[], mode: OptExpiryMode): ExpiryInfo | null {
  if (!expiries.length || mode === 'all') return null
  if (mode === 'monthly') return expiries.find((e) => isMonthlyExpiry(e.expiryMs)) ?? expiries[0]
  return expiries[0]
}

export type OptLevelKind = 'maxpain' | 'call' | 'put' | 'flip'
export type OptLevel = {
  price: number
  /** Every role this strike plays (max pain and a top call strike can coincide). */
  kinds: OptLevelKind[]
  /** Short text for the on-chart tag, e.g. "Max pain · Call OI #1". */
  label: string
  /** Rank 1..3 for call / put strikes, 0 otherwise. */
  rank: number
}
export type OptLevels = {
  /** Expiry code shown ("27DEC26"), or "all" for every expiry. */
  expiry: string
  levels: OptLevel[]
  maxPain: number | null
  flip: number | null
}

const KIND_LABEL: Record<OptLevelKind, string> = { maxpain: 'Max pain', call: 'Call OI', put: 'Put OI', flip: 'GEX flip' }

/** The `n` strikes with most OI on one side (calls = resistance, puts = support), biggest first. */
export function topOiStrikes(strikes: StrikeOi[], side: 'C' | 'P', n: number): StrikeOi[] {
  const key = side === 'C' ? 'callOi' : 'putOi'
  return strikes
    .filter((s) => s[key] > 0)
    .sort((a, b) => b[key] - a[key])
    .slice(0, n)
}

/**
 * Chart levels from a Deribit option book: max pain, the top 3 call-OI and
 * put-OI strikes within the band, and the GEX flip. Rows past expiry are
 * dropped; strikes playing several roles merge into one level.
 */
export function optionsLevels(rows: OptionRow[], spot: number, nowMs: number, mode: OptExpiryMode): OptLevels | null {
  const live = rows.filter((r) => r.expiryMs > nowMs)
  const expiries = listExpiries(live, nowMs)
  if (!expiries.length || !(spot > 0)) return null
  const exp = pickExpiry(expiries, mode)
  const sel = exp ? live.filter((r) => r.expiryCode === exp.code) : live
  const strikes = oiByStrike(sel).filter((s) => inBand(s.strike, spot))
  const mp = maxPain(strikes)
  const flip = gexFlip(gexByStrike(sel, spot, nowMs).filter((g) => inBand(g.strike, spot)), spot)

  const byPrice = new Map<number, OptLevel>()
  const add = (price: number, kind: OptLevelKind, rank = 0) => {
    const l = byPrice.get(price) ?? { price, kinds: [], label: '', rank: 0 }
    l.kinds.push(kind)
    if (rank && !l.rank) l.rank = rank
    byPrice.set(price, l)
  }
  if (mp) add(mp.strike, 'maxpain')
  topOiStrikes(strikes, 'C', 3).forEach((s, i) => add(s.strike, 'call', i + 1))
  topOiStrikes(strikes, 'P', 3).forEach((s, i) => add(s.strike, 'put', i + 1))
  if (flip != null) add(flip, 'flip')
  const levels = [...byPrice.values()]
    .map((l) => ({
      ...l,
      label: l.kinds.map((k) => KIND_LABEL[k] + (k === 'call' || k === 'put' ? ' #' + l.rank : '')).join(' · '),
    }))
    .sort((a, b) => a.price - b.price)
  return { expiry: exp ? exp.code : 'all', levels, maxPain: mp?.strike ?? null, flip }
}

/** The role that sets a merged level's colour: max pain > flip > call > put. */
export function optLevelColorKind(l: OptLevel): OptLevelKind {
  if (l.kinds.includes('maxpain')) return 'maxpain'
  if (l.kinds.includes('flip')) return 'flip'
  return l.kinds.includes('call') ? 'call' : 'put'
}

/**
 * Keep labels from piling up: y positions (px) sorted top-down, dropping any
 * closer than `minGap` to the one kept before it. Returns the indexes kept.
 */
export function thinLabels(ys: number[], minGap: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y)
  const keep: number[] = []
  let last = -Infinity
  for (const o of order) {
    if (o.y - last < minGap) continue
    keep.push(o.i)
    last = o.y
  }
  return keep.sort((a, b) => a - b)
}
