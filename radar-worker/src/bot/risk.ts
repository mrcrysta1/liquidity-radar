// Position sizing, the hard limits no model output can override, and the
// live-performance guard that cuts size or pauses a losing setup.
import { roundStep } from './futures.ts'
import type { SymbolRules } from './futures.ts'

export interface RiskConfig {
  /** Fraction of equity lost if the stop is hit (0.005 = 0.5%). */
  riskPerTrade: number
  /** Cap on position notional as a multiple of equity. */
  maxNotionalX: number
  leverage: number
  /**
   * Smallest margin (USDT) a trade may use: a wide stop that would size below
   * it is raised to it, so the risk taken is then above riskPerTrade, but at
   * most double it. The notional cap still wins. 0 = off.
   */
  minMarginUsd?: number
  /** Halt new entries for the rest of the UTC day after losing this fraction. */
  maxDailyLoss: number
  /** Halt until manually reset after equity falls this far below its peak. */
  maxDrawdown: number
}

export const DEFAULT_RISK: RiskConfig = {
  riskPerTrade: 0.005,
  maxNotionalX: 2,
  leverage: 3,
  minMarginUsd: 100,
  maxDailyLoss: 0.03,
  maxDrawdown: 0.15,
}

export interface Sizing {
  qty: string
  notional: number
  riskUsd: number
  /** Why no trade is possible, if qty is zero. */
  reason?: string
}

export function size(equity: number, entry: number, slDist: number, rules: SymbolRules, r: RiskConfig): Sizing {
  if (!(equity > 0) || !(entry > 0) || !(slDist > 0)) return { qty: '0', notional: 0, riskUsd: 0, reason: 'bad inputs' }
  const byRisk = (equity * r.riskPerTrade) / slDist
  const byNotional = (equity * Math.min(r.maxNotionalX, r.leverage)) / entry
  // Margin floor, rounded UP to a whole step so it really reaches the minimum,
  // but never allowed to more than double the risk the stop implies.
  const byMargin = Math.ceil(((r.minMarginUsd ?? 0) * r.leverage) / entry / rules.stepSize - 1e-9) * rules.stepSize
  const floor = Math.min(byMargin, (equity * r.riskPerTrade * 2) / slDist)
  const raw = Math.min(Math.max(byRisk, floor), byNotional)
  const qty = roundStep(raw, rules.stepSize, rules.quantityPrecision)
  const q = Number(qty)
  if (q < rules.minQty) return { qty: '0', notional: 0, riskUsd: 0, reason: `size ${raw.toPrecision(3)} under the minimum quantity ${rules.minQty}` }
  if (q * entry < rules.minNotional)
    return { qty: '0', notional: 0, riskUsd: 0, reason: `notional $${(q * entry).toFixed(2)} under the exchange minimum $${rules.minNotional}` }
  return { qty, notional: q * entry, riskUsd: q * slDist }
}

export interface RiskState {
  day: string // UTC date the daily figures belong to
  dayStartEquity: number
  peakEquity: number
  halted: boolean
  haltReason: string
}

export function utcDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10)
}

/**
 * Roll the day, track the peak, and decide whether new entries are allowed.
 * equity null (balance missing or unreadable): the checks are skipped for this
 * tick and the state is kept as it was — an unknown balance is not a loss.
 */
export function checkLimits(s: RiskState, equity: number | null, now: number, r: RiskConfig): { state: RiskState; canEnter: boolean; reason: string } {
  const st = { ...s }
  if (equity == null || !Number.isFinite(equity)) return { state: st, canEnter: !st.halted, reason: st.haltReason }
  const day = utcDay(now)
  if (st.day !== day) {
    st.day = day
    st.dayStartEquity = equity
    // A daily halt lifts at the new UTC day; a drawdown halt never does by itself.
    if (st.halted && st.haltReason.startsWith('daily')) {
      st.halted = false
      st.haltReason = ''
    }
  }
  st.peakEquity = Math.max(st.peakEquity || equity, equity)
  if (!st.halted && st.dayStartEquity > 0 && equity <= st.dayStartEquity * (1 - r.maxDailyLoss)) {
    st.halted = true
    st.haltReason = `daily loss limit: down ${((1 - equity / st.dayStartEquity) * 100).toFixed(2)}% today`
  }
  if (st.peakEquity > 0 && equity <= st.peakEquity * (1 - r.maxDrawdown)) {
    st.halted = true
    st.haltReason = `drawdown kill switch: ${((1 - equity / st.peakEquity) * 100).toFixed(1)}% below peak — reset manually`
  }
  return { state: st, canEnter: !st.halted, reason: st.haltReason }
}

// ---- live-performance guard ---------------------------------------------------
//
// Per symbol and side ("setup"): what the strategy's signals actually earn,
// from real trades plus the shadow trades it would have taken but was blocked
// from (risk limits, cooldown, caps, a pause). When live expectancy over the
// last trades drops below a threshold — or falls well short of the walk-forward
// estimate — size is cut; further down, entries pause. A paused setup keeps
// being shadow-traded, so it resumes (at reduced size first) once the signals
// it would have taken have recovered. It only ever reduces risk.

export type GuardMode = 'active' | 'reduced' | 'paused'

export interface GuardConfig {
  /** Most recent outcomes judged. */
  window: number
  /** Fewest outcomes before any verdict (and to resume from a pause). */
  minTrades: number
  /** Mean net R below this → reduced size. */
  reduceBelowR: number
  /** Mean net R below this → paused. */
  pauseBelowR: number
  /** Mean net R of the outcomes since the pause at or above this → resume (reduced). */
  resumeAboveR: number
  /** Size multiplier while reduced. */
  reducedMult: number
  /** Live mean this many standard errors below the walk-forward expectancy → reduced. */
  driftZ: number
}

export const DEFAULT_GUARD: GuardConfig = {
  window: 30,
  minTrades: 12,
  reduceBelowR: 0,
  pauseBelowR: -0.25,
  resumeAboveR: 0.05,
  reducedMult: 0.5,
  driftZ: -2,
}

export interface GuardState {
  mode: GuardMode
  sizeMult: number
  /** Outcomes the verdict used, their mean net R. */
  n: number
  liveExpR: number | null
  /** Walk-forward (out-of-sample backtest) expectancy it is compared with. */
  backtestExpR: number | null
  /** (live − backtest) / standard error; null without enough data. */
  driftZ: number | null
  reason: string
  /** When the current mode began. */
  since: number
  /** Outcomes closed before this are ignored (reset on a resume). */
  evalFrom: number
}

export const GUARD_START: GuardState = {
  mode: 'active',
  sizeMult: 1,
  n: 0,
  liveExpR: null,
  backtestExpR: null,
  driftZ: null,
  reason: '',
  since: 0,
  evalFrom: 0,
}

/** One closed outcome (net R) and when it closed. */
export interface GuardOutcome {
  r: number
  t: number
}

const meanSd = (r: number[]) => {
  const n = r.length
  const m = n ? r.reduce((a, v) => a + v, 0) / n : 0
  const sd = n > 1 ? Math.sqrt(r.reduce((a, v) => a + (v - m) ** 2, 0) / (n - 1)) : 0
  return { m, sd }
}

/** The guard's verdict from outcomes (oldest first). Pure. */
export function assessGuard(outcomes: GuardOutcome[], prev: GuardState | null, backtestExpR: number | null, now: number, c: GuardConfig = DEFAULT_GUARD): GuardState {
  const p = prev ?? { ...GUARD_START, since: now }
  const f2 = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2) + 'R'
  if (p.mode === 'paused') {
    const post = outcomes.filter((o) => o.t > p.since).map((o) => o.r)
    const { m } = meanSd(post)
    const base = { ...p, n: post.length, liveExpR: post.length ? m : null, backtestExpR }
    if (post.length >= c.minTrades && m >= c.resumeAboveR)
      return {
        ...base,
        mode: 'reduced',
        sizeMult: c.reducedMult,
        driftZ: null,
        reason: `resumed at reduced size: ${f2(m)} over ${post.length} signals since the pause`,
        since: now,
        // The recovery that earned the resume counts toward what comes next; the slump before it does not.
        evalFrom: p.since,
      }
    return { ...base, reason: p.reason }
  }
  const r = outcomes.filter((o) => o.t > p.evalFrom).slice(-c.window).map((o) => o.r)
  const { m, sd } = meanSd(r)
  const n = r.length
  const drift = backtestExpR != null && n >= c.minTrades && sd > 0 ? (m - backtestExpR) / (sd / Math.sqrt(n)) : null
  const base = { n, liveExpR: n ? m : null, backtestExpR, driftZ: drift, evalFrom: p.evalFrom }
  const to = (mode: GuardMode, reason: string): GuardState => ({
    ...base,
    mode,
    sizeMult: mode === 'active' ? 1 : mode === 'reduced' ? c.reducedMult : 0,
    reason,
    since: mode === p.mode ? p.since : now,
  })
  if (n < c.minTrades) return to(p.mode, p.mode === 'active' ? '' : p.reason)
  if (m < c.pauseBelowR) return to('paused', `paused: ${f2(m)} over the last ${n} signals (below ${f2(c.pauseBelowR)})`)
  if (m < c.reduceBelowR) return to('reduced', `reduced size: ${f2(m)} over the last ${n} signals`)
  if (drift != null && drift < c.driftZ)
    return to('reduced', `reduced size: live ${f2(m)} vs walk-forward ${f2(backtestExpR!)} (z ${drift.toFixed(1)})`)
  return to('active', '')
}
