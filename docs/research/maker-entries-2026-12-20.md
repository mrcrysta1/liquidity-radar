# Maker (post-only) entries for F1 (2026-12-20)

**Findings first.** Numbers are the output of `npm run maker-entries`
(radar-worker/scripts/maker-entries.ts, rules in src/research/maker.ts).

- **Not implemented.** At the bot's own cost assumption (taker 0.05%, maker
  0.02%, slippage 0.02%) the best setting saves **+0.0034R per trade before
  2025** and **+0.0025R on 2025 → now**. The unseen range is −0.0026R to
  +0.0075R, so the result is not distinguishable from zero. It is also
  fragile: with a wait of 1–30 minutes the unseen saving is between −0.0006R
  and +0.0008R, which is zero.
- **Why so little:** F1's stop is wide (median 7.8% of price), so a whole
  fee/slippage leg is worth very little in R. If every entry filled as maker at
  the bar-close price, the most it could save is **+0.0075R (design) /
  +0.0096R (unseen)**. Measured live costs are about 0.02R per round trip.
- **Adverse selection is real.** After a breakout the price keeps running the
  trade's way: +0.009R in the first minute, on average. With the best setting
  (limit at the price, wait 60 min), 96–98% of entries fill and save about
  +0.0074R to +0.0096R each. But each missed entry costs **−0.16R to −0.17R**,
  because the bot then buys after the move has gone. 2–4% misses use up most
  of the gain.
- **Missed vs filled trades (strategy R, gross):** before 2025 the missed
  entries were the better trades (+0.32R vs +0.24R filled). In 2025 → now
  they were not (+0.04R vs +0.08R). At shorter waits the missed entries are
  clearly the better trades in both periods (e.g. N = 15: +0.19R missed vs
  +0.07R filled, unseen). The trades a passive order misses are the strong
  breakouts.
- **Conservative slippage (0.05%)** would make it significant: +0.0080R
  unseen, range +0.0028R to +0.0132R. That means paying 5 bps on every market
  entry, which is not what a small order in these markets costs on mainnet. So
  this does not change the decision. If live mainnet fills ever show ≥ 5 bps
  slippage on entries, rerun this study.
- **Operational cost:** the only setting that helps rests an order for up to
  60 minutes. That crosses the bot's tick loop and its 5.5-hour run restarts.
  A late fill while no trade row exists is treated as an "unrecorded position"
  and closed. Making that safe takes real work, for ≤ 0.003R.

## Live costs (testnet, bot_trades, F1 = mode 'trend', 12 closed trades)

| Measure | Value |
|---|---|
| Fee per leg (fees_usd ÷ both legs' notional) | median 0.040%, mean 0.037% |
| Fees per trade in R | mean 0.0095R |
| Entry slippage vs planned entry (slippage_bps) | mean 9.0 bps, median 0, p90 11.6 bps, max 63.5 bps (AAVE) |
| Entry slippage in R | mean 0.0086R |
| Order sent after bar close | median 9 s, p90 24 s |
| Stop distance | median 8.2% of price |

Caveats: the testnet book is not the mainnet book. `planned_entry` is the
**spot** 4h close (the bot's signal bars are spot klines), so slippage_bps
also contains the spot–perp basis. 7 of the 12 entries record exactly 0 bps,
which looks like the bar close stored as a fallback when no fill price was
returned (trader.ts entryFill), not like a real 0. Exits: 5 signal (market
order), 5 trail and 2 stop (stop-market algo orders); no exit slippage is
recorded.

## Method

- Trades: F1's historical entries on the bot's 24 markets, as replayed by the
  strategy audit (3611 trades). 3326 have USDⓈ-M futures 1-minute klines from
  the entry time (2019-10-26 on; the rest predate a market's perpetual).
  Design: 2369 entries before 2025-01-01. Unseen: 957 from 2025-01-01 on.
- Baseline: a market order at the open of the first futures minute after the
  bar close (the bot sends at about +9 s), paying taker + slippage.
- Maker: a post-only limit k ticks behind that price (today's tick sizes). It
  fills only when a later 1-minute low (buy) or high (sell) trades **through**
  the limit; a touch does not count, because of the queue. The fill is at the
  limit with the maker fee. If it has not filled after N minutes, a market
  order goes at the open of minute N.
- Saving per trade in R = (baseline cost − maker cost) ÷ initial stop
  distance. The stop is placed at a fixed distance from the fill, so the price
  difference carries through the whole trade. Every entry is still taken (by
  market if missed), so no trade is lost; only the price changes.
- Grid: k ∈ {0, 1, 2, 5, 10} ticks, N ∈ {1, 2, 5, 10, 15, 30, 60} min.
  Chosen on design entries only. 95% ranges are clustered by entry day.

## Results (moderate costs: taker 0.05%, maker 0.02%, slippage 0.02%)

Best on design: **k = 0, N = 60**.

| | Design (< 2025) | Unseen (2025 →) |
|---|---|---|
| Fill rate | 97.6% | 96.1% |
| Mean saving, all entries | +0.0034R (+0.0019 … +0.0049) | **+0.0025R (−0.0026 … +0.0075)** |
| Saving when filled | +0.0074R | +0.0096R |
| Saving when missed (late market) | −0.162R | −0.175R |
| Gross R of filled / missed trades | +0.244 / +0.323 | +0.082 / +0.038 |
| Upper bound (all filled at the price) | +0.0075R | +0.0096R |

k = 0 by wait (moderate, mean saving in R):

| N (min) | 1 | 2 | 5 | 10 | 15 | 30 | 60 |
|---|---|---|---|---|---|---|---|
| Fill rate, unseen | 75% | 80% | 86% | 91% | 92% | 94% | 96% |
| Design | +0.0014 | +0.0015 | +0.0017 | +0.0025 | +0.0025 | +0.0022 | +0.0034 |
| Unseen | −0.0002 | −0.0006 | +0.0008 | −0.0001 | +0.0003 | +0.0002 | +0.0025 |

Placing the limit further behind the price (k ≥ 1) is worse in every case.
Fewer fills, and the misses cost more than the better price on the fills
(unseen k = 1: −0.0040R to −0.0001R; k = 10: −0.0099R to −0.0031R).

Price drift in the trade's favour from the bar close, in R: +0.009 / +0.011
after 1 min, +0.006 / +0.008 after 15 min (design / unseen). This momentum
is what makes the missed entries expensive.

## Conservative costs (slippage 0.05%)

Best on design: k = 0, N = 60. Saving: design +0.0078R (+0.0062 … +0.0093),
unseen +0.0080R (+0.0028 … +0.0132). Fill rates and missed-trade costs are
the same as above.

## What would change the answer

- Real mainnet entry slippage of 5 bps or more (measure it once F1 trades on
  mainnet: slippage against the **futures** price at send time, not the spot
  close).
- A lower maker fee (VIP tier or BNB discount) widens the gap only a little.
  The stop width is what limits it.
- Signal exits (market orders at the bar open, 5 of 12 live exits) have the
  same structure and were not tested. Expect the same small size.
