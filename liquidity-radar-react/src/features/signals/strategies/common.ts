// Small helpers the strategies share: the latest defined value of an
// indicator series, the current ATR, and plans built from a stop level so
// every strategy's R:R is computed the same way.
import { atrSeries } from '../../../utils/indicators.ts'
import { pfmt } from '../../../utils/format.ts'
import type { StratCandle, StratDir, StratPlan, StratResult } from './types.ts'

export const NONE: StratResult = { dir: null, score: 0, reasons: [], plan: null }

/** No setup, optionally saying why (shown nowhere today; kept for the tests and debugging). */
export const none = (why?: string): StratResult => (why ? { ...NONE, reasons: [why] } : NONE)

export const clamp100 = (v: number): number => Math.max(0, Math.min(100, Math.round(v)))

/** Last non-null value of a series, or null. */
export function lastOf(s: Array<number | null>, back = 0): number | null {
  const i = s.length - 1 - back
  return i >= 0 && s[i] != null ? (s[i] as number) : null
}

/** Wilder ATR(14) on the last bar; 0 when there are too few bars. */
export function atrNow(c: StratCandle[], p = 14): number {
  const a = atrSeries(c, p)
  const v = a[a.length - 1]
  return v != null && v > 0 ? v : 0
}

/** Mean volume of the last `p` bars before the current one, and the current bar's ratio to it. */
export function volRatio(c: StratCandle[], p = 20): number {
  const n = c.length
  if (n < p + 1) return 1
  let s = 0
  for (let i = n - 1 - p; i < n - 1; i++) s += c[i].v
  const avg = s / p
  return avg > 0 ? c[n - 1].v / avg : 1
}

export const lowestLow = (c: StratCandle[], p: number): number => Math.min(...c.slice(-p).map((k) => k.l))
export const highestHigh = (c: StratCandle[], p: number): number => Math.max(...c.slice(-p).map((k) => k.h))

/**
 * A plan from an entry and a stop; the target is `rr` times the risk away
 * unless a nearer structural `target` is given. Null when the stop sits on
 * the wrong side of the entry (the setup is already broken).
 */
export function planFrom(dir: StratDir, entry: number, stop: number, rr = 2, target?: number): StratPlan | null {
  if (!(entry > 0) || !(stop > 0)) return null
  const sign = dir === 'long' ? 1 : -1
  const risk = (entry - stop) * sign
  if (!(risk > 0)) return null
  let tgt = entry + sign * risk * rr
  // A structural target is used only when it still pays at least 1:1.
  if (target != null && (target - entry) * sign >= risk) tgt = target
  return { entry, stop, target: tgt, rr: Math.round((((tgt - entry) * sign) / risk) * 10) / 10 }
}

/** The swing-trading default: stop 1.5 ATR away, target 3 ATR (1:2). */
export const atrPlan = (dir: StratDir, entry: number, atr: number): StratPlan | null =>
  atr > 0 ? planFrom(dir, entry, dir === 'long' ? entry - 1.5 * atr : entry + 1.5 * atr, 2) : null

export const px = (v: number): string => '$' + pfmt(v)
export const pct = (v: number, d = 1): string => (v > 0 ? '+' : '') + v.toFixed(d) + '%'
