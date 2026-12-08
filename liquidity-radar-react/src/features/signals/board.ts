// What the Signals board says about each signal beyond its side and score:
// why (each scoring term's share), the daily regime it is trading into, how
// fresh the scan behind it is, and whether price has already moved through
// its plan since. Pure (tested in scripts/test-engines.mjs); signals.ts
// attaches the inputs to every swept signal and SignalsViews renders them.
//
// Nothing here changes a signal's score or side. It only explains it, and
// marks it stale or overtaken when the reader would otherwise act on a level
// that no longer applies.

/** The scanner sweeps every two minutes. */
export const SCAN_MS = 120_000
/**
 * A sweep this old means three in a row failed (offline, rate-limited, tab
 * asleep). Its levels were computed from prices that may be long gone, so
 * the board stops presenting it as an actionable signal.
 */
export const STALE_MS = 3 * SCAN_MS + 30_000

export function isStale(at: number | undefined, now: number): boolean {
  return !(at && at > 0) || now - at > STALE_MS
}

/** "just now", "4m ago", "2h ago". */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return m + 'm ago'
  const h = Math.round(m / 60)
  return h < 48 ? h + 'h ago' : Math.round(h / 24) + 'd ago'
}

/** Plain names for the scoring terms (scoring.ts SCORE_TERMS plus the blend's extras). */
export const TERM_LABEL: Record<string, string> = {
  rsi: 'RSI',
  macdCross: 'MACD cross',
  macdTrend: 'MACD trend',
  ema: 'EMA20',
  bb: 'Bollinger',
  vol: 'Volume',
  diverge: 'RSI divergence',
  sr: 'Support/resistance',
  whale: 'Whale flow',
  neural: 'Neural model',
}

export interface Factor {
  key: string
  label: string
  /** Signed points (+ = towards BUY), already weighted by timeframe. */
  v: number
}

/** The terms that moved the score most, loudest first. Terms under half a point are left out. */
export function topFactors(terms: Record<string, number> | undefined, n = 4): Factor[] {
  if (!terms) return []
  return Object.entries(terms)
    .filter(([, v]) => Number.isFinite(v) && Math.abs(v) >= 0.5)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, n)
    .map(([key, v]) => ({ key, label: TERM_LABEL[key] ?? key, v: Math.round(v * 10) / 10 }))
}

/** Share of the score's absolute weight that points the signal's way (0–1): 1 = every term agrees. */
export function agreement(terms: Record<string, number> | undefined, dir: 'BUY' | 'SELL'): number | null {
  if (!terms) return null
  const sign = dir === 'BUY' ? 1 : -1
  let with_ = 0
  let all = 0
  for (const v of Object.values(terms)) {
    if (!Number.isFinite(v) || !v) continue
    all += Math.abs(v)
    if (Math.sign(v) === sign) with_ += Math.abs(v)
  }
  return all ? with_ / all : null
}

export type Trend = 'up' | 'down' | 'range'
export interface Regime {
  trend: Trend
  /** Daily ATR(14) as a percentage of price. */
  volPct: number
}

function ema(v: number[], p: number): number {
  const k = 2 / (p + 1)
  let e = v[0]
  for (let i = 1; i < v.length; i++) e = v[i] * k + e * (1 - k)
  return e
}

/**
 * The daily backdrop: an uptrend when the close is above EMA20 and EMA20 above
 * EMA50, a downtrend for the mirror, a range otherwise; and how much the market
 * moves in a day. Needs 50 closed daily candles.
 */
export function regimeOf(daily: Array<{ h: number; l: number; c: number }> | undefined): Regime | null {
  if (!daily || daily.length < 50) return null
  const closes = daily.map((d) => d.c)
  const last = closes[closes.length - 1]
  if (!(last > 0)) return null
  const e20 = ema(closes, 20)
  const e50 = ema(closes, 50)
  const trend: Trend = last > e20 && e20 > e50 ? 'up' : last < e20 && e20 < e50 ? 'down' : 'range'
  let tr = 0
  const n = 14
  for (let i = daily.length - n; i < daily.length; i++) {
    const prev = daily[i - 1].c
    tr += Math.max(daily[i].h - daily[i].l, Math.abs(daily[i].h - prev), Math.abs(daily[i].l - prev))
  }
  return { trend, volPct: (tr / n / last) * 100 }
}

/** Does the signal trade with the daily trend (true), against it (false), or is the backdrop a range (null)? */
export function withTrend(dir: 'BUY' | 'SELL', r: Regime | null): boolean | null {
  if (!r || r.trend === 'range') return null
  return (dir === 'BUY') === (r.trend === 'up')
}

export interface PlanLevels {
  entry: number
  stop: number
  t1: number
  t2: number
}

/**
 * Where live price stands against a plan made at the last sweep:
 * 'stopped' / 't2' / 't1' when it has already crossed that level, 'late' when
 * it has run more than half of the stop distance towards T1 (entering now
 * would be chasing a worse R:R), otherwise 'live'.
 */
export type PlanState = 'live' | 'late' | 't1' | 't2' | 'stopped'
export function planState(p: PlanLevels, px: number | undefined): PlanState {
  if (!(px && px > 0)) return 'live'
  const long = p.t1 > p.entry
  const s = long ? 1 : -1
  if ((px - p.stop) * s <= 0) return 'stopped'
  if ((px - p.t2) * s >= 0) return 't2'
  if ((px - p.t1) * s >= 0) return 't1'
  const risk = Math.abs(p.entry - p.stop)
  if (risk > 0 && ((px - p.entry) * s) / risk > 0.5) return 'late'
  return 'live'
}

/** Risk and reward of a plan, from its levels (never from a fixed assumption). */
export function riskFields(p: PlanLevels): { riskPct: number; rr1: number; rr2: number } | null {
  const risk = Math.abs(p.entry - p.stop)
  if (!(risk > 0) || !(p.entry > 0)) return null
  return {
    riskPct: (risk / p.entry) * 100,
    rr1: Math.abs(p.t1 - p.entry) / risk,
    rr2: Math.abs(p.t2 - p.entry) / risk,
  }
}

export type SortKey = 'rank' | 'score' | 'fresh' | 'risk'
export const SORTS: Array<[SortKey, string]> = [
  ['rank', 'Conviction'],
  ['score', 'Score'],
  ['fresh', 'Newest'],
  ['risk', 'Tightest stop'],
]

export interface Rankable {
  score: number
  master: { type: string }
  conv?: { tier: string }
  since?: number
  plan?: PlanLevels | null
}

const TIER: Record<string, number> = { STRONG: 2, MODERATE: 1, WEAK: 0 }

/**
 * Board order. Watch-only markets always sit after actionable ones; within
 * each group the chosen key decides, then strength breaks ties.
 */
export function compareSignals(key: SortKey): (a: Rankable, b: Rankable) => number {
  return (a, b) => {
    const wa = a.master.type === 'WAIT' ? 1 : 0
    const wb = b.master.type === 'WAIT' ? 1 : 0
    if (wa !== wb) return wa - wb
    let d = 0
    if (key === 'rank') d = (TIER[b.conv?.tier ?? 'WEAK'] ?? 0) - (TIER[a.conv?.tier ?? 'WEAK'] ?? 0)
    else if (key === 'fresh') d = (b.since ?? 0) - (a.since ?? 0)
    else if (key === 'risk') {
      const ra = a.plan ? riskFields(a.plan)?.riskPct ?? Infinity : Infinity
      const rb = b.plan ? riskFields(b.plan)?.riskPct ?? Infinity : Infinity
      d = ra === rb ? 0 : ra < rb ? -1 : 1
    }
    return d || Math.abs(b.score) - Math.abs(a.score)
  }
}

/**
 * When the scanner first saw this side on this market, carried across sweeps:
 * the same side keeps its start time, a flip (or a gap of more than a stale
 * window between sightings) starts a new one.
 */
export function trackSince(
  prev: Map<string, { dir: string; since: number; seen: number }>,
  sym: string,
  dir: string,
  now: number,
): number {
  const p = prev.get(sym)
  const since = p && p.dir === dir && now - p.seen <= STALE_MS ? p.since : now
  prev.set(sym, { dir, since, seen: now })
  return since
}
