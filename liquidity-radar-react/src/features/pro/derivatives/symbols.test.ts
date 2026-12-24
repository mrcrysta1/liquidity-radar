import { describe, expect, it } from 'vitest'
import { coinFromHl, contractNote, fmtPrice, normalizeCoin, perCoin, venueSymbols } from './symbols'

describe('venueSymbols', () => {
  it('maps plain coins to plain contracts', () => {
    expect(venueSymbols('BTC')).toEqual({
      coin: 'BTC',
      binance: { sym: 'BTCUSDT', mult: 1 },
      bybit: { sym: 'BTCUSDT', mult: 1 },
      hl: { sym: 'BTC', mult: 1 },
    })
  })

  it('maps PEPE to 1000PEPE on Binance/Bybit and kPEPE on Hyperliquid', () => {
    const v = venueSymbols('pepe')
    expect(v.binance).toEqual({ sym: '1000PEPEUSDT', mult: 1000 })
    expect(v.bybit).toEqual({ sym: '1000PEPEUSDT', mult: 1000 })
    expect(v.hl).toEqual({ sym: 'kPEPE', mult: 1000 })
  })

  it('uses the suffixed Bybit name for SHIB', () => {
    const v = venueSymbols('SHIB')
    expect(v.binance.sym).toBe('1000SHIBUSDT')
    expect(v.bybit).toEqual({ sym: 'SHIB1000USDT', mult: 1000 })
    expect(v.hl.sym).toBe('kSHIB')
  })

  it('handles BONK and FLOKI on all three venues', () => {
    for (const c of ['BONK', 'FLOKI']) {
      const v = venueSymbols(c)
      expect(v.binance.sym).toBe('1000' + c + 'USDT')
      expect(v.hl.sym).toBe('k' + c)
    }
  })

  it('knows SATS is a 10000-unit Bybit contract and CHEEMS has none', () => {
    expect(venueSymbols('SATS').bybit).toEqual({ sym: '10000SATSUSDT', mult: 10000 })
    expect(venueSymbols('SATS').hl).toEqual({ sym: 'SATS', mult: 1 })
    expect(venueSymbols('CHEEMS').bybit).toBeNull()
  })
})

describe('coinFromHl', () => {
  it('strips the k prefix only for known k-coins', () => {
    expect(coinFromHl('kPEPE')).toBe('PEPE')
    expect(coinFromHl('kNEIRO')).toBe('NEIRO')
    expect(coinFromHl('kDOGS')).toBe('kDOGS')
    expect(coinFromHl('BTC')).toBe('BTC')
  })
})

describe('normalizeCoin', () => {
  it('reduces contract names to the coin', () => {
    expect(normalizeCoin('1000PEPE')).toBe('PEPE')
    expect(normalizeCoin('kPEPE')).toBe('PEPE')
    expect(normalizeCoin(' shib1000usdt ')).toBe('SHIB')
    expect(normalizeCoin('10000SATS')).toBe('SATS')
    expect(normalizeCoin('pepeusdt')).toBe('PEPE')
  })

  it('leaves real tickers that look similar alone', () => {
    expect(normalizeCoin('KAVA')).toBe('KAVA')
    expect(normalizeCoin('KSM')).toBe('KSM')
    expect(normalizeCoin('1INCH')).toBe('1INCH')
    expect(normalizeCoin('link')).toBe('LINK')
    expect(normalizeCoin('$btc!')).toBe('BTC')
  })
})

describe('scaling and display', () => {
  it('restates a 1000-unit price per coin', () => {
    expect(perCoin(0.0039050, 1000)).toBeCloseTo(0.000003905, 12)
    expect(perCoin(87000, 1)).toBe(87000)
  })

  it('keeps tiny prices visible', () => {
    expect(fmtPrice(0.000003905)).toBe('0.000003905')
    expect(fmtPrice(0.12345)).toBe('0.1235')
    expect(fmtPrice(87431.27)).toBe('87,431.3')
    expect(fmtPrice(Number.NaN)).toBe('—')
  })

  it('names multi-unit contracts and says when Bybit has none', () => {
    expect(contractNote(venueSymbols('BTC'))).toBe('')
    expect(contractNote(venueSymbols('PEPE'))).toBe(
      'PEPE trades as Binance 1000PEPEUSDT · Bybit 1000PEPEUSDT · Hyperliquid kPEPE; prices are shown per 1 PEPE.',
    )
    expect(contractNote(venueSymbols('CHEEMS'))).toContain('no Bybit perp')
  })
})
