// Pure options math for the Pro Desk Options section: Deribit instrument
// parsing, max pain, put/call ratios, IV interpolation, an approximate
// 25-delta skew and Black-Scholes gamma exposure. No fetching here, so every
// number the panel shows can be unit tested.

export type OptionType = 'C' | 'P'

export type ParsedInstrument = {
  currency: string
  expiryCode: string // e.g. "27DEC26", as Deribit writes it
  expiryMs: number // Deribit options settle at 08:00 UTC on the expiry day
  strike: number
  type: OptionType
}

// One option row from get_book_summary_by_currency, reduced to what we use.
export type OptionRow = ParsedInstrument & {
  oi: number // open interest, contracts (1 contract = 1 coin on Deribit)
  volume: number // 24h volume, contracts
  markIv: number | null // annualised %, e.g. 55.2
  underlying: number | null // forward/underlying price for that expiry, USD
}

const MONTHS: Record<string, number> = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
}

// "BTC-27DEC26-100000-C" -> parts. Small-cap linear options write decimals
// as "d" ("XRP_USDC-27DEC26-0d625-C"), so that is accepted too.
export function parseInstrument(name: string): ParsedInstrument | null {
  const m = /^([A-Z0-9_]+)-(\d{1,2})([A-Z]{3})(\d{2})-([0-9]+(?:d[0-9]+)?)-([CP])$/.exec(name)
  if (!m) return null
  const month = MONTHS[m[3]]
  if (month == null) return null
  const day = Number(m[2])
  const year = 2000 + Number(m[4])
  const strike = Number(m[5].replace('d', '.'))
  if (!(strike > 0) || day < 1 || day > 31) return null
  return {
    currency: m[1],
    expiryCode: m[2] + m[3] + m[4],
    expiryMs: Date.UTC(year, month, day, 8),
    strike,
    type: m[6] as OptionType,
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// Turns the raw result array into rows; anything malformed is dropped rather
// than guessed at.
export function parseBookSummary(raw: unknown): OptionRow[] {
  if (!Array.isArray(raw)) return []
  const out: OptionRow[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    if (typeof o.instrument_name !== 'string') continue
    const p = parseInstrument(o.instrument_name)
    if (!p) continue
    const iv = num(o.mark_iv)
    out.push({
      ...p,
      oi: num(o.open_interest) ?? 0,
      volume: num(o.volume) ?? 0,
      markIv: iv != null && iv > 0 ? iv : null,
      underlying: num(o.underlying_price),
    })
  }
  return out
}

export type ExpiryInfo = { code: string; expiryMs: number }

// Distinct expiries still in the future, nearest first.
export function listExpiries(rows: OptionRow[], nowMs: number): ExpiryInfo[] {
  const seen = new Map<string, number>()
  for (const r of rows) if (r.expiryMs > nowMs) seen.set(r.expiryCode, r.expiryMs)
  return [...seen].map(([code, expiryMs]) => ({ code, expiryMs })).sort((a, b) => a.expiryMs - b.expiryMs)
}

export type StrikeOi = { strike: number; callOi: number; putOi: number }

export function oiByStrike(rows: OptionRow[]): StrikeOi[] {
  const m = new Map<number, StrikeOi>()
  for (const r of rows) {
    const s = m.get(r.strike) ?? { strike: r.strike, callOi: 0, putOi: 0 }
    if (r.type === 'C') s.callOi += r.oi
    else s.putOi += r.oi
    m.set(r.strike, s)
  }
  return [...m.values()].sort((a, b) => a.strike - b.strike)
}

// Total intrinsic value option holders would collect if the expiry settled
// at `price`, in USD (contracts x USD per coin).
export function holderPayout(strikes: StrikeOi[], price: number): number {
  let total = 0
  for (const s of strikes) {
    if (price > s.strike) total += s.callOi * (price - s.strike)
    else if (price < s.strike) total += s.putOi * (s.strike - price)
  }
  return total
}

// Max pain: the listed strike at which holders' total payout is smallest.
// Payout is piecewise linear between strikes, so its minimum is on a strike.
export function maxPain(strikes: StrikeOi[]): { strike: number; payout: number } | null {
  let best: { strike: number; payout: number } | null = null
  for (const s of strikes) {
    if (s.callOi + s.putOi <= 0 && strikes.length > 1) continue
    const payout = holderPayout(strikes, s.strike)
    if (!best || payout < best.payout) best = { strike: s.strike, payout }
  }
  return best
}

export type PcRatio = { callOi: number; putOi: number; callVol: number; putVol: number; oiRatio: number | null; volRatio: number | null }

// Put/call ratios. null when there are no calls to divide by.
export function putCallRatios(rows: OptionRow[]): PcRatio {
  let callOi = 0
  let putOi = 0
  let callVol = 0
  let putVol = 0
  for (const r of rows) {
    if (r.type === 'C') {
      callOi += r.oi
      callVol += r.volume
    } else {
      putOi += r.oi
      putVol += r.volume
    }
  }
  return {
    callOi,
    putOi,
    callVol,
    putVol,
    oiRatio: callOi > 0 ? putOi / callOi : null,
    volRatio: callVol > 0 ? putVol / callVol : null,
  }
}

export type Pt = { x: number; y: number }

// Linear interpolation on points sorted by x. Outside the range it returns
// null instead of extrapolating a smile we do not have.
export function interp(points: Pt[], x: number): number | null {
  if (!points.length) return null
  if (x < points[0].x || x > points[points.length - 1].x) return null
  for (let i = 0; i < points.length; i++) {
    const b = points[i]
    if (b.x === x) return b.y
    if (b.x > x) {
      const a = points[i - 1]
      return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x)
    }
  }
  return null
}

// IV smile points (strike, mark IV %) for one side, sorted by strike.
export function smile(rows: OptionRow[], type: OptionType): Pt[] {
  return rows
    .filter((r) => r.type === type && r.markIv != null)
    .map((r) => ({ x: r.strike, y: r.markIv as number }))
    .sort((a, b) => a.x - b.x)
}

// Forward for an expiry: Deribit quotes the same underlying_price on every
// row of an expiry; take the median to shrug off a stray value.
export function forwardOf(rows: OptionRow[]): number | null {
  const v = rows.map((r) => r.underlying).filter((x): x is number => x != null && x > 0).sort((a, b) => a - b)
  if (!v.length) return null
  return v[Math.floor(v.length / 2)]
}

// ATM IV: call and put smiles interpolated at the forward, averaged (either
// side alone if the other cannot be interpolated there).
export function atmIv(rows: OptionRow[], forward: number): number | null {
  const c = interp(smile(rows, 'C'), forward)
  const p = interp(smile(rows, 'P'), forward)
  if (c != null && p != null) return (c + p) / 2
  return c ?? p
}

// Standard normal pdf / inverse cdf at 0.75 (used for the 25-delta strikes).
const SQRT2PI = Math.sqrt(2 * Math.PI)
export const normPdf = (x: number): number => Math.exp(-0.5 * x * x) / SQRT2PI
const Z75 = 0.6744897501960817

export const YEAR_MS = 365 * 24 * 3600 * 1000

// Approximate 25-delta risk reversal. Strikes come from the Black-Scholes
// delta formula using ATM IV for both wings (r = 0), so they are only
// "25-delta-ish": the real wings have their own IVs. skew = put IV - call IV
// in vol points; positive means puts are richer (downside fear).
export function skew25(
  rows: OptionRow[],
  forward: number,
  tYears: number,
): { putStrike: number; callStrike: number; putIv: number; callIv: number; skew: number } | null {
  const atm = atmIv(rows, forward)
  if (atm == null || !(tYears > 0)) return null
  const sd = (atm / 100) * Math.sqrt(tYears)
  const drift = 0.5 * sd * sd
  const callStrike = forward * Math.exp(drift + Z75 * sd)
  const putStrike = forward * Math.exp(drift - Z75 * sd)
  const callIv = interp(smile(rows, 'C'), callStrike)
  const putIv = interp(smile(rows, 'P'), putStrike)
  if (callIv == null || putIv == null) return null
  return { putStrike, callStrike, putIv, callIv, skew: putIv - callIv }
}

// Black-Scholes gamma (r = 0): per 1 USD move in the underlying, per coin.
export function bsGamma(spot: number, strike: number, ivPct: number, tYears: number): number {
  const sigma = ivPct / 100
  if (!(spot > 0) || !(strike > 0) || !(sigma > 0) || !(tYears > 0)) return 0
  const sd = sigma * Math.sqrt(tYears)
  const d1 = (Math.log(spot / strike) + 0.5 * sd * sd) / sd
  return normPdf(d1) / (spot * sd)
}

export type GexStrike = { strike: number; call: number; put: number; net: number }

// Dealer gamma exposure by strike in USD per 1% move in spot
// (gamma x OI x S^2 x 0.01). An ESTIMATE using the common convention that
// dealers are long the calls and short the puts customers trade, so calls
// count positive and puts negative (positive net = dealers dampen moves).
// Real dealer positioning is not public.
export function gexByStrike(rows: OptionRow[], spot: number, nowMs: number): GexStrike[] {
  const m = new Map<number, GexStrike>()
  for (const r of rows) {
    if (r.markIv == null || r.oi <= 0) continue
    const t = (r.expiryMs - nowMs) / YEAR_MS
    const g = bsGamma(spot, r.strike, r.markIv, t)
    const usd = g * r.oi * spot * spot * 0.01
    const s = m.get(r.strike) ?? { strike: r.strike, call: 0, put: 0, net: 0 }
    if (r.type === 'C') s.call += usd
    else s.put -= usd
    s.net = s.call + s.put
    m.set(r.strike, s)
  }
  return [...m.values()].sort((a, b) => a.strike - b.strike)
}

// GEX flip: the strike where cumulative net GEX (summed from the lowest
// strike up) changes sign. Above it dealers are net long gamma (moves get
// dampened), below it net short (moves get chased) — under the same
// positioning convention as gexByStrike. With several crossings the one
// nearest `spot` is returned; null when the cumulative never changes sign.
export function gexFlip(gex: GexStrike[], spot?: number): number | null {
  const sorted = [...gex].sort((a, b) => a.strike - b.strike)
  const flips: number[] = []
  let cum = 0
  let prevSign = 0
  for (const g of sorted) {
    cum += g.net
    const sign = cum > 0 ? 1 : cum < 0 ? -1 : 0
    if (sign !== 0 && prevSign !== 0 && sign !== prevSign) flips.push(g.strike)
    if (sign !== 0) prevSign = sign
  }
  if (!flips.length) return null
  if (spot == null || !Number.isFinite(spot)) return flips[0]
  return flips.reduce((best, k) => (Math.abs(k - spot) < Math.abs(best - spot) ? k : best))
}

// Deribit's monthly (and quarterly) options expire on the last Friday of the
// month at 08:00 UTC; weeklies on the other Fridays, dailies any day.
export function isMonthlyExpiry(expiryMs: number): boolean {
  const d = new Date(expiryMs)
  if (d.getUTCDay() !== 5) return false
  const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  return d.getUTCDate() + 7 > daysInMonth
}

// Deribit volatility series: DVOL rows are [ts, open, high, low, close];
// historical volatility rows are [ts, value]. Both become {t, v} sorted by
// time with duplicates (Deribit repeats the first HV row) removed.
export function parseSeries(raw: unknown, valueIndex: number): { t: number; v: number }[] {
  if (!Array.isArray(raw)) return []
  const out = new Map<number, number>()
  for (const r of raw) {
    if (!Array.isArray(r)) continue
    const t = num(r[0])
    const v = num(r[valueIndex])
    if (t != null && v != null) out.set(t, v)
  }
  return [...out].map(([t, v]) => ({ t, v })).sort((a, b) => a.t - b.t)
}
