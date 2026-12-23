// Trader-tool math for the Pro Desk: position size, liquidation price, PnL /
// ROE and funding cost. Pure functions only — the panel parses its inputs and
// renders whatever comes back. Fee rates are fractions here (0.0005 = 0.05%);
// the UI converts from the percent the user types.

export type Side = 'long' | 'short'

/** +1 for a long, -1 for a short: PnL per coin is (exit - entry) * dir. */
export const dirOf = (side: Side): 1 | -1 => (side === 'long' ? 1 : -1)

const pos = (n: number) => Number.isFinite(n) && n > 0
const nonNeg = (n: number) => Number.isFinite(n) && n >= 0

// ---------------------------------------------------------------------------
// Position size
// ---------------------------------------------------------------------------

export type SizeInput = {
  account: number
  /** 'pct' risks riskValue % of the account; 'usd' risks riskValue dollars. */
  riskMode: 'pct' | 'usd'
  riskValue: number
  entry: number
  stop: number
  /** Up to three take-profit prices; non-positive entries are ignored. */
  tps: number[]
  /** Fee fraction paid on the entry fill (taker for a market order, maker for a limit). */
  entryFee: number
  /** Fee fraction on the stop fill — stops fill as market orders, so taker. */
  stopFee: number
  /** Fee fraction on a take-profit fill — resting limits, so maker. */
  tpFee: number
  /** Margin the trader wants to post; 0/blank means "use the whole account". */
  margin: number
}

export type TpResult = {
  price: number
  /** False when the target sits on the losing side of the entry. */
  valid: boolean
  /** Net dollars if the whole position closes here, after both fees. */
  reward: number
  /** reward / risk. */
  rr: number
}

export type SizeResult =
  | { ok: false; error: string }
  | {
      ok: true
      side: Side
      /** Dollars lost at the stop, fees included — equals the risk budget. */
      risk: number
      qty: number
      notional: number
      /** notional / margin; below 1 means no leverage is needed. */
      leverage: number
      marginUsed: number
      /** Entry + stop fees in dollars at this size. */
      feesAtStop: number
      stopDistPct: number
      tps: TpResult[]
      /** R:R if the position is split equally across the valid targets; null without targets. */
      blendedRr: number | null
    }

export function positionSize(i: SizeInput): SizeResult {
  if (!pos(i.entry) || !pos(i.stop)) return { ok: false, error: 'Enter an entry and a stop price.' }
  if (i.entry === i.stop) return { ok: false, error: 'Stop equals entry — there is no risk to size against.' }
  if (!nonNeg(i.entryFee) || !nonNeg(i.stopFee) || !nonNeg(i.tpFee)) return { ok: false, error: 'Fees must be zero or more.' }
  const risk = i.riskMode === 'pct' ? (i.account * i.riskValue) / 100 : i.riskValue
  if (i.riskMode === 'pct' && !pos(i.account)) return { ok: false, error: 'Enter an account size.' }
  if (!pos(risk)) return { ok: false, error: 'Risk must be above zero.' }
  // The side follows from where the stop sits.
  const side: Side = i.stop < i.entry ? 'long' : 'short'
  // Each coin loses the price gap plus both fills' fees, so the stop costs
  // exactly the risk budget rather than budget + fees.
  const lossPerCoin = Math.abs(i.entry - i.stop) + i.entry * i.entryFee + i.stop * i.stopFee
  const qty = risk / lossPerCoin
  const notional = qty * i.entry
  const marginUsed = pos(i.margin) ? i.margin : pos(i.account) ? i.account : notional
  const d = dirOf(side)
  const tps: TpResult[] = i.tps
    .filter(pos)
    .slice(0, 3)
    .map((price) => {
      const valid = (price - i.entry) * d > 0
      const perCoin = (price - i.entry) * d - i.entry * i.entryFee - price * i.tpFee
      const reward = perCoin * qty
      return { price, valid, reward, rr: reward / risk }
    })
  const good = tps.filter((t) => t.valid)
  const blendedRr = good.length ? good.reduce((s, t) => s + t.rr, 0) / good.length : null
  return {
    ok: true,
    side,
    risk,
    qty,
    notional,
    leverage: notional / marginUsed,
    marginUsed,
    feesAtStop: qty * (i.entry * i.entryFee + i.stop * i.stopFee),
    stopDistPct: (Math.abs(i.entry - i.stop) / i.entry) * 100,
    tps,
    blendedRr,
  }
}

// ---------------------------------------------------------------------------
// Liquidation price (USDT-M, isolated)
// ---------------------------------------------------------------------------

export type LiqResult =
  | { ok: false; error: string }
  /** price null: the margin covers a move to zero (long at or under 1x). */
  | { ok: true; price: number | null; distPct: number | null }

/**
 * Simplified isolated-margin liquidation: long = entry·(1 − 1/lev + mmr),
 * short = entry·(1 + 1/lev − mmr). Ignores fees, funding and the tier's
 * maintenance amount, so the exchange's figure differs slightly.
 */
export function liqPrice(side: Side, entry: number, lev: number, mmr: number): LiqResult {
  if (!pos(entry)) return { ok: false, error: 'Enter an entry price.' }
  if (!pos(lev)) return { ok: false, error: 'Leverage must be above zero.' }
  if (!nonNeg(mmr) || mmr >= 1) return { ok: false, error: 'Maintenance margin rate must be 0–100%.' }
  const f = side === 'long' ? 1 - 1 / lev + mmr : 1 + 1 / lev - mmr
  if (f <= 0) return { ok: true, price: null, distPct: null }
  const price = entry * f
  return { ok: true, price, distPct: (Math.abs(price - entry) / entry) * 100 }
}

// ---------------------------------------------------------------------------
// PnL / ROE
// ---------------------------------------------------------------------------

export type PnlInput = {
  side: Side
  entry: number
  exit: number
  /** Position size in coins. */
  qty: number
  leverage: number
  entryFee: number
  exitFee: number
}

export type PnlResult =
  | { ok: false; error: string }
  | {
      ok: true
      gross: number
      fees: number
      net: number
      margin: number
      /** Net PnL over initial margin, in percent. */
      roe: number
      /** Exit price where net PnL is zero after both fees. */
      breakEven: number
    }

export function pnl(i: PnlInput): PnlResult {
  if (!pos(i.entry) || !pos(i.exit)) return { ok: false, error: 'Enter entry and exit prices.' }
  if (!pos(i.qty)) return { ok: false, error: 'Size must be above zero.' }
  if (!pos(i.leverage)) return { ok: false, error: 'Leverage must be above zero.' }
  if (!nonNeg(i.entryFee) || !nonNeg(i.exitFee) || i.exitFee >= 1) return { ok: false, error: 'Fees must be zero or more.' }
  const d = dirOf(i.side)
  const gross = (i.exit - i.entry) * i.qty * d
  const fees = i.qty * (i.entry * i.entryFee + i.exit * i.exitFee)
  const net = gross - fees
  const margin = (i.entry * i.qty) / i.leverage
  return { ok: true, gross, fees, net, margin, roe: (net / margin) * 100, breakEven: breakEven(i.side, i.entry, i.entryFee, i.exitFee) }
}

/**
 * Long: (x − e) − e·fIn − x·fOut = 0  →  x = e(1 + fIn) / (1 − fOut).
 * Short: (e − x) − e·fIn − x·fOut = 0 →  x = e(1 − fIn) / (1 + fOut).
 */
export function breakEven(side: Side, entry: number, entryFee: number, exitFee: number): number {
  return side === 'long' ? (entry * (1 + entryFee)) / (1 - exitFee) : (entry * (1 - entryFee)) / (1 + exitFee)
}

// ---------------------------------------------------------------------------
// Funding
// ---------------------------------------------------------------------------

export type FundingResult =
  | { ok: false; error: string }
  /** cost > 0: you pay; cost < 0: you receive. periods may be fractional. */
  | { ok: true; periods: number; cost: number }

/**
 * Funding over a holding period. A positive rate means longs pay shorts.
 * Exchanges charge at fixed times (Binance 00/08/16 UTC for most symbols),
 * so hours / interval is the average number of payments, not the exact count.
 */
export function fundingCost(side: Side, notional: number, ratePct: number, hours: number, intervalH = 8): FundingResult {
  if (!pos(notional)) return { ok: false, error: 'Enter a position notional.' }
  if (!Number.isFinite(ratePct)) return { ok: false, error: 'Enter a funding rate.' }
  if (!nonNeg(hours)) return { ok: false, error: 'Hours held must be zero or more.' }
  if (!pos(intervalH)) return { ok: false, error: 'Funding interval must be above zero.' }
  const periods = hours / intervalH
  const cost = notional * (ratePct / 100) * periods * dirOf(side)
  return { ok: true, periods, cost: cost === 0 ? 0 : cost }
}
