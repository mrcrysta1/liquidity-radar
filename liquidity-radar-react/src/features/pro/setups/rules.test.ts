import { describe, expect, it } from 'vitest'
import {
  RULES,
  SCANS,
  SCAN_IDS,
  avgDailyQuoteVolume,
  emptyStats,
  excess,
  fmtFact,
  interest,
  oiHistChange,
  pickCandidates,
  runScans,
  scanFlush,
  scanFundingFlip,
  scanOiDivergence,
  scanRsiConfluence,
  scanSqueeze,
  scanVolumeBreakout,
  strengthOf,
} from './rules'
import type { CoinStats } from './rules'

const coin = (over: Partial<CoinStats> = {}): CoinStats => ({
  ...emptyStats(over.symbol ?? 'BTCUSDT', 95_000, 0, 1e9, 0),
  ...over,
})

describe('excess / strengthOf', () => {
  it('is 0 at the threshold, 1 at full, clamped and direction-agnostic', () => {
    expect(excess(-10, -10, -60)).toBe(0)
    expect(excess(-60, -10, -60)).toBe(1)
    expect(excess(-35, -10, -60)).toBeCloseTo(0.5)
    expect(excess(-200, -10, -60)).toBe(1)
    expect(excess(5, 5, 25)).toBe(0)
    expect(excess(15, 5, 25)).toBeCloseTo(0.5)
    expect(excess(0, 5, 25)).toBe(0)
  })
  it('is 0 for NaN or a degenerate scale', () => {
    expect(excess(Number.NaN, 1, 2)).toBe(0)
    expect(excess(5, 3, 3)).toBe(0)
  })
  it('averages into a whole 0-100', () => {
    expect(strengthOf([])).toBe(0)
    expect(strengthOf([0, 1])).toBe(50)
    expect(strengthOf([1, 1, 1])).toBe(100)
    expect(strengthOf([0.333, 0.333, 0.333])).toBe(33)
  })
})

describe('scanSqueeze', () => {
  const ok = coin({ apr: -20, oiChg24: 10, chg24: 1, rsi1h: 42, rsi1hPrev: 38 })
  it('matches when every rule holds and reports the numbers', () => {
    const m = scanSqueeze(ok)
    expect(m).not.toBeNull()
    expect(m!.scan).toBe('squeeze')
    expect(m!.direction).toBe('up')
    expect(m!.facts.map((f) => f.label)).toEqual(['Funding APR', 'OI 24h', 'Price 24h', 'RSI 1h'])
    expect(m!.facts[0].value).toBe(-20)
    expect(m!.why).toContain('-20.0% APR')
    expect(m!.why).toContain('RSI 1h 42 turning up from 38')
  })
  it('scores strength from the distance past each threshold', () => {
    // apr -20: 10/50 = .2 ; oi 10: 5/20 = .25 ; chg 1: 3/7 ≈ .43 ; rsi 42: 8/20 = .4 → mean .32
    expect(scanSqueeze(ok)!.strength).toBe(32)
    const max = coin({ apr: -80, oiChg24: 40, chg24: 9, rsi1h: 20, rsi1hPrev: 10 })
    expect(scanSqueeze(max)!.strength).toBe(100)
    const edge = coin({ apr: -10.01, oiChg24: 5.01, chg24: -1.99, rsi1h: 49.9, rsi1hPrev: 49 })
    expect(scanSqueeze(edge)!.strength).toBe(0)
  })
  it('rejects each rule failing on its own', () => {
    expect(scanSqueeze(coin({ ...ok, apr: RULES.squeeze.aprMax }))).toBeNull()
    expect(scanSqueeze(coin({ ...ok, oiChg24: 4 }))).toBeNull()
    expect(scanSqueeze(coin({ ...ok, chg24: -3 }))).toBeNull()
    expect(scanSqueeze(coin({ ...ok, rsi1h: 55 }))).toBeNull()
    expect(scanSqueeze(coin({ ...ok, rsi1hPrev: 42 }))).toBeNull() // not rising
  })
  it('never matches on unknown inputs', () => {
    expect(scanSqueeze(coin({ ...ok, oiChg24: Number.NaN }))).toBeNull()
    expect(scanSqueeze(coin({ ...ok, rsi1hPrev: Number.NaN }))).toBeNull()
  })
  it('labels the OI number by its source', () => {
    expect(scanSqueeze(coin({ ...ok, oiSource: 'Bybit snapshot' }))!.facts[1].label).toBe('OI Δ (Bybit snapshot)')
  })
})

describe('scanFlush', () => {
  const ok = coin({ apr: 50, oiChg24: 12, chg24: 10, rsi1h: 65, rsi4h: 74 })
  it('matches with RSI over 70 on either timeframe and names it', () => {
    const m = scanFlush(ok)!
    expect(m.direction).toBe('down')
    expect(m.facts[2]).toMatchObject({ label: 'RSI 4h', value: 74 })
    expect(scanFlush(coin({ ...ok, rsi1h: 72, rsi4h: 60 }))!.facts[2].label).toBe('RSI 1h')
  })
  it('rejects each failing rule', () => {
    expect(scanFlush(coin({ ...ok, apr: 30 }))).toBeNull()
    expect(scanFlush(coin({ ...ok, oiChg24: 8 }))).toBeNull()
    expect(scanFlush(coin({ ...ok, rsi1h: 60, rsi4h: 69 }))).toBeNull()
    expect(scanFlush(coin({ ...ok, chg24: 7 }))).toBeNull()
    expect(scanFlush(coin({ ...ok, rsi1h: Number.NaN, rsi4h: Number.NaN }))).toBeNull()
  })
  it('strength', () => {
    // apr 50: 20/70 ≈ .29 ; oi 12: 4/22 ≈ .18 ; rsi 74: 4/15 ≈ .27 ; chg 10: 2/17 ≈ .12 → ≈ .21
    expect(scanFlush(ok)!.strength).toBe(21)
  })
})

describe('scanOiDivergence', () => {
  it('weak rally: price up, OI down', () => {
    const m = scanOiDivergence(coin({ chg24: 6, oiChg24: -4 }))!
    expect(m.why).toMatch(/^Weak rally/)
    expect(m.direction).toBe('down')
    // price 6: 4/8 = .5 ; oi 4: 2/8 = .25 → 38
    expect(m.strength).toBe(38)
  })
  it('shorts building: price down, OI up', () => {
    const m = scanOiDivergence(coin({ chg24: -3, oiChg24: 5 }))!
    expect(m.why).toMatch(/^Shorts building/)
  })
  it('ignores agreement, small moves and unknowns', () => {
    expect(scanOiDivergence(coin({ chg24: 6, oiChg24: 4 }))).toBeNull()
    expect(scanOiDivergence(coin({ chg24: -6, oiChg24: -4 }))).toBeNull()
    expect(scanOiDivergence(coin({ chg24: 1.9, oiChg24: -4 }))).toBeNull()
    expect(scanOiDivergence(coin({ chg24: 6, oiChg24: -1.9 }))).toBeNull()
    expect(scanOiDivergence(coin({ chg24: 6, oiChg24: Number.NaN }))).toBeNull()
  })
})

describe('scanFundingFlip', () => {
  it('sign change between predicted and settled, above the noise floor', () => {
    const m = scanFundingFlip(coin({ apr: -12, settledApr: 8 }))!
    expect(m.direction).toBeNull()
    expect(m.facts.map((f) => f.label)).toEqual(['Predicted APR', 'Last settled APR'])
    expect(m.why).toContain('flipped from +8.0% settled to -12.0% predicted')
    // |12|: 7/25 = .28
    expect(m.strength).toBe(28)
    expect(scanFundingFlip(coin({ apr: -4, settledApr: 8 }))).toBeNull()
    expect(scanFundingFlip(coin({ apr: -12, settledApr: -8 }))).toBeNull()
  })
  it('venue disagreement alone', () => {
    const m = scanFundingFlip(coin({ venueSpreadApr: 40 }))!
    expect(m.facts).toEqual([{ label: 'Venue spread APR', value: 40, unit: '%' }])
    expect(m.strength).toBe(20)
    expect(scanFundingFlip(coin({ venueSpreadApr: 25 }))).toBeNull()
  })
  it('both triggers: strongest wins, both reported', () => {
    const m = scanFundingFlip(coin({ apr: -30, settledApr: 5, venueSpreadApr: 30 }))!
    expect(m.facts).toHaveLength(3)
    expect(m.strength).toBe(100)
    expect(m.why).toContain('; venues disagree by 30.0% APR')
  })
})

describe('scanVolumeBreakout', () => {
  it('matches 3× the 7-day average with a 5%+ move, direction from the move', () => {
    const up = scanVolumeBreakout(coin({ vol24: 4e8, vol7dAvg: 1e8, chg24: 9 }))!
    expect(up.direction).toBe('up')
    expect(up.facts[0]).toMatchObject({ label: 'Vol vs 7d avg', value: 4, unit: '×' })
    // ratio 4: 1/5 = .2 ; chg 9: 4/15 ≈ .27 → 23
    expect(up.strength).toBe(23)
    expect(scanVolumeBreakout(coin({ vol24: 4e8, vol7dAvg: 1e8, chg24: -9 }))!.direction).toBe('down')
  })
  it('rejects a quiet price, a normal volume or no average', () => {
    expect(scanVolumeBreakout(coin({ vol24: 4e8, vol7dAvg: 1e8, chg24: 4 }))).toBeNull()
    expect(scanVolumeBreakout(coin({ vol24: 2.9e8, vol7dAvg: 1e8, chg24: 9 }))).toBeNull()
    expect(scanVolumeBreakout(coin({ vol24: 4e8, vol7dAvg: 0, chg24: 9 }))).toBeNull()
    expect(scanVolumeBreakout(coin({ vol24: 4e8, chg24: 9 }))).toBeNull()
  })
})

describe('scanRsiConfluence', () => {
  it('oversold on both → up; overbought on both → down', () => {
    const os = scanRsiConfluence(coin({ rsi1h: 25, rsi4h: 28 }))!
    expect(os.direction).toBe('up')
    expect(os.why).toMatch(/^Oversold/)
    // 25: 5/15 ≈ .33 ; 28: 2/15 ≈ .13 → 23
    expect(os.strength).toBe(23)
    const ob = scanRsiConfluence(coin({ rsi1h: 80, rsi4h: 85 }))!
    expect(ob.direction).toBe('down')
    expect(ob.strength).toBe(83)
  })
  it('one timeframe alone is not enough', () => {
    expect(scanRsiConfluence(coin({ rsi1h: 25, rsi4h: 45 }))).toBeNull()
    expect(scanRsiConfluence(coin({ rsi1h: 75, rsi4h: 69 }))).toBeNull()
    expect(scanRsiConfluence(coin({ rsi1h: 25, rsi4h: Number.NaN }))).toBeNull()
  })
})

describe('runScans', () => {
  it('groups by scan in SCAN_IDS order, strongest first, then by name', () => {
    const a = coin({ symbol: 'AUSDT', rsi1h: 20, rsi4h: 20 })
    const b = coin({ symbol: 'BUSDT', rsi1h: 28, rsi4h: 28, chg24: 6, oiChg24: -4 })
    const c = coin({ symbol: 'CUSDT', rsi1h: 28, rsi4h: 28 })
    const out = runScans([c, b, a])
    expect(out.map((m) => m.scan + ':' + m.base)).toEqual(['oiDiv:B', 'rsi:A', 'rsi:B', 'rsi:C'])
    expect(out[0].base).toBe('B')
  })
  it('yields nothing for a quiet market', () => {
    expect(runScans([coin(), coin({ symbol: 'ETHUSDT' })])).toEqual([])
  })
})

describe('interest / pickCandidates', () => {
  it('ranks by the most extreme cheap input and keeps order on ties', () => {
    const quiet = coin({ symbol: 'QUSDT' })
    const hotFunding = coin({ symbol: 'FUSDT', apr: 45 }) // 3
    const mover = coin({ symbol: 'MUSDT', chg24: -12 }) // 2.4
    const rsi = coin({ symbol: 'RUSDT', rsi4h: 90 }) // 2
    const spread = coin({ symbol: 'SUSDT', venueSpreadApr: 50 }) // 2
    expect(interest(quiet)).toBe(0)
    expect(interest(hotFunding)).toBe(3)
    expect(pickCandidates([quiet, rsi, spread, mover, hotFunding], 3).map((c) => c.base)).toEqual(['F', 'M', 'R'])
    expect(pickCandidates([quiet], 5)).toHaveLength(1)
  })
})

describe('parsers', () => {
  it('avgDailyQuoteVolume skips the forming day and averages the last 7 complete ones', () => {
    const k = (qv: number) => [0, '1', '1', '1', '1', '1', 0, String(qv)]
    const raw = [k(1), k(2), k(3), k(4), k(5), k(6), k(7), k(8), k(999)]
    expect(avgDailyQuoteVolume(raw)).toBe((2 + 3 + 4 + 5 + 6 + 7 + 8) / 7)
    expect(avgDailyQuoteVolume([k(1), k(2), k(3), k(50)])).toBe(2)
    expect(avgDailyQuoteVolume([k(1), k(50)])).toBeNaN() // fewer than 3 complete days
    expect(avgDailyQuoteVolume(null)).toBeNaN()
  })
  it('oiHistChange reads first → last OI value', () => {
    const raw = [{ sumOpenInterestValue: '100' }, { sumOpenInterestValue: '90' }, { sumOpenInterestValue: '110' }]
    expect(oiHistChange(raw)).toBeCloseTo(10)
    expect(oiHistChange([{ sumOpenInterestValue: '0' }, { sumOpenInterestValue: '5' }])).toBeNaN()
    expect(oiHistChange([{}])).toBeNaN()
    expect(oiHistChange('x')).toBeNaN()
  })
  it('fmtFact', () => {
    expect(fmtFact({ label: '', value: -12.34, unit: '%' })).toBe('-12.3%')
    expect(fmtFact({ label: '', value: 3.456, unit: '×' })).toBe('3.5×')
    expect(fmtFact({ label: '', value: 41.6, unit: 'rsi' })).toBe('42')
    expect(fmtFact({ label: '', value: Number.NaN, unit: '%' })).toBe('—')
  })
})

describe('SCANS metadata', () => {
  it('covers every scan id once and quotes the live thresholds', () => {
    expect(SCANS.map((s) => s.id)).toEqual(SCAN_IDS)
    const squeeze = SCANS.find((s) => s.id === 'squeeze')!
    expect(squeeze.criteria[0]).toContain(`APR < ${RULES.squeeze.aprMax}%`)
    expect(squeeze.criteria[0]).toContain(`${RULES.squeeze.aprFull}%`)
    for (const s of SCANS) expect(s.criteria.length).toBeGreaterThan(0)
  })
})
