// Pure math for the Pro Desk Derivatives section: funding normalisation,
// arbitrage spread, open-interest shares, the OI/price regime line and
// sparkline paths. No fetching here, so every rule is unit-tested.

export type Venue = 'BinPerp' | 'BybitPerp' | 'HlPerp'

export const VENUES: Venue[] = ['BinPerp', 'BybitPerp', 'HlPerp']

export const VENUE_LABEL: Record<Venue, string> = {
  BinPerp: 'Binance',
  BybitPerp: 'Bybit',
  HlPerp: 'Hyperliquid',
}

const HOURS_PER_YEAR = 24 * 365

/** One funding payment of `rate` (a fraction) every `intervalH` hours, as a % per 8h. */
export function to8hPct(rate: number, intervalH: number): number {
  return rate * (8 / intervalH) * 100
}

/** The same payment annualised, simple (not compounded), as a % APR. */
export function toAprPct(rate: number, intervalH: number): number {
  return rate * (HOURS_PER_YEAR / intervalH) * 100
}

export type VenueFunding = { rate8h: number; apr: number; intervalH: number }

export type FundingRow = {
  coin: string
  venues: Partial<Record<Venue, VenueFunding>>
}

export type Arb = { spreadApr: number; longVenue: Venue; shortVenue: Venue }

const isVenue = (v: unknown): v is Venue => v === 'BinPerp' || v === 'BybitPerp' || v === 'HlPerp'

/**
 * Hyperliquid's predictedFundings answer: [[coin, [[venue, {fundingRate,
 * fundingIntervalHours} | null], ...]], ...]. Venues without a rate or an
 * interval (delisted on that exchange) are dropped rather than shown as 0.
 */
export function parsePredictedFundings(raw: unknown): FundingRow[] {
  if (!Array.isArray(raw)) return []
  const out: FundingRow[] = []
  for (const item of raw) {
    if (!Array.isArray(item) || typeof item[0] !== 'string' || !Array.isArray(item[1])) continue
    const row: FundingRow = { coin: item[0], venues: {} }
    for (const pair of item[1] as unknown[]) {
      if (!Array.isArray(pair) || !isVenue(pair[0])) continue
      const d = pair[1] as { fundingRate?: unknown; fundingIntervalHours?: unknown } | null
      if (!d) continue
      const rate = Number(d.fundingRate)
      const h = Number(d.fundingIntervalHours)
      if (!Number.isFinite(rate) || !Number.isFinite(h) || h <= 0) continue
      row.venues[pair[0]] = { rate8h: to8hPct(rate, h), apr: toAprPct(rate, h), intervalH: h }
    }
    if (Object.keys(row.venues).length) out.push(row)
  }
  return out
}

/**
 * Cross-venue funding arbitrage: long where funding is lowest (you pay least or
 * get paid), short where it is highest (you collect). Null with < 2 venues.
 * The spread ignores fees, slippage and the fact predicted rates change.
 */
export function fundingArb(row: FundingRow): Arb | null {
  let lo: Venue | null = null
  let hi: Venue | null = null
  for (const v of VENUES) {
    const f = row.venues[v]
    if (!f) continue
    if (lo == null || f.apr < row.venues[lo]!.apr) lo = v
    if (hi == null || f.apr > row.venues[hi]!.apr) hi = v
  }
  if (lo == null || hi == null || lo === hi) return null
  return { spreadApr: row.venues[hi]!.apr - row.venues[lo]!.apr, longVenue: lo, shortVenue: hi }
}

/** Funding beyond this many % per 8h (≈55% APR) is flagged as extreme. */
export const EXTREME_8H_PCT = 0.05

export const isExtreme = (rate8h: number): boolean => Math.abs(rate8h) >= EXTREME_8H_PCT

/** Share of each venue's USD open interest in the total; missing venues are skipped. */
export function oiShares<K extends string>(values: Partial<Record<K, number>>): {
  total: number
  share: Partial<Record<K, number>>
} {
  let total = 0
  for (const k in values) {
    const v = values[k]
    if (v != null && Number.isFinite(v) && v > 0) total += v
  }
  const share: Partial<Record<K, number>> = {}
  if (total > 0) {
    for (const k in values) {
      const v = values[k]
      if (v != null && Number.isFinite(v) && v > 0) share[k] = v / total
    }
  }
  return { total, share }
}

/** % change from the first to the last value; null when it cannot be computed. */
export function pctChange(values: number[]): number | null {
  if (values.length < 2) return null
  const a = values[0]
  const b = values[values.length - 1]
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) return null
  return ((b - a) / a) * 100
}

export type Regime = {
  key: 'new-longs' | 'short-covering' | 'new-shorts' | 'long-unwind' | 'flat-oi' | 'unknown'
  text: string
  tone: 'up' | 'down' | 'flat'
}

// Moves smaller than these are treated as noise, so a 0.1% wiggle does not
// get a dramatic label.
const PRICE_FLAT_PCT = 0.3
const OI_FLAT_PCT = 0.5

/** The classic price × open-interest reading, in plain language. */
export function oiRegime(pricePct: number | null, oiPct: number | null): Regime {
  if (pricePct == null || oiPct == null) return { key: 'unknown', text: 'Not enough history to read.', tone: 'flat' }
  if (Math.abs(oiPct) < OI_FLAT_PCT) {
    return { key: 'flat-oi', text: 'Open interest is flat: the price move is not backed by new positions.', tone: 'flat' }
  }
  const up = pricePct >= PRICE_FLAT_PCT
  const down = pricePct <= -PRICE_FLAT_PCT
  if (oiPct > 0) {
    if (up) return { key: 'new-longs', text: 'Price up + OI up: new longs are opening — fresh money behind the rise.', tone: 'up' }
    if (down) return { key: 'new-shorts', text: 'Price down + OI up: new shorts are opening — sellers are pressing.', tone: 'down' }
    return { key: 'flat-oi', text: 'OI rising while price is flat: positions are building, a breakout may follow.', tone: 'flat' }
  }
  if (up) return { key: 'short-covering', text: 'Price up + OI down: shorts are covering — the rise may lack new buyers.', tone: 'up' }
  if (down) return { key: 'long-unwind', text: 'Price down + OI down: longs are closing or being liquidated.', tone: 'down' }
  return { key: 'flat-oi', text: 'OI falling while price is flat: traders are stepping back.', tone: 'flat' }
}

/** SVG path for a sparkline of `values` scaled into a w×h box (1px inset). */
export function sparkPath(values: number[], w: number, h: number): string {
  const pts = values.filter((v) => Number.isFinite(v))
  if (pts.length < 2) return ''
  let min = Infinity
  let max = -Infinity
  for (const v of pts) {
    if (v < min) min = v
    if (v > max) max = v
  }
  const span = max - min || 1
  const step = w / (pts.length - 1)
  return pts
    .map((v, i) => {
      const x = i * step
      const y = 1 + (h - 2) * (1 - (v - min) / span)
      return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
    })
    .join(' ')
}

/** Compact USD, e.g. $5.47B, $812.3M. */
export function fmtUsd(v: number): string {
  if (!Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B'
  if (a >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M'
  if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K'
  return '$' + v.toFixed(0)
}

/** Signed percentage with a fixed number of decimals, e.g. +0.0100%. */
export function fmtPct(v: number, dp = 2): string {
  if (!Number.isFinite(v)) return '—'
  return (v > 0 ? '+' : '') + v.toFixed(dp) + '%'
}
