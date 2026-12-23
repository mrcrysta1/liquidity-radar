# Plan: F1 at several trend speeds (test A, 2026-12-20)

**Written and committed before any result was looked at.** The script is
`radar-worker/scripts/f1-multi-horizon.ts` (`npm run f1-multi-horizon`);
without `--unseen` it only prints the design period. The unseen period is run
once, with `--unseen`, after this plan is committed. Nothing below is changed
after a result is seen.

## Question

Does trading F1's breakout at three trend speeds at once (a blend) beat F1 at
its single speed, after costs, on data the blend was not designed on?

## Data and engine (reused, nothing new)

- 24 markets of the earlier studies (`scripts/research-data.ts` SYMBOLS), 4h
  Binance spot candles (the bot's signal prices), cached by `load()`.
- Trades: `trendBacktest` from `src/bot/strategy.ts` — F1's own engine (one
  position per market per speed, stop fills at the stop or a worse gap open,
  rule exits at the next open, trades still open at the end are left out).
- Costs: the **conservative** profile of `src/research/audit.ts` (0.05% fee +
  0.05% slippage per leg) plus the market's real funding (`fundingR`, default
  rate before funding data begins) via `netR`. Stress profile shown for
  information only.

## Fixed candidate (no tuning)

Three legs, each F1's engine with its own lengths; stop 3 × ATR14, trail
4 × ATR14 for all:

| Leg | EMA (trend filter + exit) | Breakout (bars) | Exit low (bars) |
|---|---|---|---|
| Fast | 100 | 20 | 10 |
| F1 (current) | 300 | 20 | 10 |
| Slow | 600 | 55 | 20 |

- **Equal risk:** every leg trade is sized at 1/3 of F1's risk, so the blend
  holds at most 1R per market, like F1. Blend R of a trade = net R / 3.
- Common start: no entry before bar 1800 of a market (EMA 600 warm-up,
  3 × its length) for **every** strategy, F1 included, so both are compared on
  the same days.
- Baseline: F1 as it trades (EMA 300 / 20 / 10), 1R per trade, same window.

## Periods

- **Design:** entries before 2025-01-01. Only this was used to look at the
  numbers before the unseen run; the candidate is fixed above anyway.
- **Unseen:** entries from 2025-01-01 to the end of the data, run once.
- (Note: F1 itself was chosen on data up to 2026-01, so 2025 is not unseen for
  F1; it is unseen for the blend's extra legs.)

## Metrics (both periods, both strategies)

- Expectancy: mean net R per trade (each leg trade in its own R), with the
  cluster-robust 95% range of `summarize()` (day / week / 30-day, widest).
- Total R (blend weighted 1/3 per leg trade).
- Max drawdown in R of the cumulative weighted net R, trades in exit order.
- Sharpe-like: mean / sd of R per calendar month (by entry month, months
  without trades count as 0) × √12.
- Return / drawdown (total R ÷ max drawdown).

## Pass rule (all must hold)

0. **Design:** blend − F1 mean monthly R > 0 (otherwise it is not even
   promising; the unseen run is still made and reported).
1. **Unseen:** the paired difference blend − F1 in R per calendar entry month
   has a 95% range (`summarize()` on the monthly differences, the widest of its
   groupings) whose **lower end is above 0**.
2. **Unseen:** blend max drawdown ≤ **1.10 ×** F1's max drawdown (X = 10%).

Pass → at most an experimental strategy behind an env flag that defaults OFF,
owner decides. Fail → reported as failed, nothing in the bot changes.

## Limits known in advance

- Survivorship (today's 24 coins), 4h bars, funding default before ~2019-09.
- Three legs on one market at once are one netted position on the exchange;
  the backtest treats them as separate positions (same R, ignores min-size
  rounding).
- No portfolio caps (max open positions / trades per day) in either strategy.
