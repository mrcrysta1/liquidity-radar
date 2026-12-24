// Indicator-on-indicator with Pine scripts in the graph: a script's
// input.source may name another instance's output, so dependencies are a
// graph (not chains), computed in dependency order with cycles refused.
import { describe, expect, it } from 'vitest'
import type { CandleFlat } from '../../../services/market'
import { computeAll, createsCycle, depRefs, isSourceRef } from './graph'
import type { Computed, GraphInstance } from './graph'
import type { IndicatorDef } from './registry'
import { readsPine } from './compute'

const candles: CandleFlat[] = Array.from({ length: 12 }, (_, i) => ({
  t: Date.UTC(2025, 0, 1) + i * 3600000,
  o: 100 + i,
  h: 101 + i,
  l: 99 + i,
  c: 100 + i,
  v: 10 + i,
}))
const close = (_k: string, c: CandleFlat[]) => c.map((x) => x.c)

/** A catalogue-like def: the source plus `add`. */
const addDef: IndicatorDef = {
  id: 'add',
  name: 'Add',
  group: 'Trend',
  params: [{ key: 'add', label: 'Add', default: 1, min: 0, max: 100, step: 1 }],
  outputs: [{ key: 'v', label: 'Add', color: '#000' }],
  placement: 'overlay',
  sourced: true,
  compute: (src, _c, p) => ({ v: src.map((x) => x + p.add) }),
}

const inst = (uid: string, type: string, source = 'close', extra: Partial<GraphInstance> = {}): GraphInstance => ({
  uid,
  type,
  params: {},
  source,
  visible: true,
  ...extra,
})

describe('graph: dependency references', () => {
  it('reads a Pine script’s source inputs as references', () => {
    const p = inst('p1', 'pine', 'close', { pineInputs: { Source: 'a1.v', Length: 14, Note: 'x.y z' } })
    expect(depRefs(p)).toEqual([{ uid: 'a1', key: 'v', input: 'Source' }])
    expect(depRefs(inst('a1', 'add', 'p1.pX'))).toEqual([{ uid: 'p1', key: 'pX' }])
    expect(isSourceRef('close')).toBe(false)
    expect(isSourceRef('i9k2.v')).toBe(true)
  })

  it('finds a cycle that runs through a script’s input', () => {
    const items = [
      inst('p1', 'pine', 'close', { pineInputs: { Source: 'a1.v' } }),
      inst('a1', 'add', 'close'),
    ]
    // a1 reading the script would close p1 -> a1 -> p1.
    expect(createsCycle(items, 'a1', 'p1.pX')).toBe(true)
    expect(createsCycle(items, 'a1', 'close')).toBe(false)
    // A longer loop: p1 -> a1 -> a2, then a2 proposing to read p1.
    const more = [items[0], inst('a1', 'add', 'a2.v'), inst('a2', 'add', 'close')]
    expect(createsCycle(more, 'a2', 'p1.pX')).toBe(true)
    expect(createsCycle(more, 'a2', 'a1.v')).toBe(true)
    expect(createsCycle(more, 'p1', 'a2.v')).toBe(false)
  })

  it('tells when a script reads an indicator, so the set computes on the page', () => {
    const items = [inst('p1', 'pine', 'close', { pineInputs: { Source: 'a1.v' } }), inst('a1', 'add')]
    expect(readsPine(items)).toBe(true)
    expect(readsPine([inst('p1', 'pine', 'close', { pineInputs: { Length: 5 } }), inst('a1', 'add')])).toBe(false)
  })
})

describe('graph: compute order', () => {
  /** A "script" whose def is built from the source it was handed: the dep must be computed first. */
  const defOf = (i: GraphInstance, _c: CandleFlat[], dep: (uid: string) => Computed<GraphInstance> | null) => {
    if (i.type !== 'pine') return addDef
    const ref = depRefs(i)[0]
    const series = ref ? dep(ref.uid)?.outputs[ref.key] : null
    const def: IndicatorDef = {
      ...addDef,
      id: 'pine',
      name: 'Script',
      params: [],
      sourced: false,
      placement: 'pane',
      outputs: [{ key: 'pX', label: 'X', color: '#000' }],
      compute: (_s, c) => ({ pX: series ? series.map((v) => (v == null ? null : v * 2)) : c.map(() => null) }),
    }
    return def
  }

  it('computes the indicator a script reads before the script, whatever the list order', () => {
    const items = [
      inst('p1', 'pine', 'close', { pineInputs: { Source: 'a1.v' } }),
      inst('a1', 'add', 'close', { params: { add: 5 } }),
    ]
    const out = computeAll(items, candles, defOf, close)
    const p = out.find((x) => x.inst.uid === 'p1')!
    // close + 5, doubled.
    expect(p.outputs.pX[11]).toBe((111 + 5) * 2)
  })

  it('an indicator of a script of an indicator resolves end to end', () => {
    const items = [
      inst('a2', 'add', 'p1.pX', { params: { add: 1 } }),
      inst('p1', 'pine', 'close', { pineInputs: { Source: 'a1.v' } }),
      inst('a1', 'add', 'close', { params: { add: 5 } }),
    ]
    const out = computeAll(items, candles, defOf, close)
    expect(out.find((x) => x.inst.uid === 'a2')!.outputs.v[11]).toBe((111 + 5) * 2 + 1)
  })

  it('a cycle through a script yields no value instead of recursing', () => {
    const items = [
      inst('p1', 'pine', 'close', { pineInputs: { Source: 'a1.v' } }),
      inst('a1', 'add', 'p1.pX', { params: { add: 1 } }),
    ]
    const out = computeAll(items, candles, defOf, close)
    // p1 is evaluated first: its dep a1 needs p1 (visiting) -> null -> a1 skipped,
    // so the script runs on nothing; a1 then gets no source either.
    const p = out.find((x) => x.inst.uid === 'p1')
    expect(p?.outputs.pX.every((v) => v == null)).toBe(true)
    expect(out.find((x) => x.inst.uid === 'a1')).toBeUndefined()
  })
})
