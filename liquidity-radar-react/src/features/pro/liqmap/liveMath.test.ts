// features/pro/liqmap/liveMath: exchange frame parsing, rolling minute
// totals, tape and biggest print for the Pro Desk live liquidations board.
import { describe, expect, it } from 'vitest'
import {
  addToBook,
  biggest,
  emptyBook,
  filterTape,
  fromBinance,
  fromBybit,
  fromOkx,
  parseOkxInstruments,
  pushTape,
  sumTotals,
  totalsSince,
  type LiveLiq,
} from './liveMath'

// Frames recorded from the live sockets on 2026-12-24.
const BINANCE = {
  e: 'forceOrder',
  E: 1798094967180,
  o: { s: 'ETHUSDT', S: 'SELL', o: 'LIMIT', f: 'IOC', q: '0.019', p: '1534.66', ap: '1540.76', X: 'FILLED', l: '0.019', z: '0.019', T: 1798094966175 },
}
const OKX = {
  arg: { channel: 'liquidation-orders', instType: 'SWAP' },
  data: [
    {
      details: [{ bkLoss: '0', bkPx: '0.21251', ccy: '', posSide: 'short', side: 'buy', sz: '130', ts: '1798094960149' }],
      instFamily: 'INIT-USDT',
      instId: 'INIT-USDT-SWAP',
      instType: 'SWAP',
      uly: 'INIT-USDT',
    },
  ],
}

describe('parsers', () => {
  it('reads a Binance forceOrder (SELL = long liquidated) at the fill price', () => {
    const e = fromBinance(BINANCE)!
    expect(e).toMatchObject({ ex: 'binance', sym: 'ETHUSDT', side: 'long', price: 1540.76, t: 1798094966175 })
    expect(e.usd).toBeCloseTo(1540.76 * 0.019)
    expect(fromBinance({ o: { s: 'X' } })).toBeNull()
  })

  it('reads Bybit allLiquidation (Buy = long liquidated) and skips junk', () => {
    const out = fromBybit({
      topic: 'allLiquidation.BTCUSDT',
      type: 'snapshot',
      ts: 1,
      data: [
        { T: 1798094000000, s: 'BTCUSDT', S: 'Buy', v: '0.5', p: '47000' },
        { T: 1798094000001, s: 'BTCUSDT', S: 'Sell', v: '2', p: '48000' },
        { T: 1798094000002, s: 'BTCUSDT', S: 'Hold', v: '2', p: '48000' },
        { T: 0, s: 'BTCUSDT', S: 'Buy', v: '2', p: '48000' },
      ],
    })
    expect(out.map((e) => [e.side, e.usd])).toEqual([
      ['long', 23500],
      ['short', 96000],
    ])
    expect(fromBybit({ op: 'pong' })).toEqual([])
  })

  it('prices OKX contracts with the instrument spec (linear coins, inverse USD) and skips unknowns', () => {
    const specs = parseOkxInstruments({
      data: [
        { instId: 'INIT-USDT-SWAP', ctVal: '10', ctMult: '1', ctType: 'linear' },
        { instId: 'BTC-USD-SWAP', ctVal: '100', ctMult: '1', ctType: 'inverse' },
        { instId: 'BAD-USDT-SWAP', ctVal: 'x' },
      ],
    })
    expect(specs.size).toBe(2)
    const [e] = fromOkx(OKX, specs)
    expect(e).toMatchObject({ ex: 'okx', sym: 'INITUSDT', side: 'short', price: 0.21251, t: 1798094960149 })
    expect(e.usd).toBeCloseTo(130 * 10 * 0.21251)
    const inv = fromOkx(
      { arg: { channel: 'liquidation-orders' }, data: [{ instId: 'BTC-USD-SWAP', details: [{ bkPx: '47000', sz: '3', side: 'sell', posSide: 'net', ts: '5' }] }] },
      specs,
    )
    expect(inv[0]).toMatchObject({ side: 'long', usd: 300 })
    expect(fromOkx(OKX, new Map())).toEqual([])
    expect(fromOkx({ event: 'subscribe' }, specs)).toEqual([])
  })
})

const liq = (ex: LiveLiq['ex'], side: LiveLiq['side'], usd: number, t: number): LiveLiq => ({ ex, sym: 'BTCUSDT', side, usd, price: 1, t })

describe('rolling totals', () => {
  const NOW = 1_800_000_000_000
  it('sums by exchange and side from a start time, at minute resolution', () => {
    const b = emptyBook()
    addToBook(b, liq('binance', 'long', 100, NOW - 30 * 60_000), NOW)
    addToBook(b, liq('binance', 'short', 50, NOW - 30 * 60_000), NOW)
    addToBook(b, liq('bybit', 'long', 1000, NOW - 3 * 3600_000), NOW)
    addToBook(b, liq('okx', 'short', 7, NOW - 1000), NOW)
    const h1 = totalsSince(b, NOW - 3600_000)
    expect(h1.binance).toEqual({ long: 100, short: 50, n: 2 })
    expect(h1.bybit).toEqual({ long: 0, short: 0, n: 0 })
    expect(sumTotals(h1)).toEqual({ long: 100, short: 57, n: 3 })
    expect(totalsSince(b, NOW - 4 * 3600_000).bybit.long).toBe(1000)
  })
  it('ignores prints older than 24h', () => {
    const b = emptyBook()
    addToBook(b, liq('binance', 'long', 100, NOW - 25 * 3600_000), NOW)
    expect(b.binance.size).toBe(0)
  })
})

describe('tape and biggest', () => {
  it('keeps the tape newest first and capped', () => {
    let tape: LiveLiq[] = []
    tape = pushTape(tape, liq('binance', 'long', 1, 10), 3)
    tape = pushTape(tape, liq('bybit', 'long', 2, 30), 3)
    tape = pushTape(tape, liq('okx', 'long', 3, 20), 3)
    tape = pushTape(tape, liq('okx', 'long', 4, 40), 3)
    expect(tape.map((e) => e.t)).toEqual([40, 30, 20])
  })
  it('filters by min size and count', () => {
    const tape = [5, 50, 500, 5000].map((u, i) => liq('binance', 'short', u, 100 - i))
    expect(filterTape(tape, 50, 2).map((e) => e.usd)).toEqual([50, 500])
  })
  it('tracks the biggest print', () => {
    let big: LiveLiq | null = null
    for (const u of [5, 90, 20]) big = biggest(big, liq('bybit', 'long', u, 1))
    expect(big!.usd).toBe(90)
  })
})
