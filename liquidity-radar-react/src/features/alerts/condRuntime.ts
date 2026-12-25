// Runtime side of "Conditions" alerts: turns a rule's indicator snapshot and
// Pine scripts into the series ./conditions judges, over whatever candles the
// alert engine has for the rule's symbol and interval.
//
// Indicator outputs go through the chart's own graph (indicators/graph
// computeAll), so an alert sees exactly the values the legend shows —
// indicator-on-indicator chains included. A Pine plot runs through
// pine/indicator's pineLive under an alert-only uid, so the alert's run never
// replaces the chart's cached run of the same script on other candles.
//
// Pine alertcondition() values, alert() calls, a strategy's fills and the
// plots the message placeholders read are not part of the IndicatorDef
// pineLive builds, so they come from a run of our own: the same worker file
// the chart uses (pine/pine.worker.ts posts the whole PineResult back), kept
// as conditions.ts extractPine distils it — the server (radar-worker
// push/pine.ts) keeps the same extract of its own runs. Runs are async: until
// one lands the condition has no value and the rule is judged next time
// (onCondData tells the engine when to look again).
import type { CandleFlat } from '../../services/market'
import { computeAll } from '../charts/indicators/graph'
import { indicatorDef, sourceSeries, valueOutputs, instanceLabel } from '../charts/indicators/registry'
import type { IndicatorDef } from '../charts/indicators/registry'
import { getIndicators, instanceDef } from '../charts/indicators/store'
import type { IndicatorInstance } from '../charts/indicators/store'
import { PINE_TYPE, checkScript, forgetPine, onPineResult, pineLive, pinePeriod } from '../charts/pine/indicator'
import { runPine } from '../charts/pine/runtime'
import type { InputValue, PineResult } from '../charts/pine/runtime'
import { condLookback, condUids, condUidsOf, evalConds, pineAlertsAt } from './conditions'
import type { Bar, CondCtx, StrategyFill, TemplateInput } from './conditions'
import { condJudgedBar, extractPine, fillKeysFor, newFills, plotValuesAt } from './condExtras'
import type { PineExtract } from './condExtras'
import { freqOf } from './rules'
import type { AlertRule, IndSnap } from './rules'

export { snapshotFor } from './condSnapshot'

const listeners = new Set<() => void>()
/** Told when async data for a conditions rule arrives (a Pine run finished). */
export function onCondData(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
let notifyQueued = false
function notifyData(): void {
  if (notifyQueued) return
  notifyQueued = true
  // Several runs often land together; judge once.
  setTimeout(() => {
    notifyQueued = false
    listeners.forEach((f) => f())
  }, 50)
}
// A chart-side Pine run finishing may be an alert's pineLive run too.
onPineResult(() => {
  if (pineAlertUids.size) notifyData()
})

// ---------------------------------------------------------------- chart picks

/** One choosable series on the main chart: an indicator output. */
export interface OutputPick {
  uid: string
  key: string
  label: string
}

/** Every value output of every indicator on the main chart, for the pickers. */
export function chartOutputs(): OutputPick[] {
  const out: OutputPick[] = []
  getIndicators().forEach((inst) => {
    const def = instanceDef(inst)
    if (!def) return
    const name = inst.type === PINE_TYPE ? def.name : instanceLabel(def, inst.params)
    const outs = valueOutputs(def)
    outs.forEach((o) =>
      out.push({ uid: inst.uid, key: o.key, label: outs.length > 1 ? name + ' · ' + o.label : name }),
    )
  })
  return out
}

/** A Pine instance on the main chart and the alertconditions it declares. */
export interface PinePick {
  uid: string
  title: string
  conds: Array<{ idx: number; title: string; message: string }>
  /** The script calls alert(): offer TradingView's "Any alert() function call". */
  hasAlert: boolean
  /** A strategy() script: offer its order fills. */
  isStrategy: boolean
}
const declared = new Map<string, PinePick['conds']>()
/** `alert(` as a call (not `alertcondition(`, not `strategy.alert…`). */
const callsAlert = (src: string) => /(^|[^\w.])alert\s*\(/m.test(src)
const isStrategyScript = (src: string) => /^[ \t]*strategy\s*\(/m.test(src)
/** The main chart's Pine scripts with their alertcondition() titles (probe run, cached). */
export function chartPineConditions(): PinePick[] {
  return getIndicators()
    .filter((i) => i.type === PINE_TYPE && i.script)
    .map((inst) => {
      const sig = inst.script || ''
      let conds = declared.get(sig)
      if (!conds) {
        conds = extractPine(checkScript(sig).result).conds.map((c, idx) => ({ idx, title: c.title, message: c.message }))
        if (declared.size > 32) declared.clear()
        declared.set(sig, conds)
      }
      return {
        uid: inst.uid,
        title: instanceDef(inst)?.name || 'Pine script',
        conds,
        hasAlert: callsAlert(sig),
        isStrategy: isStrategyScript(sig),
      }
    })
}

// ---------------------------------------------------------------- Pine runs

/** Alert-only uid for a Pine instance: keeps the alert's runs apart from the chart's. */
const alertUid = (ruleId: string, uid: string) => 'al~' + ruleId + '~' + uid
const pineAlertUids = new Set<string>()

interface PineRun {
  sig: string
  first: number
  n: number
  lastT: number
  last: number
  at: number
  pine: PineExtract
}
const runs = new Map<string, PineRun>()
const inFlight = new Set<string>()
let worker: Worker | null | undefined
let seq = 0
const jobs = new Map<number, { key: string; sig: string; candles: CandleFlat[] }>()

function pineWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker =
      typeof Worker === 'function'
        ? new Worker(new URL('../charts/pine/pine.worker.ts', import.meta.url), { type: 'module' })
        : null
  } catch {
    worker = null
  }
  if (worker) {
    worker.onmessage = (e: MessageEvent<{ id: number; result?: PineResult; error?: string }>) => {
      const job = jobs.get(e.data.id)
      jobs.delete(e.data.id)
      if (!job) return
      inFlight.delete(job.key)
      store(job.key, job.sig, job.candles, extractPine(e.data.error ? null : e.data.result))
      notifyData()
    }
    worker.onerror = () => {
      worker?.terminate()
      worker = null
      jobs.clear()
      inFlight.clear()
    }
  }
  return worker
}

function store(key: string, sig: string, c: CandleFlat[], pine: PineExtract): void {
  const n = c.length
  runs.set(key, { sig, first: c[0]?.t ?? 0, n, lastT: c[n - 1]?.t ?? 0, last: c[n - 1]?.c ?? 0, at: Date.now(), pine })
}

/**
 * A Pine instance's run over `candles` (alertconditions, alert() calls, fills,
 * plots): the last run when it was over these very bars, else null (and a run
 * is started). The forming bar moving re-runs at most every few seconds.
 */
function pineExtract(ruleId: string, inst: IndSnap, candles: CandleFlat[], sym: string, tf: string): PineExtract | null {
  const key = ruleId + '|' + inst.uid
  const sig = (inst.script || '') + '\u0000' + JSON.stringify(inst.pineInputs || {})
  const n = candles.length
  const lc = candles[n - 1]
  const prev = runs.get(key)
  const same = !!prev && prev.sig === sig && prev.first === candles[0].t && prev.n === n && prev.lastT === lc.t
  const fresh = same && (prev!.last === lc.c || Date.now() - prev!.at < 5000)
  if (!fresh && !inFlight.has(key)) {
    const w = pineWorker()
    const opts = { ticker: sym, period: pinePeriod(tf) }
    const inputs = (inst.pineInputs || {}) as Record<string, InputValue>
    if (w) {
      const id = ++seq
      inFlight.add(key)
      jobs.set(id, { key, sig, candles })
      const bars = candles.map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }))
      w.postMessage({ id, script: inst.script || '', candles: bars, inputs, opts })
    } else {
      let r: PineResult | null = null
      try {
        r = runPine(inst.script || '', candles, inputs, { ...opts, maxMs: 1500 })
      } catch {
        /* a failing script has no conditions */
      }
      const x = extractPine(r)
      store(key, sig, candles, x)
      return x
    }
  }
  // Same bars (the forming one may have moved since): the last run still lines up.
  return same ? prev!.pine : null
}

// ---------------------------------------------------------------- context

/** The series a conditions rule reads, over `candles`; null while a Pine run is pending. */
export function condContext(rule: AlertRule, candles: CandleFlat[]): CondCtx | null {
  const conds = rule.conds || []
  const inds = (rule.inds || []) as IndicatorInstance[]
  const ctx: CondCtx = { candles, outputs: {}, pine: {} }
  const needOut = conds.some((c) => [c.a, c.b, c.c].some((o) => o?.t === 'out'))
  if (needOut && inds.length) {
    const defOf = (inst: IndicatorInstance, c: CandleFlat[]): IndicatorDef | null => {
      if (inst.type !== PINE_TYPE) return indicatorDef(inst.type)
      const u = alertUid(rule.id, inst.uid)
      pineAlertUids.add(u)
      return pineLive({ ...inst, uid: u }, c)
    }
    computeAll(inds, candles, defOf, sourceSeries).forEach(({ inst, outputs }) => {
      for (const k in outputs) ctx.outputs[inst.uid + '.' + k] = outputs[k]
    })
  }
  // Every script read as a condition (alertcondition, alert() calls, fills) runs once.
  const pineUids = new Set([...condUidsOf(conds, 'pine'), ...condUidsOf(conds, 'pine_alert'), ...condUidsOf(conds, 'strategy_fill')])
  for (const uid of pineUids) {
    const inst = inds.find((i) => i.uid === uid)
    if (!inst) continue
    const x = pineExtract(rule.id, inst, candles, rule.sym || '', rule.tf || '15m')
    if (!x) return null
    ctx.pine[uid] = x.conds
    ;(ctx.alerts ??= {})[uid] = x.alerts
    ;(ctx.fills ??= {})[uid] = x.fills
    ;(ctx.plots ??= {})[uid] = x.plots
  }
  return ctx
}

/** What judging a conditions rule on `candles` found (alerts.ts evaluate). */
export interface CondJudgement {
  hit: boolean
  /** The judged bar (its open time keys the once-per-bar frequencies). */
  bar: Bar
  /** Strategy-fill rules: keys of the fills in view, and the ones not reported yet. */
  matched?: string[]
  fills: StrategyFill[]
  /** The script's alert() message(s) on the judged bar. */
  pineText: string
  plots: TemplateInput['plots']
}

/**
 * Judge one conditions rule on `candles`: the forming bar, or the last closed
 * one on "once per bar close" — also when the script's alert() calls all ask
 * for bar close. Null while the rule's Pine run is pending or the candles are
 * too few.
 */
export function judgeCondRule(r: AlertRule, candles: CandleFlat[]): CondJudgement | null {
  const conds = r.conds || []
  if (candles.length <= condLookback(conds) + 1) return null
  const ctx = condContext(r, candles)
  if (!ctx) return null
  const i = condJudgedBar(candles.length, freqOf(r) === 'close', conds, ctx)
  // Strategy fills: every new fill is an edge (keys, see rules.ts stepRule).
  const matched = fillKeysFor(ctx, conds, i)
  return {
    hit: evalConds(conds, ctx, i),
    bar: candles[i],
    matched,
    fills: matched ? newFills(ctx, conds, i, r.lastMatched) : [],
    pineText: condUidsOf(conds, 'pine_alert')
      .flatMap((u) => pineAlertsAt(ctx, u, i).map((a) => a.message))
      .filter(Boolean)
      .join(' · '),
    plots: plotValuesAt(ctx, conds, i),
  }
}

/** A deleted rule's cached runs. */
export function forgetCondRule(rule: AlertRule): void {
  condUids(rule.conds || []).forEach((uid) => {
    runs.delete(rule.id + '|' + uid)
    const u = alertUid(rule.id, uid)
    if (pineAlertUids.delete(u)) forgetPine(u)
  })
}
