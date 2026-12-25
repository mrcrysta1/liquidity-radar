// Pine strategy broker emulator — what runs strategy.entry / exit / close
// orders against the chart's bars and keeps the trade list and equity.
//
// Fill model (TradingView's defaults, so a script backtests the same way):
//  - Orders placed while the script runs on bar i are filled from bar i+1:
//    market orders at its open, limit/stop orders where the price path
//    through that bar first reaches them (they stay working until filled
//    or cancelled). `process_orders_on_close=true` fills market orders at
//    the close of the bar that placed them instead; `immediately=true` on
//    strategy.close / close_all does the same for that one order.
//  - Inside a bar the price is assumed to go open → nearer extreme →
//    farther extreme → close (TradingView's broker emulator rule), which
//    decides whether a stop or a take-profit was hit first.
//  - A limit that the open already gaps through fills at the open (the
//    better price); a stop gapped through also fills at the open.
//  - Stop-limit (stop= and limit= together): the stop arms a limit order,
//    which then fills where the same bar's path reaches the limit (or at
//    the stop price when it is already at or better than the limit).
//  - Slippage (ticks) worsens market and stop fills; limits fill at their
//    price. Commission is charged on every fill.
//  - Trailing stops ratchet with each bar's extreme once that bar is over,
//    so they act from the following bar (TradingView trails intrabar).
//  - strategy.exit qty= / qty_percent= closes that much of the entry; the
//    rest stays open for other exits. An exit's stop and limit cancel each
//    other once one of them fills (TradingView's exit OCA group).
//  - OCA groups (oca_name / oca_type) tie pending entry and order calls:
//    `cancel` drops the others when one fills, `reduce` shrinks them by the
//    filled contracts, `none` leaves them.
//  - close_entries_rule: FIFO (the default) closes the oldest trades of the
//    position first whichever entry an exit names; ANY closes the named one.
//  - Margin (margin_long / margin_short, % of position value) follows
//    TradingView's stepwise margin call, judged at each bar's close:
//      MVS             = |position| × close
//      Margin          = MVS × margin% / 100
//      Available funds = Equity − Margin        (Equity = capital + net + open P&L)
//    When Available funds < 0 the emulator liquidates
//      Loss            = Available funds / (margin% / 100)
//      Cover for loss  = TRUNCATE(|Loss| / close)   (to the position's step)
//      Margin call     = Cover for loss × 4 contracts, capped at the position
//    — "four times what is required to cover the loss, to prevent constant
//    margin calls on the following bars" (TradingView, Strategies → Margin).
//    The step is one contract for a whole-number position, else 1e-8, and a
//    call always closes at least one step. Oldest trades close first (FIFO);
//    each call counts once in "Margin calls". strategy.margin_liquidation_price
//    is the close at which Available funds reach zero for the open position:
//      long  p = (avg × q − cash) / (q × (1 − r))    (na at 100 % margin)
//      short p = (cash + avg × q) / (q × (1 + r))     r = margin% / 100,
//    cash = capital + net profit, q = |position|.
//  - Risk rules (strategy.risk.*): see applyRisk; they act at bar closes.
//    Intraday rules count days by the bars' UTC dates.
//  - Live bar: with calc_on_every_tick=false (the default) strategy.* order
//    calls on the forming last bar are ignored, as TradingView places them
//    only when the bar closes — a tick re-run of that bar cannot fill twice.
//    calc_on_every_tick=true places them on every run; calc_on_order_fills
//    is accepted (bars are the only fill points here).
//  - Run-up / drawdown of a trade use its entry and exit prices and the
//    high/low of every bar from entry to exit inclusive.
//
// Kept free of app imports (Node runs it directly in the engine tests).

export type Side = 1 | -1
export type OcaType = 'cancel' | 'reduce' | 'none'
export interface StrategyConfig {
  initialCapital: number
  qtyType: 'fixed' | 'cash' | 'percent_of_equity'
  qtyValue: number
  commissionType: 'percent' | 'cash_per_contract' | 'cash_per_order'
  commissionValue: number
  /** Max entries in one direction (0 behaves as 1, as in Pine). */
  pyramiding: number
  /** Ticks against the trader on market and stop fills. */
  slippage: number
  mintick: number
  processOnClose: boolean
  /** Account currency (strategy.account_currency); conversions are identity. */
  currency: string
  /** % of a long / short position's value the equity must cover; 0 = no margin calls. */
  marginLong: number
  marginShort: number
  closeEntriesRule: 'FIFO' | 'ANY'
  /** false: order calls on the forming last bar wait for its close (see createBroker's `live`). */
  calcOnEveryTick: boolean
  /** Accepted for parity; bars are the only fill points here. */
  calcOnOrderFills: boolean
  /** Risk-free rate, % per year (Sharpe / Sortino). */
  riskFreeRate: number
}
export const DEFAULT_STRATEGY: StrategyConfig = {
  initialCapital: 1000000,
  qtyType: 'fixed',
  qtyValue: 1,
  commissionType: 'percent',
  commissionValue: 0,
  pyramiding: 0,
  slippage: 0,
  mintick: 0.01,
  processOnClose: false,
  currency: 'USD',
  marginLong: 0,
  marginShort: 0,
  closeEntriesRule: 'FIFO',
  calcOnEveryTick: false,
  calcOnOrderFills: false,
  riskFreeRate: 2,
}

export interface StrategyTrade {
  entryId: string
  dir: 'long' | 'short'
  qty: number
  entryBar: number
  entryTime: number
  entryPrice: number
  entryComment?: string
  /** alert_message= of the entry / exit order, for strategy alerts (features/alerts). */
  entryAlertMessage?: string
  /** Order id that closed it (exit id, close id, or the reversing entry). */
  exitId?: string
  exitBar?: number
  exitTime?: number
  exitPrice?: number
  exitComment?: string
  exitAlertMessage?: string
  /** Net of commission. Open trades: marked at the last close. */
  profit: number
  profitPct: number
  commission: number
  /** Best / worst excursion over the trade, in account currency and % of the entry value. */
  runup: number
  runupPct: number
  drawdown: number
  drawdownPct: number
  open?: boolean
}
export interface StrategySummary {
  initialCapital: number
  netProfit: number
  netProfitPct: number
  grossProfit: number
  grossLoss: number
  /** Closed trades. */
  totalTrades: number
  wins: number
  losses: number
  winRate: number
  /** Gross profit / gross loss; null with no losing trade. */
  profitFactor: number | null
  maxDrawdown: number
  maxDrawdownPct: number
  maxRunup: number
  maxRunupPct: number
  avgTrade: number
  avgTradePct: number
  openPL: number
  commission: number
  buyHoldPct: number
  marginCalls: number
  maxContractsHeld: number
}
export interface StrategyReport {
  trades: StrategyTrade[]
  /** Equity at each bar's close (null before the strategy existed). */
  equity: Array<number | null>
  summary: StrategySummary
  cfg: StrategyConfig
  /** Typical bar length, ms (annualises Sharpe / Sortino), and the bars' time span. */
  barMs: number
  range: [number, number]
  bars: number
}

export interface BrokerBar {
  t: number
  o: number
  h: number
  l: number
  c: number
}
export interface OrderSpec {
  id: string
  side: Side
  qty?: number
  limit?: number
  stop?: number
  comment?: string
  oca?: string
  ocaType?: OcaType
  /** alert_message=: what a strategy alert says when this order fills. */
  alertMessage?: string
}
export interface ExitSpec {
  id: string
  /** Entry id it protects; '' = every open trade. */
  from: string
  /** Contracts to close, or % of the trade; omitted = the whole trade. */
  qty?: number
  qtyPct?: number
  profit?: number
  loss?: number
  limit?: number
  stop?: number
  trailPrice?: number
  trailPoints?: number
  trailOffset?: number
  oca?: string
  comment?: string
  commentProfit?: string
  commentLoss?: string
  commentTrailing?: string
  alertMessage?: string
  alertProfit?: string
  alertLoss?: string
  alertTrailing?: string
}
export type RiskRule =
  | { kind: 'allow_entry_in'; dir: 'long' | 'short' | 'all' }
  | { kind: 'max_drawdown'; value: number; pct: boolean }
  | { kind: 'max_intraday_loss'; value: number; pct: boolean }
  | { kind: 'max_position_size'; qty: number }
  | { kind: 'max_cons_loss_days'; n: number }
  | { kind: 'max_intraday_filled_orders'; n: number }
interface Order {
  id: string
  kind: 'entry' | 'order' | 'close' | 'close_all'
  side: Side
  qty: number
  qtyPct?: number
  limit?: number
  stop?: number
  /** Stop-limit whose stop was reached: now a plain limit. */
  armed?: boolean
  comment?: string
  oca?: string
  ocaType?: OcaType
  alertMessage?: string
}
interface Trade {
  entryId: string
  side: Side
  qty: number
  price: number
  bar: number
  /** Where in its bar's path it opened (exits act only after that). */
  pos: number
  commission: number
  comment?: string
  alertMessage?: string
  /** Best / worst price since entry (trailing stop, run-up, drawdown). */
  best: number
  worst: number
  trailOn: boolean
  seq: number
}
interface ExitState {
  spec: ExitSpec
  /** Trades this exit already closed its share of. */
  done: Set<Trade>
}

const EPS = 1e-12
const DAY = 86400000

/** The assumed price path through a bar: open → nearer extreme → farther extreme → close. */
export function barPath(b: BrokerBar): number[] {
  return b.h - b.o <= b.o - b.l ? [b.o, b.h, b.l, b.c] : [b.o, b.l, b.h, b.c]
}
function priceAt(pts: number[], pos: number): number {
  const k = Math.floor(pos)
  if (k >= pts.length - 1) return pts[pts.length - 1]
  return pts[k] + (pts[k + 1] - pts[k]) * (pos - k)
}
/**
 * The first point at or after `from` where the price is ≥ x (`up`) or ≤ x:
 * [position along the path, fill price]. Already past it at `from` (a gap):
 * fills right there at the price of that moment.
 */
export function reach(pts: number[], x: number, up: boolean, from = 0): [number, number] | null {
  const p0 = priceAt(pts, from)
  if (up ? p0 >= x : p0 <= x) return [from, p0]
  for (let k = Math.floor(from); k < pts.length - 1; k++) {
    const s = Math.max(from, k)
    const a = s === from ? p0 : pts[k]
    const b = pts[k + 1]
    if (up ? b >= x : b <= x) return [s + (k + 1 - s) * ((x - a) / (b - a)), x]
  }
  return null
}

export type TradeSet = 'closedtrades' | 'opentrades'
export const TRADE_FIELDS = [
  'entry_price',
  'exit_price',
  'entry_time',
  'exit_time',
  'entry_bar_index',
  'exit_bar_index',
  'size',
  'profit',
  'profit_percent',
  'commission',
  'max_runup',
  'max_drawdown',
  'max_runup_percent',
  'max_drawdown_percent',
  'entry_id',
  'exit_id',
  'entry_comment',
  'exit_comment',
] as const
export type TradeField = (typeof TRADE_FIELDS)[number]

/** strategy.closedtrades.* / opentrades.* field → the trade row's value (undefined = na / ''). */
const TRADE_GET: Record<TradeField, (t: StrategyTrade) => number | string | undefined> = {
  entry_price: (t) => t.entryPrice,
  exit_price: (t) => t.exitPrice,
  entry_time: (t) => t.entryTime,
  exit_time: (t) => t.exitTime,
  entry_bar_index: (t) => t.entryBar,
  exit_bar_index: (t) => t.exitBar,
  size: (t) => (t.dir === 'long' ? t.qty : -t.qty),
  profit: (t) => t.profit,
  profit_percent: (t) => t.profitPct,
  commission: (t) => t.commission,
  max_runup: (t) => t.runup,
  max_drawdown: (t) => t.drawdown,
  max_runup_percent: (t) => t.runupPct,
  max_drawdown_percent: (t) => t.drawdownPct,
  entry_id: (t) => t.entryId,
  exit_id: (t) => t.exitId,
  entry_comment: (t) => t.entryComment,
  exit_comment: (t) => t.exitComment,
}

export interface Broker {
  /** Fill what was pending against bar i — call before the script runs on it. */
  beginBar(i: number): void
  /** After the script ran on bar i: on-close fills, trailing, risk, equity. */
  endBar(i: number): void
  entry(o: OrderSpec): void
  order(o: OrderSpec): void
  exit(spec: ExitSpec): void
  close(id: string, comment?: string, qty?: number, qtyPct?: number, immediately?: boolean, alertMessage?: string): void
  closeAll(comment?: string, immediately?: boolean, alertMessage?: string): void
  cancel(id: string): void
  cancelAll(): void
  risk(rule: RiskRule): void
  /** strategy.* variables as the script sees them now (`back` bars ago when > 0). */
  get(name: string, back?: number): number | string | undefined
  /** strategy.closedtrades.<field>(i) / strategy.opentrades.<field>(i); NaN / '' past the end. */
  trade(set: TradeSet, field: TradeField, index: number): number | string
  /** strategy.default_entry_qty(fill_price). */
  defaultQty(price: number): number
  report(): StrategyReport
}

export const STRATEGY_VARS = [
  'strategy.position_size',
  'strategy.position_avg_price',
  'strategy.position_entry_name',
  'strategy.equity',
  'strategy.netprofit',
  'strategy.netprofit_percent',
  'strategy.openprofit',
  'strategy.openprofit_percent',
  'strategy.grossprofit',
  'strategy.grossprofit_percent',
  'strategy.grossloss',
  'strategy.grossloss_percent',
  'strategy.closedtrades',
  'strategy.opentrades',
  'strategy.wintrades',
  'strategy.losstrades',
  'strategy.eventrades',
  'strategy.initial_capital',
  'strategy.max_drawdown',
  'strategy.max_drawdown_percent',
  'strategy.max_runup',
  'strategy.max_runup_percent',
  'strategy.max_contracts_held_all',
  'strategy.max_contracts_held_long',
  'strategy.max_contracts_held_short',
  'strategy.avg_trade',
  'strategy.avg_trade_percent',
  'strategy.avg_winning_trade',
  'strategy.avg_winning_trade_percent',
  'strategy.avg_losing_trade',
  'strategy.avg_losing_trade_percent',
  'strategy.account_currency',
  'strategy.margin_liquidation_price',
  'strategy.closedtrades.first_index',
  'strategy.opentrades.capital_held',
]

/** What the run knows about the live edge (indicator.ts runOpts). */
export interface BrokerLive {
  /** The last bar is still forming: its order calls wait for the close unless calc_on_every_tick. */
  forming: boolean
}

export function createBroker(cfg: StrategyConfig, bars: BrokerBar[], live?: BrokerLive): Broker {
  const tick = cfg.mintick > 0 ? cfg.mintick : 0.01
  const maxEntries = Math.max(1, Math.floor(cfg.pyramiding) || 0)
  // TradingView semantics: without calc_on_every_tick the script's orders on
  // the forming bar are placed at its close — so this tick re-run ignores them.
  const holdLast = !!live?.forming && !cfg.calcOnEveryTick
  const held = () => holdLast && cur === bars.length - 1
  let pending: Order[] = []
  const exits = new Map<string, ExitState>()
  let open: Trade[] = []
  const closed: StrategyTrade[] = []
  const equity: Array<number | null> = new Array(bars.length).fill(null)
  const snaps: Array<Record<string, number | string>> = []
  let realized = 0
  let commissionPaid = 0
  let cur = 0
  let peak = cfg.initialCapital
  let trough = cfg.initialCapital
  let maxDd = 0
  let maxDdPct = 0
  let maxRu = 0
  let maxRuPct = 0
  let marginCalls = 0
  let maxHeld = { all: 0, long: 0, short: 0 }
  let seq = 0
  /** Fresh statistics are needed (a fill happened or the bar moved). */
  let dirty = true
  let stats: Record<string, number | string> = {}
  // Risk rules and their state.
  const risk: { [K in RiskRule['kind']]?: Extract<RiskRule, { kind: K }> } = {}
  let halted = false
  let haltedDay = -1
  let day = -1
  let dayStartEq = cfg.initialCapital
  let dayFills = 0
  let consLossDays = 0

  const fee = (price: number, qty: number) =>
    cfg.commissionType === 'cash_per_contract'
      ? qty * cfg.commissionValue
      : cfg.commissionType === 'cash_per_order'
        ? cfg.commissionValue
        : (price * qty * cfg.commissionValue) / 100
  const netPos = () => open.reduce((s, t) => s + t.side * t.qty, 0)
  const openProfit = (price: number) =>
    open.reduce((s, t) => s + (price - t.price) * t.qty * t.side, 0)
  const equityAt = (price: number) => cfg.initialCapital + realized + openProfit(price)
  const slip = (price: number, buy: boolean) => price + (buy ? 1 : -1) * cfg.slippage * tick
  const dayOf = (t: number) => Math.floor(t / DAY)
  const today = () => dayOf(bars[cur]?.t ?? 0)

  /** Contracts for an order placed now: explicit qty, else the strategy's default sizing. */
  function sizeOf(qty: number | undefined): number {
    if (qty != null && isFinite(qty) && qty > 0) return qty
    return defaultQty(bars[cur]?.c ?? NaN)
  }
  function defaultQty(price: number): number {
    if (cfg.qtyType === 'fixed' || !price || !isFinite(price)) return cfg.qtyValue
    if (cfg.qtyType === 'cash') return cfg.qtyValue / price
    return (Math.max(0, equityAt(price)) * cfg.qtyValue) / 100 / price
  }

  function excursion(t: Trade, qty: number, exitPrice: number, bar: number) {
    const b = bars[bar]
    // Price extremes over the trade: tracked bar by bar (best = favourable,
    // worst = adverse side), plus this bar's range and the exit price.
    const hi = Math.max(t.side > 0 ? t.best : t.worst, b.h, exitPrice)
    const lo = Math.min(t.side > 0 ? t.worst : t.best, b.l, exitPrice)
    const runup = Math.max(0, t.side > 0 ? (hi - t.price) * qty : (t.price - lo) * qty)
    const drawdown = Math.max(0, t.side > 0 ? (t.price - lo) * qty : (hi - t.price) * qty)
    const base = t.price * qty
    return { runup, drawdown, runupPct: base ? (runup / base) * 100 : 0, drawdownPct: base ? (drawdown / base) * 100 : 0 }
  }

  /** Close `qty` of one trade at `price` (the FIFO redirect is in closeTrade). */
  function closePart(t: Trade, qty: number, price: number, bar: number, exitId: string, comment?: string, alertMessage?: string) {
    qty = Math.min(qty, t.qty)
    if (qty <= EPS) return
    const share = qty / t.qty
    const entryFee = t.commission * share
    const exitFee = fee(price, qty)
    commissionPaid += exitFee
    const profit = (price - t.price) * qty * t.side - entryFee - exitFee
    realized += profit
    const ex = excursion(t, qty, price, bar)
    closed.push({
      entryId: t.entryId,
      dir: t.side > 0 ? 'long' : 'short',
      qty,
      entryBar: t.bar,
      entryTime: bars[t.bar].t,
      entryPrice: t.price,
      entryComment: t.comment,
      entryAlertMessage: t.alertMessage,
      exitId,
      exitBar: bar,
      exitTime: bars[bar].t,
      exitPrice: price,
      exitComment: comment,
      exitAlertMessage: alertMessage,
      profit,
      profitPct: (profit / (t.price * qty)) * 100,
      commission: entryFee + exitFee,
      ...ex,
    })
    t.qty -= qty
    t.commission -= entryFee
    if (t.qty <= EPS) open = open.filter((x) => x !== t)
    dayFills++
    dirty = true
  }
  /**
   * Close `qty` contracts because of `target`: under FIFO the oldest trades
   * on that side go first (the exit's levels still come from the target).
   */
  function closeTrade(target: Trade, qty: number, price: number, bar: number, exitId: string, comment?: string, alertMessage?: string) {
    if (cfg.closeEntriesRule !== 'FIFO') return closePart(target, qty, price, bar, exitId, comment, alertMessage)
    const same = open.filter((t) => t.side === target.side).sort((a, b) => a.seq - b.seq)
    let left = Math.min(qty, target.qty)
    for (const t of same) {
      if (left <= EPS) break
      const q = Math.min(left, t.qty)
      closePart(t, q, price, bar, exitId, comment, alertMessage)
      left -= q
    }
  }
  function openTrade(o: Order, qty: number, price: number, bar: number, pos: number) {
    const f = fee(price, qty)
    commissionPaid += f
    open.push({
      entryId: o.id,
      side: o.side,
      qty,
      price,
      bar,
      pos,
      commission: f,
      comment: o.comment,
      alertMessage: o.alertMessage,
      best: price,
      worst: price,
      trailOn: false,
      seq: seq++,
    })
    const pos0 = netPos()
    maxHeld = {
      all: Math.max(maxHeld.all, Math.abs(pos0)),
      long: Math.max(maxHeld.long, pos0),
      short: Math.max(maxHeld.short, -pos0),
    }
    dayFills++
    dirty = true
  }

  /** strategy.risk.max_position_size: what an entry may add on its side. */
  function capQty(side: Side, qty: number): number {
    const max = risk.max_position_size?.qty
    if (max == null) return qty
    const pos = netPos()
    const room = Math.sign(pos) === side || pos === 0 ? max - Math.abs(pos) : max
    return Math.max(0, Math.min(qty, room))
  }

  /** One-cancels-all: what a fill in `o`'s group does to the others. */
  function applyOca(o: Order, filledQty: number) {
    if (!o.oca || !o.ocaType || o.ocaType === 'none') return
    for (const x of pending.slice()) {
      if (x === o || x.oca !== o.oca) continue
      if (o.ocaType === 'cancel') pending = pending.filter((p) => p !== x)
      else {
        x.qty -= filledQty
        if (x.qty <= EPS) pending = pending.filter((p) => p !== x)
      }
    }
  }

  /** Execute one order at `price`. */
  function fill(o: Order, price: number, bar: number, pos: number) {
    if (o.kind === 'close' || o.kind === 'close_all') {
      const hit = o.kind === 'close_all' ? open.slice() : open.filter((t) => t.entryId === o.id)
      const total = hit.reduce((s, t) => s + t.qty, 0)
      let left =
        o.qtyPct != null ? (total * o.qtyPct) / 100 : isFinite(o.qty) && o.qty > 0 ? o.qty : total
      for (const t of hit) {
        if (left <= EPS) break
        const q = Math.min(left, t.qty)
        closeTrade(t, q, price, bar, o.kind === 'close_all' ? 'Close all' : o.id, o.comment, o.alertMessage)
        left -= q
      }
      return
    }
    const pos0 = netPos()
    if (o.kind === 'entry') {
      const allow = risk.allow_entry_in?.dir ?? 'all'
      if (allow !== 'all' && (o.side > 0 ? 'long' : 'short') !== allow) {
        // Not allowed to open this way: it only closes an opposite position.
        if (pos0 !== 0 && Math.sign(pos0) !== o.side)
          for (const t of open.slice()) closePart(t, t.qty, price, bar, o.id, o.comment, o.alertMessage)
        return
      }
      if (pos0 !== 0 && Math.sign(pos0) !== o.side) {
        // Reversal: the opposite position is closed by this entry, then it opens.
        for (const t of open.slice()) closePart(t, t.qty, price, bar, o.id, o.comment, o.alertMessage)
      } else if (open.filter((t) => t.side === o.side).length >= maxEntries) return
      const q = capQty(o.side, o.qty)
      if (q > EPS) openTrade(o, q, price, bar, pos)
      applyOca(o, o.qty)
      return
    }
    // strategy.order: no reversal logic, no pyramiding limit — it nets
    // against the opposite trades first-in-first-out, the rest opens.
    let q = o.qty
    for (const t of open.slice()) {
      if (q <= EPS) break
      if (t.side === o.side) continue
      const take = Math.min(q, t.qty)
      closePart(t, take, price, bar, o.id, o.comment, o.alertMessage)
      q -= take
    }
    q = capQty(o.side, q)
    if (q > EPS) openTrade(o, q, price, bar, pos)
    applyOca(o, o.qty)
  }

  /**
   * After a fill: an exit whose trades are all closed or already served (and
   * whose entry is not still working) is cancelled, as in Pine — so it cannot
   * carry stale price levels onto the next trade with the same entry id.
   */
  function dropIdleExits() {
    for (const [id, x] of exits) {
      const live = open.some((t) => (x.spec.from === '' || t.entryId === x.spec.from) && !x.done.has(t))
      const waiting = pending.some(
        (o) => (o.kind === 'entry' || o.kind === 'order') && (x.spec.from === '' || o.id === x.spec.from),
      )
      if (!live && !waiting) exits.delete(id)
    }
  }

  /** Price levels an exit puts on a trade. */
  function exitLevels(x: ExitSpec, t: Trade): { limit?: number; stop?: number; trailing: boolean } {
    const limit = x.limit ?? (x.profit != null ? t.price + t.side * x.profit * tick : undefined)
    let stop = x.stop ?? (x.loss != null ? t.price - t.side * x.loss * tick : undefined)
    let trailing = false
    if (t.trailOn && x.trailOffset != null) {
      const ts = t.best - t.side * x.trailOffset * tick
      const better = stop == null || (t.side > 0 ? ts > stop : ts < stop)
      if (better) {
        stop = ts
        trailing = true
      }
    }
    return { limit, stop, trailing }
  }
  /** How much of trade `t` exit `x` closes. */
  function exitQty(x: ExitSpec, t: Trade): number {
    if (x.qtyPct != null) return (t.qty * x.qtyPct) / 100
    if (x.qty != null) return Math.min(x.qty, t.qty)
    return t.qty
  }
  function runExit(x: ExitState, t: Trade, price: number, bar: number, comment: string | undefined, alertMessage?: string) {
    const q = exitQty(x.spec, t)
    x.done.add(t)
    closeTrade(t, q, price, bar, x.spec.id, comment, alertMessage)
    if (x.spec.oca) {
      for (const o of pending.slice()) if (o.oca === x.spec.oca) pending = pending.filter((p) => p !== o)
    }
  }

  function runMarket(bar: number, price: number, pos: number) {
    const market = pending.filter((o) => o.limit == null && o.stop == null)
    pending = pending.filter((o) => o.limit != null || o.stop != null)
    for (const o of market) {
      const buy = o.kind === 'close' || o.kind === 'close_all' ? netPos() < 0 : o.side > 0
      fill(o, slip(price, buy), bar, pos)
      dropIdleExits()
    }
  }

  function beginBar(i: number) {
    cur = i
    dirty = true
    const b = bars[i]
    if (!b) return
    const d = dayOf(b.t)
    if (d !== day) {
      day = d
      dayFills = 0
    }
    const pts = barPath(b)
    if (pending.length) runMarket(i, b.o, 0)
    let from = 0
    // Fill the earliest-reached order, then look again from there: a fill
    // can open a trade whose stop or target is reached later in the bar.
    for (let guard = 0; guard < 500; guard++) {
      const pick: { pos: number; price: number; run: (price: number, pos: number) => void }[] = []
      const offer = (hit: [number, number] | null, run: (price: number, pos: number) => void) => {
        if (hit && (!pick.length || hit[0] < pick[0].pos - EPS)) pick[0] = { pos: hit[0], price: hit[1], run }
      }
      for (const o of pending) {
        const buy = o.side > 0
        const take = (price: number, pos: number) => {
          pending = pending.filter((x) => x !== o)
          fill(o, price, i, pos)
        }
        if (o.stop != null && !o.armed) {
          offer(reach(pts, o.stop, buy, from), (p, pos) => {
            // Stop-limit: the stop only arms the limit; the loop looks again from here.
            if (o.limit != null) o.armed = true
            else take(slip(p, buy), pos)
          })
        } else if (o.limit != null) offer(reach(pts, o.limit, !buy, from), take)
      }
      for (const x of exits.values()) {
        for (const t of open) {
          if (x.spec.from && t.entryId !== x.spec.from) continue
          if (x.done.has(t)) continue
          const lv = exitLevels(x.spec, t)
          const start = Math.max(from, t.bar === i ? t.pos : 0)
          const long = t.side > 0
          // Stop first: when both are reached at once the worse fill is assumed.
          if (lv.stop != null)
            offer(reach(pts, lv.stop, !long, start), (p) =>
              runExit(
                x,
                t,
                slip(p, !long),
                i,
                (lv.trailing ? x.spec.commentTrailing : x.spec.commentLoss) ?? x.spec.comment,
                (lv.trailing ? x.spec.alertTrailing : x.spec.alertLoss) ?? x.spec.alertMessage,
              ),
            )
          if (lv.limit != null)
            offer(reach(pts, lv.limit, long, start), (p) =>
              runExit(x, t, p, i, x.spec.commentProfit ?? x.spec.comment, x.spec.alertProfit ?? x.spec.alertMessage),
            )
        }
      }
      const chosen = pick[0]
      if (!chosen) break
      from = chosen.pos
      chosen.run(chosen.price, chosen.pos)
      dropIdleExits()
    }
  }

  function compute(i: number): Record<string, number | string> {
    const c = bars[i].c
    const pos = netPos()
    const qty = open.reduce((s, t) => s + t.qty, 0)
    const gp = closed.reduce((s, t) => s + Math.max(0, t.profit), 0)
    const gl = closed.reduce((s, t) => s - Math.min(0, t.profit), 0)
    const wins = closed.filter((t) => t.profit > 0)
    const losses = closed.filter((t) => t.profit < 0)
    const n = closed.length
    const cap = cfg.initialCapital || 1
    const pct = (v: number) => (v / cap) * 100
    const avg = (a: StrategyTrade[], f: (t: StrategyTrade) => number) =>
      a.length ? a.reduce((s, t) => s + f(t), 0) / a.length : 0
    return {
      'strategy.position_size': pos,
      'strategy.position_avg_price': qty ? open.reduce((s, t) => s + t.price * t.qty, 0) / qty : NaN,
      'strategy.position_entry_name': open[0]?.entryId ?? '',
      'strategy.equity': equityAt(c),
      'strategy.netprofit': realized,
      'strategy.netprofit_percent': pct(realized),
      'strategy.openprofit': openProfit(c),
      'strategy.openprofit_percent': pct(openProfit(c)),
      'strategy.grossprofit': gp,
      'strategy.grossprofit_percent': pct(gp),
      'strategy.grossloss': gl,
      'strategy.grossloss_percent': pct(gl),
      'strategy.closedtrades': n,
      'strategy.opentrades': open.length,
      'strategy.wintrades': wins.length,
      'strategy.losstrades': losses.length,
      'strategy.eventrades': closed.filter((t) => t.profit === 0).length,
      'strategy.initial_capital': cfg.initialCapital,
      'strategy.max_drawdown': maxDd,
      'strategy.max_drawdown_percent': maxDdPct,
      'strategy.max_runup': maxRu,
      'strategy.max_runup_percent': maxRuPct,
      'strategy.max_contracts_held_all': maxHeld.all,
      'strategy.max_contracts_held_long': maxHeld.long,
      'strategy.max_contracts_held_short': maxHeld.short,
      'strategy.avg_trade': n ? realized / n : 0,
      'strategy.avg_trade_percent': avg(closed, (t) => t.profitPct),
      'strategy.avg_winning_trade': avg(wins, (t) => t.profit),
      'strategy.avg_winning_trade_percent': avg(wins, (t) => t.profitPct),
      'strategy.avg_losing_trade': -avg(losses, (t) => t.profit),
      'strategy.avg_losing_trade_percent': -avg(losses, (t) => t.profitPct),
      'strategy.account_currency': cfg.currency,
      'strategy.margin_liquidation_price': liquidationPrice(pos),
      // The trade list is never trimmed here (TradingView keeps the newest 9000).
      'strategy.closedtrades.first_index': 0,
      // Capital the open trades tie up: their entry value, or the margin share of it.
      'strategy.opentrades.capital_held': open.reduce((s, t) => {
        const m = t.side > 0 ? cfg.marginLong : cfg.marginShort
        return s + t.price * t.qty * (m > 0 ? m / 100 : 1)
      }, 0),
    }
  }
  /** The close at which the equity just covers the margin of the open position (header formula). */
  function liquidationPrice(pos: number): number {
    const m = pos > 0 ? cfg.marginLong : cfg.marginShort
    if (pos === 0 || !(m > 0)) return NaN
    const r = m / 100
    const q = Math.abs(pos)
    const avg = open.reduce((s, t) => s + t.price * t.qty, 0) / open.reduce((s, t) => s + t.qty, 0)
    const cash = cfg.initialCapital + realized
    if (pos > 0) return r < 1 ? (avg * q - cash) / (q * (1 - r)) : NaN
    return (cash + avg * q) / (q * (1 + r))
  }
  function snapshot(i: number) {
    if (dirty || !stats) {
      stats = compute(i)
      dirty = false
    }
    snaps[i] = stats
  }

  /** Close everything at this bar's close (risk rules, margin calls). */
  function liquidate(i: number, why: string) {
    const b = bars[i]
    for (const t of open.slice()) closePart(t, t.qty, b.c, i, why, why)
    pending = []
    exits.clear()
  }

  /**
   * TradingView's margin call at bar i's close (the rule in the file header):
   * closes 4 × the contracts needed to cover the shortfall, oldest trades
   * first, and reports how many it closed (0 = no call).
   */
  function marginCall(i: number): number {
    const b = bars[i]
    const pos = netPos()
    const m = pos > 0 ? cfg.marginLong : cfg.marginShort
    if (pos === 0 || !(m > 0) || !(b.c > 0)) return 0
    const r = m / 100
    const q = Math.abs(pos)
    const available = equityAt(b.c) - q * b.c * r
    if (available >= 0) return 0
    // Whole contracts for a whole-number position, else crypto-sized lots.
    const step = open.every((t) => Number.isInteger(t.qty)) ? 1 : 1e-8
    const cover = Math.floor(Math.abs(available) / r / b.c / step + 1e-9) * step
    const close = Math.min(q, Math.max(step, cover * 4))
    let left = close
    for (const t of open.slice().sort((x, y) => x.seq - y.seq)) {
      if (left <= EPS) break
      const take = Math.min(left, t.qty)
      closePart(t, take, b.c, i, 'Margin call', 'Margin call')
      left -= take
    }
    dropIdleExits()
    marginCalls++
    return close
  }

  /** strategy.risk.* and margin, judged at the bar's close. */
  function applyRisk(i: number) {
    const b = bars[i]
    marginCall(i)
    const eq = equityAt(b.c)
    const dd = risk.max_drawdown
    if (dd && !halted) {
      const drop = peak - eq
      if ((dd.pct ? (peak > 0 ? (drop / peak) * 100 : 0) : drop) >= dd.value && drop > 0) {
        liquidate(i, 'Max drawdown')
        halted = true
      }
    }
    const il = risk.max_intraday_loss
    if (il && haltedDay !== day) {
      const loss = dayStartEq - eq
      if ((il.pct ? (dayStartEq > 0 ? (loss / dayStartEq) * 100 : 0) : loss) >= il.value && loss > 0) {
        liquidate(i, 'Max intraday loss')
        haltedDay = day
      }
    }
    const fo = risk.max_intraday_filled_orders
    if (fo && haltedDay !== day && dayFills >= fo.n) {
      liquidate(i, 'Max filled orders')
      haltedDay = day
    }
    // The day's last bar (the next one is dated differently, or history ends):
    // a day whose equity fell counts for max_cons_loss_days.
    const next = bars[i + 1]
    if (!next || dayOf(next.t) !== day) {
      consLossDays = eq < dayStartEq ? consLossDays + 1 : 0
      const cl = risk.max_cons_loss_days
      if (cl && !halted && consLossDays >= cl.n) {
        liquidate(i, 'Max loss days')
        halted = true
      }
      dayStartEq = equityAt(b.c)
    }
  }

  function endBar(i: number) {
    const b = bars[i]
    if (!b) return
    if (cfg.processOnClose && pending.length) runMarket(i, b.c, 3)
    for (const t of open) {
      t.best = t.side > 0 ? Math.max(t.best, b.h) : Math.min(t.best, b.l)
      t.worst = t.side > 0 ? Math.min(t.worst, b.l) : Math.max(t.worst, b.h)
      for (const x of exits.values()) {
        if (x.spec.from && t.entryId !== x.spec.from) continue
        const act =
          x.spec.trailPrice ??
          (x.spec.trailPoints != null ? t.price + t.side * x.spec.trailPoints * tick : undefined)
        if (x.spec.trailOffset != null && act != null && (t.side > 0 ? t.best >= act : t.best <= act))
          t.trailOn = true
      }
    }
    applyRisk(i)
    snapshot(i)
    const eq = equityAt(b.c)
    equity[i] = eq
    peak = Math.max(peak, eq)
    trough = Math.min(trough, eq)
    if (peak - eq > maxDd) maxDd = peak - eq
    if (peak > 0) maxDdPct = Math.max(maxDdPct, ((peak - eq) / peak) * 100)
    if (eq - trough > maxRu) maxRu = eq - trough
    if (trough > 0) maxRuPct = Math.max(maxRuPct, ((eq - trough) / trough) * 100)
  }

  /** Orders with the same id replace each other (Pine modifies the working order). */
  function place(o: Order, immediately = false) {
    pending = pending.filter((x) => x.id !== o.id || x.kind !== o.kind)
    // A halted strategy (risk rules) takes no new entries; closes still work.
    if ((o.kind === 'entry' || o.kind === 'order') && (halted || haltedDay === today())) return
    if (immediately && bars[cur]) {
      const buy = o.kind === 'close' || o.kind === 'close_all' ? netPos() < 0 : o.side > 0
      fill(o, slip(bars[cur].c, buy), cur, 3)
      dropIdleExits()
      return
    }
    pending.push(o)
  }
  const opt = (v: number | undefined) => (v != null && isFinite(v) ? v : undefined)
  const toOrder = (o: OrderSpec, kind: 'entry' | 'order'): Order => ({
    id: o.id,
    kind,
    side: o.side,
    qty: sizeOf(o.qty),
    limit: opt(o.limit),
    stop: opt(o.stop),
    comment: o.comment,
    alertMessage: o.alertMessage,
    oca: o.oca || undefined,
    ocaType: o.oca ? (o.ocaType ?? 'none') : undefined,
  })

  /** Run-up / drawdown of an open trade as of the current bar. */
  const openRow = (t: Trade, i: number): StrategyTrade => {
    const c = bars[i]?.c ?? t.price
    const profit = (c - t.price) * t.qty * t.side - t.commission
    return {
      entryId: t.entryId,
      dir: t.side > 0 ? 'long' : 'short',
      qty: t.qty,
      entryBar: t.bar,
      entryTime: bars[t.bar].t,
      entryPrice: t.price,
      entryComment: t.comment,
      entryAlertMessage: t.alertMessage,
      profit,
      profitPct: (profit / (t.price * t.qty)) * 100,
      commission: t.commission,
      ...excursion(t, t.qty, c, i),
      open: true,
    }
  }

  return {
    beginBar,
    endBar,
    entry(o) {
      if (held()) return
      place(toOrder(o, 'entry'))
    },
    order(o) {
      if (held()) return
      place(toOrder(o, 'order'))
    },
    exit(spec) {
      if (held()) return
      const clean: ExitSpec = { id: spec.id, from: spec.from || '' }
      for (const k of ['qty', 'qtyPct', 'profit', 'loss', 'limit', 'stop', 'trailPrice', 'trailPoints', 'trailOffset'] as const) {
        const v = opt(spec[k])
        if (v != null) clean[k] = v
      }
      for (const k of ['oca', 'comment', 'commentProfit', 'commentLoss', 'commentTrailing', 'alertMessage', 'alertProfit', 'alertLoss', 'alertTrailing'] as const)
        if (spec[k]) clean[k] = spec[k]
      exits.set(spec.id, { spec: clean, done: new Set() })
    },
    close(id, comment, qty, qtyPct, immediately, alertMessage) {
      if (held()) return
      place({ id, kind: 'close', side: 1, qty: opt(qty) ?? NaN, qtyPct: opt(qtyPct), comment, alertMessage }, immediately)
    },
    closeAll(comment, immediately, alertMessage) {
      if (held()) return
      place({ id: ' all', kind: 'close_all', side: 1, qty: NaN, comment, alertMessage }, immediately)
    },
    cancel(id) {
      if (held()) return
      pending = pending.filter((o) => o.id !== id)
      exits.delete(id)
    },
    cancelAll() {
      if (held()) return
      pending = []
      exits.clear()
    },
    risk(rule) {
      Object.assign(risk, { [rule.kind]: rule })
    },
    get(name, back = 0) {
      if (back > 0) return snaps[cur - back]?.[name] ?? NaN
      snapshot(cur)
      return snaps[cur][name]
    },
    trade(set, field, index) {
      const row = set === 'closedtrades' ? closed[index] : open[index] ? openRow(open[index], cur) : undefined
      const text = field.endsWith('_id') || field.endsWith('_comment')
      const v = row ? TRADE_GET[field](row) : undefined
      return v ?? (text ? '' : NaN)
    },
    defaultQty,
    report() {
      const last = bars.length - 1
      const lc = bars[last]?.c ?? 0
      const trades: StrategyTrade[] = closed.slice()
      for (const t of open) trades.push(openRow(t, last))
      const grossProfit = closed.reduce((s, t) => s + Math.max(0, t.profit), 0)
      const grossLoss = closed.reduce((s, t) => s - Math.min(0, t.profit), 0)
      const wins = closed.filter((t) => t.profit > 0).length
      const losses = closed.filter((t) => t.profit < 0).length
      const n = closed.length
      const first = bars[0]?.c
      // Typical bar length: the median gap (gaps in history do not skew it).
      const gaps = bars.slice(1, 200).map((b, i) => b.t - bars[i].t).filter((g) => g > 0).sort((a, b) => a - b)
      const barMs = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 60000
      return {
        trades,
        equity,
        cfg,
        barMs,
        range: [bars[0]?.t ?? 0, bars[last]?.t ?? 0],
        bars: bars.length,
        summary: {
          initialCapital: cfg.initialCapital,
          netProfit: realized,
          netProfitPct: cfg.initialCapital ? (realized / cfg.initialCapital) * 100 : 0,
          grossProfit,
          grossLoss,
          totalTrades: n,
          wins,
          losses,
          winRate: n ? (wins / n) * 100 : 0,
          profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
          maxDrawdown: maxDd,
          maxDrawdownPct: maxDdPct,
          maxRunup: maxRu,
          maxRunupPct: maxRuPct,
          avgTrade: n ? realized / n : 0,
          avgTradePct: n ? closed.reduce((s, t) => s + t.profitPct, 0) / n : 0,
          openPL: openProfit(lc),
          commission: commissionPaid,
          buyHoldPct: first ? ((lc - first) / first) * 100 : 0,
          marginCalls,
          maxContractsHeld: maxHeld.all,
        },
      }
    },
  }
}
