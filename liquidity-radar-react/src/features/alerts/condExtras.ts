// Conditions helpers that only the alerts modal and the judging of a
// conditions rule need — kept out of ./conditions so the main bundle (which
// carries the rule model through ./alerts) stays within its budget:
//   - drawingLines: the lines a drawing offers to an alert,
//   - extractPine / strategyFills: what a Pine run gives a rule (alert()
//     calls, a strategy's order fills, plot values),
//   - fill keys, the judged bar and plot values for the placeholders.
// Pure like ./conditions: no DOM, storage, network or clock, imports with
// their extension so scripts/test-engines.mjs and radar-worker run it as is.
import { condUidsOf, fillsNear, judgedBar, linePriceAt } from './conditions.ts'
import type { Cond, CondCtx, LineGeom, PineAlertCall, PlotSeries, StrategyFill, TemplateInput } from './conditions.ts'

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// ---------------------------------------------------------------- drawings

/** The drawing as alerts see it (the chart's own shape, see drawings/geometry). */
export interface DrawingLike {
  type: string
  points: Array<{ time: number; price: number }>
}

/** drawings/catalog FIB_LEVELS (copied: this file imports no chart code). */
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]

/**
 * The lines a drawing offers to an alert, named for the picker: one for a
 * trend line / ray / extended line / level, two for a channel, a rectangle or
 * a price range, one per fib retracement level, a pitchfork's median.
 * Drawings are anchored in chart time (seconds); lines come out in candle
 * time (ms). The chart interpolates between bars in bar-index space, which
 * is the same as time space for a 24/7 market — on markets with session gaps
 * the line an alert follows can sit slightly off the drawn one between
 * distant anchors.
 *
 * A parallel channel's width is the third point's offset from the base line
 * at that time, in price — what the chart draws on a linear scale.
 */
export function drawingLines(d: DrawingLike): Array<{ label: string; line: LineGeom }> {
  const p = (d.points || []).map((x) => ({ time: x.time * 1000, price: x.price }))
  const ok = (i: number) => p[i] && fin(p[i].time) && fin(p[i].price)
  if (!ok(0)) return []
  const A = p[0]
  const two = (span: LineGeom['span']): LineGeom | null =>
    ok(1) ? { t1: A.time, p1: A.price, t2: p[1].time, p2: p[1].price, span } : null
  const out: Array<{ label: string; line: LineGeom }> = []
  const push = (lbl: string, g: LineGeom | null) => {
    if (g) out.push({ label: lbl, line: g })
  }
  /** A level holding from `from` on (hline: everywhere). */
  const level = (lbl: string, price: number, from: number) => push(lbl, { t1: from, p1: price, t2: from, p2: price, span: 'level' })
  switch (d.type) {
    case 'trend':
    case 'arrow':
    case 'infoline':
      push('Trend line', two('segment'))
      break
    case 'ray':
      push('Ray', two('ray'))
      break
    case 'extended':
      push('Extended line', two('extended'))
      break
    case 'hline':
      level('Horizontal line', A.price, 0)
      break
    case 'hray':
      level('Horizontal ray', A.price, A.time)
      break
    case 'parallel': {
      const base = two('segment')
      if (!base || !ok(2)) break
      const at = linePriceAt({ ...base, span: 'extended' }, p[2].time)
      if (at == null) break
      const dy = p[2].price - at
      const hi = dy >= 0
      push('Channel ' + (hi ? 'bottom' : 'top'), base)
      push('Channel ' + (hi ? 'top' : 'bottom'), { ...base, p1: base.p1 + dy, p2: base.p2 + dy })
      break
    }
    case 'flatchannel': {
      if (!ok(1)) break
      level('Channel top', Math.max(A.price, p[1].price), 0)
      level('Channel bottom', Math.min(A.price, p[1].price), 0)
      break
    }
    case 'fibretr': {
      // Each level is a line from the drawing's first time on (the chart draws them to the right edge).
      if (!ok(1)) break
      const span = p[1].price - A.price
      const from = Math.min(A.time, p[1].time)
      FIB_LEVELS.forEach((lv) => level('Fib ' + (lv * 100).toFixed(1) + '%', A.price + span * lv, from))
      break
    }
    case 'rect': {
      // Top and bottom edges, over the rectangle's time span only.
      if (!ok(1)) break
      const top = Math.max(A.price, p[1].price)
      const bot = Math.min(A.price, p[1].price)
      const [l, r] = A.time <= p[1].time ? [A.time, p[1].time] : [p[1].time, A.time]
      push('Rectangle top', { t1: l, p1: top, t2: r, p2: top, span: 'segment' })
      push('Rectangle bottom', { t1: l, p1: bot, t2: r, p2: bot, span: 'segment' })
      break
    }
    case 'pricerange': {
      // The measured range's two prices, as levels from where it was drawn.
      if (!ok(1)) break
      const from = Math.min(A.time, p[1].time)
      level('Range top', Math.max(A.price, p[1].price), from)
      level('Range bottom', Math.min(A.price, p[1].price), from)
      break
    }
    case 'pitchfork':
    case 'schiff':
    case 'modschiff': {
      // The median: from the handle through the midpoint of the second swing, on
      // as a ray. Schiff lifts the handle halfway up the first swing in price,
      // the modified Schiff to the middle of that swing in time too (drawings/geometry).
      if (!ok(1) || !ok(2)) break
      const O =
        d.type === 'schiff'
          ? { time: A.time, price: (A.price + p[1].price) / 2 }
          : d.type === 'modschiff'
            ? { time: (A.time + p[1].time) / 2, price: (A.price + p[1].price) / 2 }
            : A
      const mid = { time: (p[1].time + p[2].time) / 2, price: (p[1].price + p[2].price) / 2 }
      if (mid.time === O.time) break
      push('Pitchfork median', { t1: O.time, p1: O.price, t2: mid.time, p2: mid.price, span: 'ray' })
      break
    }
  }
  return out
}

// ---------------------------------------------------------------- from a Pine run

/** The parts of a pine/runtime PineResult the alerts read (structural: no engine import). */
export interface PineResultLike {
  alertconditions?: Array<{ title: string; message: string; values: ReadonlyArray<boolean | null> }>
  alerts?: PineAlertCall[]
  plots?: Array<{ title: string; values: ReadonlyArray<number | null | undefined> }>
  strategy?: { trades: StrategyTradeLike[] }
}
/** pine/strategy StrategyTrade, the fields fills are made of. */
export interface StrategyTradeLike {
  entryId: string
  dir: 'long' | 'short'
  qty: number
  entryBar: number
  entryTime: number
  entryPrice: number
  entryComment?: string
  entryAlertMessage?: string
  exitId?: string
  exitBar?: number
  exitTime?: number
  exitPrice?: number
  exitComment?: string
  exitAlertMessage?: string
}

/** What a conditions rule keeps of one Pine run (app worker message or server run). */
export interface PineExtract {
  conds: Array<{ title: string; message: string; values: ReadonlyArray<boolean | null> }>
  alerts: PineAlertCall[]
  fills: StrategyFill[]
  plots: PlotSeries[]
}

export function extractPine(r: PineResultLike | null | undefined): PineExtract {
  return {
    conds: (r?.alertconditions ?? []).map((c, idx) => ({
      title: String(c.title || 'Condition ' + (idx + 1)).slice(0, 120),
      message: String(c.message || ''),
      values: c.values,
    })),
    alerts: (r?.alerts ?? []).map((a) => ({ bar: a.bar, message: String(a.message ?? ''), freq: a.freq })),
    fills: r?.strategy ? strategyFills(r.strategy.trades) : [],
    plots: (r?.plots ?? []).map((p) => ({ title: String(p.title ?? ''), values: p.values })),
  }
}

const mpos = (q: number): StrategyFill['marketPosition'] => (q > 1e-12 ? 'long' : q < -1e-12 ? 'short' : 'flat')

/**
 * A strategy's trade list as the fills that made it: every trade opened once
 * and, when closed, closed once; replayed in order to carry the position
 * through. Within one bar exits go before entries (a reversal closes, then
 * opens) — a trade opened and stopped out inside the same bar reads as 0 then
 * ±qty, the only approximation here.
 */
export function strategyFills(trades: ReadonlyArray<StrategyTradeLike>): StrategyFill[] {
  type Raw = Omit<StrategyFill, 'positionSize' | 'marketPosition' | 'prevMarketPosition'> & { delta: number; seq: number }
  const raw: Raw[] = []
  trades.forEach((t, seq) => {
    const sign = t.dir === 'long' ? 1 : -1
    if (fin(t.entryBar) && fin(t.entryPrice))
      raw.push({
        bar: t.entryBar,
        t: t.entryTime,
        kind: 'entry',
        action: sign > 0 ? 'buy' : 'sell',
        contracts: t.qty,
        price: t.entryPrice,
        id: t.entryId,
        comment: t.entryComment || '',
        alertMessage: t.entryAlertMessage || '',
        delta: sign * t.qty,
        seq,
      })
    if (t.exitBar != null && fin(t.exitBar) && t.exitPrice != null)
      raw.push({
        bar: t.exitBar,
        t: t.exitTime ?? 0,
        kind: 'exit',
        action: sign > 0 ? 'sell' : 'buy',
        contracts: t.qty,
        price: t.exitPrice,
        id: t.exitId || '',
        comment: t.exitComment || '',
        alertMessage: t.exitAlertMessage || '',
        delta: -sign * t.qty,
        seq,
      })
  })
  raw.sort((a, b) => a.bar - b.bar || (a.kind === b.kind ? a.seq - b.seq : a.kind === 'exit' ? -1 : 1))
  let pos = 0
  return raw.map(({ delta, seq: _seq, ...f }) => {
    const prev = pos
    pos += delta
    if (Math.abs(pos) < 1e-12) pos = 0
    return { ...f, positionSize: pos, marketPosition: mpos(pos), prevMarketPosition: mpos(prev) }
  })
}

// ---------------------------------------------------------------- judging helpers

/** True when every alert() call the script made asks for bar close — the rule is then judged on the closed bar. */
export function pineAlertsCloseOnly(ctx: CondCtx, uids: string[]): boolean {
  const calls = uids.flatMap((u) => ctx.alerts?.[u] ?? [])
  return calls.length > 0 && calls.every((c) => c.freq === 'once_per_bar_close')
}

/**
 * The bar a conditions rule is judged on: the forming bar unless the rule
 * says "once per bar close" — or every alert() call the script makes asks for
 * bar close (alert.freq_once_per_bar_close), as TradingView then waits too.
 */
export function condJudgedBar(n: number, onClose: boolean | undefined, conds: Cond[], ctx: CondCtx): number {
  return judgedBar(n, !!onClose || pineAlertsCloseOnly(ctx, condUidsOf(conds, 'pine_alert')))
}

/** A fill's identity: the same fill never alerts twice (rules.ts stepRule, lastMatched). */
export const fillKey = (f: StrategyFill): string =>
  [f.t, f.kind, f.action, f.id, +f.price.toFixed(8), +f.contracts.toFixed(8)].join('|')

/** Keys of the fills a strategy_fill rule reports as "matched" on bar `i`; undefined for other rules. */
export function fillKeysFor(ctx: CondCtx, conds: Cond[], i: number): string[] | undefined {
  const uids = condUidsOf(conds, 'strategy_fill')
  if (!uids.length) return undefined
  return uids.flatMap((u) => fillsNear(ctx, u, i).map(fillKey))
}

/** The fills a strategy_fill rule fires for on bar `i`: new keys only, newest last. */
export function newFills(ctx: CondCtx, conds: Cond[], i: number, prevKeys: ReadonlyArray<string> | undefined): StrategyFill[] {
  const prev = new Set(prevKeys ?? [])
  return condUidsOf(conds, 'strategy_fill').flatMap((u) => fillsNear(ctx, u, i).filter((f) => !prev.has(fillKey(f))))
}

/** Plot values on bar `i` for the Pine instances the conditions read, in script order. */
export function plotValuesAt(ctx: CondCtx, conds: Cond[], i: number): TemplateInput['plots'] {
  const uids = [...new Set([...condUidsOf(conds, 'pine_alert'), ...condUidsOf(conds, 'strategy_fill'), ...condUidsOf(conds, 'pine')])]
  const out: NonNullable<TemplateInput['plots']> = []
  for (const u of uids) for (const p of ctx.plots?.[u] ?? []) out.push({ title: p.title, value: p.values[i] })
  return out.length ? out : undefined
}
