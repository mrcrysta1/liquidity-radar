// The Data Window's rows (TradingView's panel of every value under the
// crosshair) and the legend's argument summary, as pure functions over a
// computed indicator set: no chart, no DOM, so vitest covers them directly.
// render.ts feeds them its cached computation; components/chart/
// DataWindowPanel draws them.
import type { CandleFlat } from '../../../services/market'
import type { Series } from './math'
import { SOURCES, instanceArgs, showsIn, valueOutputs } from './registry.ts'
import type { IndicatorDef, OutputDef, ValueFormat } from './registry.ts'
import { sourceRef } from './graph.ts'
import type { IndicatorInstance } from './store'

/** One value row: an output of an indicator at the bar in question. */
export interface DataValue {
  label: string
  /** null: the output has no value on this bar (warm-up, a gap). */
  value: number | null
  color: string
  precision?: number
  /** A count-scale value (volume, OBV) that reads better as 1.2M. */
  big?: boolean
  format?: ValueFormat
}
/** One indicator's block in the Data Window. */
export interface DataGroup {
  uid: string
  name: string
  /** "14, close" — the arguments, without brackets. */
  args: string
  rows: DataValue[]
  /** Switched off (eye): listed without values. */
  hidden?: boolean
}

/** What the builders need of a computed instance (render.ts Active). */
export interface DataSource {
  inst: IndicatorInstance
  def: IndicatorDef
  outputs: Record<string, Series>
}

/**
 * The source an instance reads, for its argument summary: a price field's
 * label in lower case ("close", "hl/2"), or the label of the indicator it
 * reads (`labelOf`), or nothing when that indicator is unknown.
 */
export function instanceSourceLabel(
  inst: IndicatorInstance,
  labelOf: (uid: string) => string | undefined,
): string {
  const ref = sourceRef(inst.source)
  if (ref) return labelOf(ref.uid) ?? ''
  return (SOURCES.find((s) => s.key === inst.source)?.label ?? inst.source).toLowerCase()
}

/**
 * A Pine script's argument summary, from its inputs in script order: the
 * numbers, strings and sources ("14, EMA 20, 70"); booleans and colours are
 * left out, as TradingView's status line does. A source bound to another
 * indicator reads as that indicator's label.
 */
export function pineArgs(
  inputs: Array<{ key: string; type: string; def: unknown }>,
  values: Record<string, unknown> | undefined,
  labelOf: (uid: string) => string | undefined,
): string {
  const parts: string[] = []
  inputs.forEach((inp) => {
    if (inp.type !== 'int' && inp.type !== 'float' && inp.type !== 'string' && inp.type !== 'source') return
    const v = values?.[inp.key] ?? inp.def
    const ref = inp.type === 'source' && typeof v === 'string' ? sourceRef(v) : null
    parts.push(ref ? (labelOf(ref.uid) ?? 'close') : String(v))
  })
  return parts.join(', ')
}

/** The decimals an instance's values print with: its own choice, else its def's. */
export const precisionOf = (inst: IndicatorInstance, def: IndicatorDef): number | undefined =>
  inst.precision ?? def.precision

/**
 * A value as the legend and Data Window print it: a fixed precision when
 * set, counts abbreviated (`big`), percents with their sign, else `price`
 * (the chart's own price formatter).
 */
export function formatValue(
  v: number | null | undefined,
  o: { precision?: number; big?: boolean; format?: ValueFormat },
  price: (v: number) => string,
  count: (v: number) => string,
): string {
  if (v == null || !isFinite(v)) return '∅'
  let s: string
  if (o.precision != null)
    s = v.toLocaleString('en-US', { minimumFractionDigits: o.precision, maximumFractionDigits: o.precision })
  else if (o.big || o.format === 'volume') s = count(v)
  else s = price(v)
  return o.format === 'percent' ? s + '%' : s
}

/**
 * Every indicator's values at bar `i`, grouped by instance, in list order:
 * the outputs that show in the Data Window (plot display) and are not
 * switched off on the Style tab. An output without a value on this bar is
 * kept (as null) so the list keeps its shape while the crosshair moves.
 */
export function dataGroups(
  acts: DataSource[],
  i: number,
  look: (inst: IndicatorInstance, out: OutputDef) => { color: string; visible: boolean },
  labelOf: (uid: string) => string | undefined,
  big: (def: IndicatorDef) => boolean = (def) => def.format === 'volume',
  /** The argument summary; the catalogue's by default (a Pine script's comes from its inputs). */
  argsOf: (inst: IndicatorInstance, def: IndicatorDef) => string = (inst, def) =>
    instanceArgs(def, inst.params, def.sourced ? instanceSourceLabel(inst, labelOf) : undefined),
): DataGroup[] {
  return acts.map(({ inst, def, outputs }) => {
    const precision = precisionOf(inst, def)
    const rows: DataValue[] = []
    valueOutputs(def).forEach((o) => {
      if (!showsIn(o, 'data_window')) return
      const lk = look(inst, o)
      if (!lk.visible) return
      const v = outputs[o.key]?.[i]
      rows.push({
        label: o.label,
        value: v == null || !isFinite(v) ? null : v,
        color: lk.color,
        ...(precision != null ? { precision } : {}),
        ...(big(def) ? { big: true } : {}),
        ...(def.format ? { format: def.format } : {}),
      })
    })
    return {
      uid: inst.uid,
      name: def.name,
      args: argsOf(inst, def),
      rows,
    }
  })
}

/** The bar's own rows: O H L C, the change from the previous close, volume. */
export interface BarRows {
  open: number
  high: number
  low: number
  close: number
  volume: number
  /** Change against the previous close (the bar's open when there is none). */
  change: number
  changePct: number
  up: boolean
}
export function barRows(c: CandleFlat, prev?: CandleFlat): BarRows {
  const ref = prev && isFinite(prev.c) && prev.c > 0 ? prev.c : c.o
  const change = c.c - ref
  return {
    open: c.o,
    high: c.h,
    low: c.l,
    close: c.c,
    volume: c.v,
    change,
    changePct: ref ? (change / ref) * 100 : 0,
    up: c.c >= c.o,
  }
}
