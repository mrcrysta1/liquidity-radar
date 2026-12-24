// Pine Screener logic on synthetic runs: condition evaluation, the universe,
// sorting, CSV and saved configs. No script runs here (see test-engines.mjs
// for the real engine through screenSymbol).
import { describe, expect, it } from 'vitest'
import type { PineResult } from '../charts/pine/runtime'
import {
  MAX_SAVED_CONFIGS,
  MAX_UNIVERSE,
  buildUniverse,
  defaultConfig,
  evalBar,
  evaluateResult,
  nextSort,
  pairOf,
  parseSymbolList,
  pctFromCandles,
  pinePeriod,
  sanitizeConfig,
  sanitizeConfigs,
  sortRows,
  toCsv,
  truthAt,
  upsertConfig,
  type PsRow,
} from './pineScreen'

const run = (plots: Record<string, Array<number | null>>, extra: Partial<PineResult> = {}): PineResult => ({
  title: 't',
  shortTitle: 't',
  overlay: false,
  plots: Object.entries(plots).map(([key, values]) => ({ key, title: key.toUpperCase(), style: 'line', color: '#fff', linewidth: 1, display: 'all', values })),
  hlines: [],
  shapes: [],
  inputs: [],
  warnings: [],
  ...extra,
})

describe('evaluateResult', () => {
  const r = run({ a: [1, 2, 3, 4, 5, 6], b: [3, 3, 3, 3, 3, 3], flag: [0, 0, 1, 0, 0, 0] })

  it('judges the last closed bar by default, the forming one on request', () => {
    expect(evalBar(6, true)).toBe(4)
    expect(evalBar(6, false)).toBe(5)
  })

  it('plot above / below a number', () => {
    expect(evaluateResult(r, 6, { kind: 'plot', plot: 'a', op: 'gt', rhs: { kind: 'value', value: 4.5 } }, [], true).match).toBe(true)
    expect(evaluateResult(r, 6, { kind: 'plot', plot: 'a', op: 'lt', rhs: { kind: 'value', value: 4.5 } }, [], true).match).toBe(false)
  })

  it('plot crosses another plot: only on the crossing bar, with bars since', () => {
    const cross = { kind: 'plot', plot: 'a', op: 'crossAbove', rhs: { kind: 'plot', plot: 'b' } } as const
    // a crosses above b (3) between bar 2 (3 <= 3) and bar 3 (4 > 3).
    expect(truthAt(r, cross, 3)).toBe(true)
    expect(truthAt(r, cross, 4)).toBe(false)
    expect(truthAt(r, cross, 0)).toBeNull()
    const e = evaluateResult(r, 6, cross, ['a', 'b'], true)
    expect(e.match).toBe(false)
    expect(e.barsSince).toBe(1)
    expect(e.values).toEqual([5, 3])
    const below = evaluateResult(r, 6, { kind: 'plot', plot: 'a', op: 'crossBelow', rhs: { kind: 'plot', plot: 'b' } }, [], true)
    expect(below.match).toBe(false)
    expect(below.barsSince).toBeNull()
  })

  it('truthy plot and na handling', () => {
    expect(evaluateResult(r, 6, { kind: 'plot', plot: 'flag', op: 'truthy', rhs: { kind: 'value', value: 0 } }, [], true).barsSince).toBe(2)
    const na = run({ a: [null, null, null] })
    const e = evaluateResult(na, 3, { kind: 'plot', plot: 'a', op: 'gt', rhs: { kind: 'value', value: 0 } }, ['a', 'zzz'], false)
    expect(e.match).toBe(false)
    expect(e.barsSince).toBeNull()
    expect(e.values).toEqual([null, null])
    expect(evaluateResult(na, 1, { kind: 'alert', index: 0 }, ['a'], true)).toEqual({ match: false, barsSince: null, values: [null] })
  })

  it('alertcondition by index', () => {
    const a = run({ a: [1, 1, 1, 1] }, { alertconditions: [{ title: 'x', message: '', values: [false, true, null, false] }] })
    expect(evaluateResult(a, 4, { kind: 'alert', index: 0 }, [], true).match).toBe(false)
    expect(evaluateResult(a, 4, { kind: 'alert', index: 0 }, [], true).barsSince).toBe(1)
    expect(evaluateResult(a, 3, { kind: 'alert', index: 0 }, [], false).match).toBe(false)
    expect(evaluateResult(a, 2, { kind: 'alert', index: 0 }, [], false).match).toBe(true)
    expect(evaluateResult(a, 4, { kind: 'alert', index: 7 }, [], true).match).toBe(false)
  })

  it('strategy: last entry in a direction within K bars', () => {
    const s = run(
      { a: [1, 1, 1, 1, 1, 1, 1, 1] },
      {
        strategy: {
          trades: [
            { entryId: 'L', dir: 'long', qty: 1, entryBar: 1, entryTime: 0, entryPrice: 1, profit: 0, profitPct: 0, commission: 0, runup: 0, runupPct: 0, drawdown: 0, drawdownPct: 0 },
            { entryId: 'S', dir: 'short', qty: 1, entryBar: 4, entryTime: 0, entryPrice: 1, profit: 0, profitPct: 0, commission: 0, runup: 0, runupPct: 0, drawdown: 0, drawdownPct: 0 },
            { entryId: 'L2', dir: 'long', qty: 1, entryBar: 7, entryTime: 0, entryPrice: 1, profit: 0, profitPct: 0, commission: 0, runup: 0, runupPct: 0, drawdown: 0, drawdownPct: 0, open: true },
          ],
          equity: [],
          summary: {} as never,
          cfg: {} as never,
          barMs: 60000,
          range: [0, 0],
          bars: 8,
        },
      },
    )
    // closed bar = 6: last entry at bar 4 (short), 2 bars ago
    const any = evaluateResult(s, 8, { kind: 'strategy', dir: 'any', within: 3 }, [], true)
    expect(any).toMatchObject({ match: true, signal: 'short', barsSince: 2 })
    expect(evaluateResult(s, 8, { kind: 'strategy', dir: 'any', within: 2 }, [], true).match).toBe(false)
    expect(evaluateResult(s, 8, { kind: 'strategy', dir: 'long', within: 3 }, [], true)).toMatchObject({ match: false, signal: 'long', barsSince: 5 })
    // forming bar = 7: the open long entered right there
    expect(evaluateResult(s, 8, { kind: 'strategy', dir: 'long', within: 1 }, [], false)).toMatchObject({ match: true, barsSince: 0 })
    expect(evaluateResult(run({ a: [1, 1] }), 2, { kind: 'strategy', dir: 'any', within: 5 }, [], false).barsSince).toBeNull()
  })

  it('24h change from candles and Pine periods', () => {
    const bars = Array.from({ length: 30 }, (_, i) => ({ t: i, o: 1, h: 1, l: 1, c: 100 + i, v: 1 }))
    // closed bar 28 (c=128) vs 24 bars earlier, bar 4 (c=104)
    expect(pctFromCandles(bars, '1h', true)).toBeCloseTo((128 / 104 - 1) * 100, 6)
    expect(pctFromCandles(bars, '1d', true)).toBeCloseTo((128 / 127 - 1) * 100, 6)
    expect(pctFromCandles(bars.slice(0, 10), '1h', false)).toBeNull()
    expect([pinePeriod('1m'), pinePeriod('4h'), pinePeriod('1d'), pinePeriod('3d'), pinePeriod('x')]).toEqual(['1', '240', 'D', '3D', ''])
  })
})

describe('universe', () => {
  const t = (symbol: string, qvol: number) => ({ symbol, last: 1, pct: 0, qvol })
  const src = {
    watchlists: [
      { id: 'fav', symbols: ['BTC', 'eth', 'SOLUSDT', 'BTC'] },
      { id: 'w2', symbols: ['DOGE'] },
    ],
    perps: [t('AUSDT', 5), t('BUSDT', 50), t('CUSDT', 20)],
    spot: [t('XUSDT', 1), t('YUSDT', 9)],
  }
  it('pairs, lists, top N by volume', () => {
    expect(pairOf(' btc ')).toBe('BTCUSDT')
    expect(pairOf('1000PEPEUSDT')).toBe('1000PEPEUSDT')
    expect(pairOf('$$')).toBe('')
    expect(parseSymbolList('btc, eth;sol\nBTC  pepe')).toEqual(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'PEPEUSDT'])
    expect(buildUniverse({ kind: 'watchlist', id: 'fav' }, src)).toEqual(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
    expect(buildUniverse({ kind: 'watchlist', id: 'nope' }, src)).toEqual(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
    expect(buildUniverse({ kind: 'perps', n: 2 }, src)).toEqual(['BUSDT', 'CUSDT'])
    expect(buildUniverse({ kind: 'perps', n: 2 }, { ...src, perps: null })).toEqual([])
    expect(buildUniverse({ kind: 'spot', n: 10 }, src)).toEqual(['YUSDT', 'XUSDT'])
    expect(buildUniverse({ kind: 'custom', symbols: ['AUSDT', 'BUSDT'] }, src)).toEqual(['AUSDT', 'BUSDT'])
  })
  it('caps at MAX_UNIVERSE', () => {
    const many = Array.from({ length: 150 }, (_, i) => 'S' + i).join(' ')
    expect(parseSymbolList(many)).toHaveLength(MAX_UNIVERSE)
    const perps = Array.from({ length: 150 }, (_, i) => t('P' + i + 'USDT', i))
    expect(buildUniverse({ kind: 'perps', n: 500 }, { ...src, perps })).toHaveLength(MAX_UNIVERSE)
  })
})

describe('rows', () => {
  const row = (symbol: string, p: Partial<PsRow>): PsRow => ({ symbol, price: 1, pct: 0, match: false, barsSince: null, values: [], ...p })
  const rows = [
    row('AUSDT', { match: false, barsSince: 3, pct: -2, values: [10] }),
    row('BUSDT', { match: true, barsSince: 0, pct: 5, values: [null] }),
    row('CUSDT', { error: 'boom', pct: null, price: null }),
    row('DUSDT', { match: true, barsSince: 0, signal: 'long', pct: 1, values: [-1] }),
    row('EUSDT', { match: false, barsSince: null, pct: 0, values: [2] }),
  ]
  it('sorts matches first, then recent, errors last; nulls always sink', () => {
    expect(sortRows(rows, { key: 'match', dir: 'desc' }).map((r) => r.symbol)).toEqual(['BUSDT', 'DUSDT', 'AUSDT', 'EUSDT', 'CUSDT'])
    expect(sortRows(rows, { key: 'pct', dir: 'desc' }).map((r) => r.symbol)).toEqual(['BUSDT', 'DUSDT', 'EUSDT', 'AUSDT', 'CUSDT'])
    expect(sortRows(rows, { key: 'pct', dir: 'asc' }).map((r) => r.symbol)).toEqual(['AUSDT', 'EUSDT', 'DUSDT', 'BUSDT', 'CUSDT'])
    expect(sortRows(rows, { key: 'c0', dir: 'desc' }).map((r) => r.symbol)).toEqual(['AUSDT', 'EUSDT', 'DUSDT', 'BUSDT', 'CUSDT'])
    expect(sortRows(rows, { key: 'symbol', dir: 'asc' })[0].symbol).toBe('AUSDT')
    expect(sortRows(rows, { key: 'barsSince', dir: 'asc' }).map((r) => r.symbol)).toEqual(['BUSDT', 'DUSDT', 'AUSDT', 'CUSDT', 'EUSDT'])
  })
  it('nextSort toggles and starts symbol ascending', () => {
    expect(nextSort({ key: 'match', dir: 'desc' }, 'symbol')).toEqual({ key: 'symbol', dir: 'asc' })
    expect(nextSort({ key: 'pct', dir: 'desc' }, 'pct')).toEqual({ key: 'pct', dir: 'asc' })
    expect(nextSort({ key: 'pct', dir: 'desc' }, 'c1')).toEqual({ key: 'c1', dir: 'desc' })
  })
  it('CSV has a header, one line per row, escaped cells', () => {
    const csv = toCsv([rows[1], row('Q"USDT', { error: 'bad, "thing"' })], ['RSI, 14'])
    const lines = csv.trimEnd().split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('symbol,price,change_24h_pct,match,signal,bars_since,"RSI, 14",error')
    expect(lines[1]).toBe('BUSDT,1,5.00,true,,0,,')
    expect(lines[2]).toBe('"Q""USDT",1,0.00,false,,,,"bad, ""thing"""')
  })
})

describe('saved configs', () => {
  it('sanitizes a stored list and drops junk', () => {
    const good = { ...defaultConfig(), id: 'a', script: 'plot(close)', tf: '4h', condition: { kind: 'plot', plot: 'x', op: 'nope', rhs: { kind: 'value', value: '7' } } }
    const list = sanitizeConfigs([good, { id: 'a', script: 'dup' }, { nope: 1 }, 'x', { id: 'b', script: 's', tf: '7h', universe: { kind: 'custom', symbols: ['btc', 3] }, bars: 5, maxMs: 1e9 }])
    expect(list.map((c) => c.id)).toEqual(['a', 'b'])
    expect(list[0].condition).toEqual({ kind: 'plot', plot: 'x', op: 'gt', rhs: { kind: 'value', value: 7 } })
    expect(list[1]).toMatchObject({ tf: '1h', universe: { kind: 'custom', symbols: ['BTCUSDT'] }, bars: 50, maxMs: 20000, market: 'perp' })
    expect(sanitizeConfig(null)).toBeNull()
    expect(sanitizeConfigs(Array.from({ length: 30 }, (_, i) => ({ id: 'c' + i, script: 's' })))).toHaveLength(MAX_SAVED_CONFIGS)
  })
  it('upsert overwrites by id and refuses a 21st', () => {
    const base = defaultConfig()
    const list = Array.from({ length: MAX_SAVED_CONFIGS }, (_, i) => ({ ...base, id: 'c' + i, name: 'n' + i }))
    expect(upsertConfig(list, { ...base, id: 'new' })).toBeNull()
    const up = upsertConfig(list, { ...base, id: 'c3', name: 'changed' })!
    expect(up).toHaveLength(MAX_SAVED_CONFIGS)
    expect(up[3].name).toBe('changed')
    expect(upsertConfig([], { ...base, id: 'x' })).toHaveLength(1)
  })
})
