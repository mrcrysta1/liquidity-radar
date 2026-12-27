// Read-only view of the 24/7 testnet bot in radar-worker.
//
// The rows come from the website's own function /api/bot-summary?view=…
// (api/bot-summary.mjs), which reads the bot tables once and lets Vercel's
// CDN answer every other visitor: before it, each open Neural tab paged the
// same tables itself with the public anon key (up to 20 000 rows a card,
// every few minutes), which spent the free Supabase tier's data-out quota
// (HTTP 402 exceed_egress_quota, 2026-12-18).
//
// The direct Supabase read remains as the fallback for a deployment without
// the function (the Vite dev server, a failing function); it still needs the
// public URL and anon key (VITE_WHALE_DB_URL / VITE_WHALE_DB_KEY, the same
// pair as the whale history), and without them the Neural Net page simply
// shows the in-browser engine alone. The Binance account snapshot and the
// model weights are not readable with the anon key (sql/013_bot_private.sql):
// the account comes from /api/bot-account.
//
// When the function answers 503 { reason: 'supabase_restricted' } (the
// database is over quota) every loader throws SERVICE_UNAVAILABLE for five
// minutes without a request, so the cards show one calm line instead of
// hammering a database that cannot answer.
import type { Outcome } from './onTrack'
import { cachedGet } from './cachedGet'
import type { GetResult } from './cachedGet'
import { buildJournal } from './journal'
import type { JournalRow } from './journal'
import { normalizeStrategies } from './botStrategies'
import type { BotStrategy } from './botStrategies'
import type { ReadinessBands, ReadinessEvent, ReadinessInput, ReadinessTrade } from './readiness'
import { buildLedger, fromReal, fromShadow } from './ledger'
import type { Funding, StrategyLedger } from './ledger'
import { jget } from '../../api/client'
import { normalizeAudit } from './audit'
import { normalizeContext } from './marketContext'
import type { ContextView } from './marketContext'
import { TRACKED_NEWS } from './newsIntel'
import { normalizeMlEval } from './mlEval'
import { normalizeDaily, normalizeWeekly } from './reports'
import { botStatus } from './botStatus'
import { equitySummary, strategyLines } from './trackRecord'
import type { EquitySummary, StrategyLine } from './trackRecord'
import { reactionMap, releaseHistory } from '../news/calendarEvidence'
import type { HistoryRow, ReactionMap } from '../news/calendarEvidence'
import type { BotStatus } from './botStatus'
import type { DayReport, WeekReport } from './reports'
import type { MlEval } from './mlEval'
import type { Context4h, NewsEvent, NewsTrade, ReactionRow } from './newsIntel'
import type { AuditReport } from './audit'
import { normalizeNewsStudy, normalizeSignals, normalizeStudy } from './study'
import type { NewsSignal, NewsStudyView, StudyView } from './study'

const DB_URL = (import.meta.env.VITE_WHALE_DB_URL as string | undefined)?.replace(/\/+$/, '')
const DB_KEY = import.meta.env.VITE_WHALE_DB_KEY as string | undefined
export const SERVER_BOT = !!(DB_URL && DB_KEY)

type Raw = Record<string, unknown>

export interface BotTrade {
  id: number
  symbol: string
  side: 1 | -1
  status: 'open' | 'closed' | 'error'
  opened_at: string
  closed_at: string | null
  entry: number
  exit: number | null
  /** The stop in force (a trend trade's trailed stop). */
  sl: number
  /** null: no target (trend strategy, mode 'trend'). */
  tp: number | null
  exit_reason: string | null
  pnl_usd: number | null
  r_multiple: number | null
  /** null on trend-strategy trades (made by rules, not the model). */
  p_win: number | null
  mode: string
}

export interface BotEvent {
  id: number
  t: string
  symbol: string | null
  level: 'info' | 'warn' | 'error'
  msg: string
}

/** A fresh answer is reused this long: the cards that read the same rows at once (status bar, account, strategies) share one request. */
export const REST_TTL_MS = 10_000

/**
 * Trade history, model registry and research rows change at most once per
 * 4h bar, yet the Self Learning cards re-read them every 2–10 minutes:
 * reused this long, so an open page asks the function (and it the database)
 * as rarely as the cards allow.
 */
export const HISTORY_TTL_MS = 5 * 60_000

/** Row caps of the direct (fallback) reads: 2 000 trade rows, 5 000 news rows at most (they were 20 000 / 50 000). */
export const DIRECT_CAPS = { trades: 2_000, news: 5_000, equity: 5_000 } as const

// ---- the summary function -------------------------------------------------------

/** The one line every card shows while the database is over quota. */
export const SERVICE_UNAVAILABLE = 'Bot records are temporarily unavailable (database quota). Try again in a few minutes.'

export class ServiceUnavailableError extends Error {
  constructor() {
    super(SERVICE_UNAVAILABLE)
    this.name = 'ServiceUnavailableError'
  }
}

/** After a 503 supabase_restricted nothing is asked again for this long. */
export const RESTRICTED_BACKOFF_MS = 5 * 60_000
/** After a 404 (no function: dev server) the direct read is used for this long without asking again. */
const MISSING_BACKOFF_MS = 10 * 60_000

let restrictedUntil = 0
let summaryMissingUntil = 0

/** True while the database is known to be over quota (every loader fails fast). */
export const serviceRestricted = (now = Date.now()) => now < restrictedUntil

/** Test hook: forgets the back-off marks. */
export function resetSummaryState(): void {
  restrictedUntil = 0
  summaryMissingUntil = 0
}

async function summaryFetch(query: string): Promise<GetResult> {
  if (serviceRestricted()) throw new ServiceUnavailableError()
  const r = await fetch('/api/bot-summary?' + query, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  if (r.status === 503) {
    let reason = ''
    try {
      reason = String(((await r.json()) as { reason?: string }).reason || '')
    } catch {
      /* not JSON: treat as any other 5xx */
    }
    if (reason === 'supabase_restricted') {
      restrictedUntil = Date.now() + RESTRICTED_BACKOFF_MS
      throw new ServiceUnavailableError()
    }
  }
  if (r.status === 404) summaryMissingUntil = Date.now() + MISSING_BACKOFF_MS
  return r
}

const summaryShort = cachedGet(summaryFetch, { ttl: REST_TTL_MS })
const summaryLong = cachedGet(summaryFetch, { ttl: HISTORY_TTL_MS })

/**
 * `view` from the function, or `direct()` from the database when the function
 * is missing or failing. A quota 503 is thrown through (no direct read: it
 * would fail the same way and cost the same quota).
 */
async function viaSummary<T>(view: string, ttl: 'short' | 'long', fromView: (v: Raw) => T, direct: () => Promise<T>): Promise<T> {
  if (serviceRestricted()) throw new ServiceUnavailableError()
  if (Date.now() < summaryMissingUntil) return direct()
  try {
    const v = await (ttl === 'short' ? summaryShort : summaryLong)<Raw>('view=' + view)
    return fromView(v)
  } catch (e) {
    if (e instanceof ServiceUnavailableError || serviceRestricted()) throw new ServiceUnavailableError()
    return direct()
  }
}

const rows = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
const n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const strOrNull = (v: unknown) => (typeof v === 'string' ? v : null)

// ---- the direct (fallback) reads ------------------------------------------------

const dbGet = (path: string) =>
  fetch(DB_URL + '/rest/v1/' + path, { headers: { apikey: DB_KEY!, Authorization: 'Bearer ' + DB_KEY }, signal: AbortSignal.timeout(15_000) })

/** GET from the bot tables, through the shared cache with one retry (cachedGet.ts). */
const rest = cachedGet(dbGet, { ttl: REST_TTL_MS })
/** The same for the heavy history reads (HISTORY_TTL_MS). */
const restHistory = cachedGet(dbGet, { ttl: HISTORY_TTL_MS })

/** Every row of a query, a page at a time (Supabase returns at most 1000 per request), up to `max`. */
async function restAll<T>(path: string, max: number, page = 1000): Promise<T[]> {
  const out: T[] = []
  while (out.length < max) {
    const want = Math.min(page, max - out.length)
    const got = await restHistory<T[]>(`${path}&limit=${want}&offset=${out.length}`)
    out.push(...got)
    if (got.length < want) break
  }
  return out
}

// ---- loaders ------------------------------------------------------------------------

export async function loadBot(): Promise<{ trades: BotTrade[]; events: BotEvent[] } | null> {
  if (!SERVER_BOT) return null
  return viaSummary(
    'bot',
    'short',
    (v) => ({ trades: rows<BotTrade>(v.trades), events: rows<BotEvent>(v.events) }),
    async () => {
      const [trades, events] = await Promise.all([
        rest<BotTrade[]>(
          'bot_trades?select=id,symbol,side,status,opened_at,closed_at,entry,exit,sl,tp,exit_reason,pnl_usd,r_multiple,p_win,mode&order=opened_at.desc&limit=100',
        ),
        rest<BotEvent[]>('bot_events?select=id,t,symbol,level,msg&order=t.desc&limit=40'),
      ])
      return { trades, events }
    },
  )
}

/** The Binance futures account as the bot last read it (radar-worker/src/bot/account.ts). */
export interface BinanceAccount {
  t: number
  venue: string
  walletBalance: number
  unrealizedPnl: number
  marginBalance: number
  availableBalance: number
  positions: Array<{ symbol: string; side: 'LONG' | 'SHORT'; size: number; entry: number; mark: number; unrealized: number; leverage: number; liquidation: number; margin: number }>
  orders: Array<{ symbol: string; side: 'BUY' | 'SELL'; type: string; price: number; qty: number; reduceOnly: boolean }>
  fills: Array<{ symbol: string; time: number; side: 'BUY' | 'SELL'; price: number; qty: number; realizedPnl: number; commission: number }>
}

export interface AccountView {
  account: BinanceAccount | null
  heartbeat: { t: number; mode: string; venue: string } | null
  /** Set when the account endpoint could not serve the snapshot (not configured, refused or down). */
  unavailable?: string
}

/**
 * The account snapshot from the server endpoint (api/bot-account.mjs, which
 * holds the only key that can read it). Never throws: a missing endpoint (dev
 * server), 503 (not configured) or any error becomes `unavailable`.
 */
async function loadAccountSnapshot(): Promise<{ account: BinanceAccount | null; unavailable?: string }> {
  try {
    const r = await fetch('/api/bot-account', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    if (r.status === 503) return { account: null, unavailable: 'Account view is not configured on this deployment.' }
    if (!r.ok) return { account: null, unavailable: 'Account view unavailable (HTTP ' + r.status + ').' }
    if (!/json/i.test(r.headers.get('content-type') || '')) return { account: null, unavailable: 'Account view unavailable here.' }
    const body = (await r.json()) as { account?: BinanceAccount | null }
    return { account: body && body.account ? body.account : null }
  } catch {
    return { account: null, unavailable: 'Account view unavailable right now.' }
  }
}

/** The status view's rows: the heartbeat, the strategy records and today's closed R multiples. */
interface StatusRows {
  heartbeat: Raw | null
  strategies: unknown[]
  todayR: number[]
}

/** The status view, or the same three direct reads. */
function loadStatusRows(now: number): Promise<StatusRows> {
  const day = new Date(now - (now % 86_400_000)).toISOString()
  return viaSummary(
    'status',
    'short',
    (v) => ({
      heartbeat: v.heartbeat && typeof v.heartbeat === 'object' ? (v.heartbeat as Raw) : null,
      strategies: rows(v.strategies),
      todayR: rows<unknown>(v.todayR).map(Number).filter(Number.isFinite),
    }),
    async () => {
      const [st, today] = await Promise.all([
        rest<Array<{ key: string; value: unknown }>>('bot_state?select=key,value&or=(key.eq.heartbeat,key.like.strategy:*)'),
        rest<Array<{ r_multiple: number | null }>>(`bot_trades?select=r_multiple&status=eq.closed&closed_at=gte.${day}`),
      ])
      const hb = st.find((r) => r.key === 'heartbeat')?.value
      return {
        heartbeat: hb && typeof hb === 'object' ? (hb as Raw) : null,
        strategies: st.filter((r) => r.key.startsWith('strategy:')).map((r) => r.value),
        todayR: today.filter((x) => x.r_multiple != null).map((x) => Number(x.r_multiple)).filter(Number.isFinite),
      }
    },
  )
}

/** Account snapshot and bot heartbeat. Null when the database is not configured. */
export async function loadAccount(): Promise<AccountView | null> {
  if (!SERVER_BOT) return null
  const [st, snap] = await Promise.all([loadStatusRows(Date.now()), loadAccountSnapshot()])
  const heartbeat = (st.heartbeat ?? null) as AccountView['heartbeat']
  return snap.unavailable ? { account: null, heartbeat, unavailable: snap.unavailable } : { account: snap.account, heartbeat }
}

/**
 * When the current strategy went live: 4-hour candles, 1.5 / 2.25 ATR bracket
 * (PR #126). Older trades were a different setup. It ran gated at first and in
 * explore mode since PR #142 — same bracket and model, so both modes count.
 */
export const STRATEGY_SINCE = Date.parse('2026-10-31T06:12:00Z')
const BAR_4H = 4 * 3_600_000

type OutcomeReal = { p_win: number; r_multiple?: number | null; opened_at: string; exit_reason?: string | null }
type OutcomeShadow = { p_cal: number; r_net?: number | null; bar_time: string; exit_reason?: string | null }

/** Outcome rows → the "Is it on track?" panel's input (pure; shared by both read paths). */
export function outcomesFrom(real: OutcomeReal[], shadow: OutcomeShadow[]): { real: Outcome[]; shadow: Outcome[] } {
  return {
    // Cluster on the decision candle: a shadow's bar_time is that candle's open;
    // a real trade opens at its close, one 4h candle later.
    real: real.filter((x) => x.r_multiple != null).map((x) => {
      const t = Date.parse(x.opened_at)
      return { p: x.p_win, r: x.r_multiple!, t, exit: x.exit_reason ?? null, bar: Math.floor(t / BAR_4H) * BAR_4H - BAR_4H }
    }),
    shadow: shadow.filter((x) => x.r_net != null).map((x) => ({ p: x.p_cal, r: x.r_net!, t: Date.parse(x.bar_time), exit: x.exit_reason ?? null, bar: Date.parse(x.bar_time) })),
  }
}

/** Closed real and shadow trades of the model (rows with a win chance, in any mode: gated, explore or hybrid), for the "Is it on track?" panel. */
export async function loadOutcomes(): Promise<{ real: Outcome[]; shadow: Outcome[] } | null> {
  if (!SERVER_BOT) return null
  const since = new Date(STRATEGY_SINCE).toISOString()
  return viaSummary(
    'ontrack',
    'long',
    (v) => outcomesFrom(rows<OutcomeReal>(v.real), rows<OutcomeShadow>(v.shadow)),
    async () => {
      const [real, shadow] = await Promise.all([
        restHistory<OutcomeReal[]>(`bot_trades?select=p_win,r_multiple,opened_at,exit_reason&status=eq.closed&p_win=not.is.null&opened_at=gte.${since}&order=opened_at.desc&limit=1000`),
        restHistory<OutcomeShadow[]>(
          // The model's shadows only: a rule strategy's (008_bot_strategies.sql) have no win chance.
          `bot_shadow_trades?select=p_cal,r_net,bar_time,exit_reason&status=eq.closed&p_cal=not.is.null&bar_time=gte.${since}&order=bar_time.desc&limit=1000`,
        ),
      ])
      return outcomesFrom(real, shadow)
    },
  )
}

/** How a plan would be sized (radar-worker/src/bot/plan.ts SizePreview). */
export interface PlanSize {
  equity: number
  qty: number
  notional: number
  margin: number
  riskUsd: number
  riskPct: number
  feesUsd: number
  reason?: string
}

/** The trade the bot planned on its latest bar for one market (bot_state 'plan:SYMBOL'). */
export interface BotPlan {
  symbol: string
  t: number
  barClose: number
  interval: string
  /** 'trend': strategy F1 — no target, a trailing stop, no model numbers. */
  strategy?: 'ml' | 'trend'
  /** The rule strategy behind a 'trend' plan ('f1', ...). */
  strategyId?: string
  side: 'LONG' | 'SHORT'
  entry: number
  sl: number
  tp: number | null
  pWin?: number
  pLong?: number
  pShort?: number
  evR?: number
  rr?: number
  costR: number
  status: 'opened' | 'paper' | 'skipped'
  reasons: string[]
  tradeId?: number
  shadowId?: number
  live?: PlanSize
  small?: PlanSize
}

/** The strategies the bot runs and their health (bot_state 'strategy:*'), in priority order. */
export async function loadStrategies(): Promise<BotStrategy[] | null> {
  if (!SERVER_BOT) return null
  return viaSummary(
    'strategies',
    'short',
    (v) => normalizeStrategies(rows(v.strategies)),
    async () => normalizeStrategies((await rest<Array<{ value: unknown }>>('bot_state?select=value&key=like.strategy:*')).map((r) => r.value)),
  )
}

const sortPlans = (plans: BotPlan[]) => plans.filter((p) => p && p.symbol).sort((a, b) => b.t - a.t)

/** Latest plan per market, newest first. */
export async function loadPlans(): Promise<BotPlan[] | null> {
  if (!SERVER_BOT) return null
  return viaSummary(
    'plans',
    'short',
    (v) => sortPlans(rows<BotPlan>(v.plans)),
    async () => sortPlans((await rest<Array<{ value: BotPlan }>>('bot_state?select=value&key=like.plan:*')).map((r) => r.value)),
  )
}

/**
 * Every real and shadow trade for the trade journal, newest first. The direct
 * read uses select=* so it works whether or not the journal columns
 * (006_bot_journal.sql) exist yet; model versions come from bot_models for
 * rows that do not carry one.
 */
export async function loadJournal(limit = 500): Promise<JournalRow[] | null> {
  if (!SERVER_BOT) return null
  return viaSummary(
    'journal&limit=' + Math.min(500, limit),
    'long',
    (v) => buildJournal(rows<Raw>(v.real), rows<Raw>(v.shadow), rows<Raw>(v.models)),
    async () => {
      const [real, shadow, models] = await Promise.all([
        restHistory<Raw[]>(`bot_trades?select=*&order=opened_at.desc&limit=${limit}`),
        restHistory<Raw[]>(`bot_shadow_trades?select=*&order=bar_time.desc&limit=${limit}`),
        restHistory<Raw[]>('bot_models?select=id,version&order=id.desc&limit=1000').catch(() => []),
      ])
      return buildJournal(real, shadow, models)
    },
  )
}

/**
 * Closed real and shadow trades (only the columns the metrics use) and the
 * model registry, for the "Model metrics" card (modelMetrics.ts). The model
 * weights in bot_models are not fetched.
 */
export async function loadModelMetrics(limit = DIRECT_CAPS.trades): Promise<{ real: Raw[]; shadow: Raw[]; models: Raw[] } | null> {
  if (!SERVER_BOT) return null
  const cap = Math.min(limit, DIRECT_CAPS.trades)
  return viaSummary(
    'metrics',
    'long',
    (v) => ({ real: rows<Raw>(v.real), shadow: rows<Raw>(v.shadow), models: rows<Raw>(v.models) }),
    async () => {
      const [real, shadow, models] = await Promise.all([
        restAll<Raw>('bot_trades?select=id,symbol,status,mode,strategy,opened_at,closed_at,exit_reason,r_multiple,p_win,p_raw,ev_r,bars_held,mae_r,mfe_r&status=eq.closed&order=closed_at.desc,id.desc', cap),
        restAll<Raw>('bot_shadow_trades?select=id,symbol,status,strategy,bar_time,closed_at,exit_reason,r_gross,r_net,p_cal,p_raw,ev_r,bars_held,mae_r,mfe_r&status=eq.closed&order=closed_at.desc,id.desc', cap),
        // Readable with the anon key (002_bot.sql; named columns only since 013_bot_private.sql, never the weights); an older schema without the registry columns just shows no registry.
        restHistory<Raw[]>('bot_models?select=id,symbol,interval,version,role,created_at,promoted_at,gate_pass,holdout&order=id.desc&limit=500').catch(() => []),
      ])
      return { real, shadow, models }
    },
  )
}

/** The readiness view's rows (api/bot-summary.mjs 'readiness'), also what the direct read assembles. */
interface ReadinessRows {
  trades: ReadinessTrade[]
  errors: ReadinessEvent[]
  stopEvents: ReadinessEvent[]
  equityTimes: string[]
  state: Array<{ key: string; value: unknown }>
}

/** Readiness rows → the go-live check's input (pure; shared by both read paths). */
export function readinessFrom(r: ReadinessRows, now: number): ReadinessInput {
  const hb = r.state.find((x) => x.key === 'heartbeat')?.value as { t?: number } | null | undefined
  const parse = (v: unknown): Raw | null => {
    try {
      return (typeof v === 'string' ? JSON.parse(v) : v) as Raw | null
    } catch {
      return null
    }
  }
  const raw = r.state.filter((x) => String(x.key).startsWith('strategy:')).map((x) => parse(x.value))
  const bandsOf = (id: string): ReadinessBands | null => {
    const b = raw.find((x) => x?.id === id)?.bands as Partial<ReadinessBands> | null | undefined
    return b && Number.isFinite(b.roll30P5) && Number.isFinite(b.ddP95) ? { roll30P5: Number(b.roll30P5), ddP95: Number(b.ddP95) } : null
  }
  return {
    now,
    trades: r.trades,
    errors: r.errors,
    stopEvents: r.stopEvents,
    equityTimes: r.equityTimes.map((t) => Date.parse(t)),
    heartbeat: hb && Number.isFinite(Number(hb.t)) ? Number(hb.t) : null,
    strategies: normalizeStrategies(raw).map((s) => ({ id: s.id, state: s.state, configured: s.configured, bands: bandsOf(s.id) })),
  }
}

/**
 * Everything the go-live readiness check (readiness.ts computeReadiness) needs:
 * real trades with a strategy, error events of the last 7 days and every
 * failed-stop error, the last 14 days of hourly equity rows, the heartbeat and
 * the strategy records (with their research bands when the bot stores them).
 */
export async function loadReadiness(now = Date.now()): Promise<ReadinessInput | null> {
  if (!SERVER_BOT) return null
  const iso = (t: number) => new Date(t).toISOString()
  const ev = 'bot_events?select=t,symbol,level,msg&level=eq.error'
  return viaSummary(
    'readiness',
    'long',
    (v) =>
      readinessFrom(
        { trades: rows(v.trades), errors: rows(v.errors), stopEvents: rows(v.stopEvents), equityTimes: rows<string>(v.equityTimes), state: rows(v.state) },
        now,
      ),
    async () => {
      const [trades, errors, stopEvents, equity, state] = await Promise.all([
        restAll<ReadinessTrade>('bot_trades?select=strategy,status,opened_at,closed_at,r_multiple,slippage_bps,sl_algo_id&strategy=not.is.null&order=opened_at.asc', DIRECT_CAPS.trades),
        rest<ReadinessEvent[]>(`${ev}&t=gte.${iso(now - 7 * 86_400_000)}&order=t.desc&limit=1000`),
        rest<ReadinessEvent[]>(`${ev}&msg=ilike.${encodeURIComponent('*stop could not be placed*')}&order=t.desc&limit=1000`),
        rest<Array<{ t: string }>>(`bot_equity?select=t&t=gte.${iso(now - 15 * 86_400_000)}&order=t.asc&limit=1000`),
        rest<Array<{ key: string; value: unknown }>>('bot_state?select=key,value&or=(key.eq.heartbeat,key.like.strategy:*)'),
      ])
      return readinessFrom({ trades, errors, stopEvents, equityTimes: equity.map((r) => r.t), state }, now)
    },
  )
}

const FUNDING_TTL = 30 * 60_000
const fundingCache = new Map<string, { at: number; from: number; rows: Funding[] }>()

/** A market's funding settlements since `from` (Binance futures, public); [] when it cannot be read. Cached 30 min. */
async function fundingSince(symbol: string, from: number): Promise<Funding[]> {
  const c = fundingCache.get(symbol)
  if (c && c.from <= from && Date.now() - c.at < FUNDING_TTL) return c.rows
  const out: Funding[] = []
  let start = from
  for (let page = 0; page < 10; page++) {
    const r = (await jget(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${symbol}&startTime=${start}&limit=1000`)) as Array<{ fundingTime: number; fundingRate: string }>
    for (const x of r) if (Number.isFinite(Number(x.fundingRate))) out.push({ t: Number(x.fundingTime), rate: Number(x.fundingRate) })
    if (r.length < 1000) break
    start = Number(r[r.length - 1].fundingTime) + 1
  }
  fundingCache.set(symbol, { at: Date.now(), from, rows: out })
  return out
}

/**
 * Every strategy's ledger (ledger.ts) from its closed real and shadow trades
 * since `since`, with each market's real funding (markets whose funding cannot
 * be read fall back to the default rate, and the ledger says how many trades did).
 */
export async function loadLedger(since = STRATEGY_SINCE, limit = DIRECT_CAPS.trades): Promise<StrategyLedger[] | null> {
  if (!SERVER_BOT) return null
  const iso = new Date(since).toISOString()
  const cap = Math.min(limit, DIRECT_CAPS.trades)
  const direct = async () => {
    const [real, shadow] = await Promise.all([
      restAll<Raw>(
        `bot_trades?select=id,symbol,mode,strategy,side,entry,exit,sl,initial_sl,planned_sl,bar_time,opened_at,closed_at,exit_reason,r_multiple,fees_usd,risk_usd,slippage_bps&status=eq.closed&opened_at=gte.${iso}&order=id.asc`,
        cap,
      ),
      restAll<Raw>(`bot_shadow_trades?select=id,symbol,strategy,side,entry,exit,sl,interval,bar_time,closed_at,exit_reason,r_net&status=eq.closed&bar_time=gte.${iso}&order=id.asc`, cap),
    ])
    return { real, shadow }
  }
  // The function serves the ledger since STRATEGY_SINCE only; another start reads directly.
  const { real, shadow } =
    since === STRATEGY_SINCE ? await viaSummary('ledger', 'long', (v) => ({ real: rows<Raw>(v.real), shadow: rows<Raw>(v.shadow) }), direct) : await direct()
  const trades = [...fromReal(real), ...fromShadow(shadow)]
  const symbols = [...new Set(trades.map((t) => t.symbol).filter(Boolean))]
  const from = Math.min(since, ...trades.map((t) => t.openedAt)) - 8 * 3_600_000
  const got = await Promise.allSettled(symbols.map((s) => fundingSince(s, from)))
  const funding: Record<string, Funding[] | undefined> = {}
  symbols.forEach((s, i) => {
    const g = got[i]
    funding[s] = g.status === 'fulfilled' ? g.value : undefined
  })
  return buildLedger(trades, funding)
}

/** One whole bot_state value the cards render (an allow-listed key: api/bot-summary.mjs STATE_KEYS). */
function loadStateValue(key: string): Promise<unknown> {
  return viaSummary(
    'state&key=' + encodeURIComponent(key),
    'long',
    (v) => v.value ?? null,
    async () => {
      const r = await rest<Array<{ value: unknown }>>('bot_state?select=value&key=eq.' + encodeURIComponent(key))
      return r.length ? r[0].value : null
    },
  )
}

/** The latest strategy audit (radar-worker/scripts/audit.ts --publish); null when none has been published. */
export async function loadAudit(): Promise<AuditReport | null> {
  if (!SERVER_BOT) return null
  const v = await loadStateValue('audit:latest')
  return v == null ? null : normalizeAudit(v)
}

/** The latest strategy study (radar-worker/scripts/study.ts --publish); null when none has been published. */
export async function loadStudy(): Promise<StudyView | null> {
  if (!SERVER_BOT) return null
  const v = await loadStateValue('study:latest')
  return v == null ? null : normalizeStudy(v)
}

/** The news reaction study (scripts/news-study.ts --publish) and N1's latest paper decisions (news_signals; empty before its table exists). */
export async function loadNewsStudy(): Promise<{ study: NewsStudyView | null; signals: NewsSignal[] }> {
  if (!SERVER_BOT) return { study: null, signals: [] }
  return viaSummary(
    'newsstudy',
    'long',
    (v) => ({ study: v.study == null ? null : normalizeNewsStudy(v.study), signals: normalizeSignals(rows(v.signals)) }),
    async () => {
      const [r, sig] = await Promise.all([
        rest<Array<{ value: unknown }>>('bot_state?select=value&key=eq.news:study'),
        rest<unknown[]>('news_signals?select=event_time,asset,category,side,reason,z60,net_pct&order=event_time.desc&limit=60').catch(() => []),
      ])
      return { study: r.length ? normalizeNewsStudy(r[0].value) : null, signals: normalizeSignals(sig) }
    },
  )
}

/** The bot's latest market context (radar-worker/src/context/); null when none is stored yet. */
export async function loadContext(): Promise<ContextView | null> {
  if (!SERVER_BOT) return null
  const v = await loadStateValue('context:latest')
  return v == null ? null : normalizeContext(v)
}

export interface NewsIntelData {
  now: number
  events: NewsEvent[]
  reactions: ReactionRow[]
  context: Context4h[]
  trades: NewsTrade[]
  /** Tables the bot has not created yet (it does on its next run). */
  missing: string[]
}

/** The news view's rows (api/bot-summary.mjs 'newsintel'), also what the direct read assembles. */
interface NewsRows {
  events: Raw[]
  reactions: Raw[]
  context: Raw[]
  real: Raw[]
  shadow: Raw[]
  missing: string[]
}

/** News rows → the News trading intelligence card's input (pure; shared by both read paths). */
export function newsIntelFrom(r: NewsRows, now = Date.now()): NewsIntelData {
  const STEP: Record<string, number> = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000 }
  const trades: NewsTrade[] = []
  for (const x of r.real) {
    const rr = n(x.r_multiple)
    const t = Date.parse(String(x.opened_at))
    if (rr == null || !Number.isFinite(t)) continue
    trades.push({ key: 'r' + x.id, strategy: typeof x.strategy === 'string' && x.strategy ? x.strategy : x.mode === 'trend' ? 'f1' : 'ml', kind: 'real', symbol: String(x.symbol), side: Number(x.side) > 0 ? 1 : -1, entryTime: t, r: rr })
  }
  for (const x of r.shadow) {
    const rr = n(x.r_net)
    const t = Date.parse(String(x.bar_time))
    if (rr == null || !Number.isFinite(t)) continue
    trades.push({ key: 's' + x.id, strategy: typeof x.strategy === 'string' && x.strategy ? x.strategy : 'ml', kind: 'shadow', symbol: String(x.symbol), side: Number(x.side) > 0 ? 1 : -1, entryTime: t + (STEP[String(x.interval)] ?? STEP['4h']), r: rr })
  }
  return {
    now,
    events: r.events
      .map((x) => ({
        time: Date.parse(String(x.event_time)),
        category: String(x.category),
        title: String(x.title),
        source: String(x.source),
        impact: strOrNull(x.impact),
        unit: strOrNull(x.unit),
        forecast: n(x.forecast_num),
        actual: n(x.actual_num),
        previous: n(x.previous_num),
        revisedPrevious: n(x.revised_previous_num),
        surprise: n(x.surprise),
        decision: strOrNull(x.decision),
      }))
      .filter((e) => Number.isFinite(e.time)),
    reactions: r.reactions.map((x) => ({ time: Date.parse(String(x.event_time)), asset: String(x.asset), horizon: Number(x.horizon_min), ret: Number(x.ret_pct), z: n(x.z), range: n(x.range_pct) })).filter((x) => Number.isFinite(x.time) && Number.isFinite(x.ret)),
    context: r.context.map((x) => ({ time: Date.parse(String(x.bar_time)), regime: String(x.regime), btcDir4h: strOrNull(x.btc_dir_4h) })).filter((c) => Number.isFinite(c.time)),
    trades: trades.sort((a, b) => a.entryTime - b.entryTime),
    missing: r.missing,
  }
}

/** Everything the News trading intelligence card needs (newsIntel.ts). A table not created yet reads as empty. */
export async function loadNewsIntel(limit = DIRECT_CAPS.news): Promise<NewsIntelData | null> {
  if (!SERVER_BOT) return null
  const cap = Math.min(limit, DIRECT_CAPS.news)
  return viaSummary(
    'newsintel&cats=' + TRACKED_NEWS.join(','),
    'long',
    (v) => newsIntelFrom({ events: rows(v.events), reactions: rows(v.reactions), context: rows(v.context), real: rows(v.real), shadow: rows(v.shadow), missing: rows<string>(v.missing) }),
    async () => {
      const missing: string[] = []
      const soft = <T,>(name: string, p: Promise<T[]>) => p.catch(() => (missing.push(name), [] as T[]))
      const [events, reactions, context, real, shadow] = await Promise.all([
        soft('econ_events', restAll<Raw>(`econ_events?select=category,title,source,impact,event_time,unit,forecast_num,actual_num,previous_num,revised_previous_num,surprise,decision&country=eq.USD&category=in.(${TRACKED_NEWS.join(',')})&order=event_time.asc`, cap)),
        soft('econ_reactions', restAll<Raw>('econ_reactions?select=event_time,asset,horizon_min,ret_pct,z,range_pct&order=event_time.asc', cap)),
        soft('market_context', restAll<Raw>('market_context?select=bar_time,regime,btc_dir_4h&order=bar_time.asc', cap)),
        restAll<Raw>('bot_trades?select=id,strategy,mode,symbol,side,opened_at,r_multiple&status=eq.closed&order=id.asc', Math.min(cap, DIRECT_CAPS.trades)),
        restAll<Raw>('bot_shadow_trades?select=id,strategy,symbol,side,bar_time,interval,r_net&status=eq.closed&order=id.asc', Math.min(cap, DIRECT_CAPS.trades)),
      ])
      return newsIntelFrom({ events, reactions, context, real, shadow, missing })
    },
  )
}

/** The model calibration study (radar-worker/src/research/calib.ts), refreshed daily by the bot; null before the first. */
export async function loadMlEval(): Promise<MlEval | null> {
  if (!SERVER_BOT) return null
  const v = await loadStateValue('ml:eval')
  return v == null ? null : normalizeMlEval(v)
}

/** The bot's daily reports (newest first) and the weekly comparison (radar-worker/src/research/report.ts). */
export async function loadReports(): Promise<{ daily: DayReport[]; weekly: WeekReport | null } | null> {
  if (!SERVER_BOT) return null
  return viaSummary(
    'reports',
    'long',
    (v) => ({ daily: normalizeDaily(v.daily), weekly: normalizeWeekly(v.weekly) }),
    async () => {
      const r = await rest<Array<{ key: string; value: unknown }>>('bot_state?select=key,value&key=in.(report:daily,report:weekly)')
      const get = (k: string) => r.find((x) => x.key === k)?.value
      return { daily: normalizeDaily(get('report:daily')), weekly: normalizeWeekly(get('report:weekly')) }
    },
  )
}

/** The status bar: heartbeat, open positions, strategy states and today's closed demo trades (one summary read and the account). */
export async function loadBotStatus(now = Date.now()): Promise<BotStatus | null> {
  if (!SERVER_BOT) return null
  const [st, snap] = await Promise.all([loadStatusRows(now), loadAccountSnapshot()])
  const hb = st.heartbeat
  const acct = snap.account as { positions?: unknown[] } | null
  const strategies = normalizeStrategies(st.strategies).map((x) => ({ id: x.id, state: x.state }))
  return botStatus({
    now,
    heartbeat: hb && Number.isFinite(Number(hb.t)) ? { t: Number(hb.t), mode: typeof hb.mode === 'string' ? hb.mode : undefined } : null,
    positions: Array.isArray(acct?.positions) ? acct.positions.length : 0,
    strategies,
    todayR: st.todayR,
  })
}

/** BTC's and gold's 1 h reaction to releases between two times (the calendar's "BTC 1h" column). */
export async function loadCalendarReactions(from: number, to: number): Promise<ReactionMap | null> {
  if (!SERVER_BOT) return null
  if (serviceRestricted()) throw new ServiceUnavailableError()
  const a = new Date(from - 600_000).toISOString()
  const b = new Date(to + 600_000).toISOString()
  const r = await restAll<Raw>(`econ_reactions?select=event_time,asset,ret_pct,z&horizon_min=eq.60&asset=in.(BTCUSDT,XAUUSDT)&event_time=gte.${a}&event_time=lte.${b}&order=event_time.asc`, DIRECT_CAPS.news)
  return reactionMap(r.map((x) => ({ time: Date.parse(String(x.event_time)), asset: String(x.asset), ret: Number(x.ret_pct), z: x.z == null ? null : Number(x.z) })).filter((x) => Number.isFinite(x.time) && Number.isFinite(x.ret)))
}

/** The last 12 releases of a category before `before`, with reactions and the regime then (the calendar's history panel). */
export async function loadReleaseHistory(category: string, before: number, limit = 12): Promise<HistoryRow[] | null> {
  if (!SERVER_BOT) return null
  if (serviceRestricted()) throw new ServiceUnavailableError()
  const iso = new Date(before).toISOString()
  const ev = await rest<Raw[]>(`econ_events?select=event_time,title,surprise,decision&country=eq.USD&category=eq.${encodeURIComponent(category)}&event_time=lt.${iso}&order=event_time.desc&limit=${limit * 5}`)
  const events = ev.map((x) => ({ time: Date.parse(String(x.event_time)), title: String(x.title), surprise: x.surprise == null ? null : Number(x.surprise), decision: strOrNull(x.decision) })).filter((e) => Number.isFinite(e.time))
  if (!events.length) return []
  const oldest = Math.min(...events.map((e) => e.time))
  const [rx, cx] = await Promise.all([
    loadCalendarReactions(oldest, before),
    rest<Raw[]>(`market_context?select=bar_time,regime&bar_time=gte.${new Date(oldest - 14_400_000).toISOString()}&bar_time=lte.${iso}&order=bar_time.asc&limit=${DIRECT_CAPS.news}`).catch(() => []),
  ])
  return releaseHistory(events, rx ?? new Map(), cx.map((c) => ({ time: Date.parse(String(c.bar_time)), regime: String(c.regime) })), before, limit)
}

/** The track record: the demo account's hourly equity, the live ledger and the audit (each optional: a part that fails is left empty). */
export async function loadTrackRecord(): Promise<{ equity: EquitySummary | null; lines: StrategyLine[] } | null> {
  if (!SERVER_BOT) return null
  const [eq, ledger, audit] = await Promise.all([
    viaSummary(
      'equity',
      'long',
      (v) => rows<{ t: string; equity: number }>(v.equity),
      () => restAll<{ t: string; equity: number }>('bot_equity?select=t,equity&order=t.asc', DIRECT_CAPS.equity),
    ).catch(() => []),
    loadLedger().catch(() => null),
    loadAudit().catch(() => null),
  ])
  return {
    equity: equitySummary(eq.map((r) => ({ t: Date.parse(r.t), equity: Number(r.equity) }))),
    lines: strategyLines(ledger ?? [], audit?.strategies ?? []),
  }
}
