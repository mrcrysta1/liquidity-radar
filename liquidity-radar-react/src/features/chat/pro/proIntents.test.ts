import { describe, expect, it } from 'vitest'
import { coinIn, proIntent, PRO_SECTION_IDS, SECTION_OF } from './proIntents'
import { actionLabel, appGuide, isCommand, localCommand, parseActions } from '../actions'

describe('coinIn', () => {
  it('finds tickers and names anywhere in the question', () => {
    expect(coinIn("what's BTC funding?")).toBe('BTC')
    expect(coinIn('where are the liquidation clusters for eth?')).toBe('ETH')
    expect(coinIn('what are whales doing on solana')).toBe('SOL')
    expect(coinIn('bitcoin max pain')).toBe('BTC')
    expect(coinIn('funding for PEPEUSDT')).toBe('PEPE')
  })

  it('takes a ticker it does not know from the coin slot, but never an English word', () => {
    expect(coinIn('funding for pnut')).toBe('PNUT')
    expect(coinIn('pnut funding')).toBe('PNUT')
    expect(coinIn('funding for the market')).toBeNull()
    expect(coinIn('is the market overheated?')).toBeNull()
    expect(coinIn('which coins are oversold on 4h?')).toBeNull()
  })

  it('does not read venues or ambiguous words as coins', () => {
    expect(coinIn('binance funding')).toBeNull()
    expect(coinIn('liquidations near price')).toBeNull()
    expect(coinIn('NEAR funding')).toBe('NEAR')
    expect(coinIn('funding for near')).toBe('NEAR')
  })
})

describe('proIntent', () => {
  it('routes the example questions to the right section', () => {
    expect(proIntent("what's BTC funding?")).toEqual({ kind: 'funding', coin: 'BTC' })
    expect(proIntent('where are the liquidation clusters for ETH?')).toEqual({ kind: 'liq', coin: 'ETH' })
    expect(proIntent('BTC max pain')).toEqual({ kind: 'maxpain', coin: 'BTC' })
    expect(proIntent('is the market overheated?')).toEqual({ kind: 'overheat', coin: null })
    expect(proIntent('which coins are oversold?')).toEqual({ kind: 'rsi', coin: null, tf: '4h', zone: 'os' })
    expect(proIntent('what are whales doing on SOL?')).toEqual({ kind: 'whales', coin: 'SOL' })
    expect(proIntent('give me a briefing for BTC')).toEqual({ kind: 'briefing', coin: 'BTC' })
    expect(proIntent('open interest on ETH')).toEqual({ kind: 'oi', coin: 'ETH' })
  })

  it('falls back to the chart coin when a per-coin question names none', () => {
    expect(proIntent('funding rate?', 'SOL')).toEqual({ kind: 'funding', coin: 'SOL' })
    expect(proIntent('liquidation map', 'doge')).toEqual({ kind: 'liq', coin: 'DOGE' })
    expect(proIntent('briefing please', 'ETH')).toEqual({ kind: 'briefing', coin: 'ETH' })
  })

  it('answers options for BTC or ETH only', () => {
    expect(proIntent('eth max pain')).toEqual({ kind: 'maxpain', coin: 'ETH' })
    expect(proIntent('max pain', 'ETH')).toEqual({ kind: 'maxpain', coin: 'ETH' })
    expect(proIntent('max pain', 'SOL')).toEqual({ kind: 'maxpain', coin: 'BTC' })
    expect(proIntent('sol max pain')).toEqual({ kind: 'maxpain', coin: 'SOL' })
  })

  it('reads the RSI timeframe and band', () => {
    expect(proIntent('overbought coins on the daily')).toEqual({ kind: 'rsi', coin: null, tf: '1d', zone: 'ob' })
    expect(proIntent('rsi heatmap 1h')).toEqual({ kind: 'rsi', coin: null, tf: '1h', zone: 'both' })
    expect(proIntent('oversold or overbought on 15m')).toEqual({ kind: 'rsi', coin: null, tf: '15m', zone: 'both' })
  })

  it('whales: Hyperliquid positioning only with a coin or a positioning word; the tape chip stays local', () => {
    expect(proIntent('Whale activity?')).toBeNull()
    expect(proIntent('what are whales doing')).toEqual({ kind: 'whales', coin: null })
    expect(proIntent('hyperliquid whales')).toEqual({ kind: 'whales', coin: null })
    expect(proIntent('whales on btc')).toEqual({ kind: 'whales', coin: 'BTC' })
  })

  it('leaves explanations and tools to the teaching answers', () => {
    expect(proIntent('what is funding?')).toBeNull()
    expect(proIntent('explain max pain')).toBeNull()
    expect(proIntent('what is a liquidation cascade')).toBeNull()
    expect(proIntent('liquidation cascade')).toBeNull()
    expect(proIntent('liquidation calculator')).toBeNull()
    expect(proIntent('teach me rsi')).toBeNull()
    expect(proIntent('what is open interest')).toBeNull()
  })

  it('ignores unrelated questions', () => {
    expect(proIntent('analyze solana')).toBeNull()
    expect(proIntent('how is gold looking?')).toBeNull()
    expect(proIntent('open SOL')).toBeNull()
    expect(proIntent('show signals')).toBeNull()
  })

  it('maps every intent to a real Pro Desk section', () => {
    for (const k of Object.keys(SECTION_OF) as Array<keyof typeof SECTION_OF>) expect(PRO_SECTION_IDS.has(SECTION_OF[k].id)).toBe(true)
  })
})

describe('[[pro:…]] action tags', () => {
  it('parses known sections, drops unknown ones, labels the button', () => {
    const p = parseActions('Funding is positive.\n\n[[pro:Derivatives]]\n[[pro:nowhere]]\n[[tab:signals]]')
    expect(p.text).toBe('Funding is positive.')
    expect(p.actions).toEqual([
      { kind: 'pro', arg: 'derivatives' },
      { kind: 'tab', arg: 'signals' },
    ])
    expect(actionLabel({ kind: 'pro', arg: 'liqmap' })).toBe('Pro Desk: Liquidation Map')
  })

  it('tells the model about the pro tag', () => {
    expect(appGuide(['rsi'])).toContain('[[pro:<section>]]')
  })

  it('"open interest on ETH" is a question, not "open <market>"', () => {
    expect(localCommand('open interest on ETH', () => true)).toBeNull()
    expect(isCommand('open interest on ETH')).toBe(false)
    expect(localCommand('open ETH', () => true)).toEqual({ kind: 'open', arg: 'eth' })
  })
})
