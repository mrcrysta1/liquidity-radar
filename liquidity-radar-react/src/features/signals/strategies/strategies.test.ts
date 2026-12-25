// Every signal strategy on synthetic candles with a known shape: the setup it
// is meant to catch fires the right way with a plan whose levels sit on the
// right side of the entry, its mirror fires the other way, and a gentle
// range-bound wave gives nothing. The builders are in testCandles.ts.
import { describe, expect, it } from 'vitest'
import { STRATEGIES, bestHit, runStrategies } from './index.ts'
import type { StratResult, Strategy } from './types.ts'
import { H, bars, chop, path, wave } from './testCandles.ts'

const by = Object.fromEntries(STRATEGIES.map((s) => [s.id, s])) as Record<string, Strategy>
const run = (id: string, candles: ReturnType<typeof bars>, tf = '1h', deriv?: Parameters<Strategy['run']>[0]['deriv']): StratResult =>
  by[id].run({ sym: 'BTCUSDT', tf, candles, deriv })

/** A plan must put the stop on the losing side and the target on the winning side of the entry. */
function expectPlan(r: StratResult, dir: 'long' | 'short') {
  expect(r.dir).toBe(dir)
  expect(r.score).toBeGreaterThanOrEqual(50)
  expect(r.score).toBeLessThanOrEqual(100)
  expect(r.reasons.length).toBeGreaterThan(0)
  expect(r.plan).not.toBeNull()
  const p = r.plan!
  if (dir === 'long') {
    expect(p.stop).toBeLessThan(p.entry)
    expect(p.target).toBeGreaterThan(p.entry)
  } else {
    expect(p.stop).toBeGreaterThan(p.entry)
    expect(p.target).toBeLessThan(p.entry)
  }
  expect(p.rr).toBeGreaterThanOrEqual(1)
}
const expectNone = (r: StratResult) => {
  expect(r.dir).toBeNull()
  expect(r.score).toBe(0)
  expect(r.plan).toBeNull()
}

const quiet = bars(wave(120))

describe('strategy registry', () => {
  it('lists the twelve strategies with unique ids and at least one timeframe each', () => {
    expect(STRATEGIES).toHaveLength(12)
    expect(new Set(STRATEGIES.map((s) => s.id)).size).toBe(12)
    for (const s of STRATEGIES) {
      expect(s.tfs.length).toBeGreaterThan(0)
      expect(s.needs).toContain('klines')
    }
  })
  it('says nothing on too few bars instead of throwing', () => {
    for (const s of STRATEGIES) expectNone(s.run({ sym: 'X', tf: '1h', candles: bars([100, 101, 102]) }))
  })
})

describe('1 EMA ribbon + RSI pullback', () => {
  it('buys the pullback in a stacked uptrend', () => {
    const r = run('ema_ribbon', bars(path(100, [60, 0.4], [8, -0.6], [1, 0.6])))
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/stacked bullish/)
  })
  it('sells the bounce in a stacked downtrend', () => expectPlan(run('ema_ribbon', bars(path(100, [60, -0.4], [8, 0.6], [1, -0.6]))), 'short'))
  it('needs the pullback: a straight trend is not an entry', () => expectNone(run('ema_ribbon', bars(path(100, [70, 0.4])))))
  it('is quiet in a range', () => expectNone(run('ema_ribbon', quiet)))
})

describe('2 Donchian breakout', () => {
  it('buys a close above the 20-bar high, louder with volume', () => {
    const c = bars([...chop(60, 0.5), 104, 105], { vol: (i) => (i >= 60 ? 250 : 100) })
    const r = run('donchian', c)
    expectPlan(r, 'long')
    expect(r.reasons.join(' ')).toMatch(/Volume 2\.\dx/)
  })
  it('sells a close below the 20-bar low', () => expectPlan(run('donchian', bars([...chop(60, 0.5), 96, 95])), 'short'))
  it('does not chase a break that is three bars old', () => expectNone(run('donchian', bars([...chop(60, 0.5), 104, 105, 105.5, 106]))))
  it('is quiet in a range', () => expectNone(run('donchian', quiet)))
})

describe('3 Supertrend + ADX', () => {
  it('buys a fresh flip up in a trending market', () => {
    const r = run('supertrend_adx', bars(path(100, [40, -0.3], [5, 1.0])))
    expectPlan(r, 'long')
    expect(r.reasons[1]).toMatch(/ADX \d+ with \+DI leading/)
  })
  it('sells a fresh flip down', () => expectPlan(run('supertrend_adx', bars(path(100, [40, 0.3], [5, -1.0]))), 'short'))
  it('ignores a flip the DIs do not back', () => expectNone(run('supertrend_adx', bars(path(100, [40, -0.3], [3, 1.0])))))
  it('is quiet in a range', () => expectNone(run('supertrend_adx', quiet)))
})

describe('4 Squeeze breakout', () => {
  const squeezeThen = (tail: number[]) => bars([...wave(30, 2, 10), ...chop(30, 0.05), ...tail], { vol: (i) => (i >= 60 ? 250 : 100) })
  it('buys the release above the upper band', () => {
    const r = run('bb_squeeze', squeezeThen([101, 102.5]))
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/inside the Keltner channel for \d+ bars/)
  })
  it('sells the release below the lower band', () => expectPlan(run('bb_squeeze', squeezeThen([99, 97.5])), 'short'))
  it('waits while the squeeze is still on', () => expectNone(run('bb_squeeze', squeezeThen([]))))
  it('is quiet in a range', () => expectNone(run('bb_squeeze', quiet)))
})

describe('5 VWAP reclaim / reject', () => {
  const below = Array.from({ length: 6 }, (_, i) => 98.5 - i * 0.05)
  const above = Array.from({ length: 6 }, (_, i) => 101.5 + i * 0.05)
  it('buys a reclaim on volume', () => {
    const r = run('vwap', bars([...chop(30, 0.2), ...below, 100.8], { vol: (i) => (i === 36 ? 300 : 100) }))
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/Reclaimed the daily VWAP/)
  })
  it('sells a rejection on volume', () => expectPlan(run('vwap', bars([...chop(30, 0.2), ...above, 99.2], { vol: (i) => (i === 36 ? 300 : 100) })), 'short'))
  it('needs volume behind the cross', () => expectNone(run('vwap', bars([...chop(30, 0.2), ...below, 100.8]))))
  it('is quiet in a range', () => expectNone(run('vwap', quiet)))
})

describe('6 OI + funding', () => {
  const c = bars(path(100, [30, 0], [12, 0.3]))
  const end = c[c.length - 1].t
  const oi = (slope: number) => Array.from({ length: 48 }, (_, i) => ({ t: end - (47 - i) * H, v: 1000 + i * slope }))
  it('reads price up on falling OI as short covering (short)', () => {
    const r = run('oi_funding', c, '1h', { oi: oi(-4), funding: 0.01 })
    expectPlan(r, 'short')
    expect(r.reasons[0]).toMatch(/short covering/)
  })
  it('reads price up on rising OI as new longs (long), and crowded funding takes points off', () => {
    const calm = run('oi_funding', c, '1h', { oi: oi(4), funding: 0 })
    const crowded = run('oi_funding', c, '1h', { oi: oi(4), funding: 0.08 })
    expectPlan(calm, 'long')
    expect(crowded.score).toBeLessThan(calm.score)
    expect(crowded.reasons.join(' ')).toMatch(/crowded/)
  })
  it('says nothing without open interest', () => expectNone(run('oi_funding', c, '1h', {})))
})

describe('7 Liquidation sweep reversal', () => {
  const base = bars(wave(40, 1.5, 20))
  const n = base.length
  const lowPiv = Math.min(...base.slice(10, 35).map((k) => k.l))
  const prev = base[n - 1]
  const sweep = { t: prev.t + H, o: prev.c, h: prev.c * 1.001, l: lowPiv * 0.99, c: lowPiv * 1.004, v: 300 }
  const after = { t: sweep.t + H, o: sweep.c, h: sweep.c * 1.006, l: sweep.c * 0.999, c: sweep.c * 1.005, v: 120 }
  const all = [...base, sweep, after]
  it('buys a wick through the swing low that closed back above it, louder with liquidation prints', () => {
    const liqs = [{ price: lowPiv * 0.995, side: 'long' as const, usd: 2_000_000, t: sweep.t + 60_000 }]
    const withLiqs = run('liq_sweep', all, '1h', { liqs })
    const without = run('liq_sweep', all, '1h', {})
    expectPlan(withLiqs, 'long')
    expectPlan(without, 'long')
    expect(withLiqs.score).toBeGreaterThan(without.score)
    expect(withLiqs.reasons.join(' ')).toMatch(/\$2\.0M of longs liquidated/)
    expect(withLiqs.plan!.stop).toBeLessThan(sweep.l)
  })
  it('is quiet in a range', () => expectNone(run('liq_sweep', quiet)))
})

describe('8 CVD divergence', () => {
  const closes = path(100, [20, 0], [10, -0.5], [8, 0.4], [10, -0.6], [3, 0.5])
  it('buys a lower low in price on a higher low in CVD', () => {
    const r = run('cvd_div', bars(closes, { buyShare: (i) => (i >= 38 ? 0.7 : i >= 20 ? 0.35 : 0.5) }))
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/lower low .* CVD made a higher low/)
  })
  it('says nothing on a feed without taker volume', () => expectNone(run('cvd_div', bars(closes))))
})

describe('9 Ichimoku TK cross', () => {
  it('buys a Tenkan cross above Kijun', () => {
    const r = run('ichimoku', bars([...wave(90, 1.5, 30), ...path(100, [4, 0.6])]))
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/Tenkan crossed above Kijun/)
  })
  // The wave is inverted (negative amplitude) so it ends on a rising-into-falling leg, the mirror of the long case.
  it('sells a Tenkan cross below Kijun', () => expectPlan(run('ichimoku', bars([...wave(90, -1.5, 30), ...path(100, [4, -0.6])])), 'short'))
  it('needs 80 bars', () => expectNone(run('ichimoku', bars(path(100, [60, -0.2], [10, 0.8])))))
  it('is quiet in a range', () => expectNone(run('ichimoku', quiet)))
})

describe('10 MACD histogram turn', () => {
  it('buys a histogram turning up under a MACD line above zero', () => {
    const r = run('macd_hist', bars(path(100, [40, 0.3], [10, -0.3], [1, 0.5])))
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/above zero/)
  })
  it('sells the mirror', () => expectPlan(run('macd_hist', bars(path(100, [40, -0.3], [10, 0.3], [1, -0.5]))), 'short'))
  it('does not buy a dip that is still deepening', () => expectNone(run('macd_hist', bars(path(100, [40, 0.3], [10, -0.3])))))
  it('is quiet in a range', () => expectNone(run('macd_hist', quiet)))
})

describe('11 RSI divergence on pivots', () => {
  it('buys a lower low with a higher RSI', () => {
    const r = run('rsi_div', bars(path(100, [20, 0.1], [10, -0.8], [8, 0.5], [10, -0.45], [3, 0.5])))
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/Lower low .* with RSI \d+ above \d+/)
  })
  it('sells a higher high with a lower RSI', () => expectPlan(run('rsi_div', bars(path(100, [20, -0.1], [10, 0.8], [8, -0.5], [10, 0.45], [3, -0.5]))), 'short'))
  it('is quiet in a range', () => expectNone(run('rsi_div', quiet)))
})

describe('12 Order block retest + FVG', () => {
  /** Range, a dip, a leg up through the range high, then a pullback into the leg's order block and a bounce. */
  function obLong(): ReturnType<typeof bars> {
    const lead = [...wave(40, 1, 15, 100), ...path(100, [3, -0.6], [8, 1.2])]
    const top = lead[lead.length - 1]
    const target = 99.0
    const back = Array.from({ length: 8 }, (_, i) => top + ((target - top) * (i + 1)) / 8)
    return bars([...lead, ...back, 100.2])
  }
  it('buys the retest of the bullish order block after a break of structure', () => {
    const r = run('smc_ob', obLong())
    expectPlan(r, 'long')
    expect(r.reasons[0]).toMatch(/(Break of structure|Change of character) up/)
    expect(r.reasons[1]).toMatch(/Retest of the bullish order block/)
  })
  it('sells the mirror', () => {
    const lead = [...wave(40, 1, 15, 100), ...path(100, [3, 0.6], [8, -1.2])]
    const bot = lead[lead.length - 1]
    const back = Array.from({ length: 8 }, (_, i) => bot + ((101.0 - bot) * (i + 1)) / 8)
    expectPlan(run('smc_ob', bars([...lead, ...back, 99.8])), 'short')
  })
  it('is quiet in a range', () => expectNone(run('smc_ob', quiet)))
})

describe('runStrategies / bestHit', () => {
  it('reports each strategy once, on its loudest timeframe, loudest first, and skips disabled ones', () => {
    const breakout = bars([...chop(60, 0.5), 104, 105], { vol: (i) => (i >= 60 ? 250 : 100) })
    const hits = runStrategies('BTCUSDT', { '1h': breakout, '4h': bars([...chop(60, 0.5), 104, 105]), '1d': quiet }, undefined, (id) => id !== 'bb_squeeze')
    expect(hits.length).toBeGreaterThan(0)
    expect(new Set(hits.map((h) => h.id)).size).toBe(hits.length)
    expect(hits.map((h) => h.id)).not.toContain('bb_squeeze')
    for (let i = 1; i < hits.length; i++) expect(hits[i - 1].score).toBeGreaterThanOrEqual(hits[i].score)
    const d = hits.find((h) => h.id === 'donchian')!
    expect(d.tf).toBe('1h') // the volume-backed one scores higher
    expect(bestHit(hits)).toBe(hits[0])
  })
  it('a strategy that throws is skipped and reported, not fatal', () => {
    const bad = { ...by.donchian, id: 'boom', run: () => { throw new Error('boom') } }
    STRATEGIES.push(bad)
    const errors: string[] = []
    try {
      const hits = runStrategies('X', { '1h': quiet }, undefined, () => true, (id) => errors.push(id))
      expect(errors).toEqual(['boom'])
      expect(hits.find((h) => h.id === 'boom')).toBeUndefined()
    } finally {
      STRATEGIES.pop()
    }
  })
  it('returns nothing without candles', () => {
    expect(runStrategies('X', {}, undefined, () => true)).toEqual([])
    expect(bestHit([])).toBeNull()
  })
})
