// features/pro/heatmaps/rsiMath: universe pick, RSI zones, pivots and
// divergence for the Pro Desk RSI heatmap.
import { describe, expect, it } from 'vitest'
import { countZones, cryptoPerpSet, divStrength, findDivergences, findPivots, lastRsi, pickUniverse, rsiZone } from './rsiMath'

const NOW = 1_800_000_000_000
const tick = (symbol: string, qv: number, extra: Record<string, unknown> = {}) => ({
  symbol,
  quoteVolume: String(qv),
  priceChangePercent: '1.5',
  lastPrice: '10',
  closeTime: NOW - 1000,
  ...extra,
})

describe('pickUniverse', () => {
  it('keeps live USDT perps sorted by quote volume and caps the count', () => {
    const raw = [tick('AUSDT', 5), tick('BUSDT', 50), tick('CUSDT', 20)]
    expect(pickUniverse(raw, 2, NOW).map((r) => r.symbol)).toEqual(['BUSDT', 'CUSDT'])
  })
  it('drops quarterlies, non-USDT, stablecoins, stale and broken rows', () => {
    const raw = [
      tick('BTCUSDT', 100),
      tick('BTCUSDT_260327', 99),
      tick('ETHUSDC', 98),
      tick('USDCUSDT', 97),
      tick('OLDUSDT', 96, { closeTime: NOW - 3 * 86_400_000 }),
      tick('BADUSDT', 95, { quoteVolume: 'x' }),
      null,
      { foo: 1 },
    ]
    expect(pickUniverse(raw, 40, NOW).map((r) => r.symbol)).toEqual(['BTCUSDT'])
    expect(pickUniverse({ code: -1 }, 40, NOW)).toEqual([])
  })
  it('parses the numbers it keeps', () => {
    expect(pickUniverse([tick('XUSDT', 7)], 40, NOW)[0]).toEqual({ symbol: 'XUSDT', quoteVolume: 7, changePct: 1.5, last: 10 })
  })
})

describe('RSI helpers', () => {
  it('rsiZone uses the 30/70 bands inclusively', () => {
    expect(rsiZone(70)).toBe('ob')
    expect(rsiZone(30)).toBe('os')
    expect(rsiZone(50)).toBe('mid')
  })
  it('lastRsi: null when short, 100 on a straight rise, 0 on a straight fall', () => {
    expect(lastRsi([1, 2, 3])).toBeNull()
    const up = Array.from({ length: 30 }, (_, i) => 100 + i)
    expect(lastRsi(up)).toBe(100)
    const down = up.slice().reverse()
    expect(lastRsi(down)).toBe(0)
  })
  it('lastRsi matches a hand-computed Wilder value', () => {
    // 14 alternating +1/-1 moves seed avg gain = avg loss = 0.5 -> RSI 50;
    // then one +1 move: g = (0.5*13+1)/14, l = 0.5*13/14.
    const c = [10]
    for (let i = 0; i < 14; i++) c.push(c[c.length - 1] + (i % 2 ? -1 : 1))
    expect(lastRsi(c)).toBeCloseTo(50, 9)
    c.push(c[c.length - 1] + 1)
    const g = (0.5 * 13 + 1) / 14
    const l = (0.5 * 13) / 14
    expect(lastRsi(c)).toBeCloseTo(100 - 100 / (1 + g / l), 9)
  })
  it('countZones skips missing values', () => {
    expect(countZones([75, 20, 50, null, undefined, NaN, 30])).toEqual({ ob: 1, os: 2, mid: 1, total: 4 })
  })
  it('divStrength buckets by RSI points either way', () => {
    expect(divStrength(1)).toBe('weak')
    expect(divStrength(-5)).toBe('moderate')
    expect(divStrength(12)).toBe('strong')
  })
})

describe('findPivots', () => {
  it('finds confirmed swing lows and highs', () => {
    const v = [5, 4, 3, 2, 3, 4, 5, 6, 5, 4, 3]
    expect(findPivots(v, 'low', 2, 2)).toEqual([3])
    expect(findPivots(v, 'high', 2, 2)).toEqual([7])
  })
  it('never reports a pivot in the unconfirmed last `right` bars', () => {
    expect(findPivots([5, 4, 3, 2, 1, 0], 'low', 2, 2)).toEqual([])
  })
  it('reports a flat double bottom once, on its first bar', () => {
    expect(findPivots([5, 4, 2, 2, 4, 5], 'low', 2, 2)).toEqual([2])
  })
})

// Builds bars with two swing lows (or highs) at fixed indexes and lets the
// test pick price and RSI at each, so each divergence type is exact.
function twoSwings(kind: 'low' | 'high', p1: number, p2: number, r1: number, r2: number) {
  const n = 40
  const base = kind === 'low' ? 100 : 50
  const price: number[] = Array.from({ length: n }, () => base)
  const rsi: Array<number | null> = Array.from({ length: n }, () => 50)
  const at = [15, 30]
  const ps = [p1, p2]
  const rs = [r1, r2]
  at.forEach((i, k) => {
    price[i] = ps[k]
    rsi[i] = rs[k]
  })
  const lows = kind === 'low' ? price : price.map((x) => x - 1)
  const highs = kind === 'high' ? price : price.map((x) => x + 1)
  return { lows, highs, rsi }
}

describe('findDivergences', () => {
  it('regular bullish: price lower low, RSI higher low', () => {
    const { lows, highs, rsi } = twoSwings('low', 90, 85, 25, 32)
    const d = findDivergences(lows, highs, rsi)
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ type: 'bull', barsAgo: 9, span: 15, strength: 'moderate' })
    expect(d[0].rsiDelta).toBeCloseTo(7)
    expect(d[0].pricePct).toBeCloseTo(((85 - 90) / 90) * 100)
  })
  it('regular bearish: price higher high, RSI lower high', () => {
    const { lows, highs, rsi } = twoSwings('high', 60, 65, 78, 68)
    const d = findDivergences(lows, highs, rsi)
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ type: 'bear', strength: 'strong' })
  })
  it('hidden divergences only when asked', () => {
    const bull = twoSwings('low', 85, 90, 32, 25)
    expect(findDivergences(bull.lows, bull.highs, bull.rsi)).toEqual([])
    expect(findDivergences(bull.lows, bull.highs, bull.rsi, { hidden: true })[0].type).toBe('hbull')
    const bear = twoSwings('high', 65, 60, 68, 78)
    expect(findDivergences(bear.lows, bear.highs, bear.rsi, { hidden: true })[0].type).toBe('hbear')
  })
  it('no divergence when RSI agrees with price', () => {
    const { lows, highs, rsi } = twoSwings('low', 90, 85, 32, 25)
    expect(findDivergences(lows, highs, rsi, { hidden: true })).toEqual([])
  })
  it('ignores pivots outside the lookback window', () => {
    const { lows, highs, rsi } = twoSwings('low', 90, 85, 25, 32)
    // Earlier pivot at 15 is 25 bars before the end: a 20-bar window drops it.
    expect(findDivergences(lows, highs, rsi, { lookback: 20 })).toEqual([])
  })
  it('handles short and empty input', () => {
    expect(findDivergences([], [], [])).toEqual([])
    expect(findDivergences([1, 2], [2, 3], [50, 50])).toEqual([])
  })
})

describe('crypto-only universe', () => {
  it('keeps COIN perpetuals and drops TradFi perps', () => {
    const info = {
      symbols: [
        { symbol: 'BTCUSDT', underlyingType: 'COIN', contractType: 'PERPETUAL', status: 'TRADING' },
        { symbol: 'NVDAUSDT', underlyingType: 'EQUITY', contractType: 'TRADIFI_PERPETUAL', status: 'TRADING' },
        { symbol: 'XAUUSDT', underlyingType: 'COMMODITY', contractType: 'TRADIFI_PERPETUAL', status: 'TRADING' },
        { symbol: 'OLDUSDT', underlyingType: 'COIN', contractType: 'PERPETUAL', status: 'SETTLING' },
      ],
    }
    const allow = cryptoPerpSet(info)
    expect([...(allow ?? [])]).toEqual(['BTCUSDT'])
    expect(cryptoPerpSet({})).toBeNull()
    const now = Date.now()
    const t = (symbol: string, qv: number) => ({ symbol, quoteVolume: String(qv), priceChangePercent: '1', lastPrice: '1', closeTime: now })
    expect(pickUniverse([t('NVDAUSDT', 9), t('BTCUSDT', 5)], 40, now, allow).map((r) => r.symbol)).toEqual(['BTCUSDT'])
  })
})
