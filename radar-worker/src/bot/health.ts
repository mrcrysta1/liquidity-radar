// Strategy health: is a strategy still behaving like its research said it
// would? Pure functions (tested in test/bot-health.test.ts); the bot feeds them
// every closed real and shadow trade of a strategy and stores the record in
// bot_state 'strategy:<id>'.
//
//   live       real orders. Shadow trades (signals it could not take for real)
//              count too.
//   probation  still real orders, at half the risk per trade: the rolling
//              30-trade expectancy is under its band's 5th percentile, or the
//              drawdown in R from its peak (over the last 100 trades of the
//              segment) is over the 95th.
//   shadow     paper trades only. A live strategy is demoted when the rolling
//              30-trade expectancy falls under the 1st percentile or the
//              drawdown passes the 99th. It is promoted back only after at
//              least 30 new shadow trades since the demotion with a positive
//              expectancy and a drawdown within the 95th percentile.
//              Only a strategy configured live is ever promoted: one
//              configured shadow (BOT_STRATEGIES) stays paper-only until the
//              owner changes the setting, and is moved back if it went live.
//
// Shadow trades count in every state, so a demoted strategy can earn its way
// back. `stats.indep` reports the same trades as independent decisions (trades
// decided on one candle, or one day, ride the same market move); it is a
// report only and does not move a strategy between states.
// A strategy without bands is never moved automatically (no demotion and,
// above all, no promotion): it stays as configured.
//
// Performance makes a strategy *eligible*; only BOT_STRATEGIES *permits* real
// orders. Health may move a strategy configured live between live, probation
// and shadow, never above live. A strategy configured shadow stays shadow
// whatever its results: when it would qualify for live, the record says so
// (`eligible`) and someone has to approve it in BOT_STRATEGIES.

export type StrategyState = 'live' | 'probation' | 'shadow'

/** Research figures for a strategy, in R per trade (net of costs). */
export interface HealthBands {
  /** Expected expectancy. */
  expR: number
  /** Rolling 30-trade expectancy: 5th and 1st percentile. */
  roll30P5: number
  roll30P1: number
  /** Drawdown in R from a peak: 95th and 99th percentile. */
  ddP95: number
  ddP99: number
}

/** A closed trade of the strategy. */
export interface Outcome {
  /** Close time, ms. */
  t: number
  /** R after costs. */
  r: number
  kind: 'real' | 'shadow'
  /** The decision candle's open time, ms (bar_time); clusters for `independence`. */
  bar?: number
}

/** The trades as independent decisions: cluster-robust mean and 95% range. */
export interface Independence {
  n: number
  /** Distinct decision candles and UTC days. */
  candles: number
  days: number
  /** What the trades are worth as independent ones: the smaller of the candle- and day-clustered estimates. */
  eff: number
  expR: number | null
  lo: number | null
  hi: number | null
}

export interface Transition {
  t: number
  from: StrategyState
  to: StrategyState
  reason: string
}

export interface HealthStats {
  real: number
  shadow: number
  /** Mean R of every closed trade. */
  expR: number | null
  /** Mean R of the last 30 (null with fewer). */
  roll30: number | null
  /** Drawdown in R from the peak, over the last 100 trades of the current segment (since it went live, or since its demotion). */
  ddR: number
  maxDdR: number
  /** Trades and mean R in the current segment. */
  segN: number
  segExpR: number | null
  /** Every closed trade as independent decisions (report only). */
  indep: Independence
}

export interface HealthRecord {
  id: string
  /** Set by the bot when it stores the record (strategies.ts refreshHealth), for the website. */
  name?: string
  /** 1 = first in BOT_STRATEGIES: first claim on a market's one real position. */
  priority?: number
  state: StrategyState
  /** The state BOT_STRATEGIES gave it; a change there resets the record to it. */
  configured: 'live' | 'shadow'
  /** When the current state began. */
  since: number
  /** Start of the current segment: going live (config or promotion) or the demotion. Probation keeps it. */
  segmentStart: number
  hasBands: boolean
  /**
   * Configured shadow only: its shadow trades meet the promotion test, but it
   * stays shadow until BOT_STRATEGIES says live. Absent in older records.
   */
  eligible?: boolean
  /** Why it is eligible, and since when (kept while it stays eligible). */
  eligibleReason?: string
  eligibleSince?: number
  stats: HealthStats
  /** Newest last, at most HEALTH.historyMax. */
  history: Transition[]
  updated: number
}

export const HEALTH = { window: 30, minRecover: 30, historyMax: 50, ddWindow: 100, probationRisk: 0.5 }

/** Risk per trade multiplier for a strategy in this state: probation trades at half risk. */
export const riskScale = (s: StrategyState): number => (s === 'probation' ? HEALTH.probationRisk : 1)

/** May a strategy in this state place real orders? */
export const isLive = (s: StrategyState): boolean => s === 'live' || s === 'probation'

const RANK: Record<StrategyState, number> = { shadow: 0, probation: 1, live: 2 }

/** The state, but never more permissive than the configured one (shadow < probation < live). */
export const clampState = (s: StrategyState, configured: 'live' | 'shadow'): StrategyState => (RANK[s] > RANK[configured] ? configured : s)

const mean = (r: number[]) => (r.length ? r.reduce((a, x) => a + x, 0) / r.length : null)

/** Mean of the last n (null when there are fewer than n). */
export function rollingExp(r: number[], n = HEALTH.window): number | null {
  return r.length >= n ? mean(r.slice(-n)) : null
}

/** Drawdown of the cumulative R curve: now (from the running peak) and the worst, both >= 0. */
export function drawdownR(r: number[]): { current: number; max: number } {
  let cum = 0
  let peak = 0
  let max = 0
  for (const x of r) {
    cum += x
    if (cum > peak) peak = cum
    if (peak - cum > max) max = peak - cum
  }
  return { current: peak - cum, max }
}

/** Cluster-robust (sandwich, G / (G − 1)) standard error and effective sample size of the mean of r over groups of `key`. */
function clusterSe(o: Outcome[], key: (x: Outcome) => number, m: number): { groups: number; se: number | null; eff: number } {
  const n = o.length
  const g = new Map<number, number>()
  for (const x of o) g.set(key(x), (g.get(key(x)) ?? 0) + x.r - m)
  const G = g.size
  const naive = o.reduce((a, x) => a + (x.r - m) ** 2, 0)
  let robust = 0
  for (const s of g.values()) robust += s * s
  const eff = robust > 0 ? Math.max(1, Math.min(n, Math.round((n * naive) / robust))) : naive > 0 ? n : G
  const se = G > 1 && robust > 0 ? Math.sqrt((robust / n ** 2) * (G / (G - 1))) : null
  return { groups: G, se, eff }
}

const DAY_MS = 86_400_000
/** Fewer groups than this and a cluster-robust range is too optimistic to show. */
export const MIN_GROUPS = 10

/**
 * Closed trades as independent decisions. Trades decided on the same candle
 * (all markets breaking out on one BTC move) or the same UTC day are grouped;
 * the more conservative grouping sets the effective count and the 95% range.
 * A trade without a decision candle is its own group. No range until there
 * are at least MIN_GROUPS candles and days: with fewer clusters the estimate
 * understates the uncertainty.
 */
export function independence(outcomes: Outcome[]): Independence {
  const n = outcomes.length
  if (!n) return { n: 0, candles: 0, days: 0, eff: 0, expR: null, lo: null, hi: null }
  const m = outcomes.reduce((a, x) => a + x.r, 0) / n
  let solo = -1
  const candle = (x: Outcome) => x.bar ?? solo--
  const byCandle = clusterSe(outcomes, candle, m)
  solo = -1
  const byDay = clusterSe(outcomes, (x) => (x.bar != null ? Math.floor(x.bar / DAY_MS) : solo--), m)
  const worst = [byCandle, byDay].filter((c) => c.se != null).sort((a, b) => b.se! - a.se!)[0]
  const se = Math.min(byCandle.groups, byDay.groups) >= MIN_GROUPS ? (worst?.se ?? null) : null
  return {
    n,
    candles: byCandle.groups,
    days: byDay.groups,
    eff: Math.min(byCandle.eff, byDay.eff),
    expR: m,
    lo: se == null ? null : m - 1.96 * se,
    hi: se == null ? null : m + 1.96 * se,
  }
}

const f = (x: number) => (x >= 0 ? '+' : '') + x.toFixed(2) + 'R'

/**
 * The next health record of a strategy from all its closed trades (any order).
 * `transition` is set when the state changed (bot_events gets one line per transition).
 */
export function evaluateHealth(
  prev: HealthRecord | null,
  slot: { id: string; state: 'live' | 'shadow' },
  outcomes: Outcome[],
  bands: HealthBands | undefined,
  now: number,
): { record: HealthRecord; transition: Transition | null } {
  const all = [...outcomes].sort((a, b) => a.t - b.t)
  const history = prev?.history ?? []
  // The state as it stands; `move` changes it and records why.
  const cur: { state: StrategyState; since: number; segmentStart: number; transition: Transition | null } = prev && prev.configured === slot.state
    ? { state: prev.state, since: prev.since, segmentStart: prev.segmentStart, transition: null }
    : // First run, or the configuration was changed on purpose: start as configured.
      { state: prev?.state ?? slot.state, since: prev?.since ?? now, segmentStart: now, transition: null }
  const move = (to: StrategyState, reason: string) => {
    cur.transition = { t: now, from: cur.state, to, reason }
    cur.state = to
    cur.since = now
  }
  if (cur.state !== slot.state && (!prev || prev.configured !== slot.state)) move(slot.state, `configured ${slot.state} (BOT_STRATEGIES)`)
  // A stored state above the configured one (e.g. a record from before promotion was capped): back down.
  else if (clampState(cur.state, slot.state) !== cur.state) {
    move(clampState(cur.state, slot.state), `configured ${slot.state} (BOT_STRATEGIES): real orders need explicit approval there`)
    cur.segmentStart = now
  }
  let eligible: string | null = null
  const r = all.map((o) => o.r)
  const roll30 = rollingExp(r)
  const seg = all.filter((o) => o.t > cur.segmentStart).map((o) => o.r)
  // The bands are drawdowns within 100 trades: judged on the last 100 of the segment.
  const dd = drawdownR(seg.slice(-HEALTH.ddWindow))
  const segExp = mean(seg)
  if (bands && !cur.transition) {
    if (isLive(cur.state)) {
      if (roll30 != null && roll30 < bands.roll30P1) {
        move('shadow', `rolling ${HEALTH.window}-trade expectancy ${f(roll30)} < p1 ${f(bands.roll30P1)}`)
        cur.segmentStart = now
      } else if (dd.current > bands.ddP99) {
        move('shadow', `drawdown ${dd.current.toFixed(1)}R > p99 ${bands.ddP99}R`)
        cur.segmentStart = now
      } else {
        const warn: string[] = []
        if (roll30 != null && roll30 < bands.roll30P5) warn.push(`rolling ${HEALTH.window}-trade expectancy ${f(roll30)} < p5 ${f(bands.roll30P5)}`)
        if (dd.current > bands.ddP95) warn.push(`drawdown ${dd.current.toFixed(1)}R > p95 ${bands.ddP95}R`)
        if (warn.length && cur.state === 'live') move('probation', warn.join('; '))
        else if (!warn.length && cur.state === 'probation') move('live', 'back within its bands')
      }
    } else if (
      seg.length >= HEALTH.minRecover &&
      segExp != null &&
      segExp > 0 &&
      dd.max <= bands.ddP95 &&
      // Not straight back out: the rolling window must also clear the demotion line.
      !(roll30 != null && roll30 < bands.roll30P1)
    ) {
      const why = `${seg.length} shadow trades since ${prev?.history.at(-1)?.to === 'shadow' ? 'the demotion' : 'it started'}: ${f(segExp)}/trade, max drawdown ${dd.max.toFixed(1)}R ≤ p95 ${bands.ddP95}R`
      if (slot.state === 'live') {
        move('live', why)
        cur.segmentStart = now
      } else eligible = `would qualify for live — needs explicit approval in BOT_STRATEGIES (${why})`
    }
  }
  const segNow = all.filter((o) => o.t > cur.segmentStart).map((o) => o.r)
  const ddNow = drawdownR(segNow.slice(-HEALTH.ddWindow))
  const record: HealthRecord = {
    id: slot.id,
    state: cur.state,
    configured: slot.state,
    since: cur.since,
    segmentStart: cur.segmentStart,
    hasBands: !!bands,
    eligible: !!eligible,
    ...(eligible ? { eligibleReason: eligible, eligibleSince: prev?.eligible && prev.eligibleSince != null ? prev.eligibleSince : now } : {}),
    stats: {
      real: all.filter((o) => o.kind === 'real').length,
      shadow: all.filter((o) => o.kind === 'shadow').length,
      expR: mean(r),
      roll30,
      ddR: ddNow.current,
      maxDdR: ddNow.max,
      segN: segNow.length,
      segExpR: mean(segNow),
      indep: independence(all),
    },
    history: cur.transition ? [...history, cur.transition].slice(-HEALTH.historyMax) : history,
    updated: now,
  }
  return { record, transition: cur.transition }
}
