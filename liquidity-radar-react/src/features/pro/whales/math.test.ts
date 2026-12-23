// features/pro/whales/math: parsing Hyperliquid answers, whale aggregation,
// near-liquidation filter and number formatting. Shapes copied from live
// stats-data / info responses (2026-12).
import { describe, expect, it } from 'vitest'
import {
  aggregateByCoin,
  fmtPct,
  fmtPx,
  fmtUsd,
  isAddress,
  liqDistance,
  nearLiquidation,
  normAddress,
  parseAccount,
  parseFills,
  parseLeaderboard,
  shortAddr,
} from './math'
import type { Position } from './math'

const A1 = '0x85ecf584f25db6f146718b86d493e33c5af72052'
const A2 = '0x' + 'ab'.repeat(20)
const A3 = '0x' + 'cd'.repeat(20)

const lbRow = (addr: string, av: string, weekVlm: string, name: string | null = null) => ({
  ethAddress: addr,
  accountValue: av,
  windowPerformances: [
    ['day', { pnl: '-1151922.96', roi: '-0.0208', vlm: '1048275887.9' }],
    ['week', { pnl: '-236153.57', roi: '-0.0035', vlm: weekVlm }],
    ['month', { pnl: '3929253.56', roi: '0.0574', vlm: '42650158138.9' }],
    ['allTime', { pnl: '5678464.59', roi: '0.0421', vlm: '334727315657.3' }],
  ],
  prize: 0,
  displayName: name,
})

const pos = (coin: string, szi: string, value: string, liq: string | null, entry = '100') => ({
  type: 'oneWay',
  position: {
    coin,
    szi,
    leverage: { type: 'cross', value: 3 },
    entryPx: entry,
    positionValue: value,
    unrealizedPnl: '-35.2',
    liquidationPx: liq,
    marginUsed: '139522.07',
  },
})

const account = (positions: unknown[]) => ({
  marginSummary: { accountValue: '381095.75', totalNtlPos: '629737.79', totalRawUsd: '1', totalMarginUsed: '209912.59' },
  withdrawable: '138980.38',
  assetPositions: positions,
  time: 1798057889490,
})

const P = (over: Partial<Position>): Position => ({
  coin: 'BTC',
  side: 'long',
  size: 1,
  notional: 100,
  entry: 100,
  mark: 100,
  liq: null,
  leverage: 1,
  levType: 'cross',
  upnl: 0,
  margin: 0,
  ...over,
})

describe('whales math', () => {
  it('parseLeaderboard keeps the top n weekly-active wallets by account value', () => {
    const raw = {
      leaderboardRows: [
        lbRow(A1, '52346298.46', '5094843395.5', 'Big'),
        lbRow(A2, '99999999999', '0'), // vault-like: biggest balance, no trading
        lbRow(A3.toUpperCase().replace('0X', '0x'), '100', '10'),
        { ethAddress: 'nope', accountValue: '5' },
        null,
      ],
    }
    const rows = parseLeaderboard(raw, 100)
    expect(rows.map((r) => r.address)).toEqual([A1, A3])
    expect(rows[0]).toMatchObject({ name: 'Big', accountValue: 52346298.46 })
    expect(rows[0].pnl.month).toBeCloseTo(3929253.56)
    expect(rows[0].roi.day).toBeCloseTo(-0.0208)
    expect(parseLeaderboard(raw, 1)).toHaveLength(1)
    expect(parseLeaderboard(null)).toEqual([])
    expect(parseLeaderboard({ leaderboardRows: 'x' })).toEqual([])
  })

  it('parseAccount reads positions, derives mark and side, sorts by notional', () => {
    const a = parseAccount(
      account([
        pos('ETH', '-45.3418', '68869.66', '9360.52', '1517.73'),
        pos('BTC', '-8.86436', '418566.21', '87626.53', '47215.0'),
        pos('SOL', '40.56', '2406.83', null),
        pos('ZERO', '0', '0', null),
      ]),
    )!
    expect(a.accountValue).toBeCloseTo(381095.75)
    expect(a.withdrawable).toBeCloseTo(138980.38)
    expect(a.positions.map((p) => p.coin)).toEqual(['BTC', 'ETH', 'SOL'])
    const btc = a.positions[0]
    expect(btc).toMatchObject({ side: 'short', leverage: 3, levType: 'cross', liq: 87626.53, entry: 47215 })
    expect(btc.size).toBeCloseTo(8.86436)
    expect(btc.mark).toBeCloseTo(418566.21 / 8.86436)
    expect(a.positions[2]).toMatchObject({ side: 'long', liq: null })
    expect(parseAccount({})).toBeNull()
    expect(parseAccount(null)).toBeNull()
  })

  it('parseFills maps side, sorts newest first and caps the count', () => {
    const f = (t: number, side: string) => ({ coin: 'ETH', px: '2309.1', sz: '8.9713', side, time: t, dir: 'Close Long', closedPnl: '19.19', fee: '-0.62', hash: '0x' + t })
    const out = parseFills([f(1, 'A'), f(3, 'B'), f(2, 'A'), { bad: 1 }], 2)
    expect(out.map((x) => x.time)).toEqual([3, 2])
    expect(out[0]).toMatchObject({ side: 'buy', px: 2309.1, size: 8.9713, closedPnl: 19.19, fee: -0.62, dir: 'Close Long' })
    expect(parseFills('x')).toEqual([])
  })

  it('aggregateByCoin sums long/short notional and counts wallets', () => {
    const out = aggregateByCoin([
      { address: A1, positions: [P({ coin: 'BTC', side: 'long', notional: 300 }), P({ coin: 'ETH', side: 'short', notional: 50 })] },
      { address: A2, positions: [P({ coin: 'BTC', side: 'short', notional: 100 })] },
      { address: A3, positions: [] },
    ])
    expect(out.map((c) => c.coin)).toEqual(['BTC', 'ETH'])
    expect(out[0]).toEqual({ coin: 'BTC', long: 300, short: 100, net: 200, bias: 0.5, whales: 2 })
    expect(out[1]).toEqual({ coin: 'ETH', long: 0, short: 50, net: -50, bias: -1, whales: 1 })
    expect(aggregateByCoin([])).toEqual([])
  })

  it('liqDistance is positive while safe for both sides', () => {
    expect(liqDistance({ side: 'long', mark: 100, liq: 96 })).toBeCloseTo(0.04)
    expect(liqDistance({ side: 'short', mark: 100, liq: 103 })).toBeCloseTo(0.03)
    expect(liqDistance({ side: 'long', mark: 100, liq: null })).toBeNull()
    expect(liqDistance({ side: 'long', mark: 0, liq: 50 })).toBeNull()
  })

  it('nearLiquidation keeps positions within pct of mark, closest first', () => {
    const out = nearLiquidation(
      [
        {
          address: A1,
          positions: [
            P({ coin: 'BTC', side: 'long', mark: 100, liq: 96 }), // 4% -> in
            P({ coin: 'ETH', side: 'short', mark: 100, liq: 150 }), // 50% -> out
            P({ coin: 'SOL', liq: null }),
          ],
        },
        { address: A2, positions: [P({ coin: 'DOGE', side: 'short', mark: 100, liq: 101 })] }, // 1% -> in
      ],
      0.05,
    )
    expect(out.map((p) => [p.address, p.coin])).toEqual([
      [A2, 'DOGE'],
      [A1, 'BTC'],
    ])
    expect(out[0].dist).toBeCloseTo(0.01)
  })

  it('addresses are validated and normalised', () => {
    expect(isAddress(A1)).toBe(true)
    expect(isAddress('0x123')).toBe(false)
    expect(normAddress('  ' + A1.toUpperCase().replace('0X', '0x') + ' ')).toBe(A1)
    expect(normAddress('hello')).toBeNull()
    expect(shortAddr(A1)).toBe('0x85ec…2052')
  })

  it('formats USD, percent and price', () => {
    expect(fmtUsd(52346298.46)).toBe('$52.35M')
    expect(fmtUsd(-1151922.96, true)).toBe('-$1.15M')
    expect(fmtUsd(3929253.56, true)).toBe('+$3.93M')
    expect(fmtUsd(13412828973)).toBe('$13.41B')
    expect(fmtUsd(789_400)).toBe('$789.4K')
    expect(fmtUsd(12.345)).toBe('$12.35')
    expect(fmtUsd(null)).toBe('—')
    expect(fmtPct(0.0574, true)).toBe('+5.74%')
    expect(fmtPct(-0.0208)).toBe('-2.08%')
    expect(fmtPct(null)).toBe('—')
    expect(fmtPx(87626.5327)).toBe('87,626.5')
    expect(fmtPx(2.34567)).toBe('2.346')
    expect(fmtPx(0.000123456)).toBe('0.0001235')
    expect(fmtPx(null)).toBe('—')
  })
})
