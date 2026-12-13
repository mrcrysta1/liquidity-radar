// Server-side judging of the alerts users set in the app. The rules are the
// app's own (saved under lr_alerts_v1 in user_settings by the account sync),
// and they are judged with the app's own code (features/alerts/rules.ts:
// evalPrice, evalTechnical, tscRuleHit, stepRule), so a push fires on exactly
// what would have fired in the app.
//
// Judged here (public Binance data is enough):
//   price      crosses_above, crosses_below, above, below,
//              pct_change_24h_above, pct_change_24h_below
//   technical  rsi_above/below, ema_cross_up/down, macd_cross_up/down,
//              close_above/below_sma, move_up/down_pct, tsc_long/short/any
// Left to the app (they keep firing only while it runs): watchlist rules
// (they follow the favourites list) and conditions rules (indicator
// snapshots and Pine scripts that need the chart engine).
//
// No DOM, network, storage or clock here: tests drive it directly.
import {
  MIN_TECH_CANDLES,
  condLabel,
  evalPrice,
  evalTechnical,
  freqOf,
  isTscCond,
  normalizeRules,
  ruleName,
  stepRule,
  tscRuleHit,
} from '../../../liquidity-radar-react/src/features/alerts/rules.ts'
import type { AlertRule } from '../../../liquidity-radar-react/src/features/alerts/rules.ts'
import { fillTemplate, isExpired, judgedBar } from '../../../liquidity-radar-react/src/features/alerts/conditions.ts'
import { binancePerpOf, isInstrument } from '../../../liquidity-radar-react/src/constants/instruments.ts'
import { isSynthetic } from '../../../liquidity-radar-react/src/services/syntheticSymbol.ts'
import { pfmt } from '../../../liquidity-radar-react/src/utils/format.ts'
import { tscTitle } from '../../../liquidity-radar-react/src/services/tscMath.ts'

export type { AlertRule }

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

/** Whether the server judges this rule (the rest keep firing in the app only). */
export function serverJudges(r: AlertRule): boolean {
  if (!r.sym || !marketOf(r.sym)) return false
  return r.kind === 'price' || r.kind === 'technical'
}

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
  return normalizeRules(v).filter((r) => r.enabled && serverJudges(r))
}

/** The candle interval key a technical rule needs, e.g. "BTCUSDT|spot|15m". */
export const candleKey = (m: Market, tf: string) => m.symbol + '|' + m.market + '|' + tf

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
export function judge(
  rule: AlertRule,
  data: { quote?: Quote | null; candles?: Candle[] | null },
  prev: AlertState | null,
  userId: string,
  now: number,
): Verdict | null {
  if (!rule.enabled || !rule.sym || isExpired(rule.expires, now)) return null
  if (spent(rule, prev)) return null
  const rearmed = freqOf(rule) === 'once' && prev?.ack_count != null && rule.triggerCount >= prev.ack_count
  const fresh = !prev || rearmed
  let hit: boolean
  let barT: number | undefined
  let price: number
  let detail = ''
  let title = ''
  if (rule.kind === 'price') {
    const q = data.quote
    if (!q || !Number.isFinite(q.last)) return null
    const prevPrice = fresh || prev!.last_price == null ? undefined : prev!.last_price
    hit = evalPrice(rule, q.last, prevPrice, q.pct, q.range)
    price = q.last
    detail = /pct/.test(rule.condition)
      ? rule.sym + ' 24h ' + q.pct.toFixed(2) + '% · $' + pfmt(q.last)
      : rule.sym + ' now $' + pfmt(q.last)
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
        title = tscTitle(h) + ' | ' + rule.sym + ' ' + (rule.tf || '15m')
        detail = 'Entry line: ' + pfmt(h.entry) + ' · Normal ' + (h.side === 'BUY' ? 'low' : 'high') + ': ' + pfmt(h.opp)
      }
    } else {
      hit = evalTechnical(rule, c)
      barT = c[judgedBar(c.length, rule.onClose)]?.t
      price = c[c.length - 1].c
    }
    if (!title) detail = rule.sym + ' ' + (rule.tf || '15m') + ' close $' + pfmt(price)
  } else return null

  const base: AlertState = {
    user_id: userId,
    alert_id: rule.id,
    sym: rule.sym,
    last_price: price,
    last_state: hit,
    last_bar: barT ?? prev?.last_bar ?? null,
    last_checked_at: iso(now),
    last_fired_at: fresh ? null : (prev?.last_fired_at ?? null),
    last_message: fresh ? null : (prev?.last_message ?? null),
    fire_count: fresh ? 0 : (prev?.fire_count ?? 0),
    ack_count: null,
  }
  if (fresh) {
    // Remember without firing; the app's own last state wins when it has one.
    base.last_state = typeof rule.lastState === 'boolean' ? rule.lastState : hit
    if (rule.lastBar != null) base.last_bar = rule.lastBar
    return { fire: false, title: '', body: '', state: base }
  }

  const lastFired = Math.max(rule.lastTriggered ?? 0, ms(prev!.last_fired_at) || 0)
  const r2: AlertRule = {
    ...rule,
    lastState: prev!.last_state ?? undefined,
    lastTriggered: lastFired > 0 ? lastFired : undefined,
    lastBar: prev!.last_bar ?? rule.lastBar,
  }
  const st = stepRule(r2, hit, now, undefined, barT)
  base.last_state = st.next.lastState ?? null
  base.last_bar = st.next.lastBar ?? null
  base.ack_count = prev!.ack_count
  if (!st.fire) return { fire: false, title: '', body: '', state: base }

  const body = rule.message
    ? fillTemplate(rule.message, {
        ticker: rule.sym,
        close: pfmt(price),
        interval: rule.tf || '',
        time: iso(now),
      })
    : title
      ? detail
      : condLabel(rule.condition) + ' ' + rule.value + (rule.value2 != null ? '/' + rule.value2 : '') + ' — ' + detail
  base.last_fired_at = iso(now)
  base.last_message = body.slice(0, 500)
  base.fire_count = (prev!.fire_count ?? 0) + 1
  if (freqOf(rule) === 'once') base.ack_count = rule.triggerCount + 1
  return { fire: true, title: title || ruleName(rule), body, state: base }
}
