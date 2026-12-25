// Built-in indicator computation, free of the DOM, the chart and the stores,
// so the same code runs on the page (no worker) and in indicators.worker.ts.
//
// computeBuiltins is exactly what render.ts used to run on the main thread
// for catalogue indicators: computeAll (./graph) with the catalogue's defs,
// the price sources, and a multi-timeframe framer over fetched bars. Pine
// scripts are not computed here: their defs come from their own worker
// (../pine/indicator) and live on the page.
import type { CandleFlat } from '../../../services/market'
import type { Series } from './math'
import { computeAll, depRefs, sourceRef } from './graph.ts'
import type { Computed, Frame, GraphInstance } from './graph.ts'
import { indicatorDef, sourceSeries, takesMtf } from './registry.ts'
import type { IndicatorDef } from './registry.ts'
import type { ExtData } from './mathExtra'
import { alignIndex, barStepMs, mtfApplies, mtfBarsNeeded, mtfStepMs, resampleTo, withForming } from './mtf.ts'

/** The Pine instance type ('pine', ../pine/indicator PINE_TYPE), spelled out
 *  so this module does not pull the Pine runtime into the worker. */
export const PINE = 'pine'

/** What computing an instance reads: the rest (styles, levels…) is looks. */
export interface ComputeItem extends GraphInstance {
  tf?: string
  tfWait?: boolean
}

/** Higher-timeframe bars for `tf` (fetched), or null to fold the chart's own. */
export type FetchHtf = (tf: string, bars: number) => CandleFlat[] | null

/**
 * Multi-timeframe inputs: the higher-timeframe bars an instance computes on
 * (fetched, else folded from the chart's), with the forming bar rebuilt from
 * the chart's live bars, and the map back onto chart bars. One frame per
 * timeframe and wait setting per run.
 */
export function makeFramer(candles: CandleFlat[], fetched: FetchHtf | null) {
  const step = barStepMs(candles)
  const times = candles.map((c) => c.t)
  const frames = new Map<string, Frame>()
  return (inst: ComputeItem, def: IndicatorDef): Frame | null => {
    const tf = inst.tf
    if (!tf || inst.type === PINE || !takesMtf(def) || !mtfApplies(tf, step)) return null
    const key = tf + (inst.tfWait ? '|w' : '')
    let f = frames.get(key)
    if (!f) {
      const got = fetched ? fetched(tf, mtfBarsNeeded(candles, tf)) : null
      const base = got && got.length ? got : resampleTo(candles, tf)
      const htf = withForming(base, candles, tf)
      f = {
        candles: htf,
        idx: alignIndex(
          times,
          step,
          htf.map((c) => c.t),
          mtfStepMs(tf),
          !!inst.tfWait,
        ),
      }
      frames.set(key, f)
    }
    return f
  }
}

/** The higher timeframes these instances compute on over these candles. */
export function htfNeeded(items: ComputeItem[], candles: CandleFlat[]): string[] {
  const step = barStepMs(candles)
  const out: string[] = []
  for (const inst of items) {
    const def = inst.tf && inst.type !== PINE ? indicatorDef(inst.type) : null
    if (def && takesMtf(def) && mtfApplies(inst.tf, step) && !out.includes(inst.tf!)) out.push(inst.tf!)
  }
  return out
}

/** Every visible catalogue instance computed over `candles` (see ./graph). */
export function computeBuiltins<I extends ComputeItem>(
  items: I[],
  candles: CandleFlat[],
  fetched: FetchHtf | null,
  ext?: ExtData,
): Array<Computed<I>> {
  return computeAll(items, candles, (inst) => indicatorDef(inst.type), sourceSeries, makeFramer(candles, fetched), ext)
}

/** The external feeds (def.ext) these instances need, each once. */
export function extNeeded(items: ComputeItem[]): string[] {
  const out: string[] = []
  for (const inst of items) {
    const def = inst.type !== PINE ? indicatorDef(inst.type) : null
    if (def?.ext && !out.includes(def.ext)) out.push(def.ext)
  }
  return out
}

/**
 * True when a catalogue instance reads a Pine script's output, directly or
 * through a chain, or a script reads an indicator's: those can only be
 * computed where the script's def is (the page), so the whole set stays there.
 */
export function readsPine(items: ComputeItem[]): boolean {
  const byUid = new Map(items.map((i) => [i.uid, i]))
  for (const inst of items) {
    if (inst.type === PINE) {
      if (depRefs(inst).some((r) => byUid.has(r.uid))) return true
      continue
    }
    const seen = new Set<string>()
    let ref = sourceRef(inst.source)
    while (ref && !seen.has(ref.uid)) {
      seen.add(ref.uid)
      const dep = byUid.get(ref.uid)
      if (!dep) break
      if (dep.type === PINE) return true
      ref = sourceRef(dep.source)
    }
  }
  return false
}

/**
 * What an instance's values depend on: its own type, params, source, visibility
 * and timeframe, and the same for every instance up its source chain. Two runs
 * with the same signature over the same candles give the same outputs.
 */
export function computeSigs(items: ComputeItem[]): Map<string, string> {
  const byUid = new Map(items.map((i) => [i.uid, i]))
  const own = (i: ComputeItem) =>
    JSON.stringify([i.type, i.params, i.source, i.visible, i.tf || '', !!i.tfWait])
  const out = new Map<string, string>()
  for (const inst of items) {
    let sig = own(inst)
    const seen = new Set<string>([inst.uid])
    let ref = sourceRef(inst.source)
    while (ref && !seen.has(ref.uid)) {
      seen.add(ref.uid)
      const dep = byUid.get(ref.uid)
      if (!dep) break
      sig += '>' + dep.uid + own(dep)
      ref = sourceRef(dep.source)
    }
    out.set(inst.uid, sig)
  }
  return out
}

/** Only the fields computing reads, as plain data (structured-clone safe). */
export function wireItem(i: ComputeItem): ComputeItem {
  const w: ComputeItem = { uid: i.uid, type: i.type, params: { ...i.params }, source: i.source, visible: i.visible }
  if (i.tf) w.tf = i.tf
  if (i.tfWait) w.tfWait = true
  return w
}

/**
 * The first index from which `next` differs from `prev` (values compared with
 * Object.is, so null, NaN and undefined each only equal themselves). A series
 * that is only shorter or longer differs from the shorter length on.
 */
export function diffFrom(prev: ArrayLike<unknown> | undefined, next: ArrayLike<unknown>): number {
  if (!prev) return 0
  const n = Math.min(prev.length, next.length)
  for (let i = 0; i < n; i++) if (!Object.is(prev[i], next[i])) return i
  return n
}

/** A change to one output: values from `from` on (the rest is unchanged). */
export interface OutPatch {
  from: number
  tail: Series
}

/** Bring `arr` in line with a patch, in place. */
export function applyPatch(arr: Series, p: OutPatch): Series {
  arr.length = p.from
  for (let i = 0; i < p.tail.length; i++) arr.push(p.tail[i])
  return arr
}
