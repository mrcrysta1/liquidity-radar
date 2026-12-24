// features/pro/briefing/template: the deterministic briefing paragraph.
import { describe, expect, it } from 'vitest'
import { positioningScore } from './score'
import {
  briefingClipboard,
  briefingText,
  fundingSentence,
  fundingWord,
  liquidationSentence,
  macroSentence,
  optionsSentence,
  positioningSentence,
  scoreSentence,
} from './template'
import type { Briefing } from './types'

const empty: Briefing = {
  coin: 'BTC',
  price: 45_000,
  at: Date.UTC(2026, 11, 24, 9, 30),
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

const full: Briefing = {
  ...empty,
  funding: {
    venues: [
      { venue: 'Binance', rate8h: 0.02, apr: 22 },
      { venue: 'Bybit', rate8h: 0.03, apr: 34 },
    ],
    avgRate8h: 0.025,
    avgApr: 28,
  },
  oi: { pct24h: 6, pricePct24h: 2.5, oiUsd: 5e9, regime: { key: 'new-longs', text: '', tone: 'up' } },
  sentiment: { globalRatio: 1.5, topPosRatio: 1.2, topAccRatio: 1, takerRatio: 1.08 },
  basis: { perpPct: 0.02, quarterAnnPct: 9.5 },
  liq: {
    below: [{ price: 43_605, usd: 310e6, distPct: -3.1, side: 'long' }],
    above: [{ price: 46_080, usd: 120e6, distPct: 2.4, side: 'short' }],
    totalLong: 1e9,
    totalShort: 6e8,
    rangePct: 10,
  },
  options: { expiry: '26DEC26', days: 2, spot: 45_000, maxPain: 44_000, pcOi: 0.58, atmIv: 48.4, dvol: 52.1, gexNearSpot: 12e6, topStrikes: [] },
  rsi: [
    { tf: '1h', rsi: 62, divs: [] },
    { tf: '4h', rsi: 71, divs: [] },
    { tf: '1d', rsi: 58, divs: [] },
  ],
  breadth: [{ tf: '4h', obPct: 12, osPct: 3, total: 40 }],
  premium: 0.04,
  fearGreed: { value: 72, label: 'Greed' },
}

describe('sentences', () => {
  it('funding words', () => {
    expect(fundingWord(-20)).toBe('deeply negative')
    expect(fundingWord(-1)).toBe('negative')
    expect(fundingWord(10)).toBe('near neutral')
    expect(fundingWord(28)).toBe('elevated')
    expect(fundingWord(60)).toBe('extreme')
  })

  it('funding + OI sentence follows the example', () => {
    expect(fundingSentence(full)).toBe(
      'Funding is elevated (+28.0% APR, avg of 2 venues) while open interest rose 6.0% in 24h with price +2.5%: new longs are opening.',
    )
    expect(fundingSentence({ ...full, oi: null })).toBe('Funding is elevated (+28.0% APR, avg of 2 venues).')
    expect(fundingSentence({ ...full, funding: null, oi: { ...full.oi!, pct24h: 0.4, regime: { key: 'flat-oi', text: '', tone: 'flat' } } })).toBe(
      'open interest is flat (+0.4%) in 24h with price +2.5%: the move is not backed by new positions.',
    )
    // A small but non-flat OI move (regime says new longs) is quoted as a rise, never as "flat".
    expect(fundingSentence({ ...full, funding: null, oi: { ...full.oi!, pct24h: 0.7 } })).toBe(
      'open interest rose 0.7% in 24h with price +2.5%: new longs are opening.',
    )
    expect(fundingSentence(empty)).toBe('')
  })

  it('positioning sentence', () => {
    expect(positioningSentence(full)).toBe(
      'Binance accounts are 60% long and top traders 55% long by position size; taker flow is 1.08 buy/sell; the quarterly basis is +9.5% annualised.',
    )
    expect(positioningSentence({ ...empty, sentiment: { globalRatio: null, topPosRatio: null, topAccRatio: null, takerRatio: 0.9 } })).toBe(
      'Taker flow is 0.90 buy/sell.',
    )
    expect(positioningSentence(empty)).toBe('')
  })

  it('liquidation sentence quotes both clusters with distance and size', () => {
    expect(liquidationSentence(full)).toBe(
      'On the estimated map, the biggest long-liquidation cluster sits 3.1% below at $43,605 (~$310.0M), and the biggest short cluster is 2.4% above at $46,080 (~$120.0M).',
    )
    expect(liquidationSentence({ ...full, liq: { ...full.liq!, below: [], above: [] } })).toBe(
      'No sizeable liquidation cluster is estimated within ±10% of price.',
    )
  })

  it('options sentence', () => {
    expect(optionsSentence(full)).toBe(
      'For the 26DEC26 expiry, max pain is $44,000 (-2.2% from spot), put/call OI 0.58, ATM IV 48% vs DVOL 52; estimated dealer gamma near spot is positive, which tends to dampen moves.',
    )
    expect(optionsSentence({ ...full, options: { ...full.options!, gexNearSpot: -1, atmIv: null } })).toContain('DVOL 52; estimated dealer gamma near spot is negative')
    expect(optionsSentence(empty)).toBe('')
  })

  it('macro sentence', () => {
    expect(macroSentence(full)).toBe('BTC Coinbase premium is +0.04% (mild us premium); Fear & Greed reads 72 (Greed).')
    expect(macroSentence({ ...empty, fearGreed: { value: 20, label: 'Extreme Fear' } })).toBe('Fear & Greed reads 20 (Extreme Fear).')
    expect(macroSentence(empty)).toBe('')
  })

  it('score sentence never promises anything', () => {
    const s = scoreSentence(positioningScore(full))
    expect(s).toMatch(/^Positioning score \+\d+: .*\. This describes crowding, not a trade signal\.$/)
    expect(scoreSentence(positioningScore(empty))).toBe('Not enough data for a positioning score this round.')
    const partial = scoreSentence(positioningScore({ ...empty, funding: full.funding }))
    expect(partial).toContain('from 22% of the inputs')
  })
})

describe('briefingText', () => {
  it('is deterministic and skips sentences without data', () => {
    const a = briefingText(full, positioningScore(full))
    expect(a).toBe(briefingText(full, positioningScore(full)))
    expect(a.startsWith('BTC trades at $45,000. Funding is elevated')).toBe(true)
    expect(a).toContain('RSI(14) reads 1h 62 / 4h 71 / 1d 58: overbought (≥ 70) on 4h.')
    expect(a).toContain('Across 40 large perps, 12% are overbought and 3% oversold on the 4h.')
    expect(a).toContain('not a trade signal')
    const b = briefingText(empty, positioningScore(empty))
    expect(b).toBe('BTC trades at $45,000. Not enough data for a positioning score this round.')
  })

  it('never uses promising language', () => {
    const t = briefingText(full, positioningScore(full)).toLowerCase()
    for (const word of ['guaranteed', 'will rise', 'will fall', 'buy now', 'sell now', 'profit']) expect(t).not.toContain(word)
  })
})

describe('briefingClipboard', () => {
  it('adds a header, the levels and a sources line', () => {
    const txt = briefingClipboard(full, positioningScore(full), [
      { label: 'Swing high (1h)', price: 46_500, distPct: 3.333 },
      { label: 'Long liquidations (est.)', price: 43_605, distPct: -3.1 },
    ])
    const lines = txt.split('\n')
    expect(lines[0]).toBe('BTC briefing — 2026-12-24 09:30 UTC')
    expect(txt).toContain('Key levels:\n  $46,500  +3.33%  Swing high (1h)\n  $43,605  -3.10%  Long liquidations (est.)')
    expect(lines[lines.length - 1]).toMatch(/^Sources: .*estimates\. Not financial advice\.$/)
  })
})
