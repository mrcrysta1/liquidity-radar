// snapshotMath: the watermark line and share address of a chart snapshot.
import { describe, expect, it } from 'vitest'
import { shareChartUrl, watermarkText } from './snapshotMath'

describe('watermarkText', () => {
  it('joins the brand, symbol, interval and time with middle dots', () => {
    expect(watermarkText('BTCUSDT', '15m', '25 Dec 2026, 14:03 UTC+5')).toBe(
      'Liquidity Radar · BTCUSDT · 15m · 25 Dec 2026, 14:03 UTC+5',
    )
  })
  it('leaves out what is missing', () => {
    expect(watermarkText('', '1h', '')).toBe('Liquidity Radar · 1h')
    expect(watermarkText('XAUUSD', ' ', 'now')).toBe('Liquidity Radar · XAUUSD · now')
  })
})

describe('shareChartUrl', () => {
  it('joins the origin and the chart path without a double slash', () => {
    expect(shareChartUrl('https://liquidity-radar-seven.vercel.app', '/c/BTC?tf=15m&style=heikin')).toBe(
      'https://liquidity-radar-seven.vercel.app/c/BTC?tf=15m&style=heikin',
    )
    expect(shareChartUrl('https://x.test/', '/')).toBe('https://x.test/')
    expect(shareChartUrl('https://x.test', 'c/ETH')).toBe('https://x.test/c/ETH')
  })
})
