// Weekly bot report (scripts/weekly-report.ts, .github/workflows/bot-weekly-report.yml):
// once a week, what went well, what went badly and what to do next, posted to
// BOT_ALERT_WEBHOOK (Discord).
//
//   loadWeekly        reads the bot's tables for the 7 days before `now` (and
//                     the 7 before those, for comparison; 30 days of closed
//                     trades for the paper-vs-F1 check). Read-only: SELECTs
//                     only, a table not created yet reads as empty.
//   buildWeeklyStats  pure: the rows → WeeklyStats.
//   judge             pure: deterministic rules → good / bad / suggestions.
//   formatWeekly      pure: WeeklyStats → Discord messages, each ≤ maxLen.
//
// Nothing here changes how the bot trades or any of its state.
import type { Db } from '../db.ts'
import { F1_HEALTH } from './strategies.ts'

const DAY = 86_400_000
const WEEK = 7 * DAY

/** F1's research expectancy (docs/research): ~+0.2R/trade by design, ~+0.03R/trade over 2025–26. */
export const F1_RESEARCH = { designR: 0.2, recentR: 0.03 }

export const WEEKLY_RULES = {
  /** Heartbeat older than this (min) = the bot is not running (same as the watchdog). */
  staleMin: 30,
  /** Newest backup older than this (days) = the weekly backup step is not working. */
  backupMaxDays: 8,
  /** A paper strategy needs this many trades in 30 days before it is compared with F1. */
  paperMinTrades: 20,
  /** Errors "up" = at least this many and at least errorsUpX × the previous week. */
  errorsMin: 5,
  errorsUpX: 2,
  /** Drawdown worth a warning: this share of MAX_DRAWDOWN. */
  ddWarnShare: 0.5,
  /** Average entry slippage worth a warning (bps). */
  slippageWarnBps: 10,
  maxSuggestions: 5,
}

export interface WeeklyInput {
  now: number
  /** MAX_DRAWDOWN as a fraction (bot default 0.15). */
  maxDrawdown: number
  /** Closed real and shadow trades with a close time in the last 30 days. */
  trades: Array<{ strategy: string; kind: 'real' | 'shadow'; symbol: string; closedAt: number; r: number; pnl: number | null }>
  /** Real trades opened in the last 7 days (journal checks). */
  opened: Array<{ strategy: string; symbol: string; openedAt: number; slippageBps: number | null; planned: boolean; decision: string | null }>
  /** R of F1's latest closed trades (real + shadow), newest first, up to 50. */
  f1Recent: number[]
  openPositions: Array<{ symbol: string; strategy: string }>
  equity: { now: number | null; weekStart: number | null; peak: number | null }
  /** Heartbeat time, ms. */
  heartbeat: number | null
  risk: { halted: boolean; haltReason: string } | null
  controlEnabled: boolean | null
  /** bot_state 'strategy:<id>' records. */
  strategies: Array<{ id: string; state: string; configured: string; eligible: boolean }>
  /** Errors, halts and strategy lines of the last 14 days. */
  events: Array<{ t: number; level: string; symbol: string | null; msg: string }>
  backupAt: number | null
  /** Models created or promoted in the last 7 days. */
  models: Array<{ symbol: string; role: string; createdAt: number; promotedAt: number | null }>
}

export interface StratWeek {
  strategy: string
  n: number
  wins: number
  sumR: number
  avgR: number | null
}

export interface PaperWeek extends StratWeek {
  state: string
  /** Last 30 days (shadow trades). */
  n30: number
  avg30: number | null
  /** n30 ≥ paperMinTrades and avg30 above live F1's (positive). */
  beatsF1: boolean
  eligible: boolean
}

export interface WeeklyStats {
  from: number
  to: number
  maxDrawdown: number
  equity: { now: number | null; change: number | null; changePct: number | null; peak: number | null; ddPct: number | null }
  live: Array<StratWeek & { pnl: number; state: string }>
  paper: PaperWeek[]
  /** F1 over the last 30 days (real + shadow), the reference for the paper check. */
  f1: { n30: number; avg30: number | null; ref: number; refFrom: 'f1-30d' | 'research'; recentN: number; roll30: number | null; roll50: number | null }
  openPositions: Array<{ symbol: string; strategy: string }>
  heartbeatAgeMin: number | null
  halted: { now: boolean; reason: string }
  controlEnabled: boolean | null
  halts: string[]
  transitions: string[]
  errors: { n: number; prev: number; top: { msg: string; n: number } | null }
  backupAgeDays: number | null
  models: { mlRuns: boolean; trained: number; challengers: number; promoted: number }
  slippage: { entries: number; unknown: number; avgBps: number | null }
  vol: { n: number; min: number; max: number; avg: number } | null
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const isLiveState = (s: string) => s === 'live' || s === 'probation'
/** Same normalisation as the daily report: numbers do not split an error into many. */
const errKey = (m: string) => m.replace(/\d+(\.\d+)?/g, '#').slice(0, 120)

function stratWeek(strategy: string, rs: number[]): StratWeek {
  const sumR = rs.reduce((a, b) => a + b, 0)
  return { strategy, n: rs.length, wins: rs.filter((r) => r > 0).length, sumR, avgR: rs.length ? sumR / rs.length : null }
}

export function buildWeeklyStats(i: WeeklyInput): WeeklyStats {
  const from = i.now - WEEK
  const prevFrom = from - WEEK
  const month = i.now - 30 * DAY
  const inWeek = (t: number) => t >= from && t < i.now
  const week = i.trades.filter((t) => inWeek(t.closedAt))
  const rec = new Map(i.strategies.map((s) => [s.id, s]))

  // Live: a strategy whose record says live/probation, or that closed a real trade this week.
  const liveIds = new Set([...i.strategies.filter((s) => isLiveState(s.state)).map((s) => s.id), ...week.filter((t) => t.kind === 'real').map((t) => t.strategy)])
  const live = [...liveIds].sort().map((id) => {
    const real = week.filter((t) => t.kind === 'real' && t.strategy === id)
    return { ...stratWeek(id, real.map((t) => t.r)), pnl: real.reduce((a, t) => a + (t.pnl ?? 0), 0), state: rec.get(id)?.state ?? 'live' }
  })

  const f1Month = i.trades.filter((t) => t.strategy === 'f1' && t.closedAt >= month).map((t) => t.r)
  const f1Avg30 = mean(f1Month)
  const useF1 = f1Month.length >= 10 && f1Avg30 != null
  const ref = useF1 ? f1Avg30! : F1_HEALTH.expR
  const roll = (n: number) => (i.f1Recent.length >= n ? mean(i.f1Recent.slice(0, n)) : null)

  // Paper: every other strategy with a record or a shadow trade in 30 days.
  const paperIds = new Set([
    ...i.strategies.filter((s) => !isLiveState(s.state)).map((s) => s.id),
    ...i.trades.filter((t) => t.kind === 'shadow' && t.closedAt >= month).map((t) => t.strategy),
  ])
  for (const id of liveIds) paperIds.delete(id)
  const paper = [...paperIds].sort().map((id) => {
    const sh = i.trades.filter((t) => t.kind === 'shadow' && t.strategy === id)
    const m = sh.filter((t) => t.closedAt >= month).map((t) => t.r)
    const avg30 = mean(m)
    return {
      ...stratWeek(id, sh.filter((t) => inWeek(t.closedAt)).map((t) => t.r)),
      state: rec.get(id)?.state ?? 'shadow',
      n30: m.length,
      avg30,
      beatsF1: m.length >= WEEKLY_RULES.paperMinTrades && avg30 != null && avg30 > 0 && avg30 > ref,
      eligible: rec.get(id)?.eligible ?? false,
    }
  })

  const evWeek = i.events.filter((e) => inWeek(e.t))
  const errs = evWeek.filter((e) => e.level === 'error')
  const counts = new Map<string, number>()
  for (const e of errs) counts.set(errKey(e.msg), (counts.get(errKey(e.msg)) ?? 0) + 1)
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]

  const eq = i.equity
  const change = eq.now != null && eq.weekStart != null ? eq.now - eq.weekStart : null
  const peak = eq.peak != null && eq.now != null ? Math.max(eq.peak, eq.now) : eq.peak

  const journaled = i.opened.filter((o) => o.planned)
  const known = journaled.map((o) => o.slippageBps).filter((v): v is number => v != null && Number.isFinite(v))
  const mults: number[] = []
  for (const o of i.opened) {
    const m = /risk ×([\d.]+) \([^)]*vol sizing/.exec(o.decision ?? '')
    if (m && Number.isFinite(Number(m[1]))) mults.push(Number(m[1]))
  }

  const models = i.models
  return {
    from,
    to: i.now,
    maxDrawdown: i.maxDrawdown,
    equity: {
      now: eq.now,
      change,
      changePct: change != null && eq.weekStart ? (change / eq.weekStart) * 100 : null,
      peak,
      ddPct: peak && eq.now != null ? (1 - eq.now / peak) * 100 : null,
    },
    live,
    paper,
    f1: { n30: f1Month.length, avg30: f1Avg30, ref, refFrom: useF1 ? 'f1-30d' : 'research', recentN: i.f1Recent.length, roll30: roll(30), roll50: roll(50) },
    openPositions: i.openPositions,
    heartbeatAgeMin: i.heartbeat == null ? null : (i.now - i.heartbeat) / 60_000,
    halted: { now: !!i.risk?.halted, reason: i.risk?.haltReason ?? '' },
    controlEnabled: i.controlEnabled,
    halts: evWeek.filter((e) => /^entries halted — /.test(e.msg)).map((e) => e.msg.replace(/^entries halted — /, '')),
    transitions: evWeek.filter((e) => /^strategy [\w-]+: ((live|probation|shadow) → |eligible)/.test(e.msg)).map((e) => e.msg.replace(/^strategy /, '')),
    errors: { n: errs.length, prev: i.events.filter((e) => e.level === 'error' && e.t >= prevFrom && e.t < from).length, top: top ? { msg: top[0], n: top[1] } : null },
    backupAgeDays: i.backupAt == null ? null : (i.now - i.backupAt) / DAY,
    models: {
      mlRuns: rec.has('ml') || i.trades.some((t) => t.strategy === 'ml'),
      trained: models.filter((m) => inWeek(m.createdAt)).length,
      challengers: models.filter((m) => inWeek(m.createdAt) && m.role === 'challenger').length,
      promoted: models.filter((m) => m.promotedAt != null && inWeek(m.promotedAt)).length,
    },
    slippage: { entries: journaled.length, unknown: journaled.length - known.length, avgBps: mean(known) },
    vol: mults.length ? { n: mults.length, min: Math.min(...mults), max: Math.max(...mults), avg: mean(mults)! } : null,
  }
}

// ---- rules -------------------------------------------------------------------------

const sR = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + 'R'
const pct = (v: number) => v.toFixed(1) + '%'
const up = (s: string) => s.toUpperCase()

export interface Verdict {
  good: string[]
  bad: string[]
  suggestions: string[]
}

/** Deterministic rules on the stats. Read-only: it only describes. */
export function judge(s: WeeklyStats): Verdict {
  const good: string[] = []
  const bad: string[] = []
  // [priority, text]: lower first; at most WEEKLY_RULES.maxSuggestions.
  const sug: Array<[number, string]> = []
  const R = WEEKLY_RULES

  // Is it running?
  if (s.heartbeatAgeMin == null) {
    bad.push('no heartbeat recorded')
    sug.push([0, 'No heartbeat at all — check that the Trading bot workflow is running.'])
  } else if (s.heartbeatAgeMin > R.staleMin) {
    bad.push(`heartbeat is stale: ${Math.round(s.heartbeatAgeMin)} min old`)
    sug.push([0, `Bot silent for ${Math.round(s.heartbeatAgeMin)} min — check Actions → Trading bot and restart it.`])
  } else good.push(`bot running (heartbeat ${Math.round(s.heartbeatAgeMin)} min old)`)

  if (s.controlEnabled === false) {
    bad.push('entries switched off (bot_state control)')
    sug.push([1, 'Entries are switched off — turn control back on if that was not on purpose.'])
  }
  if (s.halted.now) {
    bad.push(`entries halted now: ${s.halted.reason || 'no reason recorded'}`)
    sug.push([1, `Entries halted (${s.halted.reason || '?'}) — review the losses, then reset with \`npm run reset-risk\`.`])
  }
  if (s.halts.length) bad.push(`${s.halts.length} halt(s) this week: ${s.halts.slice(0, 2).join('; ')}`)
  else if (!s.halted.now) good.push('no halts or kill switch')

  // Strategy state changes.
  for (const t of s.transitions) {
    if (/→ (shadow|probation)\b/.test(t)) bad.push('strategy ' + t)
    else good.push('strategy ' + t)
  }

  // Money.
  const real = s.live.reduce((a, x) => ({ n: a.n + x.n, sumR: a.sumR + x.sumR }), { n: 0, sumR: 0 })
  if (real.n) (real.sumR >= 0 ? good : bad).push(`real trades ${sR(real.sumR)} over ${real.n} trade(s)`)
  if (s.equity.ddPct == null) bad.push('equity unknown: drawdown not checked')
  else {
    const lim = s.maxDrawdown * 100
    if (s.equity.ddPct >= lim * R.ddWarnShare) {
      bad.push(`drawdown ${pct(s.equity.ddPct)} from peak (kill switch at ${pct(lim)})`)
      sug.push([3, `Drawdown is ${pct(s.equity.ddPct)} of a ${pct(lim)} limit — consider pausing before the kill switch trips.`])
    } else good.push(`drawdown ${pct(s.equity.ddPct)} (kill switch at ${pct(lim)})`)
  }

  // Errors.
  const e = s.errors
  const topTxt = e.top ? ` — look at "${e.top.msg.slice(0, 90)}" (${e.top.n}×)` : ''
  if (e.n >= R.errorsMin && e.n >= R.errorsUpX * Math.max(e.prev, 1)) {
    const x = e.prev ? `up ${(e.n / e.prev).toFixed(1)}×` : 'none the week before'
    bad.push(`${e.n} errors (${x}; previous week ${e.prev})`)
    sug.push([2, `Errors ${e.prev ? 'up ' + (e.n / e.prev).toFixed(1) + '×' : 'appeared'}${topTxt}.`])
  } else if (e.n === 0) good.push('no errors logged')
  else if (e.n <= e.prev) good.push(`errors ${e.n} (down from ${e.prev})`)
  else bad.push(`${e.n} errors (previous week ${e.prev})`)

  // Backups.
  if (s.backupAgeDays == null) {
    bad.push('no model backup found')
    sug.push([2, 'No backup in bot_backups — run `npm run backup-models` (and check the weekly backup step).'])
  } else if (s.backupAgeDays > R.backupMaxDays) {
    bad.push(`newest backup is ${Math.floor(s.backupAgeDays)} days old`)
    sug.push([2, `No backup in ${Math.floor(s.backupAgeDays)} days — check the weekly backup step in the Trading bot run log.`])
  } else good.push(`backup ${s.backupAgeDays.toFixed(1)} days old`)

  // Model learning.
  if (s.models.mlRuns) {
    if (s.models.trained) good.push(`model: ${s.models.trained} trained (${s.models.challengers} challenger(s), ${s.models.promoted} promoted)`)
    else {
      bad.push('model: no walk-forward / challenger run this week')
      sug.push([4, 'The model trained nothing this week — look for walk-forward / challenger lines in the run log.'])
    }
  }

  // Journal: slippage and sizing.
  const sl = s.slippage
  if (sl.unknown) {
    bad.push(`${sl.unknown} of ${sl.entries} real entr${sl.entries === 1 ? 'y has' : 'ies have'} unknown slippage`)
    sug.push([5, `${sl.unknown} entr${sl.unknown === 1 ? 'y' : 'ies'} with unknown slippage — the fill was not seen; check those trades on Binance.`])
  }
  if (sl.avgBps != null) {
    if (sl.avgBps > R.slippageWarnBps) bad.push(`average entry slippage ${sl.avgBps.toFixed(1)} bps`)
    else good.push(`average entry slippage ${sl.avgBps.toFixed(1)} bps`)
  }
  if (s.vol) good.push(`vol sizing on ${s.vol.n} entr${s.vol.n === 1 ? 'y' : 'ies'}: ×${s.vol.min.toFixed(2)}–×${s.vol.max.toFixed(2)} (avg ×${s.vol.avg.toFixed(2)})`)

  // F1 against its research.
  const f = s.f1
  const band = `research ${sR(F1_RESEARCH.recentR)}…${sR(F1_RESEARCH.designR)}, band p5 ${sR(F1_HEALTH.roll30P5)}`
  if (f.roll30 != null) {
    if (f.roll30 < F1_HEALTH.roll30P5) {
      bad.push(`F1 last 30 trades avg ${sR(f.roll30)}: below its band (${band})`)
      const long = f.roll50 != null && f.roll50 < F1_HEALTH.roll30P5
      sug.push([3, `F1 below its band for ${long ? 50 : 30} trades (avg ${sR(long ? f.roll50! : f.roll30)}) — review before any real money.`])
    } else if (f.roll30 >= F1_RESEARCH.recentR) good.push(`F1 last 30 trades avg ${sR(f.roll30)}: in line with research (${band})`)
    else good.push(`F1 last 30 trades avg ${sR(f.roll30)}: under the research average but inside its band (${band})`)
  }

  // Paper strategies.
  for (const p of s.paper) {
    if (p.beatsF1) {
      good.push(`${up(p.strategy)} paper beat F1: ${sR(p.avg30!)}/trade over ${p.n30} trades in 30 days (F1 ${sR(s.f1.ref)})`)
      sug.push([4, `${up(p.strategy)} paper beat F1 for ${p.n30} trades (${sR(p.avg30!)} vs ${sR(s.f1.ref)}) — consider a live check.`])
    }
    if (p.eligible && !p.beatsF1) good.push(`${up(p.strategy)} is eligible for live (health check)`)
  }

  const suggestions = sug.sort((a, b) => a[0] - b[0]).slice(0, R.maxSuggestions).map((x) => x[1])
  if (!suggestions.length) suggestions.push('Nothing needs action — keep it running and collecting trades.')
  return { good, bad, suggestions }
}

// ---- format --------------------------------------------------------------------------

const day = (t: number) => new Date(t).toISOString().slice(0, 10)
const usd = (v: number) => (v >= 0 ? '+' : '−') + '$' + Math.abs(v).toFixed(2)

/** Split sections into messages of at most maxLen chars (a section stays whole when it fits). */
export function packMessages(sections: string[], maxLen: number): string[] {
  const out: string[] = []
  let cur = ''
  const push = (piece: string) => {
    if (!cur) cur = piece
    else if (cur.length + 2 + piece.length <= maxLen) cur += '\n\n' + piece
    else {
      out.push(cur)
      cur = piece
    }
  }
  for (const sec of sections) {
    if (sec.length <= maxLen) {
      push(sec)
      continue
    }
    // Too long for one message: by lines, a line longer than a message cut.
    let chunk = ''
    for (const raw of sec.split('\n')) {
      const line = raw.length > maxLen ? raw.slice(0, maxLen - 1) + '…' : raw
      if (chunk && chunk.length + 1 + line.length > maxLen) {
        push(chunk)
        chunk = line
      } else chunk = chunk ? chunk + '\n' + line : line
    }
    if (chunk) push(chunk)
  }
  if (cur) out.push(cur)
  return out
}

/**
 * The report as Discord messages, each at most maxLen chars (default leaves
 * room for the "[Weekly report] " prefix and a "(1/2)" counter under the
 * 1800-char alert cap).
 */
export function formatWeekly(s: WeeklyStats, maxLen = 1_760): string[] {
  const v = judge(s)
  const eq = s.equity
  const sum = [`📊 **Week summary** ${day(s.from)} → ${day(s.to)} (UTC)`]
  sum.push(
    eq.now == null
      ? 'equity unknown'
      : `equity $${eq.now.toFixed(2)}` + (eq.change == null ? '' : ` · week ${usd(eq.change)}${eq.changePct == null ? '' : ` (${eq.changePct >= 0 ? '+' : ''}${eq.changePct.toFixed(2)}%)`}`),
  )
  if (!s.live.length) sum.push('no live strategy')
  for (const l of s.live) {
    const st = l.state !== 'live' ? ` [${l.state}]` : ''
    sum.push(
      l.n
        ? `${up(l.strategy)}${st}: ${l.n} real trade${l.n === 1 ? '' : 's'} · win ${Math.round((l.wins / l.n) * 100)}% · ${sR(l.sumR)} · avg ${sR(l.avgR!)} · ${usd(l.pnl)}`
        : `${up(l.strategy)}${st}: no real trades closed`,
    )
  }
  sum.push(`open positions: ${s.openPositions.length ? s.openPositions.map((p) => `${p.symbol} (${up(p.strategy)})`).join(', ') : 'none'}`)

  const pap = ['📝 **Paper strategies** (this week · last 30 days)']
  if (!s.paper.length) pap.push('none')
  for (const p of s.paper) {
    const wk = p.n ? `${p.n} trade${p.n === 1 ? '' : 's'} ${sR(p.sumR)} avg ${sR(p.avgR!)}` : 'no trades'
    const m = p.n30 ? ` · 30d ${p.n30} avg ${sR(p.avg30!)}` : ''
    pap.push(`${p.beatsF1 ? '⭐ ' : ''}${up(p.strategy)}: ${wk}${m}${p.beatsF1 ? ' — beat F1' : ''}`)
  }
  pap.push(`F1 reference: ${sR(s.f1.ref)}/trade (${s.f1.refFrom === 'f1-30d' ? `F1's last 30 days, ${s.f1.n30} trades` : 'research band, too few F1 trades'})`)

  const gb = ['✅ **Good**', ...(v.good.length ? v.good.map((x) => '• ' + x) : ['• nothing stood out']), '', '⚠️ **Bad**', ...(v.bad.length ? v.bad.map((x) => '• ' + x) : ['• nothing'])]
  const sg = ['💡 **Suggestions**', ...v.suggestions.map((x, k) => `${k + 1}. ${x}`)]

  const msgs = packMessages([sum.join('\n'), pap.join('\n'), gb.join('\n'), sg.join('\n')], maxLen - 8)
  return msgs.length > 1 ? msgs.map((m, k) => `${m}\n(${k + 1}/${msgs.length})`) : msgs
}

// ---- loading -------------------------------------------------------------------------

const ms = (v: unknown) => new Date(v as string).getTime()
const num = (v: unknown) => (v == null ? null : Number(v))
const json = <T>(v: unknown): T | null => {
  if (v == null) return null
  if (typeof v !== 'string') return v as T
  try {
    return JSON.parse(v) as T
  } catch {
    return null
  }
}

/** Everything the report needs, for the 7 days before `now`. SELECT only. */
export async function loadWeekly(db: Db, now: number, maxDrawdown = 0.15): Promise<WeeklyInput> {
  const soft = <T>(p: Promise<{ rows: T[] }>) => p.then((r) => r.rows).catch(() => [] as T[])
  const iso = (t: number) => new Date(t).toISOString()
  const from = iso(now - WEEK)
  const to = iso(now)
  const month = iso(now - 30 * DAY)
  type Row = Record<string, unknown>
  const real = await soft(db.query<Row>(
    `select coalesce(strategy, case when mode = 'trend' then 'f1' else 'ml' end) strategy, symbol, closed_at, r_multiple, pnl_usd
     from bot_trades where status = 'closed' and closed_at >= $1 and closed_at < $2`,
    [month, to],
  ))
  const sh = await soft(db.query<Row>(
    `select coalesce(strategy, 'ml') strategy, symbol, closed_at, r_net from bot_shadow_trades where status = 'closed' and closed_at >= $1 and closed_at < $2`,
    [month, to],
  ))
  const opened = await soft(db.query<Row>(
    `select coalesce(strategy, case when mode = 'trend' then 'f1' else 'ml' end) strategy, symbol, opened_at, slippage_bps, planned_entry, decision
     from bot_trades where opened_at >= $1 and opened_at < $2 and status <> 'error'`,
    [from, to],
  ))
  const f1 = await soft(db.query<Row>(
    `select r from (
       select r_multiple r, closed_at from bot_trades where status = 'closed' and coalesce(strategy, case when mode = 'trend' then 'f1' else 'ml' end) = 'f1' and closed_at < $1
       union all
       select r_net r, closed_at from bot_shadow_trades where status = 'closed' and strategy = 'f1' and closed_at < $1
     ) x where r is not null order by closed_at desc limit 50`,
    [to],
  ))
  const open = await soft(db.query<Row>(`select symbol, coalesce(strategy, case when mode = 'trend' then 'f1' else 'ml' end) strategy from bot_trades where status = 'open' order by symbol`))
  const eqNow = await soft(db.query<Row>(`select equity from bot_equity where t <= $1 order by t desc limit 1`, [to]))
  const eqStart = await soft(db.query<Row>(`select equity from bot_equity where t <= $1 order by t desc limit 1`, [from]))
  const eqFirst = eqStart.length ? eqStart : await soft(db.query<Row>(`select equity from bot_equity where t > $1 order by t limit 1`, [from]))
  const eqPeak = await soft(db.query<Row>(`select max(equity) peak from bot_equity where t <= $1`, [to]))
  const state = await soft(db.query<Row>(`select key, value, updated from bot_state where key in ('heartbeat', 'risk', 'control') or key like 'strategy:%'`))
  const st = (k: string) => state.find((r) => r.key === k)
  const hb = json<{ t?: number }>(st('heartbeat')?.value)
  const risk = json<{ halted?: boolean; haltReason?: string; peakEquity?: number }>(st('risk')?.value)
  const control = json<{ enabled?: boolean }>(st('control')?.value)
  const events = await soft(db.query<Row>(
    `select t, level, symbol, msg from bot_events
     where t >= $1 and t < $2 and (level = 'error' or msg like 'entries halted — %' or msg like 'strategy %:%')
     order by t desc limit 20000`,
    [iso(now - 2 * WEEK), to],
  ))
  const backup = await soft(db.query<Row>(`select max(taken_at) t from bot_backups where kind = 'models'`))
  const models = await soft(db.query<Row>(
    `select symbol, role, created_at, promoted_at from bot_models where (created_at >= $1 and created_at < $2) or (promoted_at >= $1 and promoted_at < $2)`,
    [from, to],
  ))
  const peakDb = num(eqPeak[0]?.peak)
  const peakRisk = risk?.peakEquity && risk.peakEquity > 0 ? risk.peakEquity : null
  return {
    now,
    maxDrawdown,
    trades: [
      ...real.map((t) => ({ strategy: String(t.strategy), kind: 'real' as const, symbol: String(t.symbol), closedAt: ms(t.closed_at), r: Number(t.r_multiple), pnl: num(t.pnl_usd) })),
      ...sh.map((t) => ({ strategy: String(t.strategy), kind: 'shadow' as const, symbol: String(t.symbol), closedAt: ms(t.closed_at), r: Number(t.r_net), pnl: null })),
    ].filter((t) => t.r != null && Number.isFinite(t.r)),
    opened: opened.map((o) => ({
      strategy: String(o.strategy),
      symbol: String(o.symbol),
      openedAt: ms(o.opened_at),
      slippageBps: num(o.slippage_bps),
      planned: o.planned_entry != null,
      decision: (o.decision as string) ?? null,
    })),
    f1Recent: f1.map((r) => Number(r.r)).filter(Number.isFinite),
    openPositions: open.map((o) => ({ symbol: String(o.symbol), strategy: String(o.strategy) })),
    equity: { now: num(eqNow[0]?.equity), weekStart: num(eqFirst[0]?.equity), peak: peakRisk ?? peakDb },
    heartbeat: Number(hb?.t) || (st('heartbeat') ? ms(st('heartbeat')!.updated) : null),
    risk: risk ? { halted: !!risk.halted, haltReason: risk.haltReason ?? '' } : null,
    controlEnabled: control ? control.enabled !== false : null,
    strategies: state
      .filter((r) => String(r.key).startsWith('strategy:'))
      .map((r) => {
        const v = json<{ state?: string; configured?: string; eligible?: boolean }>(r.value) ?? {}
        return { id: String(r.key).slice(9), state: v.state ?? 'shadow', configured: v.configured ?? 'shadow', eligible: !!v.eligible }
      }),
    events: events.map((e) => ({ t: ms(e.t), level: String(e.level), symbol: (e.symbol as string) ?? null, msg: String(e.msg) })),
    backupAt: backup[0]?.t ? ms(backup[0].t) : null,
    models: models.map((m) => ({ symbol: String(m.symbol), role: String(m.role ?? 'champion'), createdAt: ms(m.created_at), promotedAt: m.promoted_at ? ms(m.promoted_at) : null })),
  }
}

/** loadWeekly + buildWeeklyStats. */
export async function gatherWeekly(db: Db, now: number, maxDrawdown = 0.15): Promise<WeeklyStats> {
  return buildWeeklyStats(await loadWeekly(db, now, maxDrawdown))
}
