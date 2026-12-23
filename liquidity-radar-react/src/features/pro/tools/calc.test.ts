// features/pro/tools/calc: position size, liquidation, PnL/ROE and funding.
import { describe, expect, it } from 'vitest'
import { breakEven, fundingCost, liqPrice, pnl, positionSize } from './calc'
import type { SizeInput } from './calc'

const base: SizeInput = {
  account: 10_000,
  riskMode: 'pct',
  riskValue: 1,
  entry: 100,
  stop: 95,
  tps: [],
  entryFee: 0,
  stopFee: 0,
  tpFee: 0,
  margin: 0,
}

describe('positionSize', () => {
  it('sizes a long so the stop loses exactly the risk budget (no fees)', () => {
    const r = positionSize(base)
    if (!r.ok) throw new Error(r.error)
    expect(r.side).toBe('long')
    expect(r.risk).toBe(100)
    expect(r.qty).toBeCloseTo(20)
    expect(r.notional).toBeCloseTo(2000)
    expect(r.stopDistPct).toBeCloseTo(5)
    // No margin given: the whole account backs it, 2000 / 10000.
    expect(r.leverage).toBeCloseTo(0.2)
  })

  it('folds fees into the size so the stop still costs the budget', () => {
    const r = positionSize({ ...base, entryFee: 0.0005, stopFee: 0.0005 })
    if (!r.ok) throw new Error(r.error)
    const loss = r.qty * (100 - 95) + r.feesAtStop
    expect(loss).toBeCloseTo(100, 8)
    expect(r.qty).toBeLessThan(20)
    expect(r.feesAtStop).toBeCloseTo(r.qty * (100 * 0.0005 + 95 * 0.0005))
  })

  it('treats a stop above the entry as a short and works out TP R:R', () => {
    const r = positionSize({ ...base, riskMode: 'usd', riskValue: 50, stop: 110, tps: [90, 80, 120], margin: 500 })
    if (!r.ok) throw new Error(r.error)
    expect(r.side).toBe('short')
    expect(r.qty).toBeCloseTo(5)
    expect(r.leverage).toBeCloseTo(1)
    expect(r.tps[0]).toMatchObject({ price: 90, valid: true })
    expect(r.tps[0].rr).toBeCloseTo(1)
    expect(r.tps[1].rr).toBeCloseTo(2)
    // 120 is on the losing side of a short.
    expect(r.tps[2].valid).toBe(false)
    expect(r.blendedRr).toBeCloseTo(1.5)
  })

  it('subtracts both fees from TP rewards', () => {
    const r = positionSize({ ...base, tps: [110], entryFee: 0.0005, stopFee: 0.0005, tpFee: 0.0002 })
    if (!r.ok) throw new Error(r.error)
    expect(r.tps[0].reward).toBeCloseTo(r.qty * (10 - 100 * 0.0005 - 110 * 0.0002))
  })

  it('caps targets at three and ignores blanks', () => {
    const r = positionSize({ ...base, tps: [0, 110, NaN, 120, 130, 140] })
    if (!r.ok) throw new Error(r.error)
    expect(r.tps.map((t) => t.price)).toEqual([110, 120, 130])
    const none = positionSize(base)
    expect(none.ok && none.blendedRr).toBeNull()
  })

  it('rejects stop == entry, zero prices, zero risk and missing account', () => {
    expect(positionSize({ ...base, stop: 100 })).toMatchObject({ ok: false })
    expect(positionSize({ ...base, entry: 0 })).toMatchObject({ ok: false })
    expect(positionSize({ ...base, riskValue: 0 })).toMatchObject({ ok: false })
    expect(positionSize({ ...base, account: 0 })).toMatchObject({ ok: false })
    expect(positionSize({ ...base, entryFee: -0.1 })).toMatchObject({ ok: false })
    // A fixed-dollar risk needs no account; leverage then uses the notional (1x).
    const r = positionSize({ ...base, account: 0, riskMode: 'usd', riskValue: 100 })
    expect(r.ok && r.leverage).toBeCloseTo(1)
  })
})

describe('liqPrice', () => {
  it('matches the isolated formula for both sides', () => {
    const l = liqPrice('long', 100, 10, 0.004)
    expect(l.ok && l.price).toBeCloseTo(90.4)
    expect(l.ok && l.distPct).toBeCloseTo(9.6)
    const s = liqPrice('short', 100, 10, 0.004)
    expect(s.ok && s.price).toBeCloseTo(109.6)
    expect(s.ok && s.distPct).toBeCloseTo(9.6)
  })

  it('has no liquidation for a long under 1x and stays finite for a 1x short', () => {
    expect(liqPrice('long', 100, 0.5, 0.004)).toEqual({ ok: true, price: null, distPct: null })
    const s = liqPrice('short', 100, 1, 0.004)
    expect(s.ok && s.price).toBeCloseTo(199.6)
  })

  it('rejects bad input', () => {
    expect(liqPrice('long', 0, 10, 0.004).ok).toBe(false)
    expect(liqPrice('long', 100, 0, 0.004).ok).toBe(false)
    expect(liqPrice('long', 100, 10, -0.01).ok).toBe(false)
    expect(liqPrice('long', 100, 10, 1).ok).toBe(false)
  })
})

describe('pnl', () => {
  it('long win with fees, ROE on margin, and break-even', () => {
    const r = pnl({ side: 'long', entry: 100, exit: 110, qty: 2, leverage: 10, entryFee: 0.0005, exitFee: 0.0005 })
    if (!r.ok) throw new Error(r.error)
    expect(r.gross).toBeCloseTo(20)
    expect(r.fees).toBeCloseTo(2 * (0.05 + 0.055))
    expect(r.net).toBeCloseTo(20 - 0.21)
    expect(r.margin).toBeCloseTo(20)
    expect(r.roe).toBeCloseTo(((20 - 0.21) / 20) * 100)
    expect(r.breakEven).toBeCloseTo((100 * 1.0005) / 0.9995)
  })

  it('short profits when price falls; break-even sits below entry', () => {
    const r = pnl({ side: 'short', entry: 100, exit: 90, qty: 1, leverage: 5, entryFee: 0, exitFee: 0 })
    if (!r.ok) throw new Error(r.error)
    expect(r.net).toBeCloseTo(10)
    expect(r.roe).toBeCloseTo(50)
    expect(breakEven('short', 100, 0.0005, 0.0005)).toBeLessThan(100)
  })

  it('break-even really nets zero', () => {
    for (const side of ['long', 'short'] as const) {
      const be = breakEven(side, 250, 0.0004, 0.0006)
      const r = pnl({ side, entry: 250, exit: be, qty: 3, leverage: 1, entryFee: 0.0004, exitFee: 0.0006 })
      expect(r.ok && r.net).toBeCloseTo(0, 9)
    }
  })

  it('exit == entry with no fees is flat; bad input rejected', () => {
    const r = pnl({ side: 'long', entry: 100, exit: 100, qty: 1, leverage: 1, entryFee: 0, exitFee: 0 })
    expect(r.ok && r.net).toBe(0)
    expect(pnl({ side: 'long', entry: 100, exit: 100, qty: 0, leverage: 1, entryFee: 0, exitFee: 0 }).ok).toBe(false)
    expect(pnl({ side: 'long', entry: 100, exit: 100, qty: 1, leverage: 0, entryFee: 0, exitFee: 0 }).ok).toBe(false)
  })
})

describe('fundingCost', () => {
  it('a long pays a positive rate; a short receives it', () => {
    const l = fundingCost('long', 10_000, 0.01, 24)
    expect(l).toMatchObject({ ok: true, periods: 3 })
    expect(l.ok && l.cost).toBeCloseTo(3)
    const s = fundingCost('short', 10_000, 0.01, 24)
    expect(s.ok && s.cost).toBeCloseTo(-3)
  })

  it('negative rates flip who pays; custom interval; zero hours costs nothing', () => {
    const l = fundingCost('long', 10_000, -0.02, 8, 4)
    expect(l.ok && l.periods).toBe(2)
    expect(l.ok && l.cost).toBeCloseTo(-4)
    expect(fundingCost('long', 10_000, 0.01, 0)).toEqual({ ok: true, periods: 0, cost: 0 })
  })

  it('rejects bad input', () => {
    expect(fundingCost('long', 0, 0.01, 8).ok).toBe(false)
    expect(fundingCost('long', 100, NaN, 8).ok).toBe(false)
    expect(fundingCost('long', 100, 0.01, -1).ok).toBe(false)
    expect(fundingCost('long', 100, 0.01, 8, 0).ok).toBe(false)
  })
})
