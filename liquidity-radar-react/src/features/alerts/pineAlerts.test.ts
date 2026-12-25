// features/alerts: Pine alert() rules ("Any alert() function call"), strategy
// order-fill rules, the TradingView placeholders (fillTemplate / templateVars)
// and the drawings added to drawingLines (fib levels, rectangle, price range,
// pitchfork median). The Pine engine runs for real here: the fixtures are
// scripts, so what the alert reads is what pine/runtime produces.
import { describe, expect, it } from 'vitest'
import { runPine } from '../charts/pine/runtime'
import { evalCond, fillTemplate, hasPineAlertCond, linePriceAt, normalizeConds, operandLabel, pineAlertsAt, splitSymbol, templateVars } from './conditions'
import type { Cond, CondCtx } from './conditions'
import { condJudgedBar, drawingLines, extractPine, fillKeysFor, newFills, plotValuesAt, strategyFills } from './condExtras'
import { stepRule } from './rules'
import type { AlertRule } from './rules'
import { ALERTABLE_DRAWINGS } from './drawingAlert'

const H = 3600_000
const T0 = Date.UTC(2026, 11, 20)
/** 1h bars; `tail` spells the last bars (u = up, d = down), the rest are down. */
function bars(n: number, tail: string) {
  return Array.from({ length: n }, (_, i) => {
    const k = i - (n - tail.length)
    const o = 100 + (i % 5)
    const c = (k >= 0 ? tail[k] : 'd') === 'u' ? o + 1 : o - 1
    return { t: T0 + i * H, o, h: Math.max(o, c) + 0.5, l: Math.min(o, c) - 0.5, c, v: 10 + i }
  })
}

const ALERT_SCRIPT = [
  '//@version=5',
  'indicator("Alerter")',
  'if close > open',
  '    alert("Up {{ticker}} at {{close}}", alert.freq_once_per_bar)',
  'if close < open',
  '    alert("Down", alert.freq_once_per_bar_close)',
  'plot(close, title="Close")',
  'plot(volume, title="Vol")',
].join('\n')

const CLOSE_ONLY = ['//@version=5', 'indicator("Closer")', 'if close < open', '    alert("Down", alert.freq_once_per_bar_close)', 'plot(close)'].join('\n')

const STRATEGY = [
  '//@version=5',
  'strategy("Fills", overlay=true)',
  'if bar_index == 5',
  '    strategy.entry("L", strategy.long, qty=2, comment="go", alert_message="LONG {{ticker}} {{strategy.order.contracts}}")',
  'if bar_index == 8',
  '    strategy.close("L", comment="bye", alert_message="FLAT")',
].join('\n')

const ctxOf = (script: string, c: ReturnType<typeof bars>, uid = 'p1'): CondCtx => {
  const x = extractPine(runPine(script, c, {}, { ticker: 'BTCUSDT', period: '60' }))
  return { candles: c, outputs: {}, pine: { [uid]: x.conds }, alerts: { [uid]: x.alerts }, fills: { [uid]: x.fills }, plots: { [uid]: x.plots } }
}
const alertCond: Cond = { a: { t: 'pine_alert', uid: 'p1', label: 'Alerter' }, op: 'true' }
const fillCond: Cond = { a: { t: 'strategy_fill', uid: 'p1', label: 'Fills' }, op: 'true' }

describe('pine_alert: any alert() call', () => {
  it('the runtime records alert() calls of the last two bars with their freq; history never alerts', () => {
    const r = runPine(ALERT_SCRIPT, bars(20, 'udu'), {}, { ticker: 'BTCUSDT', period: '60' })
    expect(r.alerts!.map((a) => [a.bar, a.message, a.freq])).toEqual([
      [18, 'Down', 'once_per_bar_close'],
      [19, 'Up {{ticker}} at {{close}}', 'once_per_bar'],
    ])
    // The Pine Logs pane still sees only the live bar's call.
    expect(r.logs!.filter((l) => l.level === 'alert').map((l) => l.bar)).toEqual([19])
  })

  it('fires on the bar an alert() call is made; a freq_once_per_bar_close call waits for the bar to close', () => {
    const c = bars(20, 'udu')
    const ctx = ctxOf(ALERT_SCRIPT, c)
    expect(evalCond(alertCond, ctx, 19)).toBe(true)
    expect(evalCond(alertCond, ctx, 18)).toBe(true)
    expect(pineAlertsAt(ctx, 'p1', 19).map((a) => a.message)).toEqual(['Up {{ticker}} at {{close}}'])
    // Forming bar down: its only call asks for bar close → nothing yet.
    const c2 = bars(20, 'uud')
    const ctx2 = ctxOf(ALERT_SCRIPT, c2)
    expect(evalCond(alertCond, ctx2, 19)).toBe(false)
    expect(condJudgedBar(20, false, [alertCond], ctx2)).toBe(19)
    // A script whose every alert() asks for bar close is judged on the closed bar, whatever the rule says.
    const ctx3 = ctxOf(CLOSE_ONLY, bars(20, 'udd'))
    expect(condJudgedBar(20, false, [alertCond], ctx3)).toBe(18)
    expect(evalCond(alertCond, ctx3, 18)).toBe(true)
    // No run yet → no value (the rule waits), not false.
    expect(evalCond(alertCond, { candles: c, outputs: {}, pine: {} }, 19)).toBe(false)
  })

  it('placeholders: plots by index and title, the bar, exchange and currencies', () => {
    const c = bars(20, 'udu')
    const ctx = ctxOf(ALERT_SCRIPT, c)
    const plots = plotValuesAt(ctx, [alertCond], 19)
    expect(plots?.map((p) => p.title)).toEqual(['Close', 'Vol'])
    const vars = templateVars({ ticker: 'BTCUSDT', exchange: 'BINANCE', interval: '1h', close: '105', now: T0 + 20 * H, bar: c[19], plots })
    const msg = fillTemplate(
      '{{ticker}} {{exchange}} {{syminfo.basecurrency}}/{{syminfo.currency}} o={{open}} h={{high}} l={{low}} v={{volume}} p0={{plot_0}} p1={{plot("Vol")}} {{ plot( "vol" ) }} {{nope}} {{timenow}}',
      vars,
    )
    expect(msg).toBe('BTCUSDT BINANCE BTC/USDT o=104 h=105.5 l=103.5 v=29 p0=105 p1=29 29 {{nope}} ' + new Date(T0 + 20 * H).toISOString())
    expect(splitSymbol('ETHBTC')).toEqual(['ETH', 'BTC'])
    expect(splitSymbol('XAUUSD')).toEqual(['XAU', 'USD'])
    expect(splitSymbol('DXY')).toEqual(['DXY', ''])
    // The old placeholders still work (and {{time}} is still the firing time).
    expect(fillTemplate('{{ticker}} {{ close }} {{interval}} {{time}}', vars)).toBe('BTCUSDT 105 1h ' + new Date(T0 + 20 * H).toISOString())
  })
})

describe('strategy_fill: order fills', () => {
  it('a strategy run yields its fills with alert_message, comment, side and the position carried through', () => {
    const c = bars(12, 'ddd')
    const r = runPine(STRATEGY, c, {}, { ticker: 'BTCUSDT', period: '60' })
    const fills = strategyFills(r.strategy!.trades)
    expect(fills.map((f) => [f.bar, f.kind, f.action, f.contracts, f.id, f.comment, f.alertMessage, f.positionSize, f.marketPosition, f.prevMarketPosition])).toEqual([
      [6, 'entry', 'buy', 2, 'L', 'go', 'LONG {{ticker}} {{strategy.order.contracts}}', 2, 'long', 'flat'],
      [9, 'exit', 'sell', 2, 'L', 'bye', 'FLAT', 0, 'flat', 'long'],
    ])
    expect(fills[0].price).toBe(c[6].o)
    const vars = templateVars({ ticker: 'BTCUSDT', now: T0, fill: fills[1] })
    expect(
      fillTemplate('{{strategy.order.action}} {{strategy.order.contracts}} {{strategy.order.price}} {{strategy.order.id}} {{strategy.order.comment}} {{strategy.order.alert_message}} {{strategy.position_size}} {{strategy.market_position}} {{strategy.prev_market_position}}', vars),
    ).toBe('sell 2 ' + c[9].o + ' L bye FLAT 0 flat long')
  })

  it('an open trade is one fill; a short reads as a sell with a negative position', () => {
    const fills = strategyFills([{ entryId: 'S', dir: 'short', qty: 3, entryBar: 2, entryTime: 2, entryPrice: 10 }])
    expect(fills).toHaveLength(1)
    expect([fills[0].action, fills[0].positionSize, fills[0].marketPosition]).toEqual(['sell', -3, 'short'])
  })

  it('judged with stepRule: the first look remembers, each new fill is an edge, a reported fill never repeats', () => {
    const rule: AlertRule = {
      id: 'f', kind: 'cond', sym: 'BTCUSDT', tf: '1h', condition: 'conditions', value: 0, once: false, freq: 'every', cooldownMin: 0,
      enabled: true, created: 0, triggerCount: 0, conds: [fillCond],
    }
    const judge = (r: AlertRule, c: ReturnType<typeof bars>, now: number) => {
      const ctx = ctxOf(STRATEGY, c)
      const i = condJudgedBar(c.length, false, r.conds!, ctx)
      const hit = evalCond(fillCond, ctx, i)
      const matched = fillKeysFor(ctx, r.conds!, i)!
      const fresh = newFills(ctx, r.conds!, i, r.lastMatched)
      return { ...stepRule(r, hit, now, matched, c[i].t), fresh }
    }
    // Rule made on bar 7, the entry filled on bar 6: known, not news.
    let s = judge(rule, bars(8, 'd'), T0)
    expect(s.fire).toBe(false)
    expect(s.next.lastMatched).toHaveLength(1)
    // Bar 9 opens: the close fills there → one alert, with that fill.
    s = judge(s.next, bars(10, 'd'), T0 + H)
    expect(s.fire).toBe(true)
    expect(s.fresh.map((f) => f.alertMessage)).toEqual(['FLAT'])
    // Same fills next check: quiet. The bar rolls, the fill is still within the two-bar window: still quiet.
    s = judge(s.next, bars(10, 'd'), T0 + H + 1)
    expect(s.fire).toBe(false)
    s = judge(s.next, bars(11, 'd'), T0 + 2 * H)
    expect(s.fire).toBe(false)
    // Once per bar: the same fill does not fire twice in its bar, a second fill in the bar does not either.
    const perBar = { ...rule, freq: 'bar' as const, lastMatched: [] as string[] }
    const ctx = ctxOf(STRATEGY, bars(10, 'd'))
    const keys = fillKeysFor(ctx, [fillCond], 9)!
    const b1 = stepRule(perBar, true, T0, keys, 9)
    expect(b1.fire).toBe(true)
    expect(stepRule(b1.next, true, T0 + 1, [...keys, 'another'], 9).fire).toBe(false)
    // Watchlist rules keep their behaviour: a first look with a match still fires (no seeding).
    const w = stepRule({ ...rule, kind: 'watchlist', sym: undefined, condition: 'any_pct_24h_above', value: 5, conds: undefined }, true, T0, ['ETHUSDT'])
    expect(w.fire).toBe(true)
  })

  it('normalizes, labels and detects the new operands', () => {
    const n = normalizeConds([{ a: { t: 'pine_alert', uid: 'p1', label: 'My script' }, op: 'true' }, { a: { t: 'strategy_fill', uid: 'p2' }, op: 'true' }])!
    expect(n.map((c) => c.a.t)).toEqual(['pine_alert', 'strategy_fill'])
    expect(normalizeConds([{ a: { t: 'pine_alert' }, op: 'true' }])).toBeNull()
    expect(operandLabel(n[0].a)).toBe('My script: any alert() call')
    expect(operandLabel(n[1].a)).toBe('order fill')
    expect(hasPineAlertCond(n)).toBe(true)
    expect(hasPineAlertCond([{ a: { t: 'price', field: 'close' }, op: 'gt', b: { t: 'value', v: 1 } }])).toBe(false)
  })
})

describe('drawing alerts: fib, rectangle, price range, pitchfork', () => {
  const pt = (time: number, price: number) => ({ time, price })
  it('a fib retracement offers every level from its start on', () => {
    const lines = drawingLines({ type: 'fibretr', points: [pt(10, 100), pt(20, 200)] })
    expect(lines.map((l) => l.label)).toEqual(['Fib 0.0%', 'Fib 23.6%', 'Fib 38.2%', 'Fib 50.0%', 'Fib 61.8%', 'Fib 78.6%', 'Fib 100.0%'])
    expect(linePriceAt(lines[3].line, 15_000)).toBe(150)
    expect(linePriceAt(lines[4].line, 30_000)).toBeCloseTo(161.8)
    expect(linePriceAt(lines[3].line, 5_000)).toBeNull()
  })
  it('a rectangle gives its top and bottom over its time span only', () => {
    const lines = drawingLines({ type: 'rect', points: [pt(20, 50), pt(10, 80)] })
    expect(lines.map((l) => [l.label, l.line.span])).toEqual([['Rectangle top', 'segment'], ['Rectangle bottom', 'segment']])
    expect(linePriceAt(lines[0].line, 15_000)).toBe(80)
    expect(linePriceAt(lines[1].line, 15_000)).toBe(50)
    expect(linePriceAt(lines[0].line, 25_000)).toBeNull()
  })
  it('a price range gives its two prices as levels', () => {
    const lines = drawingLines({ type: 'pricerange', points: [pt(10, 90), pt(12, 70)] })
    expect(lines.map((l) => [l.label, l.line.p1])).toEqual([['Range top', 90], ['Range bottom', 70]])
    expect(linePriceAt(lines[1].line, 99_000)).toBe(70)
  })
  it("a pitchfork's median runs from the handle through the midpoint of the second swing", () => {
    const lines = drawingLines({ type: 'pitchfork', points: [pt(0, 100), pt(10, 120), pt(20, 100)] })
    expect(lines.map((l) => l.label)).toEqual(['Pitchfork median'])
    expect(lines[0].line.span).toBe('ray')
    expect(linePriceAt(lines[0].line, 15_000)).toBe(110)
    expect(linePriceAt(lines[0].line, 30_000)).toBe(120)
    // Schiff: the handle moves halfway up the first swing.
    const schiff = drawingLines({ type: 'schiff', points: [pt(0, 100), pt(10, 120), pt(20, 100)] })
    expect(schiff[0].line.p1).toBe(110)
    expect(linePriceAt(schiff[0].line, 15_000)).toBe(110)
    // The toolbar offers "Add alert" on exactly the types drawingLines serves.
    for (const t of ALERTABLE_DRAWINGS) expect(drawingLines({ type: t, points: [pt(0, 1), pt(1, 2), pt(2, 3)] }).length, t).toBeGreaterThan(0)
    expect(drawingLines({ type: 'ellipse', points: [pt(0, 1), pt(1, 2)] })).toEqual([])
  })
})
