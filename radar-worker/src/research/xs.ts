// Cross-sectional (market-neutral) ranking research: the pure pieces.
// Plan: docs/research/xs-ranking-plan-2026-12-20.md. Each rebalance the
// eligible coins are ranked, the top q is held long and the bottom q short in
// equal dollars (or beta-scaled legs), so the market's direction cancels.
//
// Panel layout: one row per day (index d), one column per coin (index c).
// close[c][d] is the close of day d (NaN when the coin has no bar).
// ret[c][d] = close[c][d] / close[c][d - 1] − 1: the return of holding from
// close d − 1 to close d. fund[c][d] = sum of the funding rates settled in
// (close d − 1, close d] (a long pays it, a short receives it).
import { rng } from '../bot/models/common.ts'

export const DAY = 86_400_000

/**
 * Cross-sectional rank scores, uniform in [−0.5, 0.5] (lowest → −0.5 + 1/2n,
 * highest → 0.5 − 1/2n); ties share their average rank; null stays null.
 */
export function rankScores(v: Array<number | null>): Array<number | null> {
  const idx = v.map((x, i) => [x, i] as const).filter((p): p is readonly [number, number] => p[0] != null && Number.isFinite(p[0]))
  idx.sort((a, b) => a[0] - b[0])
  const out: Array<number | null> = v.map(() => null)
  const n = idx.length
  let i = 0
  while (i < n) {
    let j = i
    while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++
    const r = (i + j) / 2 // 0-based average rank
    for (let k = i; k <= j; k++) out[idx[k][1]] = (r + 0.5) / n - 0.5
    i = j + 1
  }
  return out
}

/**
 * Target weights: long the top q, short the bottom q (at least `minSide`
 * coins per side, and never overlapping), equal weight inside each leg,
 * long gross `gLong`, short gross 1 − gLong. Empty when too few scored coins.
 */
export function legWeights(score: Array<number | null>, q: number, gLong = 0.5, minSide = 2): number[] {
  const w = score.map(() => 0)
  const s = score.map((x, i) => [x, i] as const).filter((p): p is readonly [number, number] => p[0] != null && Number.isFinite(p[0]))
  const m = Math.max(minSide, Math.floor(s.length * q))
  if (s.length < 2 * m) return w
  // Stable sort by score, ties by coin index: deterministic.
  s.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (let k = 0; k < m; k++) {
    w[s[k][1]] -= (1 - gLong) / m
    w[s[s.length - 1 - k][1]] += gLong / m
  }
  return w
}

/**
 * Leg sizes that cancel the legs' betas: g·βL = (1 − g)·βS, g clipped to
 * [lo, hi]. With non-positive or missing betas the legs stay equal.
 */
export function betaNeutralLong(betaLong: number, betaShort: number, lo = 0.3, hi = 0.7): number {
  if (!(betaLong > 0) || !(betaShort > 0)) return 0.5
  const g = betaShort / (betaLong + betaShort)
  return Math.min(hi, Math.max(lo, g))
}

/** Weights after one day of returns (NAV-relative), given the day's gross portfolio return. */
export function drift(w: number[], r: number[], portRet: number): number[] {
  const den = 1 + portRet
  return w.map((x, i) => (x === 0 ? 0 : (x * (1 + (Number.isFinite(r[i]) ? r[i] : 0))) / den))
}

export const turnover = (from: number[], to: number[]) => to.reduce((a, x, i) => a + Math.abs(x - (from[i] ?? 0)), 0)

export interface SimInput {
  /** ret[c][d], fund[c][d] as described at the top of the file. */
  ret: Float64Array[]
  fund: Float64Array[]
  /** Target weights decided at close d (null: keep the current, drifted weights). */
  target: (d: number) => number[] | null
  /** Cost per unit of traded notional (0.001 = 0.10% per leg). */
  cost: number
  from: number
  to: number
  /** byCoin counts only days from here on (default: from). */
  countFrom?: number
}

export interface SimResult {
  /** Net return of day d (holding close d−1 → close d, then trading at close d). */
  daily: Float64Array
  /** Net P&L contribution of each coin, summed over the days (arithmetic). */
  byCoin: Float64Array
  /** Traded notional per day (Σ|Δw|). */
  turn: Float64Array
  /** Funding paid per day (negative: received), already inside daily. */
  fundPaid: Float64Array
  /** Days with a non-zero position held into them. */
  active: Uint8Array
}

/**
 * Runs the portfolio day by day from `from` to `to` (inclusive). Weights held
 * into day d earn ret[·][d] and pay fund[·][d]; at close d they drift, then
 * (when target(d) is not null) trade to the target, paying cost per unit
 * traded, charged to day d.
 */
export function simulate(i: SimInput): SimResult {
  const nC = i.ret.length
  const nD = i.ret[0]?.length ?? 0
  const daily = new Float64Array(nD)
  const turn = new Float64Array(nD)
  const active = new Uint8Array(nD)
  const fundPaid = new Float64Array(nD)
  const byCoin = new Float64Array(nC)
  const countFrom = i.countFrom ?? i.from
  let w = new Array<number>(nC).fill(0)
  const r = new Array<number>(nC).fill(0)
  for (let d = i.from; d <= i.to; d++) {
    let gross = 0
    let fundCost = 0
    let held = false
    for (let c = 0; c < nC; c++) {
      const x = i.ret[c][d]
      r[c] = Number.isFinite(x) ? x : 0
      if (w[c] === 0) continue
      held = true
      const f = Number.isFinite(i.fund[c][d]) ? i.fund[c][d] : 0
      gross += w[c] * r[c]
      fundCost += w[c] * f
      if (d >= countFrom) byCoin[c] += w[c] * (r[c] - f)
    }
    active[d] = held ? 1 : 0
    fundPaid[d] = fundCost
    let net = gross - fundCost
    w = drift(w, r, gross)
    const tg = i.target(d)
    if (tg) {
      let t = 0
      for (let c = 0; c < nC; c++) {
        const dw = Math.abs(tg[c] - w[c])
        t += dw
        if (d >= countFrom) byCoin[c] -= i.cost * dw
      }
      turn[d] = t
      net -= i.cost * t
      w = tg.slice()
    }
    daily[d] = net
  }
  return { daily, byCoin, turn, fundPaid, active }
}

/** OLS slope of y on x (pairs with both finite). */
export function beta(y: ArrayLike<number>, x: ArrayLike<number>): number | null {
  let n = 0
  let sx = 0
  let sy = 0
  for (let k = 0; k < y.length; k++) {
    if (!Number.isFinite(y[k]) || !Number.isFinite(x[k])) continue
    n++
    sx += x[k]
    sy += y[k]
  }
  if (n < 3) return null
  const mx = sx / n
  const my = sy / n
  let cov = 0
  let vx = 0
  for (let k = 0; k < y.length; k++) {
    if (!Number.isFinite(y[k]) || !Number.isFinite(x[k])) continue
    cov += (x[k] - mx) * (y[k] - my)
    vx += (x[k] - mx) ** 2
  }
  return vx > 0 ? cov / vx : null
}

/** Annualised Sharpe of daily returns (mean / sd × √365). */
export function sharpe(r: ArrayLike<number>): number | null {
  const n = r.length
  if (n < 2) return null
  let m = 0
  for (let k = 0; k < n; k++) m += r[k]
  m /= n
  let v = 0
  for (let k = 0; k < n; k++) v += (r[k] - m) ** 2
  const sd = Math.sqrt(v / (n - 1))
  return sd > 0 ? (m / sd) * Math.sqrt(365) : null
}

/** Largest peak-to-trough fall of the compounded equity curve (0.25 = −25%). */
export function maxDrawdown(r: ArrayLike<number>): number {
  let eq = 1
  let peak = 1
  let dd = 0
  for (let k = 0; k < r.length; k++) {
    eq *= 1 + r[k]
    peak = Math.max(peak, eq)
    dd = Math.max(dd, 1 - eq / peak)
  }
  return dd
}

/** Monday-based week key of a UTC day start (1970-01-01 was a Thursday). */
export const weekKey = (t: number) => Math.floor((t / DAY + 3) / 7)

/**
 * 95% range of the mean daily return by a block bootstrap over weeks: whole
 * weeks are drawn with replacement (as many as there are), the mean of all
 * their days is taken; 2.5% / 97.5% percentiles of `reps` resamples.
 */
export function weeklyBootstrap(r: ArrayLike<number>, t: ArrayLike<number>, reps = 2000, seed = 20261220): { mean: number; lo: number; hi: number; weeks: number } {
  const groups = new Map<number, number[]>()
  let tot = 0
  for (let k = 0; k < r.length; k++) {
    const g = weekKey(t[k])
    let a = groups.get(g)
    if (!a) groups.set(g, (a = []))
    a.push(r[k])
    tot += r[k]
  }
  const blocks = [...groups.values()].map((a) => ({ s: a.reduce((x, y) => x + y, 0), n: a.length }))
  const G = blocks.length
  const rand = rng(seed)
  const means: number[] = []
  for (let b = 0; b < reps; b++) {
    let s = 0
    let n = 0
    for (let k = 0; k < G; k++) {
      const x = blocks[Math.floor(rand() * G)]
      s += x.s
      n += x.n
    }
    means.push(n ? s / n : 0)
  }
  means.sort((a, z) => a - z)
  const q = (p: number) => means[Math.min(reps - 1, Math.max(0, Math.round(p * (reps - 1))))]
  return { mean: r.length ? tot / r.length : 0, lo: q(0.025), hi: q(0.975), weeks: G }
}

/** Compounded return per calendar quarter ("2025Q1"), in order. */
export function quarterly(r: ArrayLike<number>, t: ArrayLike<number>): Array<{ q: string; ret: number; days: number }> {
  const m = new Map<string, { eq: number; days: number }>()
  for (let k = 0; k < r.length; k++) {
    const dt = new Date(t[k])
    const key = `${dt.getUTCFullYear()}Q${Math.floor(dt.getUTCMonth() / 3) + 1}`
    const x = m.get(key) ?? { eq: 1, days: 0 }
    x.eq *= 1 + r[k]
    x.days++
    m.set(key, x)
  }
  return [...m.entries()].map(([q, x]) => ({ q, ret: x.eq - 1, days: x.days }))
}

/** Ridge regression with an unpenalised intercept: y ≈ b + x·w. */
export interface Ridge {
  b: number
  w: number[]
  mu: number[]
  sd: number[]
}

export function fitRidge(X: number[][], y: number[], lambda: number): Ridge {
  const n = X.length
  const p = X[0]?.length ?? 0
  const mu = new Array<number>(p).fill(0)
  const sd = new Array<number>(p).fill(0)
  for (const x of X) for (let j = 0; j < p; j++) mu[j] += x[j] / n
  for (const x of X) for (let j = 0; j < p; j++) sd[j] += (x[j] - mu[j]) ** 2 / n
  for (let j = 0; j < p; j++) sd[j] = Math.sqrt(sd[j]) || 1
  const my = y.reduce((a, v) => a + v, 0) / n
  // Normal equations on standardised, centred data: (ZᵀZ + λI) w = Zᵀ(y − ȳ).
  const A = Array.from({ length: p }, () => new Array<number>(p).fill(0))
  const v = new Array<number>(p).fill(0)
  const z = new Array<number>(p)
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < p; j++) z[j] = (X[k][j] - mu[j]) / sd[j]
    const yc = y[k] - my
    for (let a = 0; a < p; a++) {
      v[a] += z[a] * yc
      for (let b = a; b < p; b++) A[a][b] += z[a] * z[b]
    }
  }
  for (let a = 0; a < p; a++) {
    A[a][a] += lambda
    for (let b = 0; b < a; b++) A[a][b] = A[b][a]
  }
  const w = solve(A, v)
  return { b: my, w, mu, sd }
}

export const ridgePredict = (m: Ridge, x: number[]) => m.b + x.reduce((a, v, j) => a + ((v - m.mu[j]) / m.sd[j]) * m.w[j], 0)

/** Gaussian elimination with partial pivoting (small dense systems). */
export function solve(A0: number[][], b0: number[]): number[] {
  const n = b0.length
  const A = A0.map((r) => r.slice())
  const b = b0.slice()
  for (let i = 0; i < n; i++) {
    let piv = i
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r
    ;[A[i], A[piv]] = [A[piv], A[i]]
    ;[b[i], b[piv]] = [b[piv], b[i]]
    const d = A[i][i] || 1e-12
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / d
      if (!f) continue
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]
      b[r] -= f * b[i]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i]
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]
    x[i] = s / (A[i][i] || 1e-12)
  }
  return x
}

// ── Factors ─────────────────────────────────────────────────────────────

export const FACTORS = ['mom7', 'mom30', 'mom90', 'rev1', 'rev3', 'vol30', 'fund3', 'vchg'] as const
export type Factor = (typeof FACTORS)[number]

export interface CoinSeries {
  close: Float64Array
  qvol: Float64Array
  /** Funding settled in (close d − 1, close d]: sum and count, per day. */
  fundSum: Float64Array
  fundN: Float64Array
}

const logRet = (s: CoinSeries, d: number, n: number) => {
  const a = s.close[d - n]
  const b = s.close[d]
  return a > 0 && b > 0 ? Math.log(b / a) : null
}

/**
 * One factor for one coin at day d, from data up to and including close d.
 * Raw values (the ranking sets the direction). null when the history is short.
 */
export function factorAt(f: Factor, s: CoinSeries, d: number): number | null {
  switch (f) {
    case 'mom7':
      return d >= 7 ? logRet(s, d, 7) : null
    case 'mom30':
      return d >= 30 ? logRet(s, d, 30) : null
    case 'mom90':
      return d >= 90 ? logRet(s, d, 90) : null
    case 'rev1':
      return d >= 1 ? logRet(s, d, 1) : null
    case 'rev3':
      return d >= 3 ? logRet(s, d, 3) : null
    case 'vol30': {
      if (d < 30) return null
      const xs: number[] = []
      for (let k = d - 29; k <= d; k++) {
        const x = logRet(s, k, 1)
        if (x == null) return null
        xs.push(x)
      }
      const m = xs.reduce((a, v) => a + v, 0) / xs.length
      return Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / (xs.length - 1))
    }
    case 'fund3': {
      if (d < 2) return null
      let sum = 0
      let n = 0
      for (let k = d - 2; k <= d; k++) {
        sum += s.fundSum[k]
        n += s.fundN[k]
      }
      // Funding paid per day (8h / 4h / 1h intervals compare), averaged over 3 days.
      return n ? sum / 3 : null
    }
    case 'vchg': {
      if (d < 30) return null
      let a7 = 0
      let a30 = 0
      for (let k = d - 29; k <= d; k++) {
        const v = s.qvol[k]
        if (!(v >= 0)) return null
        a30 += v / 30
        if (k > d - 7) a7 += v / 7
      }
      return a7 > 0 && a30 > 0 ? Math.log(a7 / a30) : null
    }
  }
}

/** Trailing beta of a coin's daily returns to BTC's over `n` days ending at d. */
export function trailingBeta(ret: Float64Array, btc: Float64Array, d: number, n = 60): number | null {
  if (d - n + 1 < 1) return null
  const y = ret.subarray(d - n + 1, d + 1)
  const x = btc.subarray(d - n + 1, d + 1)
  let ok = 0
  for (let k = 0; k < n; k++) if (Number.isFinite(y[k]) && Number.isFinite(x[k])) ok++
  return ok >= n * 0.8 ? beta(y, x) : null
}
