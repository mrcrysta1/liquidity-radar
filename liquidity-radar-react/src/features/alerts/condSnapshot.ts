// The indicator instances a conditions rule copies from the chart when it is
// made (alerts.ts addRule): the referenced ones plus everything they read from
// (indicator-on-indicator chains). Its own small module so the rule engine's
// main-bundle code needs none of ./condRuntime (loaded with the first
// conditions rule).
import { sourceRef } from '../charts/indicators/graph'
import { getIndicators } from '../charts/indicators/store'
import type { IndicatorInstance } from '../charts/indicators/store'
import type { IndSnap } from './rules'

/**
 * The instances a rule must keep to recompute its operands: each referenced
 * one plus everything it reads from (indicator-on-indicator chains).
 */
export function snapshotFor(uids: string[]): IndSnap[] {
  const all = getIndicators()
  const keep = new Map<string, IndicatorInstance>()
  const add = (uid: string) => {
    if (keep.has(uid)) return
    const inst = all.find((i) => i.uid === uid)
    if (!inst) return
    keep.set(uid, inst)
    const ref = sourceRef(inst.source)
    if (ref) add(ref.uid)
  }
  uids.forEach(add)
  return [...keep.values()].map((i) => ({
    uid: i.uid,
    type: i.type,
    params: { ...i.params },
    source: i.source,
    visible: true,
    script: i.script,
    title: i.title,
    pineInputs: i.pineInputs ? { ...i.pineInputs } : undefined,
  }))
}
