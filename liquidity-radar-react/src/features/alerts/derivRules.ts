// Pure logic for "Derivatives" alert rules: funding, open-interest change,
// liquidation cascades and the long/short account ratio on Binance USDⓈ-M.
// No DOM, network, storage or clock — the runtime (./derivFeed) passes the
// data and `now` — so it runs bare under Node like ./rules.ts. Firing,
// cooldown and one-shot handling are ./rules stepRule, shared with every kind.

/** Conditions of the 'deriv' alert kind. */
export type DerivCond =
  | 'funding_above'
  | 'funding_below'
  | 'oi_rise'
  | 'oi_drop'
  | 'liq_total'
  | 'ls_above'
  | 'ls_below'
export const DERIV_CONDS: DerivCond[] = [
  'funding_above',
  'funding_below',
  'oi_rise',
  'oi_drop',
  'liq_total',
  'ls_above',
  'ls_below',
]
export const isDerivCond = (c: string | undefined): c is DerivCond => !!c && (DERIV_CONDS as string[]).includes(c)

export const DERIV_LABELS: Record<DerivCond, string> = {
  funding_above: 'funding ≥ % / 8h',
  funding_below: 'funding ≤ % / 8h',
  oi_rise: 'OI rises ≥ %',
  oi_drop: 'OI drops ≥ %',
  liq_total: 'liquidations ≥ $',
  ls_above: 'long/short ratio ≥',
  ls_below: 'long/short ratio ≤',
}

/** Derivatives rules default to a longer cooldown: these metrics move slowly and re-trigger noisily. */
export const DERIV_COOLDOWN_MIN = 30
/** How often the runtime polls Binance while a derivatives rule is on. */
export const DERIV_POLL_MS = 60_000
/** Windows an OI-change rule may use (minutes). */
export const OI_WINDOWS = [5, 15, 60]
/** Windows a liquidation rule may use (minutes). */
export const LIQ_WINDOWS = [1, 5, 15, 60]
/** A polled value older than this is not judged (a failing fetch must not keep firing on old data). */
export const DERIV_STALE_MS = 5 * 60_000
/** Liquidation rules may watch every symbol at once. */
export const ALL_SYMBOLS = 'ALL'

export type LiqSide = 'long' | 'short' | 'any'
export const LIQ_SIDES: LiqSide[] = ['any', 'long', 'short']

/** The rule fields this module reads (a subset of ./rules AlertRule). */
export interface DerivRuleLike {
  sym?: string
  condition: string
  value: number
  /** Window in minutes (OI change, liquidations). */
  value2?: number
  liqSide?: LiqSide
}

// ---------------------------------------------------------------- ring buffer

export interface Sample {
  t: number
  v: number
}

/**
 * Append a sample (in place) to a time-ordered buffer, dropping samples older
 * than `keepMs` before it and the oldest beyond `max`. A sample not newer than
 * the last one replaces nothing and is ignored (Binance can answer the same
 * snapshot twice).
 */
export function pushSample(buf: Sample[], s: Sample, keepMs = 65 * 60_000, max = 120): Sample[] {
  if (!Number.isFinite(s.t) || !Number.isFinite(s.v)) return buf
  const last = buf[buf.length - 1]
  if (last && s.t <= last.t) return buf
  buf.push(s)
  let cut = 0
  while (cut < buf.length - 1 && buf[cut].t < s.t - keepMs) cut++
  if (buf.length - cut > max) cut = buf.length - max
  if (cut) buf.splice(0, cut)
  return buf
}

/**
 * % change from the sample `windowMs` before the newest one to the newest.
 * The base is the newest sample at or before that point (plus `tolMs`, since
 * a 60 s poll never lands exactly on the minute). Null until the buffer
 * reaches back that far — a rule warming up is not judged.
 */
export function changePct(buf: Sample[], windowMs: number, tolMs = 30_000): number | null {
  if (buf.length < 2) return null
  const last = buf[buf.length - 1]
  const target = last.t - windowMs + tolMs
  let base: Sample | null = null
  for (let i = buf.length - 2; i >= 0; i--) {
    if (buf[i].t <= target) {
      base = buf[i]
      break
    }
  }
  if (!base || !(base.v > 0)) return null
  return ((last.v - base.v) / base.v) * 100
}

// ---------------------------------------------------------------- funding

/** Binance's lastFundingRate (a fraction per funding interval) as % per 8 h. */
export function fundingPer8hPct(rate: number, intervalHours = 8): number {
  const h = intervalHours > 0 ? intervalHours : 8
  return rate * 100 * (8 / h)
}

// ---------------------------------------------------------------- liquidations

export interface LiqPrint {
  sym: string
  side: 'long' | 'short'
  usd: number
  t: number
}

/** USD liquidated on `sym` (or every symbol) and side in the `windowMs` up to `now`. */
export function liqTotal(prints: LiqPrint[], sym: string, side: LiqSide, windowMs: number, now: number): number {
  const from = now - windowMs
  let sum = 0
  for (const p of prints) {
    if (p.t <= from || p.t > now) continue
    if (sym !== ALL_SYMBOLS && p.sym !== sym) continue
    if (side !== 'any' && p.side !== side) continue
    sum += p.usd
  }
  return sum
}

// ---------------------------------------------------------------- evaluation

/** What the runtime knows for one rule; any field may be missing (not fetched yet). */
export interface DerivData {
  /** Funding, % per 8 h, and when it was read. */
  funding?: { pct: number; t: number }
  /** Open interest (contracts) samples, oldest first. */
  oi?: Sample[]
  /** Global long/short account ratio and its timestamp. */
  ls?: { v: number; t: number }
  /** Recent liquidation prints (any symbol). */
  liqs?: LiqPrint[]
  /** Whether the liquidation stream is being listened to. */
  liqLive?: boolean
}

export interface DerivEval {
  hit: boolean
  /** The measured value, in the condition's unit. */
  value: number
  detail: string
}

const fresh = (t: number | undefined, now: number) => t != null && now - t <= DERIV_STALE_MS

export const fmtUsd = (v: number): string =>
  v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + v.toFixed(0)
const sign = (v: number, d: number) => (v > 0 ? '+' : '') + v.toFixed(d)

/**
 * Judge a derivatives rule on current data. Null when the data it needs is
 * missing, stale or still warming up — the caller then leaves the rule as is.
 */
export function evalDeriv(r: DerivRuleLike, d: DerivData, now: number): DerivEval | null {
  const sym = r.sym || ''
  switch (r.condition) {
    case 'funding_above':
    case 'funding_below': {
      if (!d.funding || !fresh(d.funding.t, now) || !Number.isFinite(d.funding.pct)) return null
      const v = d.funding.pct
      const hit = r.condition === 'funding_above' ? v >= r.value : v <= r.value
      return { hit, value: v, detail: sym + ' funding ' + sign(v, 4) + '% / 8h (Binance)' }
    }
    case 'oi_rise':
    case 'oi_drop': {
      const win = r.value2 || 15
      const buf = d.oi
      if (!buf || !buf.length || !fresh(buf[buf.length - 1].t, now)) return null
      const ch = changePct(buf, win * 60_000)
      if (ch == null) return null
      const x = Math.abs(r.value)
      const hit = r.condition === 'oi_rise' ? ch >= x : ch <= -x
      return { hit, value: ch, detail: sym + ' open interest ' + sign(ch, 2) + '% in ' + win + 'm (Binance, contracts)' }
    }
    case 'liq_total': {
      if (!d.liqLive || !d.liqs) return null
      const win = r.value2 || 5
      const side = r.liqSide || 'any'
      const v = liqTotal(d.liqs, sym, side, win * 60_000, now)
      const who = side === 'any' ? '' : side + 's '
      return {
        hit: v >= r.value,
        value: v,
        detail: (sym === ALL_SYMBOLS ? 'All symbols' : sym) + ': ' + fmtUsd(v) + ' ' + who + 'liquidated in ' + win + 'm (Binance)',
      }
    }
    case 'ls_above':
    case 'ls_below': {
      if (!d.ls || !fresh(d.ls.t, now) || !Number.isFinite(d.ls.v)) return null
      const v = d.ls.v
      const hit = r.condition === 'ls_above' ? v >= r.value : v <= r.value
      return { hit, value: v, detail: sym + ' long/short accounts ' + v.toFixed(2) + ' (Binance, 5m)' }
    }
    default:
      return null
  }
}

/** "BTCUSDT funding ≥ 0.05% / 8h", "All liquidations (longs) ≥ $5.00M in 15m", … */
export function derivText(r: DerivRuleLike): string {
  const sym = r.sym === ALL_SYMBOLS ? 'All' : r.sym || ''
  switch (r.condition) {
    case 'funding_above':
      return sym + ' funding ≥ ' + r.value + '% / 8h'
    case 'funding_below':
      return sym + ' funding ≤ ' + r.value + '% / 8h'
    case 'oi_rise':
      return sym + ' OI +' + Math.abs(r.value) + '% in ' + (r.value2 || 15) + 'm'
    case 'oi_drop':
      return sym + ' OI −' + Math.abs(r.value) + '% in ' + (r.value2 || 15) + 'm'
    case 'liq_total': {
      const side = r.liqSide && r.liqSide !== 'any' ? ' (' + r.liqSide + 's)' : ''
      return sym + ' liquidations' + side + ' ≥ ' + fmtUsd(r.value) + ' in ' + (r.value2 || 5) + 'm'
    }
    case 'ls_above':
      return sym + ' long/short ≥ ' + r.value
    case 'ls_below':
      return sym + ' long/short ≤ ' + r.value
    default:
      return sym + ' ' + r.condition
  }
}

/** An error message for a new derivatives rule, or null when it is valid. */
export function validateDeriv(r: DerivRuleLike): string | null {
  if (!isDerivCond(r.condition)) return 'Pick a derivatives condition'
  if (!Number.isFinite(r.value)) return 'Enter a numeric value'
  if (!r.sym) return 'Enter a symbol'
  if (r.sym === ALL_SYMBOLS && r.condition !== 'liq_total') return '"All symbols" only works for liquidations'
  if ((r.condition === 'oi_rise' || r.condition === 'oi_drop') && !OI_WINDOWS.includes(r.value2 ?? NaN))
    return 'Pick an OI window (5, 15 or 60 min)'
  if (r.condition === 'liq_total' && !LIQ_WINDOWS.includes(r.value2 ?? NaN)) return 'Pick a liquidation window'
  if ((r.condition === 'oi_rise' || r.condition === 'oi_drop') && !(r.value > 0)) return 'Enter the OI change in % (> 0)'
  if (r.condition === 'liq_total' && !(r.value > 0)) return 'Enter the liquidation total in $ (> 0)'
  if ((r.condition === 'ls_above' || r.condition === 'ls_below') && !(r.value > 0)) return 'Enter a long/short ratio (> 0)'
  return null
}

/** Which Binance feeds a set of enabled rules needs: symbols per polled metric, and the liquidation stream. */
export function derivNeeds(rules: Array<DerivRuleLike & { kind: string; enabled: boolean }>): {
  funding: string[]
  oi: string[]
  ls: string[]
  liq: boolean
} {
  const f = new Set<string>()
  const o = new Set<string>()
  const l = new Set<string>()
  let liq = false
  for (const r of rules) {
    if (r.kind !== 'deriv' || !r.enabled || !r.sym) continue
    if (r.condition === 'funding_above' || r.condition === 'funding_below') f.add(r.sym)
    else if (r.condition === 'oi_rise' || r.condition === 'oi_drop') o.add(r.sym)
    else if (r.condition === 'ls_above' || r.condition === 'ls_below') l.add(r.sym)
    else if (r.condition === 'liq_total') liq = true
  }
  return { funding: [...f], oi: [...o], ls: [...l], liq }
}
