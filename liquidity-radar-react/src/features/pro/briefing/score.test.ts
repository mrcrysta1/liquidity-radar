// features/pro/briefing/score: the positioning score, its components,
// weight renormalisation and labels.
import { describe, expect, it } from 'vitest'
import { WEIGHTS, labelFor, linear, oiSub, positioningScore, shareOf } from './score'
import type { Briefing } from './types'

const empty: Briefing = {
  coin: 'BTC',
  price: 100_000,
  at: 0,
  funding: null,
  oi: null,
  sentiment: null,
  basis: null,
  liq: null,
  options: null,
  rsi: [],
  breadth: [],
  swing: null,
  premium: null,
  fearGreed: null,
  failed: [],
}

const crowdedLong: Briefing = {
  ...empty,
  funding: { venues: [{ venue: 'Binance', rate8h: 0.05, apr: 55 }], avgRate8h: 0.05, avgApr: 55 },
  oi: { pct24h: 10, pricePct24h: 3, oiUsd: 1e9, regime: { key: 'new-longs', text: '', tone: 'up' } },
  sentiment: { globalRatio: 2.333, topPosRatio: 2.333, topAccRatio: 1, takerRatio: 1.857 },
  basis: { perpPct: 0.1, quarterAnnPct: 20 },
  liq: { below: [], above: [], totalLong: 800, totalShort: 200, rangePct: 10 },
  options: { expiry: 'X', days: 1, spot: 1, maxPain: null, pcOi: 0.3, atmIv: null, dvol: null, gexNearSpot: null, topStrikes: [] },
  fearGreed: { value: 100, label: 'Extreme Greed' },
}

describe('score helpers', () => {
  it('weights sum to 1', () => {
    const sum = Object.values(WEIGHTS).reduce((s, w) => s + w, 0)
    expect(sum).toBeCloseTo(1, 10)
  })

  it('maps linearly and clamps', () => {
    expect(linear(27.5, 55)).toBe(50)
    expect(linear(110, 55)).toBe(100)
    expect(linear(-110, 55)).toBe(-100)
    expect(linear(0, 55)).toBe(0)
  })

  it('turns a longs÷shorts ratio into a long share', () => {
    expect(shareOf(1)).toBeCloseTo(0.5)
    expect(shareOf(3)).toBeCloseTo(0.75)
    expect(shareOf(null)).toBeNull()
    expect(shareOf(Number.NaN)).toBeNull()
    expect(shareOf(-1)).toBeNull()
  })

  it('OI change follows the direction of price, and is zero on a flat price', () => {
    expect(oiSub(10, 3)).toBe(100)
    expect(oiSub(10, -3)).toBe(-100)
    expect(oiSub(10, 0.1)).toBe(0)
    expect(oiSub(5, 1)).toBe(50)
    expect(oiSub(-5, 1)).toBe(-50)
  })

  it('labels the bands', () => {
    expect(labelFor(null).text).toMatch(/No positioning/)
    expect(labelFor(70)).toEqual({ text: 'Crowded long — flush risk', tone: 'long' })
    expect(labelFor(30).tone).toBe('long')
    expect(labelFor(0).text).toBe('Balanced')
    expect(labelFor(-30).text).toBe('Leaning short')
    expect(labelFor(-80)).toEqual({ text: 'Crowded short — squeeze risk', tone: 'short' })
  })
})

describe('positioningScore', () => {
  it('is null with no data, and every component shows a dash', () => {
    const s = positioningScore(empty)
    expect(s.score).toBeNull()
    expect(s.coverage).toBe(0)
    expect(s.components).toHaveLength(9)
    expect(s.components.every((c) => c.sub == null && c.value === '—')).toBe(true)
    expect(s.label.tone).toBe('flat')
  })

  it('hits +100 when every input is at its crowded-long scale', () => {
    const s = positioningScore(crowdedLong)
    expect(s.score).toBe(100)
    expect(s.coverage).toBe(1)
    for (const c of s.components) expect(c.sub).toBe(100)
    expect(s.label.text).toMatch(/Crowded long/)
  })

  it('renormalises weights when components are missing', () => {
    // Only funding (+100) and Fear & Greed (−100) answered: 0.22 vs 0.04.
    const b: Briefing = {
      ...empty,
      funding: { venues: [], avgRate8h: 0, avgApr: 55 },
      fearGreed: { value: 0, label: 'Extreme Fear' },
    }
    const s = positioningScore(b)
    expect(s.coverage).toBeCloseTo(0.26)
    expect(s.score).toBe(Math.round(((100 * 0.22 - 100 * 0.04) / 0.26) * 1))
    expect(s.score).toBe(69)
  })

  it('shows the component values with units and the weights from the constant', () => {
    const s = positioningScore(crowdedLong)
    const by = Object.fromEntries(s.components.map((c) => [c.id, c]))
    expect(by.funding.value).toBe('+55.0%')
    expect(by.funding.weight).toBe(WEIGHTS.funding)
    expect(by.oi.value).toBe('+10.0% (price +3.0%)')
    expect(by.ls.value).toBe('70% long')
    expect(by.taker.value).toBe('65% buy')
    expect(by.basis.value).toBe('+20.0% ann.')
    expect(by.liq.value).toBe('80% longs')
    expect(by.pc.value).toBe('0.30')
    expect(by.fg.value).toBe('100 Extreme Greed')
  })

  it('falls back to the perp basis when no quarterly is listed', () => {
    const s = positioningScore({ ...empty, basis: { perpPct: -0.125, quarterAnnPct: null } })
    const basis = s.components.find((c) => c.id === 'basis')!
    expect(basis.value).toBe('-0.125% perp')
    expect(basis.sub).toBe(-50)
  })

  it('reads crowded short from negative funding and short-heavy ratios', () => {
    const b: Briefing = {
      ...empty,
      funding: { venues: [], avgRate8h: -0.05, avgApr: -55 },
      sentiment: { globalRatio: 0.4286, topPosRatio: 0.4286, topAccRatio: null, takerRatio: 0.5385 },
      oi: { pct24h: 8, pricePct24h: -2, oiUsd: 1, regime: { key: 'new-shorts', text: '', tone: 'down' } },
    }
    const s = positioningScore(b)
    expect(s.score).toBeLessThanOrEqual(-60)
    expect(s.label.tone).toBe('short')
  })

  it('ignores a liquidation map with no estimated size', () => {
    const s = positioningScore({ ...empty, liq: { below: [], above: [], totalLong: 0, totalShort: 0, rangePct: 10 } })
    expect(s.components.find((c) => c.id === 'liq')!.sub).toBeNull()
    expect(s.score).toBeNull()
  })
})
