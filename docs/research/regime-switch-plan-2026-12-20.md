# Regime switching — pre-registered plan (2026-12-20)

Written and committed **before** the first run. Nothing below may be changed
after the results are seen; anything added later is marked as such.

## Idea

Run each strategy only in the BTC market regimes where it has earned, and stay
flat otherwise. The strategy audit (2026-11-07) shows e.g. C2 +0.123R per trade
in bear-calm vs −0.062R in bear-volatile, and F1 +0.009R in bear-volatile vs
+0.16 to +0.20R in bull regimes.

## Data and costs

- 24 markets, Binance 4h bars and real 8-hourly funding (the audit's cache,
  `radar-worker/.scratch/audit`, gitignored), the bot's own strategy code.
- Every trade net of conservative costs (0.10% per market leg) and real
  funding (`netR(…, PROFILES[1])`).
- Candidates: F1, F1X, X2, C6 (long) and C2 (short). X1 is not a candidate (it
  *is* F1 gated to the two bull regimes); it is shown as a comparison row.

## Regime definition (primary, "A")

The audit's `btcRegimes`: at each BTC 4h bar, from bars up to and including
that bar only:

- **bull / bear**: BTC close above / not above its EMA(300);
- **calm / volatile**: BTC ATR(14) as % of price above / not above the median
  of its trailing 2190 bars (one year), the current bar excluded.
- The first 900 bars are `unknown` (flat).

The regime used for a trade is the one at its **signal bar** (the bar whose
close decides the entry; the trade enters at the next bar's open). Gating
applies to **entries only**: an open trade exits by its own rules even if the
regime changes.

## The rule set (fixed, chosen on the design period only)

Design period: entries before **2025-01-01**. For each regime and each
candidate, take the candidate's own (ungated) design trades in that regime:

- a candidate **qualifies** in a regime when its conservative mean R is at
  least **+0.05R** and it has at least **30 independent trades** (`eff` of the
  audit's clustered summary);
- **long side**: the qualifying long candidate with the highest mean R, else
  flat;
- **short side**: C2 if it qualifies, else flat.

So the map is at most one long and one short strategy per regime. Each chosen
(strategy, regimes) pair is re-run with the bot's code and its entries gated
to those regimes (rule strategies re-simulated, so a skipped entry frees the
market as it would live; C6 is F1's path filtered, as in the audit). The
regime-switch portfolio is the union of those trades.

## Alternative ("B", secondary, cannot rescue a fail)

k-means (k = 4) on two BTC features at each 4h bar, bars up to that bar only:
30-day log return (180 bars) and 30-day realised volatility (std of 4h log
returns over 180 bars). Refit every 1 January from 2019 on all earlier bars
(expanding window, z-scored on the training set, deterministic init at the
return quartiles, Lloyd iterations); clusters labelled k1…k4 by ascending
return centroid. Before 2019: unknown (flat). Same rule set and test as A.
B is reported only; if A fails and B passes, the result is still "not
passed" and B is noted as a hypothesis for a new pre-registered test.

## Comparisons

- **F1 alone** (today's live strategy, ungated).
- **All strategies everywhere**: F1 + F1X + C2 + X1 + X2 + C6, ungated, every
  trade stacked (several 1R positions can overlap; compare its return /
  drawdown, not its total R).
- X1 (F1 in bull regimes) for reference.

## Unseen test

Entries from **2025-01-01 to now (2026-12-20)**, run **once**.

## Pass criteria (all must hold, primary A)

1. Unseen portfolio **return / max drawdown** (total R ÷ max drawdown in R,
   trades in entry order) **better than F1 alone's**.
2. Unseen **total R not lower** than F1 alone's.
3. 95% clustered range of **mean R per trade**: lower bound above 0, **or**
   lower bound above F1 alone's lower bound.
4. **Positive in most unseen quarters**: total R > 0 in more than half of the
   quarters 2025-Q1 … 2026-Q4 that have trades.
5. **Stable map**: the map is also chosen on each design sub-period
   (2018–2020, 2021–2022, 2023–2024; same rule, but at least 10 independent
   trades). For every regime and side (long on/off, short on/off), the
   full-design on/off decision must match at least 2 of the 3 sub-periods.
   (Which long variant is chosen is reported but not required to match: F1,
   F1X, X2 and C6 share most of their entries.)

If it fails, it stops: no bot change. If it passes: a paper-only gate behind
an environment variable, off by default; trading-bot.yml unchanged.

## Honest caveats (stated before the run)

- **2025–2026 is not truly unseen.** Earlier studies (strategy audit
  2026-11-07, F1 filter 2026-11-21, C2 live check 2026-12-20) reported every
  strategy's 2025 and 2026 results and per-regime tables over the whole
  history, and C2, F1X, X1, X2 and C6 were designed after 2025 had been seen.
  The rule set itself only reads pre-2025 trades, but the idea (regime
  switching) came from tables that included 2025–2026.
- Survivorship: today's 24 markets.
- Five pass checks on one period: a pass is a reason to paper-trade, not to go
  live.
