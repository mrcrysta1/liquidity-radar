// Pro Desk / Macro: the pure math behind the macro cards. No fetching and no
// DOM here, so every number the panel shows can be checked by a unit test.

/** BTC hard cap, the denominator for "% of supply" (CoinGecko uses the same). */
export const BTC_MAX_SUPPLY = 21_000_000

export type Tone = 'up' | 'down' | 'flat' | 'warn'

/** Mean of the last `n` values, or null while there is not enough history. */
export function sma(values: readonly number[], n: number): number | null {
  if (n <= 0 || values.length < n) return null
  let s = 0
  for (let i = values.length - n; i < values.length; i++) s += values[i]
  return s / n
}

/** Percent change from `prev` to `now`; null when prev is missing or not positive. */
export function pctChange(now: number, prev: number | null | undefined): number | null {
  if (prev == null || !(prev > 0) || !Number.isFinite(now)) return null
  return ((now - prev) / prev) * 100
}

/**
 * Coinbase premium in percent: how far Coinbase BTC-USD trades above (+) or
 * below (-) Binance BTCUSDT. USD vs USDT, so a USDT de-peg shifts it too.
 */
export function coinbasePremium(coinbase: number, binance: number): number | null {
  return pctChange(coinbase, binance)
}

/** Plain-language read of the premium. Thresholds are rules of thumb, not signals. */
export function premiumRead(pct: number): { label: string; tone: Tone } {
  if (pct >= 0.1) return { label: 'Strong US spot demand', tone: 'up' }
  if (pct >= 0.03) return { label: 'Mild US premium', tone: 'up' }
  if (pct > -0.03) return { label: 'Neutral — venues in line', tone: 'flat' }
  if (pct > -0.1) return { label: 'Mild US discount', tone: 'down' }
  return { label: 'Strong US selling', tone: 'down' }
}

/** Appends to a rolling window, keeping only the newest `max` items. */
export function pushRolling<T>(arr: readonly T[], item: T, max: number): T[] {
  const next = arr.concat([item])
  return next.length > max ? next.slice(next.length - max) : next
}

export type PiCycle = { ma111: number; ma350x2: number; distPct: number }

/**
 * Pi Cycle Top: the 111-day SMA crossing above 2x the 350-day SMA has marked
 * past cycle tops. distPct < 0 means the fast line is still below (no cross).
 */
export function piCycle(closes: readonly number[]): PiCycle | null {
  const ma111 = sma(closes, 111)
  const ma350 = sma(closes, 350)
  if (ma111 == null || ma350 == null || ma350 <= 0) return null
  const ma350x2 = ma350 * 2
  return { ma111, ma350x2, distPct: (ma111 / ma350x2 - 1) * 100 }
}

export function piZone(distPct: number): { label: string; tone: Tone } {
  if (distPct >= 0)
    return { label: '111DMA above 2×350DMA — historical top marker triggered', tone: 'down' }
  if (distPct > -10) return { label: 'Within 10% of a cross — late-cycle territory', tone: 'warn' }
  return { label: 'Far from a cross', tone: 'flat' }
}

export type Multiple = { ma: number; multiple: number }

/** price / SMA(n) over daily closes, using the latest close as the price. */
export function priceMultiple(closes: readonly number[], n: number): Multiple | null {
  const ma = sma(closes, n)
  if (ma == null || ma <= 0) return null
  return { ma, multiple: closes[closes.length - 1] / ma }
}

/** Mayer Multiple = price / 200-day SMA. */
export const mayerMultiple = (closes: readonly number[]): Multiple | null =>
  priceMultiple(closes, 200)

/** 200-week MA approximated as the 1400-day SMA of daily closes. */
export const WEEK200_DAYS = 1400
export const week200Multiple = (closes: readonly number[]): Multiple | null =>
  priceMultiple(closes, WEEK200_DAYS)

export function mayerZone(m: number): { label: string; tone: Tone } {
  if (m < 0.8) return { label: 'Deep value — historically rare', tone: 'up' }
  if (m < 1) return { label: 'Below the 200-day trend', tone: 'up' }
  if (m < 1.5) return { label: 'Normal range', tone: 'flat' }
  if (m < 2.4) return { label: 'Heated', tone: 'warn' }
  return { label: 'Historically overheated (2.4+)', tone: 'down' }
}

export function week200Zone(m: number): { label: string; tone: Tone } {
  if (m < 1) return { label: 'Below the 200-week MA — past cycle-bottom zone', tone: 'up' }
  if (m < 1.5) return { label: 'Near the long-term floor', tone: 'up' }
  if (m < 2.5) return { label: 'Mid-cycle', tone: 'flat' }
  if (m < 4) return { label: 'Late-cycle', tone: 'warn' }
  return { label: 'Historically extreme', tone: 'down' }
}

export type Point = { t: number; v: number }

/**
 * Change over `days` for a time series sorted by time (t in ms): compares the
 * last point with the newest point at least `days` older. Null if too short.
 */
export function changeOverDays(
  pts: readonly Point[],
  days: number,
): { now: number; prev: number; delta: number; pct: number } | null {
  if (pts.length < 2) return null
  const last = pts[pts.length - 1]
  const cutoff = last.t - days * 86_400_000
  for (let i = pts.length - 2; i >= 0; i--) {
    if (pts[i].t <= cutoff) {
      const pct = pctChange(last.v, pts[i].v)
      return pct == null ? null : { now: last.v, prev: pts[i].v, delta: last.v - pts[i].v, pct }
    }
  }
  return null
}

/** Share of the 21M BTC cap, in percent. */
export const supplyPct = (btc: number): number => (btc / BTC_MAX_SUPPLY) * 100

/**
 * Joins two pages of Binance klines (each [openTime, o, h, l, close, ...]),
 * drops duplicate open times and returns closes oldest-first.
 */
export function mergeKlineCloses(...pages: ReadonlyArray<readonly unknown[]>): number[] {
  const byTime = new Map<number, number>()
  for (const page of pages) {
    for (const k of page) {
      if (!Array.isArray(k)) continue
      const t = Number(k[0])
      const c = Number(k[4])
      if (Number.isFinite(t) && Number.isFinite(c) && c > 0) byTime.set(t, c)
    }
  }
  return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])
}

/** min/max of a series, padded so a flat line still has a visible range. */
export function seriesRange(vals: readonly number[]): { lo: number; hi: number } | null {
  if (!vals.length) return null
  let lo = Infinity
  let hi = -Infinity
  for (const v of vals) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (hi === lo) {
    const pad = Math.abs(hi) * 0.001 || 1
    return { lo: lo - pad, hi: hi + pad }
  }
  return { lo, hi }
}

/** SVG polyline points for a series in a w×h box (y grows downward). */
export function linePoints(vals: readonly number[], w: number, h: number): string {
  const r = seriesRange(vals)
  if (!r || vals.length < 2) return ''
  const step = w / (vals.length - 1)
  return vals
    .map((v, i) => (i * step).toFixed(1) + ',' + (h - ((v - r.lo) / (r.hi - r.lo)) * h).toFixed(1))
    .join(' ')
}
