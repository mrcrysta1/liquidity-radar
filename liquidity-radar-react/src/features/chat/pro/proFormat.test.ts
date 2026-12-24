import { describe, expect, it } from 'vitest'
import { formatPro, proContextText, utcTime } from './proFormat'
import type { BriefingFacts, FundingFacts, LiqFacts, OptionsFacts, OverheatFacts, RsiFacts, WhaleFacts } from './proFormat'

const AT = Date.UTC(2026, 11, 24, 14, 5, 0)

const funding: FundingFacts = {
  kind: 'funding',
  coin: 'BTC',
  venues: [
    { venue: 'Binance', rate8h: 0.01, apr: 10.96, intervalH: 8 },
    { venue: 'Bybit', rate8h: 0.0125, apr: 13.69, intervalH: 8 },
    { venue: 'Hyperliquid', rate8h: -0.004, apr: -4.38, intervalH: 1 },
  ],
  arb: { spreadApr: 18.07, longVenue: 'Hyperliquid', shortVenue: 'Bybit' },
  extreme: false,
  at: AT,
}

describe('formatPro', () => {
  it('funding: one line per venue, the arb spread, source and section', () => {
    const a = formatPro(funding)
    expect(a.title).toBe('BTC perpetual funding')
    expect(a.section).toBe('derivatives')
    expect(a.lines[0]).toBe('Binance: +0.0100% per 8h (+11.0% APR, paid every 8h) — longs pay shorts (crowd leans long)')
    expect(a.lines[2]).toContain('shorts pay longs')
    expect(a.lines[3]).toBe('Cross-venue spread +18.1% APR: long on Hyperliquid, short on Bybit (before fees; predicted rates move)')
    expect(a.lines).toHaveLength(4)
    expect(formatPro({ ...funding, extreme: true }).lines.at(-1)).toMatch(/extreme/)
  })

  it('liquidation map: clusters above and below with distance and size', () => {
    const f: LiqFacts = {
      kind: 'liq',
      coin: 'ETH',
      price: 3012.5,
      rangePct: 10,
      totalLong: 420e6,
      totalShort: 310e6,
      below: { price: 2890.1, usd: 95e6, distPct: -4.06 },
      above: null,
      split: 'taker',
      at: AT,
    }
    const a = formatPro(f)
    expect(a.section).toBe('liqmap')
    expect(a.lines[0]).toBe('Price 3,013; estimated leveraged positions within ±10%: longs $420.0M below, shorts $310.0M above')
    expect(a.lines[1]).toBe('Biggest long cluster ~2,890 (-4.1% away), $95.0M would be liquidated')
    expect(a.lines[2]).toBe('No short cluster inside the range')
    expect(a.lines[3]).toMatch(/taker buy\/sell volume/)
  })

  it('options: per-expiry max pain with its distance from spot, and the BTC/ETH note', () => {
    const f: OptionsFacts = {
      kind: 'options',
      currency: 'BTC',
      askedCoin: 'SOL',
      spot: 88000,
      expiries: [{ code: '26DEC26', days: 1.8, maxPain: 90000, pcOi: 0.62, atmIv: 48.3, oi: 12345.6 }],
      totalPcOi: 0.71,
      at: AT,
    }
    const a = formatPro(f)
    expect(a.lines[0]).toBe('Deribit lists options for BTC and ETH only, so this is BTC, not SOL')
    expect(a.lines[2]).toBe('26DEC26 (1.8d): max pain 90,000 (+2.3% from spot), put/call OI 0.62, ATM IV 48.3%, OI 12,346 contracts')
    expect(a.lines[3]).toBe('All expiries put/call OI 0.71 (above 1 = more puts open)')
  })

  it('overheated: lists the gauges that answered and counts the hot ones', () => {
    const f: OverheatFacts = {
      kind: 'overheat',
      mayer: { multiple: 2.61, label: 'Historically overheated (2.4+)' },
      pi: { distPct: -12.4, label: 'Far from a cross' },
      week200: null,
      premium: { pct: 0.045, label: 'Mild US premium' },
      btcDom: 58.2,
      mcapChg24: -1.3,
      btcFunding8h: 0.01,
      at: AT,
    }
    const a = formatPro(f)
    expect(a.section).toBe('macro')
    expect(a.lines[0]).toBe('Mayer multiple 2.61 (price ÷ 200-day MA): Historically overheated (2.4+)')
    expect(a.lines).not.toContainEqual(expect.stringMatching(/200-week/))
    expect(a.lines).toContainEqual('Read: 1 of these gauges sit in historically overheated territory')
    const cool = formatPro({ ...f, mayer: { multiple: 1.1, label: 'Normal range' } })
    expect(cool.lines).toContainEqual('Read: no gauge is in overheated territory')
    expect(formatPro({ ...f, mayer: null, pi: null, premium: null, btcDom: null, mcapChg24: null, btcFunding8h: null }).lines).toEqual(['No macro source answered'])
  })

  it('RSI scan: only the band asked for, tickers without USDT', () => {
    const f: RsiFacts = {
      kind: 'rsi',
      tf: '4h',
      scanned: 38,
      failed: 2,
      oversold: [{ sym: 'ARBUSDT', rsi: 24.1 }, { sym: 'OPUSDT', rsi: 28.9 }],
      overbought: [{ sym: 'ZECUSDT', rsi: 78.2 }],
      zone: 'os',
      at: AT,
    }
    const a = formatPro(f)
    expect(a.lines[0]).toBe('Scanned 38 Binance perps by volume on 4h (2 failed), RSI(14) including the forming bar')
    expect(a.lines[1]).toBe('Oversold (RSI < 30): ARB 24.1, OP 28.9')
    expect(a.lines.some((l) => l.startsWith('Overbought'))).toBe(false)
    expect(formatPro({ ...f, zone: 'both', oversold: [] }).lines.slice(1, 3)).toEqual(['Oversold (RSI < 30): none', 'Overbought (RSI > 70): ZEC 78.2'])
  })

  it('whales: one coin, or the biggest books; positions near liquidation', () => {
    const f: WhaleFacts = {
      kind: 'whales',
      coin: 'SOL',
      wallets: 28,
      asked: 30,
      rows: [{ coin: 'SOL', long: 42e6, short: 9e6, bias: 0.647, whales: 11 }],
      nearLiq: [{ coin: 'SOL', side: 'long', notional: 3.2e6, liq: 118.4, distPct: 3.9 }],
      at: AT,
    }
    const a = formatPro(f)
    expect(a.lines[0]).toBe('28 of the top 30 Hyperliquid wallets answered; 11 hold SOL: long $42.0M vs short $9.0M — net long (bias +65%)')
    expect(a.lines[1]).toBe('Within 5% of liquidation: SOL long $3.2M at 118.40 (3.9% away)')
    expect(formatPro({ ...f, rows: [], nearLiq: [] }).lines).toEqual(['28 of the top 30 Hyperliquid wallets answered; none holds a SOL perp right now'])
    const all = formatPro({ ...f, coin: null, rows: [{ coin: 'BTC', long: 100e6, short: 120e6, bias: -0.09, whales: 20 }, ...f.rows] })
    expect(all.title).toBe('Whale positioning')
    expect(all.lines[0]).toBe('28 of the top 30 Hyperliquid wallets answered. Biggest books: BTC balanced $220.0M, SOL net long $51.0M')
  })

  it('briefing: one line per source, names what failed', () => {
    const f: BriefingFacts = {
      kind: 'briefing',
      coin: 'BTC',
      funding,
      oi: { kind: 'oi', coin: 'BTC', venues: { binance: 10e9, bybit: 5e9, hyperliquid: Number.NaN }, priceChgPct: 1.2, oiChgPct: 2.5, hours: 47, regime: 'Price up + OI up: new longs are opening — fresh money behind the rise.', at: AT },
      liq: null,
      options: null,
      rsi4h: { rsi: 61.2, divs: ['bearish (moderate, 3 bars ago)'] },
      whales: 'none',
      failed: ['liquidation map', 'options'],
      at: AT,
    }
    const a = formatPro(f)
    expect(a.section).toBe('briefing')
    expect(a.lines).toEqual([
      'Funding: Binance +0.0100%/8h (+11.0% APR) — longs pay shorts (crowd leans long)',
      'Open interest: $15.00B (47h: price +1.20%, OI +2.50%) — Price up + OI up: new longs are opening — fresh money behind the rise.',
      'RSI(14) 4h: 61.2, divergence: bearish (moderate, 3 bars ago)',
      'Whales: no top Hyperliquid wallet holds it',
      'Unavailable right now: liquidation map, options',
    ])
  })
})

describe('proContextText', () => {
  it('writes the block the model receives, with time, source and the section tag', () => {
    const txt = proContextText(formatPro(funding))
    expect(utcTime(AT)).toBe('14:05 UTC')
    expect(txt.startsWith('LIVE PRO DESK DATA — BTC perpetual funding (fetched 14:05 UTC; source: Hyperliquid predictedFundings')).toBe(true)
    expect(txt).toContain('\n- Binance: +0.0100% per 8h')
    expect(txt.trim().endsWith('[[pro:derivatives]].')).toBe(true)
    expect(txt.length).toBeLessThan(1500)
  })
})
