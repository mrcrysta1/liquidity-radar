// features/pro/briefing/momentum: RSI multi-timeframe summary and breadth.
import { describe, expect, it } from 'vitest'
import type { Divergence } from '../heatmaps/rsiMath'
import { breadthFrom, breadthText, momentumSummary } from './momentum'

const div = (type: Divergence['type'], strength: Divergence['strength'] = 'strong'): Divergence => ({
  type,
  barsAgo: 1,
  span: 10,
  rsiDelta: 9,
  pricePct: 2,
  rsi: 60,
  strength,
})

describe('momentumSummary', () => {
  it('handles no data', () => {
    const m = momentumSummary([])
    expect(m.label).toBe('No RSI data')
    expect(m.tone).toBe('flat')
  })

  it('reads strong and stretched up', () => {
    expect(momentumSummary([{ tf: '1h', rsi: 62, divs: [] }, { tf: '4h', rsi: 65, divs: [] }, { tf: '1d', rsi: 61, divs: [] }])).toMatchObject({
      label: 'Strong up',
      tone: 'up',
      overbought: [],
    })
    const m = momentumSummary([{ tf: '1h', rsi: 72, divs: [] }, { tf: '4h', rsi: 75, divs: [] }])
    expect(m.label).toBe('Stretched up')
    expect(m.overbought).toEqual(['1h', '4h'])
    expect(m.text).toBe('RSI(14) reads 1h 72 / 4h 75: overbought (≥ 70) on 1h and 4h.')
  })

  it('reads strong and stretched down', () => {
    expect(momentumSummary([{ tf: '1h', rsi: 38, divs: [] }, { tf: '4h', rsi: 35, divs: [] }]).label).toBe('Strong down')
    const m = momentumSummary([{ tf: '1h', rsi: 25, divs: [] }, { tf: '4h', rsi: 28, divs: [] }, { tf: '1d', rsi: 29, divs: [] }])
    expect(m.label).toBe('Stretched down')
    expect(m.oversold).toEqual(['1h', '4h', '1d'])
    expect(m.text).toContain('oversold (≤ 30) on 1h and 4h and 1d')
  })

  it('leans by the mean when timeframes disagree, and says so', () => {
    const up = momentumSummary([{ tf: '1h', rsi: 45, divs: [] }, { tf: '4h', rsi: 66, divs: [] }])
    expect(up).toMatchObject({ label: 'Leaning up', tone: 'up' })
    expect(up.text).toBe('RSI(14) reads 1h 45 / 4h 66: timeframes disagree.')
    expect(momentumSummary([{ tf: '1h', rsi: 55, divs: [] }, { tf: '4h', rsi: 35, divs: [] }]).label).toBe('Leaning down')
    expect(momentumSummary([{ tf: '1h', rsi: 55, divs: [] }, { tf: '4h', rsi: 45, divs: [] }]).label).toBe('Mixed')
  })

  it('an overbought timeframe is named even when the others are mid', () => {
    const m = momentumSummary([{ tf: '1h', rsi: 50, divs: [] }, { tf: '4h', rsi: 71, divs: [] }])
    expect(m.text).toContain('overbought (≥ 70) on 4h')
  })

  it('mentions regular divergences and skips hidden ones', () => {
    const m = momentumSummary([
      { tf: '1h', rsi: 50, divs: [div('hbull')] },
      { tf: '4h', rsi: 68, divs: [div('bear', 'moderate')] },
    ])
    expect(m.text).toContain('Scanner notes a bearish RSI divergence on 4h (moderate).')
    expect(m.text).not.toContain('hidden')
  })

  it('skips non-finite readings', () => {
    const m = momentumSummary([{ tf: '1h', rsi: Number.NaN, divs: [] }, { tf: '4h', rsi: 65, divs: [] }])
    expect(m.text).toBe('RSI(14) reads 4h 65: every timeframe is above 60.')
  })
})

describe('breadth', () => {
  it('needs at least `min` readings per timeframe', () => {
    const b = breadthFrom({ '1h': [75, 20, 50, null, 71], '4h': Array.from({ length: 20 }, (_, i) => (i < 5 ? 75 : i < 7 ? 25 : 50)) })
    expect(b).toEqual([{ tf: '4h', obPct: 25, osPct: 10, total: 20 }])
  })

  it('prefers the 4h in text, falls back to whatever exists, and is silent with none', () => {
    expect(breadthText([])).toBe('')
    expect(breadthText([{ tf: '1h', obPct: 12.4, osPct: 3, total: 40 }])).toBe('Across 40 large perps, 12% are overbought and 3% oversold on the 1h.')
    expect(
      breadthText([
        { tf: '1h', obPct: 1, osPct: 1, total: 40 },
        { tf: '4h', obPct: 30, osPct: 0, total: 38 },
      ]),
    ).toContain('on the 4h')
  })
})
