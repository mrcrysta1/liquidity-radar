import { describe, expect, it } from 'vitest'
import {
  PAGE_SIZE,
  addSnapshot,
  aprPct,
  basisPct,
  filterRows,
  fmtCountdown,
  fmtPrice,
  mergeRows,
  normBase,
  pageCount,
  pageOf,
  parseBybit,
  parseFundingInfo,
  parseHl,
  parsePremium,
  parseTicker24,
  pickBaseline,
  rate8hPct,
  snapshotOf,
  sortRows,
  venueLookup,
} from './perpMath'
import type { PerpRow, Sources } from './perpMath'

const H = 3_600_000

describe('funding and basis', () => {
  it('normalises funding to 8h and APR', () => {
    expect(rate8hPct(0.0001, 8)).toBeCloseTo(0.01)
    expect(rate8hPct(0.0001, 4)).toBeCloseTo(0.02)
    expect(aprPct(0.0001, 8)).toBeCloseTo(10.95)
    expect(aprPct(0.0001, 4)).toBeCloseTo(21.9)
  })
  it('computes basis vs index', () => {
    expect(basisPct(101, 100)).toBeCloseTo(1)
    expect(basisPct(99, 100)).toBeCloseTo(-1)
    expect(basisPct(1, 0)).toBeNaN()
  })
})

describe('parsers', () => {
  it('reads premiumIndex, tickers and fundingInfo', () => {
    const p = parsePremium([{ symbol: 'BTCUSDT', markPrice: '47646.9', indexPrice: '47673.0', lastFundingRate: '0.00009398', nextFundingTime: 1798099200000 }, { bad: 1 }])
    expect(p.get('BTCUSDT')).toEqual({ mark: 47646.9, index: 47673, rate: 0.00009398, next: 1798099200000 })
    expect(p.size).toBe(1)
    const t = parseTicker24([{ symbol: 'BTCUSDT', lastPrice: '47646.90', priceChangePercent: '0.954', quoteVolume: '9572423016.38' }])
    expect(t.get('BTCUSDT')).toEqual({ last: 47646.9, chg24: 0.954, vol24: 9572423016.38 })
    expect(parseFundingInfo([{ symbol: 'GTCUSDT', fundingIntervalHours: 4 }, { symbol: 'X', fundingIntervalHours: 0 }])).toEqual(new Map([['GTCUSDT', 4]]))
    expect(parsePremium(null).size).toBe(0)
  })
  it('reads Bybit, preferring one-sided OI', () => {
    const raw = {
      result: {
        list: [
          { symbol: 'BTCUSDT', lastPrice: '110', prevPrice1h: '100', openInterestValue: '200', singleOpenInterestValue: '100', turnover24h: '500' },
          { symbol: 'ETHUSDT', lastPrice: '10', prevPrice1h: '', openInterestValue: '80', turnover24h: '40' },
        ],
      },
    }
    const m = parseBybit(raw)
    expect(m.get('BTCUSDT')).toEqual({ oiUsd: 100, chg1h: 10, turnover24: 500 })
    expect(m.get('ETHUSDT')?.oiUsd).toBe(80)
    expect(m.get('ETHUSDT')?.chg1h).toBeNaN()
    expect(parseBybit({}).size).toBe(0)
  })
  it('reads Hyperliquid OI in USD and skips delisted coins', () => {
    const raw = [
      { universe: [{ name: 'BTC' }, { name: 'MATIC', isDelisted: true }, { name: 'kPEPE' }] },
      [{ openInterest: '2', markPx: '50000' }, { openInterest: '9', markPx: '1' }, { openInterest: '1000', markPx: '0.01' }],
    ]
    expect(parseHl(raw)).toEqual(new Map([['BTCUSDT', 100000], ['kPEPEUSDT', 10]]))
    expect(parseHl({}).size).toBe(0)
  })
})

describe('symbol matching', () => {
  it('strips contract-size markers', () => {
    expect(normBase('1000PEPEUSDT')).toBe('PEPE')
    expect(normBase('10000SATSUSDT')).toBe('SATS')
    expect(normBase('SHIB1000USDT')).toBe('SHIB')
    expect(normBase('1MBABYDOGEUSDT')).toBe('BABYDOGE')
    expect(normBase('kPEPEUSDT')).toBe('PEPE')
    expect(normBase('1INCHUSDT')).toBe('1INCH')
    expect(normBase('BTCUSDT')).toBe('BTC')
  })
  it('matches exact first, normalised only when unambiguous', () => {
    const venue = new Map([['SHIB1000USDT', 1], ['1000CATUSDT', 2], ['TURBO1USDT', 9]])
    const look = venueLookup(venue, ['1000SHIBUSDT', 'CATUSDT', '1000CATUSDT'])
    expect(look('1000SHIBUSDT')).toBe(1)
    expect(look('1000CATUSDT')).toBe(2)
    // CAT and 1000CAT are different coins on Binance: no fuzzy match for CAT.
    expect(look('CATUSDT')).toBeUndefined()
  })
})

const sources = (over: Partial<Sources> = {}): Sources => ({
  universe: new Set(['BTCUSDT', 'GTCUSDT', '1000PEPEUSDT']),
  premium: new Map([
    ['BTCUSDT', { mark: 101, index: 100, rate: 0.0001, next: 5 * H }],
    ['GTCUSDT', { mark: 1, index: 1, rate: -0.0002, next: 6 * H }],
  ]),
  ticker: new Map([
    ['BTCUSDT', { last: 101, chg24: 2, vol24: 1000 }],
    ['GTCUSDT', { last: 1, chg24: -8, vol24: 10 }],
    ['1000PEPEUSDT', { last: 0.01, chg24: 1, vol24: 50 }],
    ['TSLAUSDT', { last: 300, chg24: 1, vol24: 1e9 }],
    ['BTCUSDC', { last: 101, chg24: 2, vol24: 1e9 }],
  ]),
  intervals: new Map([['GTCUSDT', 4]]),
  bybit: new Map([['BTCUSDT', { oiUsd: 500, chg1h: 0.5, turnover24: 1500 }]]),
  hl: new Map([['BTCUSDT', 300], ['kPEPEUSDT', 20]]),
  ...over,
})

describe('mergeRows', () => {
  it('builds one row per crypto USDT perp, NaN where a venue is missing', () => {
    const rows = mergeRows(sources(), new Map([['BTCUSDT', 400]]))
    expect(rows.map((r) => r.symbol)).toEqual(['BTCUSDT', 'GTCUSDT', '1000PEPEUSDT'])
    const btc = rows[0]
    expect(btc.base).toBe('BTC')
    expect(btc.fund8h).toBeCloseTo(0.01)
    expect(btc.apr).toBeCloseTo(10.95)
    expect(btc.basis).toBeCloseTo(1)
    expect(btc.bybitOi).toBe(500)
    expect(btc.hlOi).toBe(300)
    expect(btc.oiChg).toBeCloseTo(25)
    expect(btc.volOi).toBeCloseTo(3)
    expect(btc.chg1h).toBe(0.5)
    const gtc = rows[1]
    expect(gtc.intervalH).toBe(4)
    expect(gtc.fund8h).toBeCloseTo(-0.04)
    expect(gtc.bybitOi).toBeNaN()
    expect(gtc.oiChg).toBeNaN()
    const pepe = rows[2]
    expect(pepe.hlOi).toBe(20)
    expect(pepe.apr).toBeNaN()
    expect(pepe.nextFunding).toBeNaN()
  })
  it('without a universe keeps every USDT symbol', () => {
    expect(mergeRows(sources({ universe: null })).length).toBe(4)
  })
})

describe('OI snapshots', () => {
  it('adds at most one per hour and prunes after 25h', () => {
    let s = addSnapshot([], { t: 0, oi: { A: 1 } })
    s = addSnapshot(s, { t: 0.5 * H, oi: { A: 2 } })
    expect(s.map((x) => x.t)).toEqual([0])
    s = addSnapshot(s, { t: H, oi: { A: 3 } })
    expect(s.map((x) => x.t)).toEqual([0, H])
    s = addSnapshot(s, { t: 26 * H, oi: { A: 4 } })
    expect(s.map((x) => x.t)).toEqual([H, 26 * H])
  })
  it('picks the oldest snapshot between 1h and 24h old', () => {
    const snaps = [{ t: 0, oi: {} }, { t: 2 * H, oi: {} }, { t: 20 * H, oi: {} }, { t: 25.5 * H, oi: {} }]
    expect(pickBaseline(snaps, 26 * H)?.t).toBe(2 * H)
    expect(pickBaseline([{ t: 0, oi: {} }], 0.5 * H)).toBeNull()
  })
  it('stores rounded positive Bybit OI only', () => {
    const rows = mergeRows(sources())
    expect(snapshotOf(rows, 7)).toEqual({ t: 7, oi: { BTCUSDT: 500 } })
  })
})

const row = (base: string, o: Partial<PerpRow>): PerpRow => ({
  symbol: base + 'USDT', base, price: 1, chg1h: 0, chg24: 0, vol24: 0, fund8h: 0, apr: 0, intervalH: 8, nextFunding: 0,
  bybitOi: Number.NaN, hlOi: Number.NaN, oiChg: Number.NaN, basis: 0, volOi: Number.NaN, ...o,
})

describe('sort / filter / page', () => {
  const rows = [
    row('AAA', { apr: 50, vol24: 5e6, chg24: -12, basis: 0.1 }),
    row('BBB', { apr: -40, vol24: 2e7, chg24: 3, basis: Number.NaN }),
    row('CCC', { apr: 5, vol24: 1e8, chg24: 8, basis: 0.3 }),
    row('DDD', { apr: Number.NaN, vol24: 1e3, chg24: 0 }),
  ]
  it('sorts both ways with NaN last', () => {
    expect(sortRows(rows, { key: 'apr', dir: 'desc' }).map((r) => r.base)).toEqual(['AAA', 'CCC', 'BBB', 'DDD'])
    expect(sortRows(rows, { key: 'apr', dir: 'asc' }).map((r) => r.base)).toEqual(['BBB', 'CCC', 'AAA', 'DDD'])
    expect(sortRows(rows, { key: 'basis', dir: 'desc' }).map((r) => r.base)).toEqual(['CCC', 'AAA', 'DDD', 'BBB'])
    expect(sortRows(rows, { key: 'absChg24', dir: 'desc' })[0].base).toBe('AAA')
    expect(sortRows(rows, { key: 'symbol', dir: 'desc' })[0].base).toBe('DDD')
  })
  it('filters by search, volume and funding', () => {
    const f = (o: object) => filterRows(rows, { q: '', minVol: 0, funding: 'all', ...o }).map((r) => r.base)
    expect(f({ q: 'b' })).toEqual(['BBB'])
    expect(f({ minVol: 1e7 })).toEqual(['BBB', 'CCC'])
    expect(f({ funding: 'pos' })).toEqual(['AAA', 'CCC'])
    expect(f({ funding: 'neg' })).toEqual(['BBB'])
    expect(f({ funding: 'extreme' })).toEqual(['AAA', 'BBB'])
  })
  it('pages 50 at a time and clamps the page', () => {
    const many = Array.from({ length: 120 }, (_, i) => i)
    expect(PAGE_SIZE).toBe(50)
    expect(pageCount(120)).toBe(3)
    expect(pageCount(0)).toBe(1)
    expect(pageOf(many, 2)).toEqual(many.slice(100))
    expect(pageOf(many, 9)).toEqual(many.slice(100))
    expect(pageOf(many, -1)).toEqual(many.slice(0, 50))
  })
})

describe('formatting', () => {
  it('formats price and countdown', () => {
    expect(fmtPrice(47646.9)).toBe('47646.9')
    expect(fmtPrice(2.3241)).toBe('2.324')
    expect(fmtPrice(0.00011263)).toBe('0.00011263')
    expect(fmtPrice(Number.NaN)).toBe('—')
    expect(fmtCountdown(H + 61_000, 0)).toBe('1:01:01')
    expect(fmtCountdown(0, 5000)).toBe('0:00:00')
    expect(fmtCountdown(Number.NaN, 0)).toBe('—')
  })
})
