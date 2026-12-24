// features/pro/options/optionsMath: parsing, max pain, ratios, IV
// interpolation, approximate skew and Black-Scholes gamma exposure.
import { describe, expect, it } from 'vitest'
import {
  YEAR_MS,
  atmIv,
  bsGamma,
  forwardOf,
  gexByStrike,
  gexFlip,
  holderPayout,
  isMonthlyExpiry,
  interp,
  listExpiries,
  maxPain,
  oiByStrike,
  parseBookSummary,
  parseInstrument,
  parseSeries,
  putCallRatios,
  skew25,
  type OptionRow,
} from './optionsMath'

const EXP = Date.UTC(2026, 11, 27, 8)
const row = (strike: number, type: 'C' | 'P', oi: number, iv: number | null = 50, volume = 0): OptionRow => ({
  currency: 'BTC',
  expiryCode: '27DEC26',
  expiryMs: EXP,
  strike,
  type,
  oi,
  volume,
  markIv: iv,
  underlying: 100,
})

describe('parseInstrument', () => {
  it('reads Deribit names with an 08:00 UTC expiry', () => {
    expect(parseInstrument('BTC-27DEC26-100000-C')).toEqual({
      currency: 'BTC',
      expiryCode: '27DEC26',
      expiryMs: EXP,
      strike: 100000,
      type: 'C',
    })
    const p = parseInstrument('ETH-3JAN27-3500-P')
    expect(p?.expiryMs).toBe(Date.UTC(2027, 0, 3, 8))
    expect(p?.type).toBe('P')
  })
  it('accepts d-decimal strikes and rejects junk', () => {
    expect(parseInstrument('XRP_USDC-27DEC26-0d625-C')?.strike).toBe(0.625)
    expect(parseInstrument('BTC-PERPETUAL')).toBeNull()
    expect(parseInstrument('BTC-27XYZ26-100-C')).toBeNull()
    expect(parseInstrument('BTC-27DEC26-100-X')).toBeNull()
  })
})

describe('parseBookSummary', () => {
  it('keeps valid rows, zero IV becomes null', () => {
    const rows = parseBookSummary([
      { instrument_name: 'BTC-27DEC26-90000-P', open_interest: 12.5, volume: 3, mark_iv: 61.2, underlying_price: 95000 },
      { instrument_name: 'BTC-27DEC26-90000-C', open_interest: 1, mark_iv: 0 },
      { instrument_name: 'nope' },
      null,
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ strike: 90000, type: 'P', oi: 12.5, volume: 3, markIv: 61.2, underlying: 95000 })
    expect(rows[1].markIv).toBeNull()
    expect(rows[1].volume).toBe(0)
    expect(parseBookSummary({})).toEqual([])
  })
})

describe('expiries and strikes', () => {
  it('lists future expiries nearest first', () => {
    const a = { ...row(1, 'C', 1), expiryCode: 'B', expiryMs: 300 }
    const b = { ...row(1, 'C', 1), expiryCode: 'A', expiryMs: 200 }
    const old = { ...row(1, 'C', 1), expiryCode: 'OLD', expiryMs: 50 }
    expect(listExpiries([a, b, old, a], 100).map((e) => e.code)).toEqual(['A', 'B'])
  })
  it('groups OI by strike', () => {
    expect(oiByStrike([row(110, 'C', 2), row(90, 'P', 3), row(110, 'P', 1), row(110, 'C', 1)])).toEqual([
      { strike: 90, callOi: 0, putOi: 3 },
      { strike: 110, callOi: 3, putOi: 1 },
    ])
  })
})

describe('max pain', () => {
  const strikes = oiByStrike([row(90, 'P', 10), row(100, 'C', 5), row(100, 'P', 5), row(110, 'C', 10)])
  it('computes holder payout at a settlement price', () => {
    // At 110: calls@100 pay 5*10 = 50; puts nothing.
    expect(holderPayout(strikes, 110)).toBe(50)
    // At 90: puts@100 pay 5*10 = 50.
    expect(holderPayout(strikes, 90)).toBe(50)
    expect(holderPayout(strikes, 100)).toBe(0)
  })
  it('picks the strike with the smallest payout', () => {
    expect(maxPain(strikes)).toEqual({ strike: 100, payout: 0 })
    // Heavy call OI low down drags max pain lower.
    const s2 = oiByStrike([row(80, 'C', 100), row(100, 'P', 1), row(120, 'P', 1)])
    expect(maxPain(s2)?.strike).toBe(80)
    expect(maxPain([])).toBeNull()
  })
})

describe('putCallRatios', () => {
  it('divides puts by calls for OI and volume', () => {
    const r = putCallRatios([row(100, 'C', 4, 50, 2), row(100, 'P', 6, 50, 1)])
    expect(r.oiRatio).toBeCloseTo(1.5)
    expect(r.volRatio).toBeCloseTo(0.5)
  })
  it('is null with no calls', () => {
    const r = putCallRatios([row(100, 'P', 6)])
    expect(r.oiRatio).toBeNull()
    expect(r.volRatio).toBeNull()
  })
})

describe('IV helpers', () => {
  it('interpolates inside the range only', () => {
    const pts = [
      { x: 1, y: 10 },
      { x: 3, y: 30 },
    ]
    expect(interp(pts, 2)).toBe(20)
    expect(interp(pts, 3)).toBe(30)
    expect(interp(pts, 0)).toBeNull()
    expect(interp([], 1)).toBeNull()
  })
  it('ATM IV averages call and put smiles at the forward', () => {
    const rows = [row(90, 'C', 1, 60), row(110, 'C', 1, 40), row(90, 'P', 1, 70), row(110, 'P', 1, 50)]
    expect(atmIv(rows, 100)).toBeCloseTo(55)
    expect(forwardOf(rows)).toBe(100)
  })
  it('25-delta-ish skew is put IV minus call IV at symmetric-ish strikes', () => {
    const rows: OptionRow[] = []
    for (let k = 50; k <= 150; k += 10) {
      rows.push(row(k, 'C', 1, 50))
      // Puts get richer the lower the strike.
      rows.push(row(k, 'P', 1, 50 + (100 - k) * 0.2))
    }
    const s = skew25(rows, 100, 30 / 365)
    expect(s).not.toBeNull()
    expect(s!.putStrike).toBeLessThan(100)
    expect(s!.callStrike).toBeGreaterThan(100)
    expect(s!.callIv).toBeCloseTo(50)
    expect(s!.skew).toBeGreaterThan(0)
    expect(skew25(rows, 100, 0)).toBeNull()
  })
})

describe('Black-Scholes gamma and GEX', () => {
  it('matches a known value', () => {
    // S=K=100, sigma=20%, T=1, r=0: d1=0.1, gamma = pdf(0.1)/(100*0.2) = 0.019848
    expect(bsGamma(100, 100, 20, 1)).toBeCloseTo(0.019848, 5)
    expect(bsGamma(100, 100, 0, 1)).toBe(0)
    expect(bsGamma(100, 100, 20, 0)).toBe(0)
  })
  it('counts calls positive and puts negative (dealers long calls / short puts)', () => {
    const now = EXP - YEAR_MS
    const g = gexByStrike([row(100, 'C', 2, 20), row(100, 'P', 1, 20), row(120, 'C', 0, 20), row(130, 'P', 5, null)], 100, now)
    expect(g).toHaveLength(1)
    const unit = 0.019848 * 100 * 100 * 0.01
    expect(g[0].call).toBeCloseTo(2 * unit, 3)
    expect(g[0].put).toBeCloseTo(-unit, 3)
    expect(g[0].net).toBeCloseTo(unit, 3)
  })
})

describe('parseSeries', () => {
  it('reads DVOL candles and HV pairs, dedups and sorts', () => {
    expect(parseSeries([[2, 1, 1, 1, 55], [1, 1, 1, 1, 50]], 4)).toEqual([
      { t: 1, v: 50 },
      { t: 2, v: 55 },
    ])
    expect(parseSeries([[1, 90], [1, 90], [2, 91], 'x'], 1)).toHaveLength(2)
    expect(parseSeries(null, 1)).toEqual([])
  })
})

describe('gexFlip', () => {
  const g = (strike: number, net: number) => ({ strike, call: Math.max(0, net), put: Math.min(0, net), net })
  it('finds the strike where the cumulative net GEX changes sign', () => {
    // cum: -5, -3, +2, +6 → flips at 110
    expect(gexFlip([g(90, -5), g(100, 2), g(110, 5), g(120, 4)])).toBe(110)
  })
  it('returns null when the cumulative keeps its sign (or is all zero)', () => {
    expect(gexFlip([g(90, 1), g(100, 2)])).toBeNull()
    expect(gexFlip([g(90, 0), g(100, 0)])).toBeNull()
    expect(gexFlip([])).toBeNull()
  })
  it('picks the crossing nearest spot when there are several, and sorts unsorted input', () => {
    // cum by strike: 90:-2, 100:+1, 110:-1, 120:+3 → flips at 100, 110, 120
    const gex = [g(120, 4), g(90, -2), g(110, -2), g(100, 3)]
    expect(gexFlip(gex, 118)).toBe(120)
    expect(gexFlip(gex, 104)).toBe(100)
    expect(gexFlip(gex)).toBe(100)
  })
  it('ignores a zero cumulative between two signs', () => {
    // cum: -2, 0, +3 → the sign changed between 90 and 110
    expect(gexFlip([g(90, -2), g(100, 2), g(110, 3)])).toBe(110)
  })
})

describe('isMonthlyExpiry', () => {
  it('is true only for the last Friday of a month', () => {
    expect(isMonthlyExpiry(Date.UTC(2026, 11, 25, 8))).toBe(true) // Fri 25 Dec 2026
    expect(isMonthlyExpiry(Date.UTC(2026, 11, 18, 8))).toBe(false) // a weekly Friday
    expect(isMonthlyExpiry(Date.UTC(2026, 11, 24, 8))).toBe(false) // a Thursday daily
    expect(isMonthlyExpiry(Date.UTC(2026, 2, 27, 8))).toBe(true) // Fri 27 Mar 2026 (quarterly)
    expect(isMonthlyExpiry(Date.UTC(2026, 0, 30, 8))).toBe(true) // Fri 30 Jan 2026
  })
})
