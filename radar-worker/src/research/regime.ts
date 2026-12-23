// Regime switching research (docs/research/regime-switch-plan-2026-12-20.md):
// run each strategy only in the BTC regimes where it earned on the design
// period, flat otherwise. Pure (tested in test/research-regime.test.ts); run by
// scripts/regime-switch.ts.
//
//   kmeansRegimes  alternative "B": k-means on BTC 30-day return / volatility,
//                  refit every 1 January on earlier bars only.
//   chooseMap      the fixed rule: per regime, the best long candidate and C2
//                  if they clear +0.05R with 30 independent trades.
//   gated          a rule strategy whose entries are allowed only in some regimes.
//   quarters       total R per calendar quarter.
import type { Bar } from '../bot/features.ts'
import type { RuleStrategy } from '../bot/strategies.ts'
import { summarize } from './audit.ts'
import type { Summary } from './audit.ts'

// ---- alternative B: k-means ------------------------------------------------------

export const KM_WIN = 180

/** BTC's 30-day log return and 30-day realised volatility (std of 4h log returns) at bar i, from bars ≤ i. */
export function btcFeatures(btc: Bar[], i: number, win = KM_WIN): [number, number] | null {
  if (i < win) return null
  let s = 0
  let s2 = 0
  for (let k = i - win + 1; k <= i; k++) {
    const r = Math.log(btc[k].c / btc[k - 1].c)
    s += r
    s2 += r * r
  }
  const m = s / win
  return [Math.log(btc[i].c / btc[i - win].c), Math.sqrt(Math.max(0, s2 / win - m * m))]
}

/** Lloyd's k-means, deterministic: centroids start at the means of the points' quantiles of the first coordinate. */
export function kmeans(pts: number[][], k: number, iters = 50): number[][] {
  const sorted = [...pts].sort((a, b) => a[0] - b[0])
  let cent = Array.from({ length: k }, (_, j) => {
    const part = sorted.slice(Math.floor((j * sorted.length) / k), Math.floor(((j + 1) * sorted.length) / k))
    return part[0].map((_, d) => part.reduce((a, p) => a + p[d], 0) / part.length)
  })
  for (let it = 0; it < iters; it++) {
    const sum = cent.map((c) => c.map(() => 0))
    const cnt = cent.map(() => 0)
    for (const p of pts) {
      const j = nearest(cent, p)
      cnt[j]++
      p.forEach((v, d) => (sum[j][d] += v))
    }
    const next = cent.map((c, j) => (cnt[j] ? sum[j].map((v) => v / cnt[j]) : c))
    const moved = next.some((c, j) => c.some((v, d) => v !== cent[j][d]))
    cent = next
    if (!moved) break
  }
  return cent
}

function nearest(cent: number[][], p: number[]): number {
  let best = 0
  let bd = Infinity
  cent.forEach((c, j) => {
    const d = c.reduce((a, v, k) => a + (v - p[k]) ** 2, 0)
    if (d < bd) {
      bd = d
      best = j
    }
  })
  return best
}

/**
 * Regime 'k1'…'kK' (ascending return centroid) at each BTC bar, by a k-means
 * fitted at each refit date on bars that opened before it (expanding window,
 * z-scored on the training set). Bars before the first refit: 'unknown'.
 */
export function kmeansRegimes(btc: Bar[], refits: number[], k = 4, win = KM_WIN): Map<number, string> {
  const feats = btc.map((_, i) => btcFeatures(btc, i, win))
  const out = new Map<number, string>()
  const rs = [...refits].sort((a, b) => a - b)
  let model: { mu: number[]; sd: number[]; cent: number[][]; rank: number[] } | null = null
  let next = 0
  for (let i = 0; i < btc.length; i++) {
    const t = btc[i].t
    while (next < rs.length && rs[next] <= t) {
      const train = feats.filter((f, j): f is [number, number] => f != null && btc[j].t < rs[next])
      if (train.length >= 10 * k) {
        const mu = [0, 1].map((d) => train.reduce((a, f) => a + f[d], 0) / train.length)
        const sd = [0, 1].map((d) => Math.sqrt(train.reduce((a, f) => a + (f[d] - mu[d]) ** 2, 0) / train.length) || 1)
        const cent = kmeans(train.map((f) => f.map((v, d) => (v - mu[d]) / sd[d])), k)
        const order = cent.map((c, j) => [c[0], j]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
        const rank: number[] = []
        order.forEach((j, r) => (rank[j] = r))
        model = { mu, sd, cent, rank }
      }
      next++
    }
    const f = feats[i]
    if (!model || !f) {
      out.set(t, 'unknown')
      continue
    }
    const m = model
    out.set(t, 'k' + (m.rank[nearest(m.cent, f.map((v, d) => (v - m.mu[d]) / m.sd[d]))] + 1))
  }
  return out
}

// ---- the rule set ------------------------------------------------------------------

export interface MapRules {
  minMean: number
  minEff: number
}
export const MAP_RULES: MapRules = { minMean: 0.05, minEff: 30 }

export interface RegimeCell {
  long: string | null
  short: string | null
}

/** A candidate's trades: entry time, the regime at its signal bar, net R. */
export interface RegTrade {
  t: number
  regime: string
  r: number
}

/**
 * Per regime: the long candidate with the highest mean R among those with
 * mean ≥ minMean and at least minEff independent trades (else null), and the
 * short candidate likewise. Only trades with from ≤ t < to are read.
 */
export function chooseMap(
  regimes: string[],
  longs: Record<string, RegTrade[]>,
  shorts: Record<string, RegTrade[]>,
  from: number,
  to: number,
  rules: MapRules = MAP_RULES,
): { map: Record<string, RegimeCell>; stats: Record<string, Record<string, Summary>> } {
  const stats: Record<string, Record<string, Summary>> = {}
  const pick = (cands: Record<string, RegTrade[]>, reg: string): string | null => {
    let best: string | null = null
    let bm = -Infinity
    for (const [id, ts] of Object.entries(cands)) {
      const s = summarize(ts.filter((x) => x.regime === reg && x.t >= from && x.t < to))
      ;(stats[reg] ??= {})[id] = s
      if (s.mean != null && s.mean >= rules.minMean && s.eff >= rules.minEff && s.mean > bm) {
        bm = s.mean
        best = id
      }
    }
    return best
  }
  const map: Record<string, RegimeCell> = {}
  for (const reg of regimes) map[reg] = { long: pick(longs, reg), short: pick(shorts, reg) }
  return { map, stats }
}

/** Regimes each strategy may enter in, from a map. */
export function allowedBy(map: Record<string, RegimeCell>): Record<string, Set<string>> {
  const out: Record<string, Set<string>> = {}
  for (const [reg, c] of Object.entries(map)) {
    for (const id of [c.long, c.short]) if (id) (out[id] ??= new Set()).add(reg)
  }
  return out
}

/**
 * Stability: for every regime and side, does the full map's on/off decision
 * match at least `need` of the sub-period maps?
 */
export function stability(full: Record<string, RegimeCell>, subs: Array<Record<string, RegimeCell>>, need = 2): { ok: boolean; cells: Array<{ regime: string; side: 'long' | 'short'; on: boolean; agree: number }> } {
  const cells: Array<{ regime: string; side: 'long' | 'short'; on: boolean; agree: number }> = []
  for (const [reg, c] of Object.entries(full)) {
    for (const side of ['long', 'short'] as const) {
      const on = c[side] != null
      cells.push({ regime: reg, side, on, agree: subs.filter((m) => (m[reg]?.[side] != null) === on).length })
    }
  }
  return { ok: cells.every((x) => x.agree >= need), cells }
}

/**
 * A rule strategy whose entries are taken only when `regimeAt(t)` of the
 * signal bar (open time b[i].t) is allowed. Exits are the base's.
 */
export function gated(base: RuleStrategy, allowed: Set<string>, regimeAt: (t: number) => string): RuleStrategy {
  return {
    ...base,
    id: base.id + '@regime',
    signal(b, i, ref) {
      return allowed.has(regimeAt(b[i].t)) ? base.signal(b, i, ref) : null
    },
  }
}

/** Total R and trade count per calendar quarter ('2025-Q1'). */
export function quarters(xs: Array<{ t: number; r: number }>): Record<string, { n: number; r: number }> {
  const out: Record<string, { n: number; r: number }> = {}
  for (const x of xs) {
    const d = new Date(x.t)
    const k = `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`
    const q = (out[k] ??= { n: 0, r: 0 })
    q.n++
    q.r += x.r
  }
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]))
}

/** Total R ÷ max drawdown (null without a drawdown). */
export const retDd = (s: Summary): number | null => (s.maxDdR > 0 ? s.totalR / s.maxDdR : null)
