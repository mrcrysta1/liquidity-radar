// features/pro/tools/journalImport: exchange CSV parsing, fill grouping,
// journal conversion and duplicate detection, on realistic fixtures.
import { describe, expect, it } from 'vitest'
import { tradePnl, type Trade } from './journal'
import {
  detectDelimiter,
  dupKey,
  groupFills,
  mapColumns,
  msToLocalInput,
  parseCsv,
  parseNum,
  parseTradeExport,
  parseUtc,
  previewImport,
  toTrade,
  type Fill,
} from './journalImport'

// Binance USDⓈ-M "Trade History" export: two BTC round trips (the second
// scaled in over two fills and out over two), one ETH short, and an open
// SOL long. Fees are negative, quantities carry the coin, rows arrive in a
// random order and one row is junk.
const BINANCE = `Date(UTC),Symbol,Side,Price,Quantity,Amount,Fee,Realized Profit
2026-12-01 10:00:00,BTCUSDT,BUY,100000.0,0.010 BTC,1000.00 USDT,-0.40000000 USDT,0
2026-12-01 12:30:00,BTCUSDT,SELL,101000.0,0.010 BTC,1010.00 USDT,-0.40400000 USDT,10.00000000
2026-12-02 09:00:00,BTCUSDT,BUY,98000.0,0.010 BTC,980.00 USDT,-0.39200000 USDT,0
2026-12-02 09:05:00,BTCUSDT,BUY,96000.0,0.010 BTC,960.00 USDT,-0.38400000 USDT,0
2026-12-02 15:00:00,BTCUSDT,SELL,95000.0,0.010 BTC,950.00 USDT,-0.38000000 USDT,-20.00000000
2026-12-02 15:30:00,BTCUSDT,SELL,95500.0,0.010 BTC,955.00 USDT,-0.38200000 USDT,-15.00000000
2026-12-03 08:00:00,ETHUSDT,SELL,3000.0,1.000 ETH,3000.00 USDT,-1.20000000 USDT,0
2026-12-03 09:00:00,ETHUSDT,BUY,2900.0,1.000 ETH,2900.00 USDT,-1.16000000 USDT,100.00000000
2026-12-04 08:00:00,SOLUSDT,BUY,200.0,5 SOL,1000.00 USDT,-0.40000000 USDT,0
not a date,BTCUSDT,BUY,abc,1,1,0,0
`

// The same shape with a semicolon delimiter, quoted cells and a CRLF ending,
// as spreadsheet re-saves produce; plus a flip (long 1 → sell 3 → short 2).
const SEMI =
  '"Date(UTC)";"Symbol";"Side";"Price";"Quantity";"Amount";"Fee";"Realized Profit"\r\n' +
  '"2026-12-05 10:00:00";"ETHUSDT";"BUY";"3000";"1";"3000";"-1,2";"0"\r\n' +
  '"2026-12-05 11:00:00";"ETHUSDT";"SELL";"3100";"3";"9300";"-3,72";"100"\r\n' +
  '"2026-12-05 12:00:00";"ETHUSDT";"BUY";"3050";"2";"6100";"-2,44";"100"\r\n'

// Bybit "Closed P&L" export.
const BYBIT = `Contracts,Closing Direction,Qty,Entry Price,Exit Price,Closed P&L,Opening Fee,Closing Fee,Exit Type,Trade Time(UTC)
BTCUSDT,Close Long,0.02,100000,101000,20,1.1,1.111,Trade,2026-12-10 14:00:00
ETHUSDT,Close Short,1,3000,3100,-100,1.65,1.705,Trade,2026-12-11 09:30:00
`

const utc = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16), +(s.slice(17, 19) || 0))

describe('csv primitives', () => {
  it('detects the delimiter and honours quotes, doubled quotes and newlines in cells', () => {
    expect(detectDelimiter('a,b;c,d')).toBe(',')
    expect(detectDelimiter('a;b;c')).toBe(';')
    expect(detectDelimiter('a\tb')).toBe('\t')
    expect(parseCsv('x,y\n"a, b","say ""hi""\nthere"\n')).toEqual([
      ['x', 'y'],
      ['a, b', 'say "hi"\nthere'],
    ])
    expect(parseCsv('﻿a;b\r\n1;2\r\n\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('reads numbers with units, signs, thousands separators and exponents', () => {
    expect(parseNum('-0.40000000 USDT')).toBe(-0.4)
    expect(parseNum('0.010 BTC')).toBe(0.01)
    expect(parseNum('1,234.5')).toBe(1234.5)
    expect(parseNum('1.2e-3')).toBe(0.0012)
    expect(parseNum('abc')).toBeNaN()
    expect(parseNum('')).toBeNaN()
  })

  it('parses export timestamps as UTC, plus ISO and epoch forms', () => {
    expect(parseUtc('2026-12-01 10:00:00')).toBe(Date.UTC(2026, 11, 1, 10))
    expect(parseUtc('2026/12/01 10:00')).toBe(Date.UTC(2026, 11, 1, 10))
    expect(parseUtc('2026-12-01T10:00:00Z')).toBe(Date.UTC(2026, 11, 1, 10))
    expect(parseUtc('1764583200000')).toBe(1764583200000)
    expect(parseUtc('1764583200')).toBe(1764583200000)
    expect(parseUtc('not a date')).toBeNaN()
  })

  it('maps column-name variants', () => {
    const m = mapColumns(['Time', 'Pair', 'Direction', 'Avg Price', 'Filled', 'Commission', 'Realized PnL'])
    expect(m).toMatchObject({ date: 0, symbol: 1, side: 2, price: 3, qty: 4, fee: 5, pnl: 6, feeCols: [5] })
    const b = mapColumns(['Contracts', 'Closing Direction', 'Qty', 'Entry Price', 'Exit Price', 'Closed P&L', 'Opening Fee', 'Closing Fee', 'Trade Time'])
    expect(b).toMatchObject({ symbol: 0, closeDir: 1, qty: 2, entry: 3, exit: 4, pnl: 5, date: 8, feeCols: [6, 7] })
    expect(b.price).toBeUndefined()
  })
})

describe('groupFills', () => {
  const fill = (p: Partial<Fill>): Fill => ({ t: 0, symbol: 'X', side: 'buy', price: 1, qty: 1, fee: 0, realized: 0, ...p })

  it('builds round trips with entry / exit VWAPs and leaves the open tail open', () => {
    const trades = groupFills([
      fill({ t: 1, price: 100, qty: 1 }),
      fill({ t: 2, price: 110, qty: 1 }),
      fill({ t: 3, side: 'sell', price: 120, qty: 2, fee: 1, realized: 30 }),
      fill({ t: 4, side: 'sell', price: 120, qty: 1 }), // a new short
    ])
    expect(trades).toHaveLength(2)
    expect(trades[0]).toMatchObject({ side: 'long', entryT: 1, exitT: 3, entry: 105, exit: 120, size: 2, fees: 1, exchangePnl: 30, fills: 3 })
    expect(trades[1]).toMatchObject({ side: 'short', entryT: 4, exitT: null, exit: null, entry: 120, size: 1, fills: 1 })
  })

  it('a flip closes the old trade and opens the opposite one with the remainder', () => {
    const trades = groupFills([fill({ t: 1, price: 100, qty: 1 }), fill({ t: 2, side: 'sell', price: 110, qty: 3, fee: 3, realized: 10 }), fill({ t: 3, price: 105, qty: 2 })])
    expect(trades).toHaveLength(2)
    expect(trades[0]).toMatchObject({ side: 'long', entry: 100, exit: 110, size: 1, fees: 3, exchangePnl: 10 })
    expect(trades[1]).toMatchObject({ side: 'short', entryT: 2, entry: 110, exit: 105, size: 2, exitT: 3, fees: 0 })
  })

  it('keeps symbols apart and tolerates float dust', () => {
    const trades = groupFills([
      fill({ t: 1, symbol: 'A', price: 10, qty: 0.1 }),
      fill({ t: 2, symbol: 'B', price: 20, qty: 0.2 }),
      fill({ t: 3, symbol: 'A', side: 'sell', price: 11, qty: 0.1 }),
      fill({ t: 4, symbol: 'B', side: 'sell', price: 19, qty: 0.1 }),
      fill({ t: 5, symbol: 'B', side: 'sell', price: 19, qty: 0.1 }),
    ])
    expect(trades.map((t) => [t.symbol, t.exit])).toEqual([
      ['A', 11],
      ['B', 19],
    ])
  })
})

describe('parseTradeExport', () => {
  it('Binance fills: groups, sums fees, keeps the exchange PnL and counts skipped rows', () => {
    const p = parseTradeExport(BINANCE)
    expect(p.format).toBe('fills')
    expect(p.source).toBe('Binance')
    expect(p.rows).toBe(10)
    expect(p.skipped).toBe(1)
    expect(p.trades.map((t) => [t.symbol, t.side, t.exit == null ? 'open' : 'closed'])).toEqual([
      ['BTCUSDT', 'long', 'closed'],
      ['BTCUSDT', 'long', 'closed'],
      ['ETHUSDT', 'short', 'closed'],
      ['SOLUSDT', 'long', 'open'],
    ])
    const [a, b, e, s] = p.trades
    expect(a).toMatchObject({ entryT: utc('2026-12-01 10:00:00'), exitT: utc('2026-12-01 12:30:00'), entry: 100000, exit: 101000, size: 0.01, exchangePnl: 10 })
    expect(a.fees).toBeCloseTo(0.804, 6)
    expect(b.entry).toBe(97000)
    expect(b.exit).toBe(95250)
    expect(b.size).toBeCloseTo(0.02)
    expect(b.exchangePnl).toBe(-35)
    expect(b.fills).toBe(4)
    expect(e).toMatchObject({ entry: 3000, exit: 2900, size: 1, exchangePnl: 100 })
    expect(s).toMatchObject({ entry: 200, size: 5, exit: null, exitT: null })
  })

  it('semicolon + quoted + decimal-comma fees + a flip', () => {
    const p = parseTradeExport(SEMI)
    expect(p.format).toBe('fills')
    expect(p.skipped).toBe(0)
    expect(p.trades).toHaveLength(2)
    expect(p.trades[0]).toMatchObject({ side: 'long', entry: 3000, exit: 3100, size: 1, exchangePnl: 100 })
    expect(p.trades[1]).toMatchObject({ side: 'short', entry: 3100, exit: 3050, size: 2, exchangePnl: 100 })
    // "-1,2" is a decimal comma, not thousands: it reads as 1.2 (abs).
    expect(p.trades[0].fees).toBeCloseTo(1.2 + 3.72, 6)
  })

  it('Bybit closed positions: one trade per row, both fee columns summed', () => {
    const p = parseTradeExport(BYBIT)
    expect(p.format).toBe('closed')
    expect(p.source).toBe('Bybit')
    expect(p.trades).toHaveLength(2)
    expect(p.trades[0]).toMatchObject({ symbol: 'BTCUSDT', side: 'long', entry: 100000, exit: 101000, size: 0.02, exchangePnl: 20, entryT: utc('2026-12-10 14:00:00') })
    expect(p.trades[0].fees).toBeCloseTo(2.211)
    expect(p.trades[1]).toMatchObject({ symbol: 'ETHUSDT', side: 'short', exchangePnl: -100 })
  })

  it('rejects files that are not a trade export', () => {
    expect(() => parseTradeExport('a,b\n1,2')).toThrow(/Unrecognised columns/)
    expect(() => parseTradeExport('Date(UTC),Symbol\n')).toThrow(/no data rows/)
  })
})

describe('toTrade / preview', () => {
  it('converts to a journal trade whose computed PnL matches the exchange within fees', () => {
    const p = parseTradeExport(BINANCE)
    const t = toTrade(p.trades[0], 'Binance')
    expect(t).toMatchObject({ symbol: 'BTCUSDT', side: 'long', entry: 100000, exit: 101000, size: 0.01, stop: null, setup: '', emotion: '' })
    expect(t.date).toBe(msToLocalInput(utc('2026-12-01 10:00:00')))
    expect(t.exitDate).toBe(msToLocalInput(utc('2026-12-01 12:30:00')))
    expect(t.notes).toMatch(/Imported from Binance \(2 fills\); exchange PnL 10.00/)
    // Binance's Realized Profit is before fees: PnL − fees.
    expect(tradePnl(t)).toBeCloseTo(10 - 0.804, 6)
    const open = toTrade(p.trades[3], 'Binance')
    expect(open.exit).toBeNull()
    expect(open.exitDate).toBeNull()
  })

  it('flags duplicates against the journal and within the file, by symbol + times + size', () => {
    const p = parseTradeExport(BINANCE)
    const existing: Trade[] = [toTrade(p.trades[1], 'Binance')]
    const rows = previewImport(p, existing, 'Binance')
    expect(rows.map((r) => r.duplicate)).toEqual([false, true, false, false])
    expect(dupKey(rows[1].trade)).toBe(dupKey(existing[0]))
    // The same file twice in one preview: the second copy is the duplicate.
    const twice = previewImport({ ...p, trades: [p.trades[0], p.trades[0]] }, [], 'Binance')
    expect(twice.map((r) => r.duplicate)).toEqual([false, true])
    // A different size is a different trade.
    expect(dupKey({ ...existing[0], size: 0.03 })).not.toBe(dupKey(existing[0]))
  })

  it('msToLocalInput is the inverse of the date the journal form stores', () => {
    const ms = utc('2026-12-01 10:00:00')
    const local = msToLocalInput(ms)
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    expect(new Date(local).getTime()).toBe(ms)
  })
})
