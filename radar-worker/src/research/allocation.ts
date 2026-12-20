// Strategy allocation research (docs/research/strategy-allocation-plan-2026-12-20.md):
// how a fixed total risk budget is split between strategies. Pure (tested in
// test/research-allocation.test.ts).
//
//   weights    w_s ≥ 0, Σ w_s = 1; a trade of strategy s adds w_s × r (r: net R
//              at unit risk) to the portfolio. Recomputed once a day at 00:00
//              UTC from trades that EXITED before that instant only; a trade
//              uses the weights of its entry day and keeps them.
//   bounds     each strategy within [lo, hi] (water-filling: clip, hand the
//              excess to the free strategies in proportion, repeat).
//   allocators equal, fixed (F1 only), Thompson sampling with time forgetting,
//              exponential weights (Hedge) on trailing R, inverse volatility.

export const DAY = 86_400_000

/** A strategy's trade at unit risk: strategy index, entry and exit time (ms), net R. */
export interface AllocTrade {
  s: number
  t: number
  tExit: number
  r: number
}

/** An allocator learns only from what `observe` hands it (closed trades), and answers weights for a decision time. */
export interface Allocator {
  name: string
  observe(x: AllocTrade): void
  weights(now: number): number[]
}

/** Weights summing to 1 within [lo, hi] each, as close to `raw`'s proportions as the bounds allow. */
export function project(raw: number[], lo = 0, hi = 1): number[] {
  const k = raw.length
  if (!k) return []
  if (lo * k > 1 + 1e-12 || hi * k < 1 - 1e-12) throw new Error(`bounds [${lo}, ${hi}] cannot hold ${k} weights summing to 1`)
  const base = raw.map((x) => (Number.isFinite(x) && x > 0 ? x : 0))
  const w = new Array<number>(k).fill(0)
  const fixed = new Array<boolean>(k).fill(false)
  for (let iter = 0; iter <= k; iter++) {
    const left = 1 - w.reduce((a, x, i) => a + (fixed[i] ? x : 0), 0)
    const free = base.map((_, i) => i).filter((i) => !fixed[i])
    if (!free.length) break
    const sum = free.reduce((a, i) => a + base[i], 0)
    for (const i of free) w[i] = sum > 0 ? (left * base[i]) / sum : left / free.length
    let moved = false
    for (const i of free) {
      if (w[i] > hi + 1e-12) {
        w[i] = hi
        fixed[i] = true
        moved = true
      } else if (w[i] < lo - 1e-12) {
        w[i] = lo
        fixed[i] = true
        moved = true
      }
    }
    if (!moved) break
  }
  return w
}

/** Fixed weights (equal: 1/k each; F1 only: [1, 0, …]). */
export function fixedAllocator(name: string, w: number[]): Allocator {
  return { name, observe() {}, weights: () => [...w] }
}

/** Seeded uniform PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface ThompsonOpts {
  k: number
  halfLifeDays: number
  /** Prior: mean 0, worth this many trades. */
  priorN?: number
  draws?: number
  seed?: number
  lo?: number
  hi?: number
}

/**
 * Thompson sampling: per strategy a Normal posterior on its mean R per trade,
 * each closed trade weighted 0.5^(age / half-life); weights = the share of
 * posterior draws in which the strategy has the highest mean, then bounds.
 */
export function thompson(o: ThompsonOpts): Allocator {
  const priorN = o.priorN ?? 30
  const draws = o.draws ?? 2000
  const rand = rng(o.seed ?? 20261220)
  const hl = o.halfLifeDays * DAY
  const seen: AllocTrade[][] = Array.from({ length: o.k }, () => [])
  const gauss = () => {
    const u = Math.max(rand(), 1e-12)
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())
  }
  return {
    name: `thompson(H=${o.halfLifeDays}d)`,
    observe: (x) => void seen[x.s].push(x),
    weights(now) {
      const mu: number[] = []
      const sd: number[] = []
      for (let s = 0; s < o.k; s++) {
        let n = 0
        let sr = 0
        let sr2 = 0
        for (const x of seen[s]) {
          const d = 0.5 ** ((now - x.tExit) / hl)
          n += d
          sr += d * x.r
          sr2 += d * x.r * x.r
        }
        const m = n > 0 ? sr / n : 0
        const v = n >= 2 ? Math.max(sr2 / n - m * m, 1e-6) : 1
        mu.push(sr / (n + priorN))
        sd.push(Math.sqrt(v / (n + priorN)))
      }
      const wins = new Array<number>(o.k).fill(0)
      for (let j = 0; j < draws; j++) {
        let best = 0
        let bv = -Infinity
        for (let s = 0; s < o.k; s++) {
          const v = mu[s] + sd[s] * gauss()
          if (v > bv) {
            bv = v
            best = s
          }
        }
        wins[best]++
      }
      return project(wins, o.lo ?? 0, o.hi ?? 0.5)
    },
  }
}

export interface HedgeOpts {
  k: number
  eta: number
  windowDays?: number
  lo?: number
  hi?: number
}

/** Exponential weights: w_s ∝ exp(η × the strategy's net R over trades closed in the trailing window), then bounds. */
export function hedge(o: HedgeOpts): Allocator {
  const win = (o.windowDays ?? 90) * DAY
  const seen: AllocTrade[] = []
  return {
    name: `hedge(η=${o.eta})`,
    observe: (x) => void seen.push(x),
    weights(now) {
      const R = new Array<number>(o.k).fill(0)
      for (const x of seen) if (x.tExit >= now - win && x.tExit < now) R[x.s] += x.r
      const top = Math.max(...R.map((v) => o.eta * v))
      return project(R.map((v) => Math.exp(o.eta * v - top)), o.lo ?? 0, o.hi ?? 0.5)
    },
  }
}

export interface InvVolOpts {
  k: number
  windowDays: number
  lo?: number
  hi?: number
}

/** Inverse volatility: w_s ∝ 1 / std of the strategy's daily R (by exit day, empty days 0) over the trailing window, then bounds. */
export function invVol(o: InvVolOpts): Allocator {
  const daily: Array<Map<number, number>> = Array.from({ length: o.k }, () => new Map())
  return {
    name: `invvol(W=${o.windowDays}d)`,
    observe(x) {
      const d = Math.floor(x.tExit / DAY)
      daily[x.s].set(d, (daily[x.s].get(d) ?? 0) + x.r)
    },
    weights(now) {
      const end = Math.floor(now / DAY)
      const n = o.windowDays
      const sig = daily.map((m) => {
        let s1 = 0
        let s2 = 0
        for (const [d, v] of m) {
          if (d < end - n || d >= end) continue
          s1 += v
          s2 += v * v
        }
        const mean = s1 / n
        return Math.sqrt(Math.max(s2 / n - mean * mean, 0))
      })
      const pos = sig.filter((v) => v > 0)
      if (!pos.length) return project(new Array(o.k).fill(1), o.lo ?? 0, o.hi ?? 0.5)
      const floor = Math.min(...pos)
      return project(sig.map((v) => 1 / (v > 0 ? v : floor)), o.lo ?? 0, o.hi ?? 0.5)
    },
  }
}

export interface SimResult {
  /** Weights in force on each UTC day (day index = floor(ms / DAY)). */
  days: Map<number, number[]>
  /** Every trade with the weight it was taken at. */
  booked: Array<AllocTrade & { w: number }>
}

/**
 * Walks day by day from the first entry to the last: at each day's 00:00 the
 * allocator first observes every trade that exited before that instant (and
 * nothing else), then sets the day's weights; trades entered that day use them.
 */
export function simulate(trades: AllocTrade[], alloc: Allocator): SimResult {
  const days = new Map<number, number[]>()
  const booked: SimResult['booked'] = []
  if (!trades.length) return { days, booked }
  const byExit = [...trades].sort((a, b) => a.tExit - b.tExit)
  const byEntry = [...trades].sort((a, b) => a.t - b.t)
  const d0 = Math.floor(byEntry[0].t / DAY)
  const d1 = Math.floor(byEntry[byEntry.length - 1].t / DAY)
  let ix = 0
  let ie = 0
  for (let d = d0; d <= d1; d++) {
    const now = d * DAY
    while (ix < byExit.length && byExit[ix].tExit < now) alloc.observe(byExit[ix++])
    const w = alloc.weights(now)
    days.set(d, w)
    while (ie < byEntry.length && byEntry[ie].t < now + DAY) {
      const x = byEntry[ie++]
      booked.push({ ...x, w: w[x.s] })
    }
  }
  return { days, booked }
}

export interface PeriodStats {
  trades: number
  exposure: number
  totalR: number
  maxDdR: number
  retDd: number | null
  bestMonth: string | null
  bestMonthR: number
  /** Without the single best calendar month (by exit). */
  exBest: { totalR: number; maxDdR: number; retDd: number | null }
  /** Mean over months of Σ_days Σ_s |Δw_s| / 2. */
  turnover: number
  avgWeights: number[]
  months: Record<string, number>
}

const month = (t: number) => new Date(t).toISOString().slice(0, 7)

function curve(xs: Array<{ tExit: number; v: number }>): { totalR: number; maxDdR: number } {
  let cum = 0
  let peak = 0
  let dd = 0
  for (const x of [...xs].sort((a, b) => a.tExit - b.tExit)) {
    cum += x.v
    peak = Math.max(peak, cum)
    dd = Math.max(dd, peak - cum)
  }
  return { totalR: cum, maxDdR: dd }
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : null)

/** A period's results: trades entered in [from, to) (and, if given, exited before exitBefore); weights of the days in [from, to). */
export function periodStats(sim: SimResult, k: number, from: number, to: number, exitBefore = Infinity): PeriodStats {
  const xs = sim.booked.filter((x) => x.t >= from && x.t < to && x.tExit < exitBefore).map((x) => ({ tExit: x.tExit, v: x.w * x.r, w: x.w }))
  const c = curve(xs)
  const months: Record<string, number> = {}
  for (const x of xs) months[month(x.tExit)] = (months[month(x.tExit)] ?? 0) + x.v
  let bestMonth: string | null = null
  for (const [m, v] of Object.entries(months)) if (bestMonth == null || v > months[bestMonth]) bestMonth = m
  const ex = curve(xs.filter((x) => month(x.tExit) !== bestMonth))
  const dayKeys = [...sim.days.keys()].filter((d) => d * DAY >= from && d * DAY < to).sort((a, b) => a - b)
  const turn = new Map<string, number>()
  const avg = new Array<number>(k).fill(0)
  let prev: number[] | null = sim.days.get((dayKeys[0] ?? 0) - 1) ?? null
  for (const d of dayKeys) {
    const w = sim.days.get(d)!
    for (let s = 0; s < k; s++) avg[s] += w[s] / dayKeys.length
    const m = month(d * DAY)
    const dv = prev ? w.reduce((a, x, s) => a + Math.abs(x - prev![s]), 0) / 2 : 0
    turn.set(m, (turn.get(m) ?? 0) + dv)
    prev = w
  }
  const tv = [...turn.values()]
  return {
    trades: xs.length,
    exposure: xs.reduce((a, x) => a + x.w, 0),
    totalR: c.totalR,
    maxDdR: c.maxDdR,
    retDd: ratio(c.totalR, c.maxDdR),
    bestMonth,
    bestMonthR: bestMonth ? months[bestMonth] : 0,
    exBest: { ...ex, retDd: ratio(ex.totalR, ex.maxDdR) },
    turnover: tv.length ? tv.reduce((a, x) => a + x, 0) / tv.length : 0,
    avgWeights: avg,
    months,
  }
}

export const TURNOVER_MAX = 0.25

/** The plan's pass criteria for a candidate against A (equal) and B (F1 only), unseen period. */
export function passes(c: PeriodStats, eq: PeriodStats, f1: PeriodStats): { pass: boolean; checks: Array<[boolean, string]> } {
  const gt = (a: number | null, b: number | null) => a != null && (b == null || a > b)
  const f = (x: number | null) => (x == null ? 'n/a' : x.toFixed(2))
  const checks: Array<[boolean, string]> = [
    [gt(c.retDd, eq.retDd) && gt(c.retDd, f1.retDd), `return/DD ${f(c.retDd)} vs equal ${f(eq.retDd)}, F1 only ${f(f1.retDd)}`],
    [c.totalR >= f1.totalR, `total R ${c.totalR.toFixed(1)} vs F1 only ${f1.totalR.toFixed(1)}`],
    [gt(c.exBest.retDd, eq.exBest.retDd) && gt(c.exBest.retDd, f1.exBest.retDd), `without best month: return/DD ${f(c.exBest.retDd)} vs equal ${f(eq.exBest.retDd)}, F1 only ${f(f1.exBest.retDd)}`],
    [c.turnover <= TURNOVER_MAX, `monthly turnover ${c.turnover.toFixed(3)} (max ${TURNOVER_MAX})`],
  ]
  return { pass: checks.every(([ok]) => ok), checks }
}
