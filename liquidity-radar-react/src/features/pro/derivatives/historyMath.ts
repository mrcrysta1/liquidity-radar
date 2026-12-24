// Pure math for the Derivatives history cards: funding-settlement parsing and
// heat colouring, per-venue open-interest alignment and stacking, long/short
// line scaling. No fetching here, so every rule is unit-tested.
import { to8hPct, toAprPct } from './derivMath'

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

// --- funding settlements ----------------------------------------------------

export type Settlement = { t: number; rate: number }

/** Binance /fapi/v1/fundingRate: [{fundingTime, fundingRate}], oldest first. */
export function parseBinanceFunding(raw: unknown): Settlement[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((r: Record<string, unknown>) => ({ t: num(r.fundingTime), rate: num(r.fundingRate) }))
    .filter((s) => Number.isFinite(s.t) && Number.isFinite(s.rate))
    .sort((a, b) => a.t - b.t)
}

/** Bybit /v5/market/funding/history: result.list [{fundingRateTimestamp, fundingRate}], newest first. */
export function parseBybitFunding(raw: unknown): Settlement[] {
  const list = (raw as { result?: { list?: unknown } } | null)?.result?.list
  if (!Array.isArray(list)) return []
  return list
    .map((r: Record<string, unknown>) => ({ t: num(r.fundingRateTimestamp), rate: num(r.fundingRate) }))
    .filter((s) => Number.isFinite(s.t) && Number.isFinite(s.rate))
    .sort((a, b) => a.t - b.t)
}

const HOUR = 3_600_000

/**
 * Hours between settlements, read from the median gap (Binance's fundingTime
 * carries a few ms of jitter, so gaps are rounded to whole hours). Null with
 * fewer than two settlements.
 */
export function inferIntervalH(times: number[]): number | null {
  if (times.length < 2) return null
  const gaps = times.slice(1).map((t, i) => Math.round((t - times[i]) / HOUR)).filter((g) => g > 0)
  if (!gaps.length) return null
  gaps.sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)]
}

export type FundingHeatRow = {
  coin: string
  sym: string
  intervalH: number
  /** Oldest first, at most the last `cols` settlements. */
  cells: Settlement[]
  /** Mean rate over `cells`, simple-annualised, % APR. */
  avgApr: number
  /** Mean rate as % per 8h. */
  avg8h: number
}

/** Rows for one symbol; `intervalH` comes from the exchange when known, else from the gaps. */
export function heatRow(coin: string, sym: string, cells: Settlement[], knownIntervalH: number | null, cols = 30): FundingHeatRow | null {
  if (!cells.length) return null
  const last = cells.slice(-cols)
  const intervalH = knownIntervalH ?? inferIntervalH(last.map((c) => c.t)) ?? 8
  const mean = last.reduce((s, c) => s + c.rate, 0) / last.length
  return { coin, sym, intervalH, cells: last, avgApr: toAprPct(mean, intervalH), avg8h: to8hPct(mean, intervalH) }
}

/** Colour saturates at this many % per 8h (twice the "extreme" flag). */
export const HEAT_CAP_8H_PCT = 0.1

/**
 * Diverging cell tint: positive funding (longs pay) is green, negative red,
 * near-zero stays neutral. `strength` is 0..1 of the cap; the view maps it to
 * a color-mix percentage so it reads on both light and dark cards.
 */
export function heatTint(rate: number, intervalH: number): { sign: 1 | -1 | 0; strength: number } {
  const p = to8hPct(rate, intervalH)
  if (!Number.isFinite(p) || p === 0) return { sign: 0, strength: 0 }
  return { sign: p > 0 ? 1 : -1, strength: Math.min(1, Math.abs(p) / HEAT_CAP_8H_PCT) }
}

// --- open interest history --------------------------------------------------

export type OiPoint = { t: number; oiUsd: number; price: number }

/**
 * Bybit /v5/market/open-interest (newest first) joined with Bybit klines on
 * the bar start time. `singleOpenInterest` is one side, in coins, matching
 * what Binance reports; `openInterest` counts both sides, so it is halved
 * when the single field is missing. USD = coins × the bar's close. A
 * 1000-unit contract is handled by `mult` (contracts × per-contract price).
 */
export function parseBybitOi(oiRaw: unknown, klineRaw: unknown, mult = 1): OiPoint[] {
  const list = (oiRaw as { result?: { list?: unknown } } | null)?.result?.list
  const kl = (klineRaw as { result?: { list?: unknown } } | null)?.result?.list
  if (!Array.isArray(list) || !Array.isArray(kl)) return []
  const close = new Map<number, number>()
  for (const k of kl as unknown[][]) {
    const t = num(k?.[0])
    const c = num(k?.[4])
    if (Number.isFinite(t) && Number.isFinite(c)) close.set(t, c)
  }
  const out: OiPoint[] = []
  for (const r of list as Record<string, unknown>[]) {
    const t = num(r.timestamp)
    const single = num(r.singleOpenInterest)
    const coins = Number.isFinite(single) ? single : num(r.openInterest) / 2
    const px = close.get(t)
    if (!Number.isFinite(t) || !Number.isFinite(coins) || px == null) continue
    out.push({ t, oiUsd: coins * px, price: px / mult })
  }
  return out.sort((a, b) => a.t - b.t)
}

export type OiMergedRow = { t: number; binance: number; bybit: number; price: number }

export type OiMerged = {
  rows: OiMergedRow[]
  /** % change first → last over the window, per venue and total; null when a venue has no data. */
  chg: { binance: number | null; bybit: number | null; total: number | null; price: number | null }
}

const pct = (a: number, b: number): number | null => (Number.isFinite(a) && Number.isFinite(b) && a !== 0 ? ((b - a) / a) * 100 : null)

/**
 * Aligns two venues on `stepMs` buckets. Gaps are forward-filled so a missed
 * snapshot does not dent the stack; rows before a venue's first value are
 * dropped when that venue has any data at all. Price is Binance's implied
 * mark, falling back to Bybit's close.
 */
export function mergeOi(binance: OiPoint[], bybit: OiPoint[], stepMs: number): OiMerged {
  const bucket = (t: number) => Math.round(t / stepMs) * stepMs
  const b = new Map(binance.map((p) => [bucket(p.t), p]))
  const y = new Map(bybit.map((p) => [bucket(p.t), p]))
  const ts = [...new Set([...b.keys(), ...y.keys()])].sort((p, q) => p - q)
  const rows: OiMergedRow[] = []
  let lastB = Number.NaN
  let lastY = Number.NaN
  let lastPx = Number.NaN
  for (const t of ts) {
    const pb = b.get(t)
    const py = y.get(t)
    if (pb) lastB = pb.oiUsd
    if (py) lastY = py.oiUsd
    const px = pb?.price ?? py?.price
    if (px != null && Number.isFinite(px)) lastPx = px
    // Wait until every venue that reports at all has reported once.
    if (binance.length && !Number.isFinite(lastB)) continue
    if (bybit.length && !Number.isFinite(lastY)) continue
    if (!Number.isFinite(lastPx)) continue
    rows.push({ t, binance: Number.isFinite(lastB) ? lastB : 0, bybit: Number.isFinite(lastY) ? lastY : 0, price: lastPx })
  }
  const f = rows[0]
  const l = rows[rows.length - 1]
  const chg = {
    binance: f && binance.length ? pct(f.binance, l.binance) : null,
    bybit: f && bybit.length ? pct(f.bybit, l.bybit) : null,
    total: f ? pct(f.binance + f.bybit, l.binance + l.bybit) : null,
    price: f ? pct(f.price, l.price) : null,
  }
  return { rows, chg }
}

/**
 * Several {t, v} series on one time axis: the union of timestamps, each
 * series forward-filled across its gaps, rows before a non-empty series'
 * first point dropped. Empty series stay empty (an all-NaN column).
 */
export function alignSeries(series: { t: number; v: number }[][], stepMs: number): { t: number[]; vals: number[][] } {
  const bucket = (t: number) => Math.round(t / stepMs) * stepMs
  const maps = series.map((s) => new Map(s.map((p) => [bucket(p.t), p.v])))
  const ts = [...new Set(maps.flatMap((m) => [...m.keys()]))].sort((a, b) => a - b)
  const last = series.map(() => Number.NaN)
  const outT: number[] = []
  const vals: number[][] = series.map(() => [])
  for (const t of ts) {
    maps.forEach((m, i) => {
      const v = m.get(t)
      if (v != null && Number.isFinite(v)) last[i] = v
    })
    if (series.some((s, i) => s.length && !Number.isFinite(last[i]))) continue
    outT.push(t)
    last.forEach((v, i) => vals[i].push(v))
  }
  return { t: outT, vals }
}

// --- SVG helpers ------------------------------------------------------------

export type Scale = { lo: number; hi: number }

/** [min, max] of the finite values, padded by `pad` of the span (or ±1 when flat). */
export function domain(values: number[], pad = 0.05): Scale {
  let lo = Infinity
  let hi = -Infinity
  for (const v of values) {
    if (!Number.isFinite(v)) continue
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (lo === Infinity) return { lo: 0, hi: 1 }
  const span = hi - lo || Math.abs(hi) || 1
  return { lo: lo - span * pad, hi: hi + span * pad }
}

/** y pixel for `v` in a pane spanning `top`..`top+h`. */
export const yOf = (v: number, s: Scale, top: number, h: number): number => top + h * (1 - (v - s.lo) / (s.hi - s.lo || 1))

/** Polyline path of `values` across `w`, in a pane at `top` of height `h`. */
export function linePath(values: number[], s: Scale, w: number, top: number, h: number): string {
  if (values.length < 2) return ''
  const step = w / (values.length - 1)
  return values
    .map((v, i) => (i ? 'L' : 'M') + (i * step).toFixed(1) + ' ' + yOf(v, s, top, h).toFixed(1))
    .join(' ')
}

/** Closed band between `lower` and `upper` (same length) — one stacked layer. */
export function bandPath(lower: number[], upper: number[], s: Scale, w: number, top: number, h: number): string {
  if (upper.length < 2 || lower.length !== upper.length) return ''
  const step = w / (upper.length - 1)
  const up = upper.map((v, i) => (i * step).toFixed(1) + ' ' + yOf(v, s, top, h).toFixed(1))
  const down = lower.map((v, i) => (i * step).toFixed(1) + ' ' + yOf(v, s, top, h).toFixed(1)).reverse()
  return 'M' + up.join(' L') + ' L' + down.join(' L') + ' Z'
}

/**
 * Stacked open-interest layers: Binance at the bottom, Bybit on top. The y
 * axis starts at zero: a zoomed baseline would stretch the top layer and
 * misstate each venue's share, which is the point of stacking.
 */
export function oiStack(rows: OiMergedRow[], w: number, top: number, h: number): {
  binance: string
  bybit: string
  total: string
  scale: Scale
} {
  const bin = rows.map((r) => r.binance)
  const tot = rows.map((r) => r.binance + r.bybit)
  const hasBybit = rows.some((r) => r.bybit > 0)
  const scale: Scale = { lo: 0, hi: (domain(tot, 0).hi || 1) * 1.06 }
  const base = bin.map(() => 0)
  return {
    binance: bandPath(base, bin, scale, w, top, h),
    bybit: hasBybit ? bandPath(bin, tot, scale, w, top, h) : '',
    total: linePath(tot, scale, w, top, h),
    scale,
  }
}

/** Index of the sample under x (0..w), for hover read-outs. */
export function indexAt(x: number, w: number, n: number): number {
  if (n < 2 || w <= 0) return 0
  return Math.max(0, Math.min(n - 1, Math.round((x / w) * (n - 1))))
}

/** Date + time in the viewer's locale, short: "Dec 24, 08:00". */
export function fmtWhen(t: number): string {
  return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
