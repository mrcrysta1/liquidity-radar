// radar-bot: the autonomous trading loop, on the Binance Futures testnet.
//
//   npm run bot
//
// Every TICK_MS: read the control switch, update equity and the risk limits,
// then let each symbol's trader reconcile, manage exits and — on a newly
// closed bar — decide. Learns from every closed real and shadow trade, trains
// a challenger model hourly, and writes performance metrics for the site.
// Needs DATABASE_URL, BINANCE_API_KEY and BINANCE_API_SECRET in .env.
// TESTNET ONLY: FUTURES_BASE must be an allowed testnet URL (bot/futures.ts).
import { existsSync } from 'node:fs'
import { connect } from './db.ts'
import { Futures, TESTNET } from './bot/futures.ts'
import { checkLimits } from './bot/risk.ts'
import { readAccount } from './bot/account.ts'
import type { AccountFill } from './bot/account.ts'
import { BotStore } from './bot/store.ts'
import { DEFAULT_LEARN, DEFAULT_TRADER, INTERVAL_DEFAULTS, INTERVAL_MAX_NOTIONAL_X, SymbolTrader } from './bot/trader.ts'
import { DEFAULT_SETUP } from './bot/setup.ts'
import { buildMetrics } from './bot/learning.ts'
import { INTERVAL_MS } from './bot/data.ts'
import type { TraderConfig } from './bot/trader.ts'

if (existsSync('.env')) process.loadEnvFile('.env')
const env = process.env
for (const k of ['DATABASE_URL', 'BINANCE_API_KEY', 'BINANCE_API_SECRET']) {
  if (!env[k]) {
    console.error(k + ' is not set — see .env.example')
    process.exit(1)
  }
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && isFinite(Number(v)) ? Number(v) : d)
// BOT_ONCE=1: run one tick and exit (for a scheduler such as GitHub Actions).
const ONCE = env.BOT_ONCE === '1'
const SYMBOLS = (env.BOT_SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XAUUSDT').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
const TICK_MS = num(env.BOT_TICK_MS, 15_000)
// BOT_RUN_MINUTES: run continuously for this long, then exit cleanly so a
// hosted runner (GitHub Actions, 6 h per job) can hand over to the next run.
// Those regular handovers are not news, so they log to the console only.
const RUN_MS = num(env.BOT_RUN_MINUTES, 0) * 60_000
const DEADLINE = RUN_MS > 0 ? Date.now() + RUN_MS : Infinity
const HANDOFF = RUN_MS > 0
// BOT_INTERVAL: candle size the bot decides on (5m, 15m, 1h, 4h; default 4h).
const INTERVAL = INTERVAL_MS[env.BOT_INTERVAL || ''] ? (env.BOT_INTERVAL as string) : DEFAULT_TRADER.interval
// BOT_MIN_EV: the expected-value bar (R, after fees) a side must clear. "any"
// = no extra bar in the walk-forward test. Live entries always also need a
// calibrated EV > 0 (setup rules); ideas below the bar become shadow trades.
// (A finite number, not -Infinity: the model's settings are stored as JSON.)
const MIN_EV = env.BOT_MIN_EV === 'any' ? -1e9 : num(env.BOT_MIN_EV, DEFAULT_TRADER.wf.minEvR)
// The bracket every trade (and every training label) uses, in ATRs and bars.
const BRACKET = {
  slAtr: num(env.BOT_SL_ATR, DEFAULT_TRADER.wf.bracket.slAtr),
  tpAtr: num(env.BOT_TP_ATR, DEFAULT_TRADER.wf.bracket.tpAtr),
  horizon: Math.max(1, Math.round(num(env.BOT_HORIZON, DEFAULT_TRADER.wf.bracket.horizon))),
}
const cfg: TraderConfig = {
  ...DEFAULT_TRADER,
  ...INTERVAL_DEFAULTS[INTERVAL],
  interval: INTERVAL,
  wf: { ...DEFAULT_TRADER.wf, minEvR: MIN_EV, bracket: BRACKET },
  // Setup rules, checked before any order (bot/setup.ts). EV must also clear BOT_MIN_EV.
  setup: {
    minRR: num(env.BOT_MIN_RR, DEFAULT_SETUP.minRR),
    maxCostR: num(env.BOT_MAX_COST_R, DEFAULT_SETUP.maxCostR),
    cooldownMs: num(env.BOT_COOLDOWN_MIN, DEFAULT_SETUP.cooldownMs / 60_000) * 60_000,
    maxOpen: num(env.BOT_MAX_OPEN, DEFAULT_SETUP.maxOpen),
    maxTradesPerDay: num(env.BOT_MAX_TRADES_DAY, DEFAULT_SETUP.maxTradesPerDay),
    minEvR: DEFAULT_SETUP.minEvR,
  },
  learn: {
    ...DEFAULT_LEARN,
    everyMs: num(env.BOT_LEARN_EVERY_MIN, DEFAULT_LEARN.everyMs / 60_000) * 60_000,
    everyTrades: num(env.BOT_LEARN_EVERY_TRADES, DEFAULT_LEARN.everyTrades),
    shadow: env.BOT_SHADOW !== '0',
    shadowMaxOpen: num(env.BOT_SHADOW_MAX_OPEN, DEFAULT_LEARN.shadowMaxOpen),
    // The recent stretch a challenger is judged on (and the champion with it).
    holdoutMs: num(env.BOT_HOLDOUT_HOURS, DEFAULT_LEARN.holdoutMs / 3_600_000) * 3_600_000,
    select: {
      ...DEFAULT_LEARN.select,
      ...(env.BOT_PROMOTE_MIN_TRADES ? { minTrades: num(env.BOT_PROMOTE_MIN_TRADES, 30) } : {}),
      ...(env.BOT_PROMOTE_CONFIDENCE ? { confidence: num(env.BOT_PROMOTE_CONFIDENCE, 0.95) } : {}),
    },
  },
  mode: env.BOT_MODE === 'explore' ? 'explore' : 'gated',
  risk: {
    riskPerTrade: num(env.RISK_PER_TRADE, DEFAULT_TRADER.risk.riskPerTrade),
    maxNotionalX: num(env.MAX_NOTIONAL_X, INTERVAL_MAX_NOTIONAL_X[INTERVAL] ?? DEFAULT_TRADER.risk.maxNotionalX),
    leverage: num(env.LEVERAGE, DEFAULT_TRADER.risk.leverage),
    minMarginUsd: num(env.BOT_MIN_MARGIN, DEFAULT_TRADER.risk.minMarginUsd ?? 100),
    maxDailyLoss: num(env.MAX_DAILY_LOSS, DEFAULT_TRADER.risk.maxDailyLoss),
    maxDrawdown: num(env.MAX_DRAWDOWN, DEFAULT_TRADER.risk.maxDrawdown),
  },
}

const db = connect(env.DATABASE_URL!, env.DATABASE_CA_FILE)
const store = new BotStore(db)
const ex = new Futures(env.BINANCE_API_KEY!, env.BINANCE_API_SECRET!, env.FUTURES_BASE || TESTNET)
for (let attempt = 1; ; attempt++) {
  try {
    await ex.syncTime()
    break
  } catch (e) {
    const wait = Math.min(120, 5 * 2 ** (attempt - 1))
    console.warn(`cannot reach ${ex.base} (attempt ${attempt}): ${(e as Error).message} — retrying in ${wait}s`)
    if (ONCE && attempt >= 3) process.exit(1)
    await new Promise((r) => setTimeout(r, wait * 1000))
  }
}
if (HANDOFF) console.log(new Date().toISOString(), `bot run started · until ${new Date(DEADLINE).toISOString()}`)
else if (!ONCE) await store.event('info', null, `bot starting on ${ex.base} (${ex.isTestnet ? 'TESTNET' : 'MAINNET'}) · mode ${cfg.mode} · ${SYMBOLS.join(', ')} · ${cfg.interval} bars · risk ${(cfg.risk.riskPerTrade * 100).toFixed(2)}%/trade · bracket ${BRACKET.slAtr}/${BRACKET.tpAtr} ATR over ${BRACKET.horizon} bars · max ${cfg.setup.maxOpen} open, ${cfg.setup.maxTradesPerDay}/day`)

const traders: SymbolTrader[] = []
for (const s of SYMBOLS) {
  const t = new SymbolTrader(ex, store, s, cfg)
  // A slow or flaky link should delay startup, not kill it.
  for (let attempt = 1; ; attempt++) {
    try {
      await t.init()
      break
    } catch (e) {
      const wait = Math.min(300, 10 * 2 ** (attempt - 1))
      await store.event('warn', s, `setup failed (attempt ${attempt}): ${(e as Error).message} — retrying in ${wait}s`)
      if (ONCE && attempt >= 2) process.exit(1)
      await new Promise((r) => setTimeout(r, wait * 1000))
    }
  }
  traders.push(t)
}

let stopping = false
const STARTED = Date.now()
// One summary row per run: a GitHub Actions run id when there is one.
const RUN_ID = env.GITHUB_RUN_ID ? `gh-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT || '1'}` : `local-${new Date(STARTED).toISOString()}`
let lastControl = true
let lastEquityAt = 0
/** Last equity actually read; shown in the heartbeat when a read fails. */
let lastEquity: number | null = null
let balanceMissing = false
let lastMetricsAt = 0

// Performance figures for the website (bot_state 'metrics' + bot_metrics), hourly.
const METRIC_DAYS = 30
async function writeMetrics(now: number): Promise<void> {
  const inp = await store.metricInputs(now - METRIC_DAYS * 86_400_000)
  await store.saveMetrics(now, buildMetrics(inp, now, METRIC_DAYS))
}

// The account mirror the website shows (bot_state 'account'): the same wallet,
// unrealized P&L, margin, available balance, positions, orders and fills as the
// Binance panel. Fills are slower to change and cost more, so once a minute.
let fills: AccountFill[] = []
let lastFillsAt = 0
async function mirrorAccount(now: number): Promise<void> {
  const refresh = now - lastFillsAt >= 60_000
  if (refresh) lastFillsAt = now
  const snap = await readAccount(ex, SYMBOLS, now, refresh ? undefined : fills)
  fills = snap.fills
  await store.setState('account', snap)
}
/**
 * What this run did, as one log line and a bot_run_summaries row: decisions,
 * real trades (win rate, mean R, PnL), shadow trades, retrains and
 * promotions, the guard, and whether entries are halted. Hourly and at the end.
 */
async function runSummary(final: boolean): Promise<void> {
  const f = await store.runFigures(STARTED)
  const s = traders.map((t) => t.stats)
  const add = (k: 'decisions' | 'entries' | 'entryErrors' | 'lateSkipped' | 'learned') => s.reduce((a, x) => a + x[k], 0)
  const rejected = { model: 0, risk: 0, setup: 0 }
  for (const x of s) for (const k of ['model', 'risk', 'setup'] as const) rejected[k] += x.rejected[k]
  const risk = await store.risk()
  const guards = await store.guards()
  const closed = f.closed
  const n = closed.length
  const mean = (v: number[]) => (v.length ? v.reduce((a, x) => a + x, 0) / v.length : null)
  const real = {
    opened: f.opened,
    closed: n,
    winRate: n ? closed.filter((x) => x.r > 0).length / n : null,
    avgR: mean(closed.map((x) => x.r)),
    pnlUsd: closed.reduce((a, x) => a + x.pnl, 0),
  }
  const shadowR = f.shadowsClosed.map((x) => x.r)
  const shadow = { opened: f.shadowsOpened, closed: f.shadowsClosed.length, avgR: mean(shadowR), wouldTradeAvgR: mean(f.shadowsClosed.filter((x) => x.kind === 'risk').map((x) => x.r)) }
  const hours = (Date.now() - STARTED) / 3_600_000
  const summary = {
    runId: RUN_ID,
    final,
    hours,
    decisions: add('decisions'),
    lateSkipped: add('lateSkipped'),
    learned: add('learned'),
    entryErrors: add('entryErrors'),
    rejected,
    real,
    shadow,
    retrains: f.retrains,
    promotions: f.promotions,
    guards: guards.filter((g) => g.mode !== 'active'),
    halted: risk.halted ? risk.haltReason : null,
    controlEnabled: lastControl,
    equity: lastEquity,
  }
  const r2 = (v: number | null) => (v == null ? '–' : (v >= 0 ? '+' : '') + v.toFixed(2))
  const notActive = summary.guards.map((g) => `${g.symbol}${g.side > 0 ? '↑' : '↓'}${g.mode}`)
  console.log(
    new Date().toISOString(),
    `run summary${final ? ' (final)' : ''} · ${hours.toFixed(1)} h · ${summary.decisions} decisions · real ${real.opened} opened / ${n} closed` +
      (n ? ` (win ${((real.winRate ?? 0) * 100).toFixed(0)}%, ${r2(real.avgR)}R avg, ${r2(real.pnlUsd)} USDT)` : '') +
      ` · shadows ${shadow.opened} opened / ${shadow.closed} closed (${r2(shadow.avgR)}R avg, would-trade ${r2(shadow.wouldTradeAvgR)}R)` +
      ` · not taken: model ${rejected.model}, limits ${rejected.risk}, setup ${rejected.setup}` +
      ` · retrains ${f.retrains}, promoted ${f.promotions} · entry errors ${summary.entryErrors}` +
      ` · guard ${notActive.length ? notActive.join(' ') : 'all active'}` +
      ` · ${risk.halted ? 'HALTED — ' + risk.haltReason : lastControl ? 'entries allowed' : 'entries switched off'}`,
  )
  await store.saveRunSummary(RUN_ID, STARTED, summary, final)
}

async function tick(): Promise<void> {
  const now = Date.now()
  const control = await store.getState<{ enabled?: boolean }>('control', { enabled: true })
  lastControl = control.enabled !== false
  // A missing USDT row or a failed read is "unknown", not 0: reading it as 0
  // would trip the drawdown kill switch. The limits are skipped this tick.
  const read = await ex.balanceUsdt().catch((e) => {
    console.warn('balance read failed', (e as Error).message)
    return null
  })
  // One event per outage, not one per tick.
  if (read == null && !balanceMissing) await store.event('warn', null, 'USDT balance unavailable — risk limits skipped until it can be read')
  balanceMissing = read == null
  if (read != null) lastEquity = read
  const equity = lastEquity
  const lim = checkLimits(await store.risk(), read, now, cfg.risk)
  await store.setState('risk', lim.state)
  if (lim.state.halted && lim.state.haltReason !== (await store.getState<string>('lastHalt', ''))) {
    await store.event('warn', null, 'entries halted — ' + lim.state.haltReason)
    await store.setState('lastHalt', lim.state.haltReason)
  }
  if (read != null && (ONCE || now - lastEquityAt >= 3_600_000)) {
    lastEquityAt = now
    await store.equity(now - (now % 3_600_000), read)
  }
  await store.setState('heartbeat', { t: now, equity, mode: cfg.mode, venue: ex.base })
  await mirrorAccount(now).catch((e) => console.error('account mirror', (e as Error).message))
  if (ONCE || now - lastMetricsAt >= 3_600_000) {
    lastMetricsAt = now
    await writeMetrics(now).catch((e) => console.error('metrics', (e as Error).message))
    if (now > STARTED + 60_000) await runSummary(false).catch((e) => console.error('run summary', (e as Error).message))
  }
  const canEnter = control.enabled !== false && lim.canEnter
  for (const t of traders) {
    try {
      await t.tick(canEnter, now)
    } catch (e) {
      await store.event('error', t.symbol, 'tick failed: ' + (e as Error).message)
    }
  }
}

async function loop(): Promise<void> {
  while (!stopping && Date.now() < DEADLINE) {
    const t0 = Date.now()
    await tick().catch((e) => console.error('tick', e))
    await new Promise((r) => setTimeout(r, Math.max(1000, TICK_MS - (Date.now() - t0))))
  }
  if (stopping) return
  // Run time used up: hand over. Positions keep their exchange-side stop and
  // target, and every bit of state is in the database for the next run.
  await runSummary(true).catch((e) => console.error('run summary', (e as Error).message))
  console.log(new Date().toISOString(), 'run time over, handing over to the next run')
  await db.end().catch(() => {})
  process.exit(0)
}

async function shutdown(): Promise<void> {
  if (stopping) return
  stopping = true
  await runSummary(true).catch((e) => console.error('run summary', (e as Error).message))
  // Open positions keep their exchange-side stop and target; nothing to unwind.
  if (!HANDOFF) await store.event('info', null, 'bot stopping (positions keep their exchange-side stop/target)')
  await db.end().catch(() => {})
  process.exit(0)
}
// A stray network rejection must not take down a process that guards open positions.
process.on('unhandledRejection', (e) => console.error(new Date().toISOString(), 'unhandled:', (e as Error)?.message || e))
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
if (ONCE) {
  await tick()
  console.log(new Date().toISOString(), 'tick done')
  await db.end().catch(() => {})
  process.exit(0)
} else void loop()
