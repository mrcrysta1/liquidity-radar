// Correlation-aware portfolio heat (BOT_MAX_CORR_RISK, off by default).
//
// The heat cap (risk.ts heatCheck) adds open risk up as if every trade were a
// separate bet. The 24 markets move with BTC and with each other, so three
// open longs are closer to one bet three times the size. This measures the
// risk of the same-direction book as one number:
//
//   effective risk = sqrt(wᵀ ρ w)
//
// w = each position's risk at its initial stop (USDT, as heatCheck counts it),
// ρ = the correlation of the markets' 4h log returns over the last `window`
// closed bars. Perfectly correlated positions add up (3 × 0.75% = 2.25%);
// unrelated ones add like sqrt (3 × 0.75% ≈ 1.3%). Correlations are clipped to
// [0, 1]: a negative one never makes room (the measured ones are ~0.5-0.9
// anyway), and the quadratic form stays a valid size. Too little shared
// history counts as correlation 1 (the cautious answer).
//
// Everything here is pure; trader.ts reads the bars and the open positions.
// Research: docs/research/correlation-cap-2026-12-20.md.
import type { Bar } from './features.ts'

/** 30 days of 4h bars. */
export const CORR_WINDOW = 180
/** Fewer shared returns than this: the pair counts as correlation 1. */
export const CORR_MIN_OVERLAP = 60

/**
 * Correlation of two markets' log returns (close to close) over the last
 * `window` returns that both have, using only bars that closed at or before
 * the bar opening at `lastT` (inclusive). null: too little shared history.
 */
export function returnCorr(a: Bar[], b: Bar[], lastT: number, window = CORR_WINDOW, minOverlap = CORR_MIN_OVERLAP): number | null {
  const ra = returnsByTime(a, lastT, window + 1)
  const rb = returnsByTime(b, lastT, window + 1)
  const xs: number[] = []
  const ys: number[] = []
  for (const [t, x] of ra) {
    const y = rb.get(t)
    if (y != null) {
      xs.push(x)
      ys.push(y)
    }
  }
  const n = Math.min(xs.length, window)
  if (n < minOverlap) return null
  const X = xs.slice(-n)
  const Y = ys.slice(-n)
  let mx = 0
  let my = 0
  for (let k = 0; k < n; k++) {
    mx += X[k]
    my += Y[k]
  }
  mx /= n
  my /= n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let k = 0; k < n; k++) {
    const dx = X[k] - mx
    const dy = Y[k] - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  if (!(sxx > 0) || !(syy > 0)) return null
  return sxy / Math.sqrt(sxx * syy)
}

/** Log returns keyed by the later bar's open time, for the last `count` bars opening at or before lastT. */
function returnsByTime(b: Bar[], lastT: number, count: number): Map<number, number> {
  // Last bar opening at or before lastT (binary search: the research replay calls this a lot).
  let lo = 0
  let hi = b.length - 1
  if (hi < 0 || b[hi].t > lastT) {
    let top = b.length - 1
    hi = -1
    while (lo <= top) {
      const m = (lo + top) >> 1
      if (b[m].t <= lastT) {
        hi = m
        lo = m + 1
      } else top = m - 1
    }
  }
  const out = new Map<number, number>()
  for (let k = Math.max(1, hi - count + 1); k <= hi; k++) {
    const p = b[k - 1].c
    const c = b[k].c
    if (p > 0 && c > 0) out.set(b[k].t, Math.log(c / p))
  }
  return out
}

/**
 * sqrt(wᵀ ρ w): `w` the positions' risks, `corr(i, j)` their correlation
 * (null = unknown, taken as 1). Correlations are clipped to [0, 1].
 */
export function effectiveRisk(w: number[], corr: (i: number, j: number) => number | null): number {
  let q = 0
  for (let i = 0; i < w.length; i++) {
    q += w[i] * w[i]
    for (let j = i + 1; j < w.length; j++) {
      const c = corr(i, j)
      const r = c == null || !Number.isFinite(c) ? 1 : Math.min(1, Math.max(0, c))
      q += 2 * w[i] * w[j] * r
    }
  }
  return Math.sqrt(Math.max(0, q))
}

export interface CorrPosition {
  symbol: string
  side: 1 | -1
  /** Risk at the initial stop, USDT (bot_trades.risk_usd). */
  riskUsd: number
}

/**
 * Would a new trade push the effective risk of its side over `cap` (a
 * fraction of equity)? Only open positions on the candidate's side count.
 * `bars(symbol)` gives each market's closed bars (undefined = unknown, every
 * pair with it counts as correlation 1); `lastT` is the open time of the
 * signal bar, so only bars closed by the decision are read.
 * Returns the reject reason, or null when it fits (or cap is unset).
 */
export function corrCheck(
  open: CorrPosition[],
  cand: CorrPosition,
  bars: (symbol: string) => Bar[] | undefined,
  lastT: number,
  equity: number,
  cap: number | undefined,
  window = CORR_WINDOW,
): string | null {
  if (cap == null || !(cap > 0)) return null
  if (!(equity > 0)) return 'correlated risk: equity unknown'
  const book = [...open.filter((p) => p.side === cand.side && p.riskUsd > 0), cand]
  const syms = book.map((p) => p.symbol)
  const memo = new Map<string, number | null>()
  const corr = (i: number, j: number): number | null => {
    if (syms[i] === syms[j]) return 1
    const key = syms[i] < syms[j] ? syms[i] + '|' + syms[j] : syms[j] + '|' + syms[i]
    if (!memo.has(key)) {
      const a = bars(syms[i])
      const b = bars(syms[j])
      memo.set(key, a && b ? returnCorr(a, b, lastT, window) : null)
    }
    return memo.get(key)!
  }
  const eff = effectiveRisk(book.map((p) => p.riskUsd), corr)
  if (eff <= cap * equity * (1 + 1e-9)) return null
  const pct = (usd: number) => ((usd / equity) * 100).toFixed(2) + '%'
  const before = effectiveRisk(book.slice(0, -1).map((p) => p.riskUsd), corr)
  return `correlated risk: ${cand.side > 0 ? 'long' : 'short'} book ${pct(before)} effective + ${cand.symbol} → ${pct(eff)} > ${pct(cap * equity)} cap`
}
