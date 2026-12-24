// Hand-computed numbers for the broker's margin model and the live-bar order hold.
import { describe, expect, it } from 'vitest'
import { createBroker, DEFAULT_STRATEGY } from './strategy'
import type { Broker, BrokerBar, StrategyConfig } from './strategy'

const flat = (i: number, p: number): BrokerBar => ({ t: i * 60000, o: p, h: p, l: p, c: p })
const run = (bars: BrokerBar[], cfg: Partial<StrategyConfig>, place: (b: Broker, i: number) => void, forming = false) => {
  const b = createBroker({ ...DEFAULT_STRATEGY, mintick: 1, ...cfg }, bars, { forming })
  bars.forEach((_, i) => {
    b.beginBar(i)
    place(b, i)
    b.endBar(i)
  })
  return b
}
const longAt0 = (qty: number) => (b: Broker, i: number) => {
  if (i === 0) b.entry({ id: 'L', side: 1, qty })
}

describe('margin calls (TradingView stepwise rule)', () => {
  it('closes 4× the contracts needed to cover the shortfall, oldest first', () => {
    // 10 long at 10, capital 50, margin 50 %. Close 8: equity 30, margin 40,
    // available −10, loss −20, cover trunc(20 / 8) = 2 → 8 contracts close.
    const rep = run([flat(0, 10), flat(1, 10), flat(2, 8), flat(3, 9)], { initialCapital: 50, marginLong: 50 }, longAt0(10)).report()
    expect(rep.trades.map((t) => [t.qty, t.exitId ?? null, t.exitPrice ?? null, t.profit])).toEqual([
      [8, 'Margin call', 8, -16],
      [2, null, null, -2],
    ])
    expect(rep.summary.marginCalls).toBe(1)
    // Bar 2: 50 − 16 realised − 4 open; bar 3: the 2 left are marked at 9.
    expect(rep.equity).toEqual([50, 50, 30, 32])
  })
  it('closes the whole position when 4× the cover exceeds it', () => {
    // Close 5: equity 0, margin 25, available −25, loss −50, cover 10 → 40, capped at 10.
    const rep = run([flat(0, 10), flat(1, 10), flat(2, 5)], { initialCapital: 50, marginLong: 50 }, longAt0(10)).report()
    expect(rep.trades).toHaveLength(1)
    expect([rep.trades[0].qty, rep.trades[0].profit, rep.summary.marginCalls]).toEqual([10, -50, 1])
  })
  it('always closes at least one step of the position', () => {
    // Close 9.95: available −0.25, loss −0.5, cover trunc(0.5 / 9.95) = 0 → one contract.
    const rep = run([flat(0, 10), flat(1, 10), flat(2, 9.95)], { initialCapital: 50, marginLong: 50 }, longAt0(10)).report()
    expect(rep.trades[0].qty).toBe(1)
    expect(rep.trades[0].profit).toBeCloseTo(-0.05, 9)
    expect(rep.trades[1].qty).toBe(9)
  })
  it('sizes fractional positions to 1e-8 lots', () => {
    // 2.5 long at 10, capital 10, margin 10 %. Close 6.5: equity 1.25, margin
    // 1.625, available −0.375, loss −3.75, cover 3.75 / 6.5 = 0.57692307 → × 4.
    const rep = run([flat(0, 10), flat(1, 10), flat(2, 6.5)], { initialCapital: 10, marginLong: 10 }, longAt0(2.5)).report()
    expect(rep.trades[0].qty).toBeCloseTo(2.30769228, 7)
    expect(rep.trades[1].qty).toBeCloseTo(2.5 - 2.30769228, 7)
  })
  it('reports the liquidation price of the open position, na at 100 % margin', () => {
    // Long 10 at 10, cash 80, r 0.5: (100 − 80) / (10 × 0.5) = 4; short: (80 + 100) / (10 × 1.5) = 12.
    const bars = [flat(0, 10), flat(1, 10), flat(2, 10)]
    const lng = run(bars, { initialCapital: 80, marginLong: 50 }, longAt0(10))
    expect(lng.get('strategy.margin_liquidation_price')).toBe(4)
    const sht = run(bars, { initialCapital: 80, marginShort: 50 }, (b, i) => {
      if (i === 0) b.entry({ id: 'S', side: -1, qty: 10 })
    })
    expect(sht.get('strategy.margin_liquidation_price')).toBe(12)
    const full = run(bars, { initialCapital: 80, marginLong: 100 }, longAt0(10))
    expect(full.get('strategy.margin_liquidation_price')).toBeNaN()
    expect(run(bars, { initialCapital: 80 }, () => {}).get('strategy.margin_liquidation_price')).toBeNaN()
  })
  it('capital_held is the entry value, or its margin share; first_index is 0', () => {
    const bars = [flat(0, 10), flat(1, 10), flat(2, 12)]
    expect(run(bars, {}, longAt0(10)).get('strategy.opentrades.capital_held')).toBe(100)
    expect(run(bars, { marginLong: 50 }, longAt0(10)).get('strategy.opentrades.capital_held')).toBe(50)
    expect(run(bars, {}, longAt0(10)).get('strategy.closedtrades.first_index')).toBe(0)
  })
})

describe('orders on the forming bar', () => {
  const bars = [flat(0, 10), flat(1, 11), flat(2, 12)]
  const entryOnLast = (b: Broker, i: number) => {
    if (i === 2) b.entry({ id: 'L', side: 1, qty: 1 })
  }
  it('wait for the close unless calc_on_every_tick', () => {
    expect(run(bars, { processOnClose: true }, entryOnLast, false).report().trades).toHaveLength(1)
    expect(run(bars, { processOnClose: true }, entryOnLast, true).report().trades).toHaveLength(0)
    expect(run(bars, { processOnClose: true, calcOnEveryTick: true }, entryOnLast, true).report().trades).toHaveLength(1)
  })
  it('do not hold orders placed on earlier bars', () => {
    const rep = run(bars, {}, (b, i) => {
      if (i === 1) b.entry({ id: 'L', side: 1, qty: 1 })
    }, true).report()
    expect([rep.trades[0].entryBar, rep.trades[0].entryPrice]).toEqual([2, 12])
  })
})
