// F1 meta-labeling research (docs/research/f1-meta-label-plan-2026-12-20.md):
// F1 decides direction; a small model sizes each F1 signal 0.5× / 1× / 1.5×.
// Research only — the bot does not use this. Tested in
// test/research-metalabel.test.ts; run by scripts/f1-meta-label.ts.
//
//   atrRank      volatility regime: today's ATR % against the trailing year
//   recentHit    F1's own hit rate over its last N trades closed by a time
//   walkSize     half-year walk-forward (purged + embargoed): each half-year
//                is sized by a model fitted only on trades closed an embargo
//                before it; tercile cut points come from the training rows
//   sizedReport  sized vs plain on the same trades, paired difference
import { summarize } from './audit.ts'
import type { Summary } from './audit.ts'

export const SIZES = [0.5, 1, 1.5] as const

/**
 * Percentile (0–1) of atrPct[i] among atrPct[i-win..i-1]; null while fewer
 * than `win` earlier values exist. Bars 0..i only.
 */
export function atrRank(atrPct: number[], i: number, win = 2190): number | null {
  if (i < win) return null
  let below = 0
  for (let k = i - win; k < i; k++) if (atrPct[k] < atrPct[i]) below++
  return below / win
}

/**
 * For each query time, the share of the last `n` trades with tExit ≤ time
 * that made money (r > 0); null with fewer than `n` closed.
 */
export function recentHit(trades: Array<{ tExit: number; r: number }>, times: number[], n = 30): Array<number | null> {
  const s = [...trades].sort((a, b) => a.tExit - b.tExit)
  return times.map((t) => {
    let hi = 0
    let lo = s.length
    while (hi < lo) {
      const m = (hi + lo) >> 1
      if (s[m].tExit <= t) hi = m + 1
      else lo = m
    }
    if (hi < n) return null
    let w = 0
    for (let k = hi - n; k < hi; k++) if (s[k].r > 0) w++
    return w / n
  })
}

export interface MetaRow {
  t: number
  tExit: number
  r: number
  x: number[]
}

export type Fit = (train: MetaRow[]) => ((x: number[]) => number) | null

/** The q-quantile of a sorted copy of xs (nearest rank). */
export function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]
}

export const sizeFor = (p: number, cut1: number, cut2: number) => (p >= cut2 ? SIZES[2] : p < cut1 ? SIZES[0] : SIZES[1])

/**
 * Size for every row from the first half-year with enough history: the
 * model for [s, next) is fitted on rows with tExit < s − embargo (purged:
 * trades still open or closing inside the embargo are left out), and its
 * cut points are the 1/3 and 2/3 quantiles of its own training probabilities.
 */
export function walkSize(rows: MetaRow[], fit: Fit, starts: number[], embargoMs: number, minRows: number): Map<MetaRow, number> {
  const out = new Map<MetaRow, number>()
  starts.forEach((s, k) => {
    const end = starts[k + 1] ?? Infinity
    const tr = rows.filter((r) => r.tExit < s - embargoMs)
    if (tr.length < minRows) return
    const p = fit(tr)
    if (!p) return
    const ps = tr.map((r) => p(r.x))
    const c1 = quantile(ps, 1 / 3)
    const c2 = quantile(ps, 2 / 3)
    for (const r of rows) if (r.t >= s && r.t < end) out.set(r, sizeFor(p(r.x), c1, c2))
  })
  return out
}

export interface SizedReport {
  plain: Summary
  sized: Summary
  /** Paired per-trade difference (size − 1) × R, clustered. */
  diff: Summary
  avgSize: number
}

export function sizedReport(rows: Array<{ t: number; r: number; size: number }>): SizedReport {
  return {
    plain: summarize(rows.map((x) => ({ t: x.t, r: x.r }))),
    sized: summarize(rows.map((x) => ({ t: x.t, r: x.r * x.size }))),
    diff: summarize(rows.map((x) => ({ t: x.t, r: (x.size - 1) * x.r }))),
    avgSize: rows.length ? rows.reduce((a, x) => a + x.size, 0) / rows.length : 0,
  }
}

export interface PassInput {
  designDiffMean: number | null
  unseen: SizedReport
  ddFactor: number
}

/** The plan's four pass checks, in order. */
export function passChecks(v: PassInput): Array<{ name: string; ok: boolean }> {
  const u = v.unseen
  return [
    { name: '1. Design: out-of-fold mean difference > 0', ok: (v.designDiffMean ?? -1) > 0 },
    { name: '2. Unseen: sized total R > plain F1 total R', ok: u.sized.totalR > u.plain.totalR },
    { name: '3. Unseen: 95% range of the difference above zero', ok: u.diff.lo != null && u.diff.lo > 0 },
    { name: `4. Unseen: sized max DD ≤ ${v.ddFactor.toFixed(2)} × plain`, ok: u.sized.maxDdR <= v.ddFactor * u.plain.maxDdR },
  ]
}
