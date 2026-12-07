// One symbol's trading loop: reconcile what the exchange holds with what the
// database says, enforce the time exit, and on each newly closed bar ask the
// model and — if every check passes — open a bracketed position.
//
// Order of operations on entry is chosen so that a crash at any point leaves
// something safe and visible: market fill → trade row written → exchange-side
// stop placed (or the position is closed at once if it cannot be) → maker
// take-profit placed. A position the database does not know about is closed.
//
// Before any order, the setup rules (setup.ts) and the live-performance guard
// (risk.ts) must pass. A valid setup that is not taken — for any reason —
// becomes a shadow trade, resolved on market bars, tagged with why it was not
// taken; so the bot keeps learning while it is halted or paused. Every closed
// real or shadow trade refits the probability calibration (batch Platt) and
// re-judges the guard; every hour (or 20 closed trades) a challenger model is
// trained on bars plus stored trade outcomes and replaces the champion only if
// it is significantly better on a held-out recent slice after costs (paired
// block bootstrap). The walk-forward gate is refreshed every retrainMs.
//
// The model is pluggable: decisions go through a Predictor (predictor.ts);
// the default is the MLP pair from walkforward.fitModel.
import { closedBars, INTERVAL_MS } from './data.ts'
import { lastPrice } from '../binance.ts'
import { FEATURES, WARMUP, costR, featureAt, indicators } from './features.ts'
import { roundStep, roundTick } from './futures.ts'
import type { Fill, Position, SymbolRules } from './futures.ts'
import { DEFAULT_GUARD, assessGuard, size } from './risk.ts'
import type { GuardConfig, GuardState, RiskConfig } from './risk.ts'
import type { BotStore, ModelRow, OpenTrade } from './store.ts'
import { DEFAULT_GATE, DEFAULT_WF, fitModel, gate, walkForward } from './walkforward.ts'
import type { Metrics, Sample, WfConfig } from './walkforward.ts'
import type { Bar, Ind } from './features.ts'
import { DEFAULT_SETUP, checkSetup } from './setup.ts'
import type { SetupCheck, SetupConfig } from './setup.ts'
import {
  ALL_REGIMES,
  DEFAULT_SELECT,
  calibrate,
  fitPlatt,
  pairedTest,
  pickCalibration,
  regimeOf,
  resolveShadow,
  rowValues,
  scoreModel,
  selectChampion,
  splitForChallenger,
} from './learning.ts'
import type { SelectOpts } from './learning.ts'
import { expectedR, predictorFor } from './predictor.ts'
import type { Predictor, StoredModel } from './predictor.ts'

/** Trains one model on bars [from, to) plus stored trade outcomes; the default is walkforward.fitModel. */
export type Trainer = (b: Bar[], ind: Ind, from: number, to: number, cfg: WfConfig, seed: number, extra: Sample[]) => StoredModel | null

/** Why a valid setup was not taken: the setup rules, the model's verdict, or a limit. */
export function rejectKind(chk: SetupCheck, c: SetupConfig): 'setup' | 'model' | 'risk' {
  if (!(chk.rr >= c.minRR) || !(chk.costR <= c.maxCostR)) return 'setup'
  if (chk.model.length) return 'model'
  return 'risk'
}

/** Binance error codes meaning this account cannot trade the symbol at all (e.g. -4411: TradFi-Perps agreement not signed). */
const SYMBOL_BLOCKED_CODES = new Set([-4411])

/** The exchange calls the trader needs — Futures implements it; tests fake it. */
export interface Exchange {
  base: string
  rules(symbol: string): Promise<SymbolRules>
  /** null when the balance cannot be read (no USDT row). */
  balanceUsdt(): Promise<number | null>
  position(symbol: string): Promise<Position>
  setup(symbol: string, leverage: number): Promise<void>
  marketOrder(symbol: string, side: 'BUY' | 'SELL', quantity: string, reduceOnly?: boolean, clientId?: string): Promise<{ orderId: number; avgPrice: string; executedQty: string }>
  bracketLeg(symbol: string, side: 'BUY' | 'SELL', type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string, clientAlgoId: string): Promise<{ algoId: number }>
  takeProfitLimit(symbol: string, side: 'BUY' | 'SELL', quantity: string, price: string, clientId: string): Promise<{ orderId: number; status: string }>
  cancelAllOrders(symbol: string): Promise<void>
  cancelAllAlgo(symbol: string): Promise<void>
  fills(symbol: string, startTime: number): Promise<Fill[]>
}

export interface TraderConfig {
  interval: string
  mode: 'gated' | 'explore'
  risk: RiskConfig
  wf: WfConfig
  /** Bars of history for training + walk-forward. */
  historyBars: number
  retrainMs: number
  /** A bar is not traded when the decision comes this long after it closed. */
  maxLateMs: number
  /** Rules every setup must pass before an order is placed. */
  setup: SetupConfig
  learn: LearnConfig
  /** Injected for tests; defaults to Binance spot klines. */
  bars?: (symbol: string, interval: string, count: number) => Promise<Bar[]>
  /** Injected for tests; defaults to the Binance spot ticker (public, unsigned). Prices non-USDT fees. */
  price?: (symbol: string) => Promise<number>
  /** Trains challengers; defaults to walkforward.fitModel (the MLP). */
  train?: Trainer
  /** Live-performance guard; defaults to DEFAULT_GUARD. */
  guard?: GuardConfig
}

export interface LearnConfig {
  /** Train a challenger this often... */
  everyMs: number
  /** ...or after this many real + shadow trades on the symbol have closed. */
  everyTrades: number
  /** The most recent stretch held out to compare challenger and champion. */
  holdoutMs: number
  /** Fewest held-out outcomes a comparison needs. */
  minHoldout: number
  /** Record and resolve shadow trades. */
  shadow: boolean
  /** Shadow trades open at once per symbol (1 = like a real position). */
  shadowMaxOpen: number
  /** What a challenger must show to be promoted (minHoldout above wins over select.minHoldout). */
  select?: Partial<SelectOpts>
  /** Calibration: fit on the champion's own outcomes once it has this many, else on all recent ones. */
  calMinModel?: number
  /** A regime gets its own calibration once it has this many outcomes; until then the pooled one applies. */
  calMinRegime?: number
}

export const DEFAULT_LEARN: LearnConfig = {
  everyMs: 60 * 60_000,
  everyTrades: 20,
  holdoutMs: 24 * 3_600_000,
  minHoldout: 20,
  shadow: true,
  shadowMaxOpen: 1,
  select: DEFAULT_SELECT,
  calMinModel: 50,
  calMinRegime: 30,
}

/** What one trader did during this process's life (for the run summary). */
export interface TraderStats {
  decisions: number
  entries: number
  entryErrors: number
  rejected: { model: number; risk: number; setup: number }
  shadowsOpened: number
  shadowsClosed: number
  shadowR: number
  learned: number
  retrains: number
  promotions: number
  lateSkipped: number
}

export const DEFAULT_TRADER: TraderConfig = {
  interval: '4h',
  mode: 'gated',
  risk: { riskPerTrade: 0.005, maxNotionalX: 2, leverage: 3, minMarginUsd: 100, maxDailyLoss: 0.03, maxDrawdown: 0.15 },
  wf: DEFAULT_WF,
  historyBars: 4380, // ~2 years of 4h bars
  retrainMs: 24 * 3_600_000,
  // Scheduled runs (GitHub Actions) can start well after a bar closes.
  maxLateMs: 3 * 60 * 60_000,
  setup: DEFAULT_SETUP,
  learn: DEFAULT_LEARN,
}

/** The walk-forward verdict for a symbol (bot_state 'wf:SYMBOL:INTERVAL'). */
export interface GateState {
  t: number
  pass: boolean
  reasons: string[]
  metrics: Metrics
}

/**
 * Walk-forward runs are the heavy job (tens of seconds each); traders share the
 * tick loop, so at most one starts per minute and the others wait their turn.
 */
export const heavyJobs = { at: 0, spacingMs: 60_000 }

const pct = (p: number) => (p * 100).toFixed(1) + '%'

/**
 * Settings that depend on the candle size (BOT_INTERVAL). 5-minute bars: about
 * a month of history, retrain every 6 h, act within 2 min of a close (the bot
 * ticks every 15 s), and a smaller notional cap — on 5m bars the stop is so
 * tight that risk sizing alone would reach the cap on every trade, and fees
 * (~0.14% round trip) are charged on the notional.
 */
export const INTERVAL_DEFAULTS: Record<string, Partial<TraderConfig>> = {
  '5m': { historyBars: 8_640, retrainMs: 6 * 3_600_000, maxLateMs: 2 * 60_000 },
  '15m': { historyBars: 8_640, retrainMs: 12 * 3_600_000, maxLateMs: 5 * 60_000 },
  '1h': { historyBars: 8_760, retrainMs: 24 * 3_600_000, maxLateMs: 20 * 60_000 },
  '4h': {},
}
export const INTERVAL_MAX_NOTIONAL_X: Record<string, number> = { '5m': 1, '15m': 1 }

const vwap = (f: Fill[]) => {
  const q = f.reduce((a, x) => a + x.qty, 0)
  return q ? f.reduce((a, x) => a + x.price * x.qty, 0) / q : 0
}

export class SymbolTrader {
  readonly symbol: string
  model: ModelRow | null = null
  private ex: Exchange
  private store: BotStore
  private cfg: TraderConfig
  private rules!: SymbolRules
  private lastBar = 0
  /** Why a trade is being closed by us (time exit), so reconcile can label it. */
  private closing = new Map<number, 'time' | 'tp' | 'error'>()
  private finalizeTries = new Map<number, number>()
  /** Latest walk-forward verdict. */
  gate: GateState | null = null
  /** When the last challenger was trained. */
  private learnAt = 0
  /** Real + shadow trades learned from since that challenger. */
  private closedSinceCycle = 0
  /** Last bar the shadow trades were checked on. */
  private shadowBar = 0
  /** The champion as something that predicts. */
  predictor: Predictor | null = null
  /** Live-performance guard per side. */
  guards = new Map<1 | -1, GuardState>()
  /** Until when the exchange refuses this symbol for this account (e.g. an unsigned agreement). */
  private blockedUntil = 0
  stats: TraderStats = {
    decisions: 0,
    entries: 0,
    entryErrors: 0,
    rejected: { model: 0, risk: 0, setup: 0 },
    shadowsOpened: 0,
    shadowsClosed: 0,
    shadowR: 0,
    learned: 0,
    retrains: 0,
    promotions: 0,
    lateSkipped: 0,
  }

  constructor(ex: Exchange, store: BotStore, symbol: string, cfg: TraderConfig) {
    this.ex = ex
    this.store = store
    this.symbol = symbol
    this.cfg = cfg
  }

  private get barsFn() {
    return this.cfg.bars ?? closedBars
  }

  async init(): Promise<void> {
    this.rules = await this.ex.rules(this.symbol)
    await this.ex.setup(this.symbol, this.cfg.risk.leverage)
    this.setModel(await this.champion())
    this.blockedUntil = await this.store.getState<number>('blocked:' + this.symbol, 0)
    this.gate = await this.store.getState<GateState | null>(this.gateKey, null)
    let bars: Bar[] | undefined
    if (!this.gate || Date.now() - this.gate.t > this.cfg.retrainMs) bars = await this.walkForwardGate()
    const ls = await this.store.getState<{ t: number; n?: number }>('learn:' + this.symbol, { t: 0 })
    this.learnAt = Math.max(ls.t || 0, this.model?.createdAt ?? 0)
    this.closedSinceCycle = ls.n || 0
    if (!this.model) await this.learnCycle('initial training', bars)
    await this.refreshGuards(Date.now(), false)
    // Kept in the database, so a bot that runs as short scheduled jobs (BOT_ONCE)
    // decides each bar once, like the long-running one.
    this.lastBar = await this.store.getState<number>('lastBar:' + this.symbol, 0)
  }

  private setModel(m: ModelRow | null): void {
    this.model = m
    this.predictor = m ? predictorFor(m.model) : null
  }

  /** Re-judge the live-performance guard for both sides; logs every change of mode. */
  async refreshGuards(now: number, announce = true): Promise<void> {
    const bt = this.gate?.metrics?.expectancyR
    for (const side of [1, -1] as const) {
      const prev = this.guards.get(side) ?? (await this.store.guard(this.symbol, side))
      const g = assessGuard(await this.store.guardOutcomes(this.symbol, side), prev, typeof bt === 'number' && isFinite(bt) ? bt : null, now, this.cfg.guard ?? DEFAULT_GUARD)
      this.guards.set(side, g)
      await this.store.saveGuard(this.symbol, side, g)
      if (announce && prev && prev.mode !== g.mode)
        await this.store.event(g.mode === 'active' ? 'info' : 'warn', this.symbol, `${side > 0 ? 'LONG' : 'SHORT'} setups ${g.mode === 'active' ? 'back to full size' : g.reason}`)
    }
  }

  private get gateKey(): string {
    return `wf:${this.symbol}:${this.cfg.interval}`
  }

  /** The stored champion, if it was made for the bracket and costs in use now. */
  private async champion(): Promise<ModelRow | null> {
    const m = await this.store.latestModel(this.symbol, this.cfg.interval)
    if (!m) return null
    // Field by field: jsonb does not keep key order.
    const same = (a: object | undefined, b: object) => !!a && Object.entries(b).every(([k, v]) => (a as Record<string, unknown>)[k] === v)
    return same(m.model.cfg?.bracket, this.cfg.wf.bracket) && same(m.model.cfg?.costs, this.cfg.wf.costs) ? m : null
  }

  /** The training window, shrunk for young markets (gold perpetual: listed Dec 2025) so walk-forward still has test folds. */
  private wfCfg(n: number): WfConfig {
    return { ...this.cfg.wf, trainBars: Math.min(this.cfg.wf.trainBars, Math.floor(n * 0.6)) }
  }

  /** Walk-forward the whole history: the out-of-sample verdict gated mode trades on. */
  async walkForwardGate(): Promise<Bar[]> {
    const t0 = Date.now()
    const b = await this.barsFn(this.symbol, this.cfg.interval, this.cfg.historyBars)
    const wf = walkForward(b, this.wfCfg(b.length))
    const g = gate(wf.metrics, DEFAULT_GATE)
    this.gate = { t: Date.now(), pass: g.pass, reasons: g.reasons, metrics: wf.metrics }
    await this.store.setState(this.gateKey, this.gate)
    const x = wf.metrics
    await this.store.event(
      g.pass ? 'info' : 'warn',
      this.symbol,
      `walk-forward in ${Math.round((Date.now() - t0) / 1000)}s — out-of-sample: ${x.trades} trades, ` +
        `win ${(x.winRate * 100).toFixed(1)}%, ${x.expectancyR.toFixed(3)}R/trade, PF ${x.profitFactor.toFixed(2)}, ` +
        `max DD ${x.maxDrawdownR.toFixed(1)}R — gate ${g.pass ? 'PASS' : 'FAIL: ' + g.reasons.join('; ')}`,
    )
    return b
  }

  /**
   * Train a challenger on bars plus stored trade outcomes, score it and the
   * champion on the held-out recent slice, and promote it only if it wins.
   */
  async learnCycle(trigger: string, bars?: Bar[]): Promise<void> {
    const t0 = Date.now()
    this.learnAt = t0
    this.closedSinceCycle = 0
    await this.store.setState('learn:' + this.symbol, { t: t0, n: 0 })
    const b = bars ?? (await this.barsFn(this.symbol, this.cfg.interval, this.cfg.historyBars))
    const ind = indicators(b)
    const wfCfg = this.wfCfg(b.length)
    const step = INTERVAL_MS[this.cfg.interval]
    const exp = await this.store.experience(this.symbol, this.cfg.wf.bracket)
    const holdoutBars = Math.max(48, Math.round(this.cfg.learn.holdoutMs / step))
    const split = splitForChallenger(b, ind, exp, wfCfg, holdoutBars, step)
    const m = (this.cfg.train ?? fitModel)(b, ind, split.trainFrom, split.trainTo, wfCfg, t0 % 100_000, split.extra)
    if (!m) {
      await this.store.event('error', this.symbol, `retrain failed: not enough history (${b.length} bars)`)
      return
    }
    this.stats.retrains++
    const champ = this.model
    // Compare on what neither model has seen if there is enough of it; otherwise
    // on the whole slice (which can favour the champion — a conservative bias).
    const fair = champ ? split.holdout.filter((r) => r.knownAt > champ.createdAt) : split.holdout
    const outcomes = (rows: typeof fair) => rows.reduce((a, r) => a + r.outcomes.length, 0)
    // In time order, so the block bootstrap resamples neighbouring rows together.
    const rows = (outcomes(fair) >= this.cfg.learn.minHoldout ? fair : split.holdout).slice().sort((a, c) => a.knownAt - c.knownAt)
    const minEv = Math.max(this.cfg.setup.minEvR, this.cfg.wf.minEvR)
    const sChall = scoreModel(m, rows, minEv)
    const sChamp = champ ? scoreModel(champ.model, rows, minEv) : null
    // Rows overlap for about one bracket horizon, so that is the bootstrap block.
    const test = champ ? pairedTest(rowValues(champ.model, rows, minEv), rowValues(m, rows, minEv), this.cfg.wf.bracket.horizon, 1000, (t0 % 100_000) + 7) : null
    const sel = selectChampion(sChamp, sChall, { ...DEFAULT_SELECT, ...this.cfg.learn.select, minHoldout: this.cfg.learn.minHoldout }, test)
    const holdout = {
      trigger,
      rows: rows.length,
      fair: rows.length === fair.length,
      challenger: sChall,
      champion: sChamp,
      championId: champ?.id ?? null,
      test,
      promoted: sel.promote,
      reason: sel.reason,
      trainedOn: { bars: split.trainTo - split.trainFrom, trades: split.extra.length },
    }
    const saved = await this.store.saveModel(
      this.symbol,
      this.cfg.interval,
      m,
      this.gate?.metrics ?? { holdout: sChall },
      this.gate?.pass ?? false,
      this.gate?.reasons ?? ['no walk-forward yet'],
      { role: 'challenger', holdout },
    )
    await this.store.saveEval({
      symbol: this.symbol,
      interval: this.cfg.interval,
      challengerId: saved.id,
      championId: champ?.id ?? null,
      trigger,
      promoted: sel.promote,
      reason: sel.reason,
      rows: rows.length,
      fair: holdout.fair,
      challenger: sChall,
      champion: sChamp,
      test,
    })
    if (sel.promote) {
      await this.store.promote(this.symbol, this.cfg.interval, saved.id)
      this.setModel(await this.champion())
      this.stats.promotions++
    }
    await this.store.event(
      'info',
      this.symbol,
      `model v${saved.version} (#${saved.id}, ${trigger}) ${sel.promote ? 'is the new champion' : 'stays challenger'} — ${sel.reason} · ` +
        `held-out ${sChall.n} outcomes · trained on ${split.trainTo - split.trainFrom} bars + ${split.extra.length} trades in ${Math.round((Date.now() - t0) / 1000)}s`,
    )
  }

  /**
   * Learn from newly closed real or shadow trades: refit the calibration of each
   * side they touched on its recent outcomes (batch Platt scaling, pooled over
   * regimes and per regime once it has enough), then re-judge the guard.
   */
  async learnFromClosed(now = Date.now()): Promise<number> {
    const rows = await this.store.unlearned(this.symbol)
    if (!rows.length) return 0
    for (const side of [...new Set(rows.map((r) => r.side))]) await this.recalibrate(side)
    await this.store.markLearned('real', rows.filter((r) => r.kind === 'real').map((r) => r.id))
    await this.store.markLearned('shadow', rows.filter((r) => r.kind === 'shadow').map((r) => r.id))
    this.stats.learned += rows.length
    await this.refreshGuards(now)
    return rows.length
  }

  /** Batch Platt refit for one side, on the champion's own outcomes once there are enough of them. */
  async recalibrate(side: 1 | -1): Promise<void> {
    const all = await this.store.calOutcomes(this.symbol, side)
    const id = this.model?.id ?? null
    const own = id == null ? [] : all.filter((x) => x.modelId === id)
    const use = own.length >= (this.cfg.learn.calMinModel ?? 50) ? own : all
    const modelId = use === own ? id : null
    await this.store.saveCalibration(this.symbol, side, ALL_REGIMES, fitPlatt(use), { method: 'platt', modelId })
    const byRegime = new Map<string, typeof use>()
    for (const x of use) if (x.regime) byRegime.set(x.regime, [...(byRegime.get(x.regime) ?? []), x])
    for (const [regime, pts] of byRegime)
      if (pts.length >= (this.cfg.learn.calMinRegime ?? 30)) await this.store.saveCalibration(this.symbol, side, regime, fitPlatt(pts), { method: 'platt', modelId })
  }

  /** The calibration that applies to a decision: the regime's own once it has enough outcomes, else the pooled one. */
  private async calibrationFor(side: 1 | -1, regime: string) {
    return pickCalibration(await this.store.calibrationRow(this.symbol, side, regime), await this.store.calibrationRow(this.symbol, side, ALL_REGIMES), this.cfg.learn.calMinRegime ?? 30)
  }

  /** Walk-forward refresh, calibration from closed trades, and the challenger schedule. */
  private async learnTick(now: number): Promise<void> {
    if ((!this.gate || now - this.gate.t > this.cfg.retrainMs) && Date.now() - heavyJobs.at >= heavyJobs.spacingMs) {
      heavyJobs.at = Date.now()
      await this.walkForwardGate()
    }
    const learned = await this.learnFromClosed(now)
    if (learned) {
      this.closedSinceCycle += learned
      await this.store.setState('learn:' + this.symbol, { t: this.learnAt, n: this.closedSinceCycle })
    }
    const age = now - this.learnAt
    let trigger = ''
    if (age >= this.cfg.learn.everyMs) trigger = 'hourly'
    else if (!this.model && age >= 10 * 60_000) trigger = 'no usable model'
    else if (this.closedSinceCycle >= this.cfg.learn.everyTrades) trigger = `${this.closedSinceCycle} new closed trades`
    if (trigger) await this.learnCycle(trigger)
  }

  /** Resolve open shadow trades once per new closed bar. */
  private async shadowTick(now: number, b?: Bar[]): Promise<void> {
    const step = INTERVAL_MS[this.cfg.interval]
    const lastClosed = b ? (b[b.length - 1]?.t ?? 0) : Math.floor(now / step) * step - step
    if (!lastClosed || lastClosed <= this.shadowBar) return
    const open = await this.store.openShadows(this.symbol)
    if (!open.length) {
      this.shadowBar = lastClosed
      return
    }
    const bars = b ?? (await this.barsFn(this.symbol, this.cfg.interval, WARMUP + 80))
    this.shadowBar = bars[bars.length - 1]?.t ?? lastClosed
    for (const s of open) {
      const res = resolveShadow(s, bars, step, this.cfg.wf.costs)
      if (!res) continue
      if (res.status === 'expired') {
        await this.store.closeShadow(s.id, { status: 'expired' })
        await this.store.event('warn', this.symbol, `shadow #${s.id} expired: ${res.reason}`)
        continue
      }
      await this.store.closeShadow(s.id, { status: 'closed', closedAt: res.closedAt, exit: res.exitPrice, reason: res.exit, rGross: res.rGross, rNet: res.rNet })
      this.stats.shadowsClosed++
      this.stats.shadowR += res.rNet
      await this.store.event('info', this.symbol, `shadow #${s.id} closed by ${res.exit}: ${res.rNet >= 0 ? '+' : ''}${res.rNet.toFixed(2)}R after costs`)
    }
  }

  /** Why a trade is being closed, remembered across runs. */
  private async markClosing(id: number, reason: 'time' | 'tp' | 'error'): Promise<void> {
    this.closing.set(id, reason)
    await this.store.setState('closing:' + id, reason)
  }

  async tick(canEnter: boolean, now = Date.now()): Promise<void> {
    try {
      await this.trade(canEnter, now)
    } finally {
      // Learning runs after the trading work, so it never delays an exit, and
      // a learning failure never stops the trading.
      await this.learnTick(now).catch((e) => this.store.event('error', this.symbol, 'learning failed: ' + (e as Error).message))
    }
  }

  private async trade(canEnter: boolean, now: number): Promise<void> {
    const open = await this.store.openTrade(this.symbol)
    const pos = await this.ex.position(this.symbol)
    if (open) {
      await this.manage(open, pos, now)
      await this.shadowTick(now)
      return
    }
    // The self-test (src/selftest.ts) is holding a test trade on this market:
    // that position is not ours to flatten, and nothing new opens beside it.
    if ((await this.store.getState<number>('selftest:' + this.symbol, 0)) > now) return
    if (pos.amt !== 0) {
      // Not ours (or a record was lost): flatten rather than leave unmanaged risk.
      await this.store.event('error', this.symbol, `unrecorded position ${pos.amt} — closing it`)
      await this.flatten(pos)
      return
    }
    await this.maybeEnter(canEnter, now)
  }

  private async flatten(pos: Position): Promise<void> {
    if (pos.amt !== 0) {
      const qty = roundStep(Math.abs(pos.amt), this.rules.stepSize, this.rules.quantityPrecision)
      await this.ex.marketOrder(this.symbol, pos.amt > 0 ? 'SELL' : 'BUY', qty, true, `rb-flat-${Date.now()}`)
    }
    await this.ex.cancelAllOrders(this.symbol)
    await this.ex.cancelAllAlgo(this.symbol)
  }

  private async manage(open: OpenTrade, pos: Position, now: number): Promise<void> {
    if (pos.amt === 0) return this.finalize(open, now)
    const H = this.cfg.wf.bracket.horizon
    const deadline = open.barTime + (H + 1) * INTERVAL_MS[this.cfg.interval]
    // A close we started earlier (failed stop, target already crossed, time
    // exit) that did not go through — e.g. the reduce-only order timed out —
    // is retried every tick until the position is really gone; otherwise a
    // position without a stop could sit unmanaged until the time exit.
    if (!this.closing.has(open.id)) {
      const stored = await this.store.getState<'time' | 'tp' | 'error' | null>('closing:' + open.id, null)
      if (stored) this.closing.set(open.id, stored)
    }
    if (now >= deadline && !this.closing.has(open.id)) {
      await this.markClosing(open.id, 'time')
      await this.store.event('info', this.symbol, `time exit after ${H} bars`)
    }
    if (this.closing.has(open.id)) await this.flatten(pos)
  }

  /**
   * Commissions in USDT. Fees paid in another asset (BNB fee discount) are
   * converted at <ASSET>USDT from public market data; if that price cannot be
   * read, those fees are left out and a warning is logged.
   */
  private async feesUsdt(tradeId: number, fills: Fill[]): Promise<number> {
    const byAsset = new Map<string, number>()
    for (const f of fills) if (f.commission) byAsset.set(f.commissionAsset, (byAsset.get(f.commissionAsset) || 0) + f.commission)
    let total = 0
    for (const [asset, amount] of byAsset) {
      if (asset === 'USDT') {
        total += amount
        continue
      }
      try {
        const p = await (this.cfg.price ?? lastPrice)(asset + 'USDT')
        if (!(p > 0)) throw new Error('bad price ' + p)
        total += amount * p
      } catch (e) {
        await this.store.event('warn', this.symbol, `trade #${tradeId}: ${amount} ${asset} in fees left out — no ${asset}USDT price (${(e as Error).message})`)
      }
    }
    return total
  }

  private async finalize(open: OpenTrade, now: number): Promise<void> {
    const entrySide = open.side > 0 ? 'BUY' : 'SELL'
    const fills = await this.ex.fills(this.symbol, open.openedAt - 5000)
    const exits = fills.filter((f) => f.side !== entrySide && f.time >= open.openedAt)
    if (!exits.length) {
      // Fills can lag the position by a moment; give it a few ticks.
      const n = (this.finalizeTries.get(open.id) || 0) + 1
      this.finalizeTries.set(open.id, n)
      if (n < 5) return
      await this.store.closeTrade(open.id, { closedAt: now, exit: 0, reason: 'error', pnlUsd: 0, feesUsd: 0, r: 0, status: 'error', notes: 'position gone but no exit fills found' })
      await this.store.event('error', this.symbol, `trade #${open.id}: position closed with no exit fills`)
      return
    }
    // This trade's entry fills only: by the stored entry order id; on older rows
    // without one, same-side fills from when the entry order was sent onwards —
    // never earlier, where a previous trade's closing fill can sit.
    const entries = fills.filter(
      (f) =>
        f.side === entrySide &&
        (open.entryOrderId != null ? f.orderId === open.entryOrderId : f.time >= open.openedAt && f.time <= exits[exits.length - 1].time),
    )
    const fees = await this.feesUsdt(open.id, [...entries, ...exits])
    const gross = exits.reduce((a, f) => a + f.realizedPnl, 0)
    const pnl = gross - fees
    const stored = await this.store.getState<'time' | 'tp' | 'error' | null>('closing:' + open.id, null)
    const reason = this.closing.get(open.id) ?? stored ?? (open.tpOrderId != null && exits.some((f) => f.orderId === open.tpOrderId) ? 'tp' : 'sl')
    await this.ex.cancelAllOrders(this.symbol)
    await this.ex.cancelAllAlgo(this.symbol)
    const r = open.riskUsd > 0 ? pnl / open.riskUsd : 0
    await this.store.closeTrade(open.id, { closedAt: exits[exits.length - 1].time, exit: vwap(exits), reason, pnlUsd: pnl, feesUsd: fees, r })
    this.closing.delete(open.id)
    this.finalizeTries.delete(open.id)
    await this.store.event('info', this.symbol, `trade #${open.id} closed by ${reason}: ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} USDT (${r.toFixed(2)}R)`)
  }

  private async maybeEnter(canEnter: boolean, now: number): Promise<void> {
    const b = await this.barsFn(this.symbol, this.cfg.interval, WARMUP + 80)
    await this.shadowTick(now, b)
    const last = b[b.length - 1]
    if (!last || last.t === this.lastBar) return
    this.lastBar = last.t
    await this.store.setState('lastBar:' + this.symbol, last.t)
    // A decision reached long after its bar closed (a scheduled run that started
    // late, or a restart) would enter at a price the model never saw.
    const late = now - (last.t + INTERVAL_MS[this.cfg.interval])
    if (late > this.cfg.maxLateMs) {
      this.stats.lateSkipped++
      await this.store.event('info', this.symbol, `skipped the ${new Date(last.t + INTERVAL_MS[this.cfg.interval]).toISOString().slice(11, 16)} UTC bar: ${Math.round(late / 60_000)} min since it closed`)
      return
    }
    if (!this.model || !this.predictor) return
    const ind = indicators(b)
    const i = b.length - 1
    // The exact inputs behind this decision, kept with the trade.
    const fv = featureAt(b, ind, i)
    if (!fv) return
    this.stats.decisions++
    const x = Object.fromEntries(FEATURES.map((name, j) => [name, fv[j]]))
    const regime = regimeOf(x)
    const k = this.cfg.wf.bracket
    const atr = ind.atr[i]
    const slDist = k.slAtr * atr
    const tpDist = k.tpAtr * atr
    // Calibrated win probabilities, and the expected value after costs they imply.
    const winCost = costR(last.c, slDist, this.cfg.wf.costs, 'tp')
    const lossCost = costR(last.c, slDist, this.cfg.wf.costs, 'sl')
    const d = this.predictor.predict({ x: fv, winCost, lossCost })
    const pL = calibrate(d.long.pWin, await this.calibrationFor(1, regime))
    const pS = calibrate(d.short.pWin, await this.calibrationFor(-1, regime))
    const evL = expectedR(pL, d.long.winR, d.long.lossR)
    const evS = expectedR(pS, d.short.winR, d.short.lossR)
    const side: 1 | -1 = evL >= evS ? 1 : -1
    const buy = side > 0
    const pRaw = buy ? d.long.pWin : d.short.pWin
    const pCal = buy ? pL : pS
    const ev = buy ? evL : evS
    const counts = await this.store.setupCounts(this.symbol, now - (now % 86_400_000))
    const base = checkSetup(
      {
        entry: last.c,
        slDist,
        tpDist,
        costs: this.cfg.wf.costs,
        evR: ev,
        evFloor: this.cfg.wf.minEvR,
        gated: this.cfg.mode === 'gated',
        gatePass: this.gate?.pass ?? this.model.gatePass,
        gateReason: this.gate?.reasons[0] ?? this.model.gateReasons[0],
        modelId: this.model.id,
        canEnter,
        ...counts,
        now,
      },
      this.cfg.setup,
    )
    // On top of the setup rules: a setup the guard has paused, or a symbol the exchange refuses.
    const guard = this.guards.get(side)
    const extra: string[] = []
    if (guard?.mode === 'paused') extra.push(`${buy ? 'long' : 'short'} setups ${guard.reason}`)
    if (this.blockedUntil > now) extra.push(`the exchange refuses ${this.symbol} for this account (until ${new Date(this.blockedUntil).toISOString().slice(0, 16)}Z)`)
    const chk: SetupCheck = extra.length ? { ...base, ok: false, hard: [...base.hard, ...extra] } : base
    const sizeMult = guard?.mode === 'reduced' ? guard.sizeMult : 1
    const summary =
      `P(long) ${pct(pL)} EV ${evL.toFixed(3)}R · P(short) ${pct(pS)} EV ${evS.toFixed(3)}R` +
      ` (raw ${pct(d.long.pWin)}/${pct(d.short.pWin)}, ${regime}) · R:R ${chk.rr.toFixed(2)} · cost ${chk.costR.toFixed(3)}R`
    if (!chk.ok) {
      let note = ''
      const kind = rejectKind(chk, this.cfg.setup)
      this.stats.rejected[kind]++
      // Every valid setup not taken is shadow-traded — while halted or paused too —
      // so calibration and the guard keep getting labels. One open per symbol, like a real position.
      const valid = slDist > 0 && tpDist > 0 && isFinite(slDist) && isFinite(tpDist)
      if (this.cfg.learn.shadow && valid && (await this.store.openShadows(this.symbol)).length < this.cfg.learn.shadowMaxOpen) {
        const sid = await this.store.insertShadow({
          symbol: this.symbol,
          modelId: this.model.id,
          side,
          barTime: last.t,
          entry: last.c,
          sl: last.c - side * slDist,
          tp: last.c + side * tpDist,
          atr,
          horizon: k.horizon,
          pRaw,
          pCal,
          evR: ev,
          costR: chk.costR,
          rrNet: chk.rr,
          regime,
          rejectReason: [...chk.hard, ...chk.model].join('; '),
          rejectKind: kind,
          features: x,
        })
        this.stats.shadowsOpened++
        note = ` · shadow #${sid} ${buy ? 'LONG' : 'SHORT'} (${kind})`
      }
      await this.store.event('info', this.symbol, `${summary} — no trade: ${[...chk.hard, ...chk.model].join('; ')}${note}`)
      return
    }
    const equity = await this.ex.balanceUsdt()
    if (equity == null) {
      await this.store.event('warn', this.symbol, `${summary} — no trade: USDT balance unavailable`)
      return
    }
    // The guard can only shrink a trade: risk and the margin floor scale together.
    const risk = sizeMult < 1 ? { ...this.cfg.risk, riskPerTrade: this.cfg.risk.riskPerTrade * sizeMult, minMarginUsd: (this.cfg.risk.minMarginUsd ?? 0) * sizeMult } : this.cfg.risk
    const sz = size(equity, last.c, slDist, this.rules, risk)
    if (Number(sz.qty) <= 0) {
      await this.store.event('warn', this.symbol, `${summary} — no trade: ${sz.reason}`)
      return
    }
    let o: Awaited<ReturnType<Exchange['marketOrder']>>
    try {
      o = await this.ex.marketOrder(this.symbol, buy ? 'BUY' : 'SELL', sz.qty, false, `rb-in-${now}`)
    } catch (e) {
      this.stats.entryErrors++
      const code = (e as { code?: number }).code
      if (code != null && SYMBOL_BLOCKED_CODES.has(code)) {
        // Retrying every bar only floods the log; shadow-trade it and look again tomorrow.
        this.blockedUntil = now + 24 * 3_600_000
        await this.store.setState('blocked:' + this.symbol, this.blockedUntil)
        await this.store.event('error', this.symbol, `entry refused by the exchange: ${(e as Error).message} — no entries on ${this.symbol} for 24 h (shadow trades go on)`)
        return
      }
      throw e
    }
    this.stats.entries++
    const fill = Number(o.avgPrice) || last.c
    const qty = Number(o.executedQty) || Number(sz.qty)
    const sl = Number(roundTick(fill - side * slDist, this.rules.tickSize, this.rules.pricePrecision))
    const tp = Number(roundTick(fill + side * tpDist, this.rules.tickSize, this.rules.pricePrecision))
    const id = await this.store.insertTrade({
      symbol: this.symbol,
      modelId: this.model.id,
      mode: this.cfg.mode,
      venue: this.ex.base,
      side,
      openedAt: now,
      barTime: last.t,
      entry: fill,
      qty,
      sl,
      tp,
      atr,
      riskUsd: qty * Math.abs(fill - sl),
      pWin: pCal,
      evR: ev,
      features: x,
      entryOrderId: o.orderId,
      pRaw,
      regime,
      costR: chk.costR,
      rrNet: chk.rr,
    })
    const exitSide = buy ? 'SELL' : 'BUY'
    let slAlgo: number | null = null
    try {
      slAlgo = (await this.ex.bracketLeg(this.symbol, exitSide, 'STOP_MARKET', String(sl), `rb-sl-${id}`)).algoId
    } catch (e) {
      // No stop, no position.
      await this.store.event('error', this.symbol, `trade #${id}: stop could not be placed (${(e as Error).message}) — closing`)
      await this.markClosing(id, 'error')
      await this.flatten(await this.ex.position(this.symbol))
      return
    }
    let tpOrder: number | null = null
    try {
      const t = await this.ex.takeProfitLimit(this.symbol, exitSide, roundStep(qty, this.rules.stepSize, this.rules.quantityPrecision), String(tp), `rb-tp-${id}`)
      if (t.status === 'EXPIRED') {
        // Post-only refused: price is already through the target. Take it.
        await this.markClosing(id, 'tp')
        await this.flatten(await this.ex.position(this.symbol))
      } else tpOrder = t.orderId
    } catch (e) {
      if ((e as { code?: number }).code === -5022) {
        // USDⓈ-M futures reject (rather than expire) a post-only order that would
        // cross on arrival: price is already through the target. Take it.
        await this.markClosing(id, 'tp')
        await this.flatten(await this.ex.position(this.symbol))
      } else await this.store.event('warn', this.symbol, `trade #${id}: target not placed (${(e as Error).message}); the stop and time exit still apply`)
    }
    await this.store.setLegs(id, tpOrder, slAlgo)
    await this.store.event(
      'info',
      this.symbol,
      `${summary} — opened #${id} ${buy ? 'LONG' : 'SHORT'} ${qty} @ ${fill} · SL ${sl} · TP ${tp} · risk $${(qty * Math.abs(fill - sl)).toFixed(2)}${sizeMult < 1 ? ` (size ×${sizeMult}: ${guard?.reason})` : ''}`,
    )
  }
}

