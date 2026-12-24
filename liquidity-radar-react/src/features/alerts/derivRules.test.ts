// features/alerts/derivRules: the Derivatives alert kind — ring buffer change %,
// funding normalisation, liquidation windows, rule evaluation and validation —
// plus how the shared rules engine stores, migrates and cools these rules down.
import { describe, expect, it } from 'vitest'
import {
  DERIV_STALE_MS,
  changePct,
  derivNeeds,
  derivText,
  evalDeriv,
  fundingPer8hPct,
  liqTotal,
  pushSample,
  validateDeriv,
} from './derivRules'
import type { LiqPrint, Sample } from './derivRules'
import { cooldownOf, normalizeRules, ruleName, stepRule } from './rules'
import type { AlertRule } from './rules'

const MIN = 60_000
const NOW = 1_800_000_000_000

/** Samples one per minute ending at NOW, values from `vals` (oldest first). */
const series = (vals: number[]): Sample[] => vals.map((v, i) => ({ t: NOW - (vals.length - 1 - i) * MIN, v }))

describe('pushSample', () => {
  it('appends in order and ignores repeats of the same snapshot', () => {
    const b: Sample[] = []
    pushSample(b, { t: 1, v: 10 })
    pushSample(b, { t: 1, v: 11 })
    pushSample(b, { t: 0, v: 12 })
    pushSample(b, { t: 2, v: 13 })
    expect(b).toEqual([{ t: 1, v: 10 }, { t: 2, v: 13 }])
  })
  it('drops samples older than keepMs and beyond max', () => {
    const b: Sample[] = []
    for (let i = 0; i < 10; i++) pushSample(b, { t: i * MIN, v: i }, 3 * MIN, 100)
    expect(b.map((s) => s.v)).toEqual([6, 7, 8, 9])
    const c: Sample[] = []
    for (let i = 0; i < 10; i++) pushSample(c, { t: i, v: i }, 1e9, 3)
    expect(c.map((s) => s.v)).toEqual([7, 8, 9])
  })
  it('skips non-finite values', () => {
    const b: Sample[] = []
    pushSample(b, { t: 1, v: Number.NaN })
    expect(b).toEqual([])
  })
})

describe('changePct', () => {
  it('compares the newest sample with the one window minutes earlier', () => {
    const b = series([100, 101, 102, 103, 104, 110])
    expect(changePct(b, 5 * MIN)).toBeCloseTo(10)
    expect(changePct(b, 1 * MIN)).toBeCloseTo(((110 - 104) / 104) * 100)
  })
  it('is null while the buffer does not reach back far enough', () => {
    expect(changePct(series([100, 101, 102]), 5 * MIN)).toBeNull()
    expect(changePct(series([100]), MIN)).toBeNull()
  })
  it('tolerates a poll that lands a little late', () => {
    // 5 m window, but the base sample is only 4 m 40 s before the newest.
    const b = [{ t: NOW - 280_000, v: 200 }, { t: NOW, v: 190 }]
    expect(changePct(b, 5 * MIN)).toBeCloseTo(-5)
    expect(changePct([{ t: NOW - 250_000, v: 200 }, { t: NOW, v: 190 }], 5 * MIN)).toBeNull()
  })
})

describe('fundingPer8hPct', () => {
  it('turns a fraction per interval into % per 8h', () => {
    expect(fundingPer8hPct(0.0001)).toBeCloseTo(0.01)
    // A 4 h perp settles twice per 8 h.
    expect(fundingPer8hPct(0.0001, 4)).toBeCloseTo(0.02)
    expect(fundingPer8hPct(-0.0005, 1)).toBeCloseTo(-0.4)
    expect(fundingPer8hPct(0.0001, 0)).toBeCloseTo(0.01)
  })
})

describe('liqTotal', () => {
  const p: LiqPrint[] = [
    { sym: 'BTCUSDT', side: 'long', usd: 1_000_000, t: NOW - 20 * MIN },
    { sym: 'BTCUSDT', side: 'long', usd: 500_000, t: NOW - 4 * MIN },
    { sym: 'BTCUSDT', side: 'short', usd: 200_000, t: NOW - 2 * MIN },
    { sym: 'ETHUSDT', side: 'long', usd: 300_000, t: NOW - MIN },
  ]
  it('sums one symbol inside the window', () => {
    expect(liqTotal(p, 'BTCUSDT', 'any', 5 * MIN, NOW)).toBe(700_000)
    expect(liqTotal(p, 'BTCUSDT', 'any', 60 * MIN, NOW)).toBe(1_700_000)
  })
  it('filters by liquidated side', () => {
    expect(liqTotal(p, 'BTCUSDT', 'long', 5 * MIN, NOW)).toBe(500_000)
    expect(liqTotal(p, 'BTCUSDT', 'short', 5 * MIN, NOW)).toBe(200_000)
  })
  it('ALL counts every symbol', () => {
    expect(liqTotal(p, 'ALL', 'long', 5 * MIN, NOW)).toBe(800_000)
  })
})

describe('evalDeriv', () => {
  it('funding above / below, on fresh data only', () => {
    const d = { funding: { pct: 0.06, t: NOW - MIN } }
    expect(evalDeriv({ sym: 'BTCUSDT', condition: 'funding_above', value: 0.05 }, d, NOW)?.hit).toBe(true)
    expect(evalDeriv({ sym: 'BTCUSDT', condition: 'funding_below', value: 0.05 }, d, NOW)?.hit).toBe(false)
    expect(evalDeriv({ sym: 'BTCUSDT', condition: 'funding_below', value: -0.01 }, { funding: { pct: -0.02, t: NOW } }, NOW)?.hit).toBe(true)
    expect(evalDeriv({ sym: 'BTCUSDT', condition: 'funding_above', value: 0.05 }, { funding: { pct: 0.06, t: NOW - DERIV_STALE_MS - 1 } }, NOW)).toBeNull()
    expect(evalDeriv({ sym: 'BTCUSDT', condition: 'funding_above', value: 0.05 }, {}, NOW)).toBeNull()
  })
  it('OI rise / drop over the window, null while warming up', () => {
    const up = { oi: series([100, 100, 100, 100, 100, 104]) }
    expect(evalDeriv({ sym: 'X', condition: 'oi_rise', value: 3, value2: 5 }, up, NOW)).toMatchObject({ hit: true, value: 4 })
    expect(evalDeriv({ sym: 'X', condition: 'oi_drop', value: 3, value2: 5 }, up, NOW)?.hit).toBe(false)
    const down = { oi: series([100, 100, 100, 100, 100, 96]) }
    expect(evalDeriv({ sym: 'X', condition: 'oi_drop', value: 3, value2: 5 }, down, NOW)?.hit).toBe(true)
    expect(evalDeriv({ sym: 'X', condition: 'oi_rise', value: 3, value2: 15 }, up, NOW)).toBeNull()
  })
  it('liquidations need the live stream', () => {
    const liqs: LiqPrint[] = [{ sym: 'BTCUSDT', side: 'long', usd: 2e6, t: NOW - MIN }]
    const r = { sym: 'BTCUSDT', condition: 'liq_total', value: 1e6, value2: 5, liqSide: 'long' as const }
    expect(evalDeriv(r, { liqs, liqLive: true }, NOW)?.hit).toBe(true)
    expect(evalDeriv({ ...r, liqSide: 'short' }, { liqs, liqLive: true }, NOW)?.hit).toBe(false)
    expect(evalDeriv(r, { liqs, liqLive: false }, NOW)).toBeNull()
  })
  it('long/short ratio above / below', () => {
    const d = { ls: { v: 2.32, t: NOW } }
    expect(evalDeriv({ sym: 'BTCUSDT', condition: 'ls_above', value: 2 }, d, NOW)?.hit).toBe(true)
    expect(evalDeriv({ sym: 'BTCUSDT', condition: 'ls_below', value: 2 }, d, NOW)?.hit).toBe(false)
  })
})

describe('validateDeriv', () => {
  it('accepts complete rules', () => {
    expect(validateDeriv({ sym: 'BTCUSDT', condition: 'funding_below', value: -0.01 })).toBeNull()
    expect(validateDeriv({ sym: 'ALL', condition: 'liq_total', value: 5e6, value2: 15 })).toBeNull()
    expect(validateDeriv({ sym: 'ETHUSDT', condition: 'oi_rise', value: 3, value2: 60 })).toBeNull()
  })
  it('rejects bad windows, values and ALL outside liquidations', () => {
    expect(validateDeriv({ sym: 'ALL', condition: 'funding_above', value: 0.1 })).toMatch(/All symbols/)
    expect(validateDeriv({ sym: 'BTCUSDT', condition: 'oi_rise', value: 3, value2: 7 })).toMatch(/window/)
    expect(validateDeriv({ sym: 'BTCUSDT', condition: 'liq_total', value: 0, value2: 5 })).toMatch(/\$/)
    expect(validateDeriv({ sym: 'BTCUSDT', condition: 'ls_above', value: -1 })).toMatch(/ratio/)
    expect(validateDeriv({ sym: 'BTCUSDT', condition: 'nope', value: 1 })).toMatch(/condition/)
  })
})

describe('derivNeeds', () => {
  it('collects symbols per metric from enabled deriv rules only', () => {
    const n = derivNeeds([
      { kind: 'deriv', enabled: true, sym: 'BTCUSDT', condition: 'funding_above', value: 0.05 },
      { kind: 'deriv', enabled: true, sym: 'BTCUSDT', condition: 'oi_rise', value: 3, value2: 5 },
      { kind: 'deriv', enabled: false, sym: 'ETHUSDT', condition: 'ls_above', value: 2 },
      { kind: 'price', enabled: true, sym: 'SOLUSDT', condition: 'above', value: 1 },
    ])
    expect(n).toEqual({ funding: ['BTCUSDT'], oi: ['BTCUSDT'], ls: [], liq: false })
    expect(derivNeeds([{ kind: 'deriv', enabled: true, sym: 'ALL', condition: 'liq_total', value: 1, value2: 5 }]).liq).toBe(true)
    expect(derivNeeds([])).toEqual({ funding: [], oi: [], ls: [], liq: false })
  })
})

describe('deriv rules in the shared engine', () => {
  const base: AlertRule = {
    id: 'd1',
    kind: 'deriv',
    sym: 'BTCUSDT',
    condition: 'funding_above',
    value: 0.05,
    once: false,
    enabled: true,
    created: 1,
    triggerCount: 0,
  }

  it('normalizeRules keeps deriv rules and still reads the older kinds', () => {
    const out = normalizeRules([
      { ...base, condition: 'liq_total', sym: 'ALL', value: 1e6, value2: 15, liqSide: 'short' },
      { ...base, condition: 'liq_total', sym: 'ALL', value: 1e6, value2: 15, liqSide: 'bogus' },
      { ...base, condition: 'crosses_above' }, // a price condition on the deriv kind: dropped
      { id: 'p', kind: 'price', sym: 'BTCUSDT', condition: 'above', value: 70000, once: true, created: 2 },
      { sym: 'ETHUSDT', dir: 'below', price: 2000, created: 3 }, // legacy shape
    ])
    expect(out.map((r) => r.kind)).toEqual(['deriv', 'deriv', 'price', 'price'])
    expect(out[0]).toMatchObject({ sym: 'ALL', value2: 15, liqSide: 'short', tf: undefined })
    expect(out[1].liqSide).toBe('any')
    expect(out[2].liqSide).toBeUndefined()
  })

  it('cooldown defaults to 30 min for deriv rules, 15 for the rest', () => {
    expect(cooldownOf(base)).toBe(30)
    expect(cooldownOf({ ...base, cooldownMin: 5 })).toBe(5)
    expect(cooldownOf({ ...base, kind: 'price' })).toBe(15)
  })

  it('a repeating rule waits out its cooldown, a one-shot switches off', () => {
    let s = stepRule(base, true, NOW)
    expect(s.fire).toBe(true)
    s = stepRule(s.next, false, NOW + MIN)
    // Back above 10 min later: inside the 30 min default cooldown — held.
    let h = stepRule(s.next, true, NOW + 10 * MIN)
    expect(h.fire).toBe(false)
    h = stepRule(h.next, true, NOW + 31 * MIN)
    expect(h.fire).toBe(true)
    const once = stepRule({ ...base, once: true }, true, NOW)
    expect(once.fire).toBe(true)
    expect(once.next.enabled).toBe(false)
  })

  it('names rules in words', () => {
    expect(ruleName(base)).toBe('BTCUSDT funding ≥ 0.05% / 8h')
    expect(derivText({ sym: 'ALL', condition: 'liq_total', value: 5e6, value2: 15, liqSide: 'long' })).toBe(
      'All liquidations (longs) ≥ $5.00M in 15m',
    )
    expect(derivText({ sym: 'ETHUSDT', condition: 'oi_drop', value: 3, value2: 60 })).toBe('ETHUSDT OI −3% in 60m')
  })
})
