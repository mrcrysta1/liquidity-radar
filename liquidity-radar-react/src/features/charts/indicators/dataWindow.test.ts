// Data Window rows and the legend's argument summary (./dataWindow): plot
// display honoured, precision / format applied, sources named.
import { describe, expect, it } from 'vitest'
import type { CandleFlat } from '../../../services/market'
import { barRows, dataGroups, formatValue, instanceSourceLabel, pineArgs, precisionOf } from './dataWindow'
import { instanceArgs, showsIn } from './registry'
import type { IndicatorDef } from './registry'
import type { IndicatorInstance } from './store'

const def: IndicatorDef = {
  id: 'x',
  name: 'X',
  group: 'Oscillators',
  params: [
    { key: 'length', label: 'Length', default: 14, min: 1, max: 100, step: 1 },
    { key: 'mode', label: 'Mode', default: 1, min: 0, max: 1, step: 1, options: ['Fast', 'Slow'] },
  ],
  outputs: [
    { key: 'a', label: 'A', color: '#111' },
    { key: 'b', label: 'B', color: '#222', display: 'none' },
    { key: 'c', label: 'C', color: '#333', display: 'pane' },
    { key: 'd', label: 'D', color: '#444', display: 'data_window' },
    { key: 'e', label: 'E', color: '#555', display: 'status_line' },
    { key: 'sig', label: 'Sig', color: '#666', kind: 'signal' },
  ],
  placement: 'pane',
  sourced: true,
  compute: () => ({}),
}
const inst = (extra: Partial<IndicatorInstance> = {}): IndicatorInstance => ({
  uid: 'i1',
  type: 'x',
  params: { length: 9, mode: 1 },
  source: 'hl2',
  visible: true,
  ...extra,
})
const outputs = { a: [1, 2], b: [3, 4], c: [5, 6], d: [7, 8], e: [9, 10], sig: [null, 1] }
const look = (i: IndicatorInstance, o: { key: string; color: string }) => ({
  color: i.styles?.[o.key]?.color || o.color,
  visible: i.styles?.[o.key]?.visible !== false,
})
const price = (v: number) => v.toFixed(2)
const count = (v: number) => (v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : String(v))

describe('showsIn', () => {
  it('maps Pine display.* onto the places a plot shows', () => {
    const at = (display?: IndicatorDef['outputs'][number]['display']) =>
      (['pane', 'status_line', 'data_window', 'price_scale'] as const).map((w) => showsIn({ display }, w))
    expect(at(undefined)).toEqual([true, true, true, true])
    expect(at('all')).toEqual([true, true, true, true])
    expect(at('none')).toEqual([false, false, false, false])
    expect(at('pane')).toEqual([true, false, false, false])
    expect(at('data_window')).toEqual([false, false, true, false])
    expect(at('status_line')).toEqual([false, true, false, false])
    // The axis label needs a line to hang on.
    expect(at('price_scale')).toEqual([true, false, false, true])
  })
})

describe('dataGroups', () => {
  it('lists the outputs that show in the data window, with the swatch colour', () => {
    const [g] = dataGroups([{ inst: inst(), def, outputs }], 1, look, () => undefined)
    expect(g.uid).toBe('i1')
    expect(g.name).toBe('X')
    expect(g.args).toBe('9, Slow, hl/2')
    expect(g.rows.map((r) => [r.label, r.value, r.color])).toEqual([
      ['A', 2, '#111'],
      ['D', 8, '#444'],
    ])
  })

  it('keeps a row without a value (null) and drops outputs hidden on the Style tab', () => {
    const i = inst({ styles: { a: { visible: false, color: '#abc' }, d: { color: '#fed' } } })
    const [g] = dataGroups([{ inst: i, def, outputs: { ...outputs, d: [null, 8] } }], 0, look, () => undefined)
    expect(g.rows).toEqual([{ label: 'D', value: null, color: '#fed' }])
  })

  it('carries the precision (instance over def) and the def’s format', () => {
    const d2: IndicatorDef = { ...def, precision: 3, format: 'percent' }
    const [byDef] = dataGroups([{ inst: inst(), def: d2, outputs }], 1, look, () => undefined)
    expect(byDef.rows[0]).toMatchObject({ precision: 3, format: 'percent' })
    const [byInst] = dataGroups([{ inst: inst({ precision: 0 }), def: d2, outputs }], 1, look, () => undefined)
    expect(byInst.rows[0].precision).toBe(0)
    expect(precisionOf(inst(), def)).toBeUndefined()
    const vol: IndicatorDef = { ...def, format: 'volume' }
    expect(dataGroups([{ inst: inst(), def: vol, outputs }], 1, look, () => undefined)[0].rows[0].big).toBe(true)
  })

  it('names an indicator source by its label', () => {
    const labelOf = (uid: string) => (uid === 'e9' ? 'EMA 20' : undefined)
    expect(instanceSourceLabel(inst({ source: 'e9.v' }), labelOf)).toBe('EMA 20')
    expect(instanceSourceLabel(inst({ source: 'gone.v' }), labelOf)).toBe('')
    expect(instanceSourceLabel(inst({ source: 'close' }), labelOf)).toBe('close')
    expect(instanceArgs(def, { length: 14, mode: 0 }, 'EMA 20')).toBe('14, Fast, EMA 20')
    expect(instanceArgs({ ...def, params: [], sourced: false }, {})).toBe('')
  })

  it('summarises a Pine script’s inputs: numbers, strings and sources, bound sources by label', () => {
    const labelOf = (uid: string) => (uid === 'e9' ? 'EMA 20' : undefined)
    const inputs = [
      { key: 'Length', type: 'int', def: 14 },
      { key: 'Source', type: 'source', def: 'close' },
      { key: 'Show', type: 'bool', def: true },
      { key: 'Mode', type: 'string', def: 'SMA' },
      { key: 'Tint', type: 'color', def: '#fff' },
      { key: 'Mult', type: 'float', def: 2 },
    ]
    expect(pineArgs(inputs, undefined, labelOf)).toBe('14, close, SMA, 2')
    expect(pineArgs(inputs, { Length: 9, Source: 'e9.v', Mode: 'EMA' }, labelOf)).toBe('9, EMA 20, EMA, 2')
    // A reference to an indicator that is gone reads as the fallback it gets.
    expect(pineArgs(inputs, { Source: 'gone.v' }, labelOf)).toBe('14, close, SMA, 2')
    // Pass-through to dataGroups: a custom summary replaces the catalogue's.
    expect(dataGroups([{ inst: inst(), def, outputs }], 1, look, labelOf, undefined, () => 'custom')[0].args).toBe('custom')
  })
})

describe('formatValue', () => {
  it('fixed precision, counts, percents, and a dash for no value', () => {
    expect(formatValue(1234.5678, { precision: 1 }, price, count)).toBe('1,234.6')
    expect(formatValue(2_500_000, { big: true }, price, count)).toBe('2.5M')
    expect(formatValue(2_500_000, { format: 'volume' }, price, count)).toBe('2.5M')
    expect(formatValue(12.345, { format: 'percent' }, price, count)).toBe('12.35%')
    expect(formatValue(12.345, { format: 'percent', precision: 0 }, price, count)).toBe('12%')
    expect(formatValue(3, {}, price, count)).toBe('3.00')
    expect(formatValue(null, {}, price, count)).toBe('∅')
    expect(formatValue(NaN, {}, price, count)).toBe('∅')
  })
})

describe('barRows', () => {
  const c: CandleFlat = { t: 0, o: 100, h: 110, l: 95, c: 105, v: 42 }
  it('changes against the previous close, else the open', () => {
    expect(barRows(c, { ...c, c: 100 })).toMatchObject({ change: 5, changePct: 5, up: true, volume: 42 })
    expect(barRows(c)).toMatchObject({ change: 5, changePct: 5 })
    expect(barRows({ ...c, c: 90 }, { ...c, c: 100 })).toMatchObject({ change: -10, changePct: -10, up: false })
  })
})
