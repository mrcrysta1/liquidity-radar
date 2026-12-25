// Server-side judging of the alerts users set in the app. The rules are the
// app's own (saved under lr_alerts_v1 in user_settings by the account sync),
// and they are judged with the app's own code (features/alerts/rules.ts:
// evalPrice, evalTechnical, tscRuleHit, evalWatchlist, stepRule;
// conditions.ts: evalConds; derivRules.ts: evalDeriv), so a push fires on
// exactly what would have fired in the app.
//
// Judged here (public Binance / Bybit / Hyperliquid data is enough):
//   price      crosses_above, crosses_below, above, below,
//              pct_change_24h_above, pct_change_24h_below
//   technical  rsi_above/below, ema_cross_up/down, macd_cross_up/down,
//              close_above/below_sma, move_up/down_pct, tsc_long/short/any
//   cond       TradingView-style conditions: indicator outputs, drawings'
//              lines, Pine alertcondition()s, a script's alert() calls and a
//              strategy's order fills (./pine builds the series); fills already
//              reported are remembered in last_matched (sql/017), as watchlist
//              symbols are — no further column is needed
//   deriv      funding, open-interest change, long/short ratio (./deriv)
//   watchlist  any_pct_24h_above/below, count_above_pct, any_technical over
//              the user's synced favourites (./watch expands them)
// Left to the app (whyAppOnly says which and why): rules on symbols that are
// not Binance markets (Yahoo, synthetic) and liquidation-cascade rules (they
// need the live forceOrder stream).
//
// No DOM, network, storage or clock here: tests drive it directly.
import {
  MIN_TECH_CANDLES,
  condLabel,
  evalPrice,
  evalTechnical,
  evalWatchTech,
  evalWatchlist,
  freqOf,
  isTscCond,
  normalizeRules,
  ruleName,
  stepRule,
  tscRuleHit,
} from '../../../liquidity-radar-react/src/features/alerts/rules.ts'
import type { AlertRule } from '../../../liquidity-radar-react/src/features/alerts/rules.ts'
import {
  condLookback,
  condText,
  condUidsOf,
  evalConds,
  fillTemplate,
  hasPineAlertCond,
  isExpired,
  judgedBar,
  pineAlertsAt,
  templateVars,
} from '../../../liquidity-radar-react/src/features/alerts/conditions.ts'
import type { Bar, CondCtx, StrategyFill, TemplateInput } from '../../../liquidity-radar-react/src/features/alerts/conditions.ts'
import { fillKeysFor, newFills, plotValuesAt } from '../../../liquidity-radar-react/src/features/alerts/condExtras.ts'
import { derivText, evalDeriv } from '../../../liquidity-radar-react/src/features/alerts/derivRules.ts'
import type { DerivData } from '../../../liquidity-radar-react/src/features/alerts/derivRules.ts'
import { binancePerpOf, isInstrument } from '../../../liquidity-radar-react/src/constants/instruments.ts'
import { isSynthetic } from '../../../liquidity-radar-react/src/services/syntheticSymbol.ts'
import { pfmt } from '../../../liquidity-radar-react/src/utils/format.ts'
import { tscTitle } from '../../../liquidity-radar-react/src/services/tscMath.ts'

export type { AlertRule, CondCtx, DerivData }

/** One row of push_alert_state: what the server remembers about a rule. */
export interface AlertState {
  user_id: string
  alert_id: string
  sym: string | null
  last_price: number | null
  last_state: boolean | null
  last_bar: number | null
  last_checked_at: string | null
  last_fired_at: string | null
  last_message: string | null
  fire_count: number
  /** "Once" rules: spent while the app's triggerCount is below this. */
  ack_count: number | null
  /** Watchlist "any" rules: the symbols that matched last time (sql/017). Absent before that migration. */
  last_matched?: string[] | null
}

export interface Candle {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
}

export interface Quote {
  last: number
  pct: number
  /** Highest / lowest trade since the previous check, when it was fetched. */
  range?: { hi: number; lo: number }
}

export type Market = { market: 'spot' | 'perp'; symbol: string }

/** Where a rule's symbol trades on Binance; null when it is not a Binance market (Yahoo, synthetic). */
export function marketOf(sym: string): Market | null {
  if (!sym || isSynthetic(sym)) return null
  if (isInstrument(sym)) {
    const p = binancePerpOf(sym)
    return p ? { market: 'perp', symbol: p } : null
  }
  if (!/^[A-Z0-9]{2,20}$/.test(sym)) return null
  return { market: 'spot', symbol: sym }
}

/** The USDⓈ-M perpetual a derivatives rule reads (its symbol is already the futures contract). */
export function derivMarketOf(sym: string): Market | null {
  if (!sym || !/^[A-Z0-9]{2,20}$/.test(sym)) return null
  return { market: 'perp', symbol: sym }
}

/**
 * Why the server leaves a rule to the app, or null when it judges it. The
 * single source of truth for both sides: the app shows the reason next to the
 * rule, the evaluator skips it.
 */
export function whyAppOnly(r: AlertRule): string | null {
  switch (r.kind) {
    case 'price':
    case 'technical':
    case 'cond':
      if (!r.sym) return 'no symbol'
      if (!marketOf(r.sym)) return r.sym + ' is not a Binance market'
      return null
    case 'deriv':
      if (r.condition === 'liq_total') return 'liquidation cascades need the live stream (app only)'
      if (!r.sym || !derivMarketOf(r.sym)) return 'not a Binance futures symbol'
      return null
    case 'watchlist':
      return null
    default:
      return 'unknown rule kind'
  }
}

/** Whether the server judges this rule (the rest keep firing in the app only). */
export const serverJudged = (r: AlertRule): boolean => whyAppOnly(r) === null
/** Older name of serverJudged, kept for callers. */
export const serverJudges = serverJudged

/** The app's saved alerts value (a JSON string in user_settings.data) → rules the server judges. */
export function rulesFromSettings(raw: unknown): AlertRule[] {
  let v = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return []
    }
  }
  return normalizeRules(v).filter((r) => r.enabled && serverJudged(r))
}

/** The candle interval key a technical rule needs, e.g. "BTCUSDT|spot|15m". */
export const candleKey = (m: Market, tf: string) => m.symbol + '|' + m.market + '|' + tf

/** Conditions rules read a Pine alertcondition(), alert() call or strategy fill: judged on the last closed bar, always. */
export const hasPineCond = (r: AlertRule): boolean =>
  !!r.conds?.some((c) => [c.a, c.b, c.c].some((o) => o?.t === 'pine')) || hasPineAlertCond(r.conds)

/**
 * Everything a rule may be judged on this pass. A missing field means "not
 * fetched this time" and the rule is left as it was.
 */
export interface JudgeData {
  quote?: Quote | null
  candles?: Candle[] | null
  /** cond rules: the series over `candles` (./pine), or why they could not be built. */
  cond?: { ctx: CondCtx; pineMessage?: string } | { error: string } | null
  /** deriv rules: the data ./deriv collected, and which venue answered. */
  deriv?: { data: DerivData; source: string } | null
  /** watchlist rules: the favourites expanded (./watch) with their quotes or candles. */
  watch?: {
    tickers?: Array<{ symbol: string; pct: number }>
    candles?: Array<{ symbol: string; candles: Candle[] }>
    /** The interval's length in ms (any_technical: the bar clock the app buckets on). */
    tfMs?: number
  } | null
}

export interface Verdict {
  fire: boolean
  title: string
  body: string
  /** The state row to save (always: last price / checked time move on). */
  state: AlertState
}

const iso = (ms: number) => new Date(ms).toISOString()
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : NaN)

/** Whether a "once" rule has already been fired by the server and the app has not caught up yet. */
export function spent(rule: AlertRule, s: AlertState | null): boolean {
  return freqOf(rule) === 'once' && s?.ack_count != null && rule.triggerCount < s.ack_count
}

/** Errors the app shows next to the rule (push_alert_state.last_message) start with this. */
export const ERROR_PREFIX = '⚠ '

/**
 * Judge one rule against fresh data and the server's memory of it.
 *
 * - First sight (no memory, or a "once" rule the user re-armed): remember the
 *   price and state, fire nothing. The app judges a new rule itself the
 *   moment it is made, so firing here too would double it.
 * - Afterwards the app's stepRule decides, fed the server's previous price
 *   (crossings), previous state (edges), last bar and the later of the
 *   server's and the app's last fire (cooldown).
 *
 * Returns null when there is no data to judge with this time.
 */
export function judge(rule: AlertRule, data: JudgeData, prev: AlertState | null, userId: string, now: number): Verdict | null {
  if (!rule.enabled || isExpired(rule.expires, now)) return null
  if (rule.kind !== 'watchlist' && !rule.sym) return null
  if (spent(rule, prev)) return null
  const rearmed = freqOf(rule) === 'once' && prev?.ack_count != null && rule.triggerCount >= prev.ack_count
  const fresh = !prev || rearmed
  let hit: boolean
  let barT: number | undefined
  let price: number | undefined
  let detail = ''
  let title = ''
  let matched: string[] | undefined
  /** A Pine alertcondition()'s own message, used when the rule has none. */
  let pineMessage: string | undefined
  /** Conditions rules: the judged bar, its plot values and the strategy's new fills (placeholders, default text). */
  let bar: Bar | undefined
  let plots: TemplateInput['plots']
  let fills: StrategyFill[] = []
  /** The script's alert() message(s) on the judged bar. */
  let pineText = ''
  const sym = rule.sym || ''
  if (rule.kind === 'price') {
    const q = data.quote
    if (!q || !Number.isFinite(q.last)) return null
    const prevPrice = fresh || prev!.last_price == null ? undefined : prev!.last_price
    hit = evalPrice(rule, q.last, prevPrice, q.pct, q.range)
    price = q.last
    detail = /pct/.test(rule.condition)
      ? sym + ' 24h ' + q.pct.toFixed(2) + '% · $' + pfmt(q.last)
      : sym + ' now $' + pfmt(q.last)
  } else if (rule.kind === 'technical') {
    const c = data.candles
    if (!c || c.length < MIN_TECH_CANDLES) return null
    if (isTscCond(rule.condition)) {
      // As the app: the last 3 closed bars, keyed on the signal's own bar.
      const h = tscRuleHit(rule, c, 3)
      hit = !!h
      const bar = c[c.length - 2 - (h?.age ?? 0)]
      barT = bar?.t
      price = bar?.c ?? c[c.length - 1].c
      if (h) {
        title = tscTitle(h) + ' | ' + sym + ' ' + (rule.tf || '15m')
        detail = 'Entry line: ' + pfmt(h.entry) + ' · Normal ' + (h.side === 'BUY' ? 'low' : 'high') + ': ' + pfmt(h.opp)
      }
    } else {
      hit = evalTechnical(rule, c)
      barT = c[judgedBar(c.length, rule.onClose)]?.t
      price = c[c.length - 1].c
    }
    if (!title) detail = sym + ' ' + (rule.tf || '15m') + ' close $' + pfmt(price)
  } else if (rule.kind === 'cond') {
    const c = data.candles
    const cd = data.cond
    if (!c || !cd) return null
    if ('error' in cd) return errored(rule, prev, userId, now, cd.error)
    const conds = rule.conds || []
    if (c.length <= condLookback(conds) + 1) return null
    // The forming bar as the app does — except a Pine alertcondition, which
    // is judged on the last closed bar: a 5-minute cadence cannot follow an
    // intrabar state, and TradingView's own recommendation for script alerts
    // is "once per bar close".
    const i = judgedBar(c.length, freqOf(rule) === 'close' || !!rule.onClose || hasPineCond(rule))
    hit = evalConds(conds, cd.ctx, i)
    barT = c[i]?.t
    bar = c[i]
    price = c[c.length - 1].c
    pineMessage = cd.pineMessage
    detail = sym + ' ' + (rule.tf || '15m') + ' close $' + pfmt(price)
    // Strategy fills: the keys of the fills seen are the "matched" set (stepRule: a new key is the edge).
    matched = fillKeysFor(cd.ctx, conds, i)
    if (matched) fills = newFills(cd.ctx, conds, i, prev?.last_matched ?? rule.lastMatched)
    pineText = condUidsOf(conds, 'pine_alert')
      .flatMap((u) => pineAlertsAt(cd.ctx, u, i).map((a) => a.message))
      .filter(Boolean)
      .join(' · ')
    plots = plotValuesAt(cd.ctx, conds, i)
  } else if (rule.kind === 'deriv') {
    const dd = data.deriv
    if (!dd) return null
    const res = evalDeriv(rule, dd.data, now)
    if (!res) return null
    hit = res.hit
    price = res.value
    // The app's text says "(Binance …)": name the venue that answered.
    detail = dd.source === 'Binance' ? res.detail : res.detail.replace('(Binance', '(' + dd.source)
  } else if (rule.kind === 'watchlist') {
    const w = data.watch
    if (!w) return null
    if (rule.tech) {
      const bySym = (w.candles || []).filter((x) => x.candles.length >= MIN_TECH_CANDLES)
      if (!bySym.length || !w.tfMs) return null
      const res = evalWatchTech(rule, bySym)
      hit = res.hit
      matched = res.matched
      detail = res.detail
      // Favourites' bars share the interval grid: bucket the clock, as the app does.
      barT = Math.floor(now / w.tfMs) * w.tfMs - (rule.onClose ? w.tfMs : 0)
    } else {
      const tk = w.tickers || []
      if (!tk.length) return null
      const res = evalWatchlist(rule, tk)
      hit = res.hit
      matched = res.matched
      detail = res.detail
    }
  } else return null

  const base: AlertState = {
    user_id: userId,
    alert_id: rule.id,
    sym: rule.sym ?? null,
    last_price: price ?? null,
    last_state: hit,
    last_bar: barT ?? prev?.last_bar ?? null,
    last_checked_at: iso(now),
    last_fired_at: fresh ? null : (prev?.last_fired_at ?? null),
    last_message: fresh ? null : (prev?.last_message ?? null),
    fire_count: fresh ? 0 : (prev?.fire_count ?? 0),
    ack_count: null,
  }
  if (matched) base.last_matched = matched
  if (fresh) {
    // Remember without firing; the app's own last state wins when it has one.
    base.last_state = typeof rule.lastState === 'boolean' ? rule.lastState : hit
    if (rule.lastBar != null) base.last_bar = rule.lastBar
    if (matched) base.last_matched = rule.lastMatched ?? matched
    return { fire: false, title: '', body: '', state: base }
  }

  const lastFired = Math.max(rule.lastTriggered ?? 0, ms(prev!.last_fired_at) || 0)
  const r2: AlertRule = {
    ...rule,
    lastState: prev!.last_state ?? undefined,
    lastTriggered: lastFired > 0 ? lastFired : undefined,
    lastBar: prev!.last_bar ?? rule.lastBar,
    lastMatched: prev!.last_matched ?? rule.lastMatched,
  }
  const st = stepRule(r2, hit, now, matched, barT)
  base.last_state = st.next.lastState ?? null
  base.last_bar = st.next.lastBar ?? null
  if (matched) base.last_matched = st.next.lastMatched ?? matched
  base.ack_count = prev!.ack_count
  // A rule that errored last time and judges fine now: clear the note.
  if (base.last_message?.startsWith(ERROR_PREFIX)) base.last_message = null
  if (!st.fire) return { fire: false, title: '', body: '', state: base }

  const ticker = rule.sym || (matched && matched.length ? matched.join(',') : 'WATCHLIST')
  // The newest fill speaks for a strategy alert; its alert_message= is the default text.
  const fill = fills[fills.length - 1]
  const vars = templateVars({
    ticker,
    exchange: rule.sym && marketOf(rule.sym) ? 'BINANCE' : '',
    close: price != null ? (rule.kind === 'deriv' ? String(+price.toFixed(4)) : pfmt(price)) : undefined,
    interval: rule.tf || '',
    now,
    bar,
    plots,
    fill,
  })
  const script = pineText || fill?.alertMessage || pineMessage
  const body = rule.message
    ? fillTemplate(rule.message, vars)
    : script
      ? fillTemplate(script, vars)
      : title
        ? detail
        : (rule.kind === 'cond'
            ? (rule.conds || []).map(condText).join(' AND ')
            : rule.kind === 'deriv'
              ? derivText(rule)
              : condLabel(rule.tech || rule.condition) + ' ' + rule.value + (rule.value2 != null ? '/' + rule.value2 : '')) +
          ' — ' +
          detail
  base.last_fired_at = iso(now)
  base.last_message = body.slice(0, 500)
  base.fire_count = (prev!.fire_count ?? 0) + 1
  if (freqOf(rule) === 'once') base.ack_count = rule.triggerCount + 1
  return { fire: true, title: title || ruleName(rule), body, state: base }
}

/**
 * A rule whose data could not be built (a Pine script that fails to compile,
 * runs over its budget, …): nothing fires, the reason is kept in
 * last_message for the app to show, the rest of the memory stays.
 */
function errored(rule: AlertRule, prev: AlertState | null, userId: string, now: number, error: string): Verdict {
  const state: AlertState = {
    user_id: userId,
    alert_id: rule.id,
    sym: rule.sym ?? null,
    last_price: prev?.last_price ?? null,
    last_state: prev?.last_state ?? null,
    last_bar: prev?.last_bar ?? null,
    last_checked_at: iso(now),
    last_fired_at: prev?.last_fired_at ?? null,
    last_message: (ERROR_PREFIX + error).slice(0, 500),
    fire_count: prev?.fire_count ?? 0,
    ack_count: prev?.ack_count ?? null,
  }
  return { fire: false, title: '', body: '', state }
}
