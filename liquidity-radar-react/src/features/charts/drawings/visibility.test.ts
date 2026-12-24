// "Visible on intervals": the per-timeframe visibility filter every drawing
// painter (main chart and mirrored cells) runs, and its shortcuts.
import { describe, expect, it } from 'vitest'
import { hiddenGroups, onlyGroup, tfGroup, toggleHidden, visibleOnTf } from './visibility'

describe('tfGroup', () => {
  it('sorts timeframes into seconds, minutes, hours and days-and-up', () => {
    expect(tfGroup('15s')).toBe('sec')
    expect(tfGroup('1m')).toBe('min')
    expect(tfGroup('15m')).toBe('min')
    expect(tfGroup('4h')).toBe('hour')
    expect(tfGroup('1d')).toBe('day')
    expect(tfGroup('1w')).toBe('day')
    expect(tfGroup('1M')).toBe('day')
    expect(tfGroup(undefined)).toBe('day')
    expect(tfGroup('range')).toBe('day')
  })
})

describe('visibleOnTf', () => {
  it('a drawing with no setting shows everywhere', () => {
    expect(visibleOnTf({}, '15m')).toBe(true)
    expect(visibleOnTf({ hideOn: undefined }, '1d')).toBe(true)
    expect(visibleOnTf({ hideOn: 'junk' }, '1h')).toBe(true)
  })

  it('hidden on a group hides every timeframe of that group only', () => {
    const d = { hideOn: ['min'] }
    expect(visibleOnTf(d, '1m')).toBe(false)
    expect(visibleOnTf(d, '15m')).toBe(false)
    expect(visibleOnTf(d, '1h')).toBe(true)
    expect(visibleOnTf(d, '1d')).toBe(true)
  })

  it('unknown group ids are ignored', () => {
    expect(hiddenGroups({ hideOn: ['weeks', 'hour', 5 as never] })).toEqual(['hour'])
  })

  it('a list filtered per chart: the same drawing on a 15m and a 1h cell', () => {
    const list = [
      { type: 'trend', hideOn: ['min'] },
      { type: 'hline' },
      { type: 'ray', hideOn: ['hour', 'day'] },
    ]
    const on = (tf: string) => list.filter((d) => visibleOnTf(d, tf)).map((d) => d.type)
    expect(on('15m')).toEqual(['hline', 'ray'])
    expect(on('1h')).toEqual(['trend', 'hline'])
  })
})

describe('shortcuts', () => {
  it('toggleHidden flips one group and returns undefined when nothing is hidden', () => {
    expect(toggleHidden({}, 'min')).toEqual(['min'])
    expect(toggleHidden({ hideOn: ['min'] }, 'min')).toBeUndefined()
    expect(toggleHidden({ hideOn: ['min'] }, 'day')).toEqual(['min', 'day'])
  })

  it('onlyGroup hides every group but the one the chart is on', () => {
    expect(onlyGroup('15m')).toEqual(['sec', 'hour', 'day'])
    expect(onlyGroup('4h')).toEqual(['sec', 'min', 'day'])
    const d = { hideOn: onlyGroup('15m') }
    expect(visibleOnTf(d, '5m')).toBe(true)
    expect(visibleOnTf(d, '1h')).toBe(false)
    expect(visibleOnTf(d, '1d')).toBe(false)
  })
})
