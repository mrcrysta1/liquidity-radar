// Pro Desk / Macro: the cycle, premium and change math, plus the parsers that
// must drop bad fields instead of turning them into zeros.
import { describe, expect, it } from 'vitest'
import {
  changeOverDays,
  coinbasePremium,
  linePoints,
  mayerMultiple,
  mayerZone,
  mergeKlineCloses,
  pctChange,
  piCycle,
  piZone,
  premiumRead,
  pushRolling,
  seriesRange,
  sma,
  supplyPct,
  week200Multiple,
  week200Zone,
} from './macroMath'
import {
  parseDex,
  parseGlobal,
  parsePrice,
  parseSectors,
  parseStableChart,
  parseStables,
  parseTreasuries,
  stableSupply,
} from './macroParse'

const DAY = 86_400_000

describe('macroMath', () => {
  it('sma averages the last n values and needs enough history', () => {
    expect(sma([1, 2, 3, 4], 2)).toBe(3.5)
    expect(sma([1, 2, 3, 4], 4)).toBe(2.5)
    expect(sma([1, 2], 3)).toBeNull()
    expect(sma([1, 2], 0)).toBeNull()
  })

  it('pctChange rejects a missing or non-positive base', () => {
    expect(pctChange(110, 100)).toBeCloseTo(10)
    expect(pctChange(90, 100)).toBeCloseTo(-10)
    expect(pctChange(1, 0)).toBeNull()
    expect(pctChange(1, null)).toBeNull()
    expect(pctChange(NaN, 1)).toBeNull()
  })

  it('coinbasePremium is Coinbase over Binance in percent, with a plain read', () => {
    expect(coinbasePremium(100_100, 100_000)).toBeCloseTo(0.1)
    expect(coinbasePremium(99_950, 100_000)).toBeCloseTo(-0.05)
    expect(premiumRead(0.12).tone).toBe('up')
    expect(premiumRead(0.05).label).toBe('Mild US premium')
    expect(premiumRead(0).tone).toBe('flat')
    expect(premiumRead(-0.05).label).toBe('Mild US discount')
    expect(premiumRead(-0.2).label).toBe('Strong US selling')
  })

  it('pushRolling keeps only the newest items', () => {
    expect(pushRolling([1, 2, 3], 4, 3)).toEqual([2, 3, 4])
    expect(pushRolling([], 1, 3)).toEqual([1])
  })

  it('piCycle compares the 111DMA with 2x the 350DMA', () => {
    // Flat at 100: 111DMA = 100, 2x350DMA = 200, so the fast line is 50% below.
    const flat = Array.from({ length: 350 }, () => 100)
    const p = piCycle(flat)!
    expect(p.ma111).toBe(100)
    expect(p.ma350x2).toBe(200)
    expect(p.distPct).toBeCloseTo(-50)
    expect(piCycle(flat.slice(1))).toBeNull()
    // 239 days at 100 then 111 days at 700: 111DMA = 700, 2x350DMA ~ 580.6 -> crossed.
    const pump = [
      ...Array.from({ length: 239 }, () => 100),
      ...Array.from({ length: 111 }, () => 700),
    ]
    const q = piCycle(pump)!
    const x2 = ((239 * 100 + 111 * 700) / 350) * 2
    expect(q.ma111).toBeCloseTo(700)
    expect(q.ma350x2).toBeCloseTo(x2)
    expect(q.distPct).toBeCloseTo((700 / x2 - 1) * 100)
    expect(piZone(q.distPct).tone).toBe('down')
    expect(piZone(-5).tone).toBe('warn')
    expect(piZone(-40).tone).toBe('flat')
  })

  it('Mayer and 200-week multiples divide the last close by the SMA', () => {
    const closes = [...Array.from({ length: 199 }, () => 100), 300]
    const m = mayerMultiple(closes)!
    expect(m.ma).toBeCloseTo(101)
    expect(m.multiple).toBeCloseTo(300 / 101)
    expect(mayerMultiple(closes.slice(1))).toBeNull()
    expect(week200Multiple(closes)).toBeNull()
    const long = Array.from({ length: 1400 }, () => 50)
    expect(week200Multiple(long)!.multiple).toBe(1)
    expect(mayerZone(0.7).tone).toBe('up')
    expect(mayerZone(1.2).tone).toBe('flat')
    expect(mayerZone(2).tone).toBe('warn')
    expect(mayerZone(2.5).tone).toBe('down')
    expect(week200Zone(0.9).tone).toBe('up')
    expect(week200Zone(3).tone).toBe('warn')
  })

  it('changeOverDays finds the newest point at least n days back', () => {
    const pts = [0, 10, 20, 31, 35].map((d, i) => ({ t: d * DAY, v: 100 + i * 10 }))
    const c = changeOverDays(pts, 30)!
    // last = day 35 (140); newest point <= day 5 is day 0 (100).
    expect(c.prev).toBe(100)
    expect(c.delta).toBe(40)
    expect(c.pct).toBeCloseTo(40)
    expect(changeOverDays(pts, 100)).toBeNull()
    expect(changeOverDays(pts.slice(0, 1), 1)).toBeNull()
  })

  it('supplyPct is a share of 21M', () => {
    expect(supplyPct(855_000)).toBeCloseTo(4.071, 3)
  })

  it('mergeKlineCloses dedupes pages and sorts oldest first', () => {
    const older = [
      [1, '0', '0', '0', '10'],
      [2, '0', '0', '0', '20'],
    ]
    const recent = [[2, '0', '0', '0', '21'], [3, '0', '0', '0', '30'], 'junk', [4, 0, 0, 0, 'x']]
    expect(mergeKlineCloses(older, recent)).toEqual([10, 21, 30])
  })

  it('seriesRange pads a flat line and linePoints spans the box', () => {
    expect(seriesRange([])).toBeNull()
    const r = seriesRange([5, 5])!
    expect(r.hi).toBeGreaterThan(r.lo)
    expect(linePoints([0, 10], 100, 50)).toBe('0.0,50.0 100.0,0.0')
    expect(linePoints([1], 100, 50)).toBe('')
  })
})

describe('macroParse', () => {
  it('parseStables keeps USD pegs only, sorted, with 1d/7d/30d changes', () => {
    const raw = {
      peggedAssets: [
        { name: 'Small', symbol: 'SML', pegType: 'peggedUSD', circulating: { peggedUSD: 10 } },
        {
          name: 'Tether',
          symbol: 'USDT',
          pegType: 'peggedUSD',
          circulating: { peggedUSD: 110 },
          circulatingPrevDay: { peggedUSD: 100 },
          circulatingPrevWeek: { peggedUSD: 0 },
        },
        { name: 'Euro', symbol: 'EURC', pegType: 'peggedEUR', circulating: { peggedEUR: 999 } },
        { name: 'Bad', symbol: 'BAD', pegType: 'peggedUSD', circulating: {} },
      ],
    }
    const rows = parseStables(raw)
    expect(rows.map((r) => r.symbol)).toEqual(['USDT', 'SML'])
    expect(rows[0].d1).toBeCloseTo(10)
    expect(rows[0].d7).toBeNull()
    expect(rows[0].d30).toBeNull()
    expect(parseStables(null)).toEqual([])
  })

  it('parseStableChart sums every peg and stableSupply slices 180 days', () => {
    const raw = Array.from({ length: 200 }, (_, i) => ({
      date: String(i * 86_400),
      totalCirculatingUSD: { peggedUSD: 100 + i, peggedEUR: 1 },
    }))
    const pts = parseStableChart(raw)
    expect(pts).toHaveLength(200)
    expect(pts[0]).toEqual({ t: 0, v: 101 })
    const s = stableSupply(pts)!
    expect(s.series).toHaveLength(181)
    expect(s.now).toBe(300)
    expect(s.chg30!.prev).toBe(270)
    expect(stableSupply([])).toBeNull()
  })

  it('parseTreasuries sorts companies and computes share of 21M', () => {
    const t = parseTreasuries({
      total_holdings: 2_100_000,
      total_value_usd: 5,
      companies: [
        { name: 'B', symbol: 'B', total_holdings: 10 },
        { name: 'A', symbol: 'A', total_holdings: 1000, total_current_value_usd: 9 },
        { name: 'X', total_holdings: 'nope' },
      ],
    })!
    expect(t.pctSupply).toBeCloseTo(10)
    expect(t.rows.map((r) => r.name)).toEqual(['A', 'B'])
    expect(t.rows[1].usd).toBeNull()
    expect(parseTreasuries({ companies: [] })).toBeNull()
  })

  it('parseGlobal, parseSectors, parseDex and parsePrice read the real field names', () => {
    const g = parseGlobal({
      data: {
        total_market_cap: { usd: 2e12 },
        market_cap_change_percentage_24h_usd: -1.5,
        market_cap_percentage: { btc: 55, eth: 10 },
        updated_at: 100,
      },
    })!
    expect(g).toEqual({ mcap: 2e12, chg24: -1.5, btcDom: 55, ethDom: 10, updated: 100_000 })
    expect(parseGlobal({ data: {} })).toBeNull()

    const s = parseSectors([
      { name: 'Tiny', market_cap: 1e6, market_cap_change_24h: 50 },
      { name: 'Up', market_cap: 1e9, market_cap_change_24h: 5, volume_24h: 1 },
      { name: 'Down', market_cap: 1e9, market_cap_change_24h: -5 },
      { name: 'Null', market_cap: 1e9, market_cap_change_24h: null },
    ])
    expect(s.map((x) => x.name)).toEqual(['Up', 'Down'])

    expect(parseDex({ total24h: 7e9, change_1d: 26.1, total7d: 4e10 })).toEqual({
      total24h: 7e9,
      chg1d: 26.1,
      total7d: 4e10,
      chg7d: null,
    })
    expect(parseDex({})).toBeNull()

    expect(parsePrice({ price: '47115.59' })).toBe(47115.59)
    expect(parsePrice({ price: '0' })).toBeNull()
    expect(parsePrice('x')).toBeNull()
  })
})
