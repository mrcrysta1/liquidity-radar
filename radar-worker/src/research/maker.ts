// Maker entries (research, 2026-12-20): what a post-only limit entry would
// have done for a strategy's historical entries, against today's market
// order. Pure (tested in test/research-maker.test.ts); scripts/maker-entries.ts
// feeds it F1's trades and the futures 1-minute bars after each entry.
//
//   baseline  market order at the first minute's open (the price when the
//             bot's order goes out, ~10 s after the bar close), paying taker
//             fee + slippage
//   maker     post-only limit k ticks behind that price (k = 0: at it),
//             filled only when a later trade goes THROUGH it (low < limit for
//             a buy; a touch alone may not reach our place in the queue), at
//             the maker fee and no slippage; not filled within N minutes →
//             market order at the open of minute N (taker + slippage)
//
// Saving is in R of the trade (its initial stop distance): the entry price
// difference plus the fee difference. The stop sits at a fixed distance from
// the fill, so a better fill moves the whole trade by that much.

export interface MinuteBar {
  t: number
  o: number
  h: number
  l: number
}

export interface Fees {
  taker: number
  maker: number
  slip: number
}

export interface MakerResult {
  filled: boolean
  /** Minutes waited (fill minute + 1, or N when it fell back to market). */
  waited: number
  price: number
  /** Saving vs the baseline market entry, in R (positive = cheaper). */
  savingR: number
}

/**
 * One entry. `bars` are the futures 1-minute bars from the entry time on
 * (bars[0] opens at it). Null when the bars do not cover the wait.
 */
export function simulateMaker(side: 1 | -1, dist: number, tick: number, bars: MinuteBar[], k: number, n: number, fees: Fees): MakerResult | null {
  if (!(dist > 0) || bars.length < n + 1) return null
  const p0 = bars[0].o
  const limit = p0 - side * k * tick
  const base = p0 * (1 + side * fees.slip) // a buy pays up, a sell gets less
  const baseCost = side * base + fees.taker * base
  for (let m = 0; m < n; m++) {
    const through = side > 0 ? bars[m].l < limit : bars[m].h > limit
    if (through) {
      const cost = side * limit + fees.maker * limit
      return { filled: true, waited: m + 1, price: limit, savingR: (baseCost - cost) / dist }
    }
  }
  const late = bars[n].o * (1 + side * fees.slip)
  const cost = side * late + fees.taker * late
  return { filled: false, waited: n, price: late, savingR: (baseCost - cost) / dist }
}

export interface MakerSummary {
  n: number
  fillRate: number
  /** Mean saving over all trades, R. */
  meanR: number
  /** Mean saving of the filled / missed trades, R. */
  filledR: number | null
  missedR: number | null
}

export function summarizeMaker(rs: MakerResult[]): MakerSummary {
  const n = rs.length
  const f = rs.filter((r) => r.filled)
  const m = rs.filter((r) => !r.filled)
  const mean = (xs: MakerResult[]) => (xs.length ? xs.reduce((a, r) => a + r.savingR, 0) / xs.length : null)
  return { n, fillRate: n ? f.length / n : 0, meanR: mean(rs) ?? 0, filledR: mean(f), missedR: mean(m) }
}
