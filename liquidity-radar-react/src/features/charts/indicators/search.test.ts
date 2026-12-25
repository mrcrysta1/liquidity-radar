// The indicator dialog's search index: ranking tiers, TradingView aliases,
// highlighting, grouping order and the build cost.
import { describe, expect, it } from 'vitest'
import { INDICATORS } from './registry'
import {
  TV_GROUP,
  ALIASES,
  DESCRIPTIONS,
  buildIndex,
  highlight,
  inputsSummary,
  matchText,
  pineDescription,
  pineInputTitles,
  pineIsOverlay,
  search,
} from './search'
import { PINE_EXAMPLES } from '../pine/examples'

const names = (q: string, items = buildIndex({ examples: PINE_EXAMPLES })) =>
  search(items, q).map((h) => h.item.name)

describe('search index', () => {
  it('covers every built-in with a description and only aliases real ids', () => {
    const ids = new Set(INDICATORS.map((d) => d.id))
    for (const d of INDICATORS) expect(DESCRIPTIONS[d.id], d.id + ' has a description').toBeTruthy()
    for (const id of Object.keys(ALIASES)) expect(ids.has(id), 'alias for unknown id ' + id).toBe(true)
  })

  it('builds in well under 5 ms', () => {
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) buildIndex({ examples: PINE_EXAMPLES })
    expect((performance.now() - t0) / 20).toBeLessThan(5)
  })

  it('ranks prefix over word start over substring over subsequence', () => {
    expect(matchText('rsi', 'rsi')?.tier).toBe(0)
    expect(matchText('stoch rsi', 'rsi')?.tier).toBe(1)
    expect(matchText('connors rsi', 'rsi')?.tier).toBe(1)
    expect(matchText('arsine', 'rsi')?.tier).toBe(2)
    // Acronyms land on word starts only: no any-letter subsequences.
    expect(matchText('linear regression channel', 'lrc')?.tier).toBe(3)
    expect(matchText('true strength index', 'tsi')?.ranges).toEqual([[0, 1], [5, 6], [14, 15]])
    expect(matchText('bollinger bandwidth', 'bbw')).toBeNull()
    expect(matchText('price oscillator (ppo)', 'rsi')).toBeNull()
    expect(matchText('volume', 'xyz')).toBeNull()
    // Several words: each must match; the worst one sets the tier.
    expect(matchText('linear regression channel', 'reg chan')?.tier).toBe(1)
    expect(matchText('linear regression channel', 'linear foo')).toBeNull()
  })

  it('puts the exact name first, then names starting a word, then the rest', () => {
    const r = names('rsi')
    // Exact, then the other prefix match (a Pine example), then word starts.
    expect(r[0]).toBe('RSI')
    expect(r[1]).toBe('RSI with overbought / oversold signals')
    // Same tier, same group: by name; built-ins ahead of the examples.
    expect(r.indexOf('Connors RSI')).toBeLessThan(r.indexOf('Stoch RSI'))
    expect(r.indexOf('Stoch RSI')).toBeLessThan(r.indexOf('Stochastic RSI'))
    // Descriptions are not searched: MFI's "volume-weighted RSI" does not pull it in.
    expect(r).not.toContain('Money Flow Index')
  })

  it('finds built-ins by their TradingView names and abbreviations', () => {
    expect(names('bb')[0]).toBe('Bollinger Bands')
    expect(names('dmi')[0]).toBe('ADX / DMI')
    expect(names('smma')[0]).toBe('RMA (SMMA)')
    expect(names('smc')[0]).toBe('Order Blocks + FVG (Smart Money)')
    expect(names('market structure')[0]).toBe('Order Blocks + FVG (Smart Money)')
    expect(names('vwma')[0]).toBe('VWMA')
    expect(names('pivots')).toContain('Pivot Points')
    // "FVG" is in the name itself (highlighted); "CHoCH" only in the aliases.
    expect(search(buildIndex(), 'fvg')[0].ranges).toEqual([[15, 18]])
    const hit = search(buildIndex(), 'choch')[0]
    expect(hit.item.key).toBe('smc')
    expect(hit.via).toBe('CHoCH')
    expect(hit.ranges).toEqual([])
  })

  it('an empty query lists the catalogue in group order, then the Pine examples', () => {
    const items = buildIndex({ examples: PINE_EXAMPLES, mine: [{ id: 'a', name: 'Mine', script: '', updatedAt: 0, fav: false }] })
    const all = search(items, '')
    expect(all.length).toBe(items.length)
    expect(all[0].item.group).toBe('Moving averages')
    const kinds = all.map((h) => h.item.kind)
    expect(kinds.lastIndexOf('builtin')).toBeLessThan(kinds.indexOf('example'))
    expect(kinds.lastIndexOf('example')).toBeLessThan(kinds.indexOf('mine'))
  })

  it('TradingView ports share one Community label, never the example list’s section names', () => {
    const items = buildIndex({
      tv: [
        { id: 't1', name: 'T1', script: '', group: 'TradingView · Favourites' },
        { id: 't2', name: 'T2', script: '', group: 'TradingView · My scripts' },
        { id: 't3', name: 'T3', script: '' },
      ],
    })
    const groups = items.filter((i) => i.kind === 'tv').map((i) => i.group)
    expect(groups).toEqual([TV_GROUP, TV_GROUP, TV_GROUP])
    expect(groups.join(' ')).not.toMatch(/Favourites|My scripts/)
  })

  it('ties keep group order then name', () => {
    const r = search(buildIndex(), 'ma')
    // Both prefix matches on a word start; Moving averages lists before Trend.
    const ribbon = r.findIndex((h) => h.item.key === 'ribbon')
    const mass = r.findIndex((h) => h.item.key === 'massindex')
    expect(ribbon).toBeGreaterThan(-1)
    expect(mass).toBeGreaterThan(-1)
    expect(r[ribbon].score).toBeLessThanOrEqual(r[mass].score)
  })

  it('highlights the matched ranges in the name', () => {
    expect(highlight('Stoch RSI', [[6, 9]])).toEqual([
      { text: 'Stoch ', hit: false },
      { text: 'RSI', hit: true },
    ])
    expect(highlight('ABC', [])).toEqual([{ text: 'ABC', hit: false }])
    expect(highlight('abcd', [[2, 3], [0, 1]])).toEqual([
      { text: 'a', hit: true },
      { text: 'b', hit: false },
      { text: 'c', hit: true },
      { text: 'd', hit: false },
    ])
  })

  it('summarises inputs and reads Pine scripts without running them', () => {
    const bb = INDICATORS.find((d) => d.id === 'bb')!
    expect(inputsSummary(bb)).toMatch(/^Length 20 · /)
    expect(inputsSummary(bb)).toContain('Source')
    const script = `//@version=5
// Two EMAs with crosses.
indicator("X", overlay=true)
a = input.int(9, "Short", minval=1)
b = input.source(close, title="Source")
c = input(true, "Show")`
    expect(pineDescription(script)).toBe('Two EMAs with crosses.')
    expect(pineIsOverlay(script)).toBe(true)
    expect(pineInputTitles(script)).toEqual(['Short', 'Source', 'Show'])
    expect(pineDescription('indicator("Y")')).toMatch(/own pane/)
  })
})
