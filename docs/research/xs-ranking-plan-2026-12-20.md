# Cross-sectional ranking — pre-registered plan (2026-12-20)

Status: **fixed before the first run.** Research only. Nothing in the bot,
its strategies or `trading-bot.yml` changes. Anything added after the first
run is reported as a new try, never folded into this one.

Why: per-coin direction models failed because their results follow the whole
market ("follow BTC"); the one steady piece of information found so far is a
reversal effect in two-week trend inputs (rank IC about −0.1,
docs/research/ml-inputs-2026-11-21.md). A market-neutral ranking — long the
coins expected to do best *relative to the others*, short the worst, equal
dollars — cancels the market's direction, so only the relative skill is left.

## 1. Data

- Binance USD-M **perpetual** daily klines (fapi, 00:00 UTC closes) and real
  8-hourly (or faster) funding settlements, public endpoints, cached in
  `radar-worker/.scratch/xs/` (gitignored).
- Symbol list from `/fapi/v1/exchangeInfo`, which still lists delisted perps
  (status SETTLING), so coins that died are in the data. Excluded: index
  contracts (DEFI, BTCDOM, ALL), stablecoin bases (USDC, FDUSD, TUSD, BUSD,
  USDP, DAI, USDE, USD1), non-crypto contracts (gold, silver, equities).
- A coin is **listed at day d** when it has a bar for d and non-zero volume on
  each of the 7 days up to d (delisted perps keep printing flat zero-volume
  bars; this drops them).

## 2. Universes

- **U24** — the bot's 24 markets (`BOT_SYMBOLS` in trading-bot.yml). A coin
  enters once it has ≥ 120 days of perp history (needed for 90-day momentum)
  and is listed. A day is traded only with ≥ 10 eligible coins.
  *Bias*: the list was chosen in 2026, so these are survivors.
- **U80** — point-in-time top 80 by trailing 30-day average quote volume among
  all perps listed at d with ≥ 365 days of perp history. Uses only data up to
  d, and delisted coins are included while they traded, which limits — but
  does not remove — survivorship bias (perps Binance never listed, or removed
  from exchangeInfo entirely, are missing). A day is traded only with ≥ 25
  eligible coins.

## 3. Timing and portfolio

- Decision at the close of day d using data up to and including d; held
  from close d to close d+k. Returns are close-to-close perp returns.
- Rebalance every **k** days (k ∈ {1, 3, 7}, chosen in design). The 4h
  rebalance is **not tested**: six times the turnover at 0.10% per leg makes
  it costlier than daily, and daily has to work first.
- Long the top q, short the bottom q of the ranking (q ∈ {20%, 30%}, chosen
  in design; at least 2 coins per side), equal weight inside each leg.
- Gross exposure fixed at 1 (long 0.5, short 0.5: equal dollar). Between
  rebalances weights drift with prices.
- **Beta-neutral variant**: leg sizes scaled so the 60-day trailing betas to
  BTC cancel (long gross g, short 1 − g, g·β_long = (1 − g)·β_short, g clipped
  to [0.3, 0.7]). Used as the headline only if the equal-dollar version's
  design-period |beta| > 0.2 (rule fixed now).
- Costs: **0.10% of traded notional per leg** (every buy and every sell) on
  the turnover Σ|w_new − w_drifted|; plus real funding: a long pays the
  settled rate, a short receives it, for every settlement in (close d,
  close d+1].

## 4. Signals

All computed per coin from data up to day d, then ranked across the eligible
coins of the day.

(a) Simple factors (sign — momentum or reversal, high or low — is chosen in
design):

| Id | Factor |
|---|---|
| mom7, mom30, mom90 | log return over 7 / 30 / 90 days |
| rev1, rev3 | log return over 1 / 3 days |
| vol30 | 30-day realised volatility of daily returns |
| fund3 | average funding rate of the last 3 days (carry) |
| vchg | log(7-day avg quote volume / 30-day avg quote volume) |

**Factor composite (the headline factor strategy)**: equal-weight average of
the cross-sectional rank scores (signed as chosen) of every factor whose
design-period Sharpe after costs is > 0.3 in its best setting; k and q of
the composite are then chosen on the design period from the grid above.
If no factor clears 0.3, the single best factor is the headline.

(b) ML ranker. Inputs: the 8 factors above as cross-sectional rank scores
(uniform in [−0.5, 0.5]) per day. Target: the coin's rank of its next-k-day
return among the day's eligible coins (same scaling). Two models:

- **Ridge** regression (penalty λ = 1% of the training rows, inputs standardised on the training rows).
- **GBDT** (the repo's `fitGbdt`, binary: next-k-day return above the
  day's median), score = predicted probability.

Walk-forward: retrained every 90 days on all earlier rows whose target window
ended before the decision day (embargo k days), with ≥ 365 days of training
history; no predictions before that. The headline ML model (ridge or GBDT)
and its k, q are chosen by design-period walk-forward Sharpe.

## 5. Periods

- **Design**: everything up to 2024-12-31. All choices (signs, lookback
  set, k, q, composite members, ML model, equal-dollar vs beta-neutral) are
  made here only.
- **Unseen**: 2025-01-01 → latest closed day. Run **once**, with the
  choices frozen. No second round on this period if it fails.

## 6. Pass criteria (unseen period, after costs and funding)

For each of the four headline candidates (factor and ML × U24 and U80):

1. Annualised Sharpe (daily mean / sd × √365) **> 0.5**.
2. 95% range of the mean daily return from a **weekly block bootstrap**
   (2,000 resamples, fixed seed) **entirely above 0**.
3. Beta to BTC's daily return **|β| < 0.2**.
4. **Positive in more than half** of the unseen calendar quarters (the last,
   partial quarter counts).
5. **Not driven by one coin**: total net P&L minus the largest single coin's
   contribution is still > 0.

A candidate passes only if all five hold. Four candidates are tried, so one
pass out of four is weaker evidence than it looks; the report says so.
Reported for context (not pass candidates): each single factor, BTC buy and
hold, and the equal-weight long of the universe.

## 7. If it passes / fails

- Pass: the report describes a **paper-only** shadow strategy design. It is
  not wired into the bot in this round.
- Fail: the idea stops here as tested; the report says which criteria failed.
