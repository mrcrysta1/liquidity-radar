# F1 meta-labeling — pre-registered plan (2026-12-20)

Status: **fixed before any result was computed.** Research test B of the
owner's order "yes start A and B". Research only: F1, C6, F1F and every live
setting stay as they are.

## Question

F1 (long-only, 4h perps: close above EMA(300) and above the previous 20-bar
high) decides direction and timing. A small model decides, for each F1
signal, **how much** to put on it: 0.5×, 1× or 1.5× the normal risk. Does the
sized F1 earn more R than plain F1 (always 1×) on the same trades, after
fees, slippage and funding, on data the design never used?

## How this differs from the F1 filter study (docs/research/f1-filter-2026-11-21.md)

That study (logistic / GBDT "take or skip", 16 inputs) failed 2 of 5 checks.
Its main failure: in F1's good years (2019–2024) the skipped trades still
earned +0.142R, so skipping cut total R from 434 to 253. This test does not
repeat it:

| | F1 filter (Nov 21) | This test (meta-label sizing) |
|---|---|---|
| Action | take / skip (size 1 or 0) | size 0.5 / 1 / 1.5, average ≈ 1 by construction |
| Exposure | about half the trades, so less risk and less R | same average risk as plain F1, so R is compared like for like |
| Test statistic | taken − skipped, two groups treated as independent | per-trade paired difference (sized − plain), clustered by entry day / week / month |
| Inputs | 16 (ML2's 12 + 4 breakout) | 10 chosen for the question: volatility regime, breakout, trend, BTC, breadth, funding and F1's own recent hit rate (new) |
| Model choice | best design gap, one fit per half-year | purged + embargoed walk-forward CV inside the design period over 3 fixed candidates |
| Labels | net R > 0 | net R > 0, or net R ≥ +1R (big-winner label, suited to trend trades) |

What is the same (reused): F1's trades replayed with the bot's own code
(`ruleBacktest`), the 24 markets and cached public Binance 4h data
(`scripts/research-data.ts`), the conservative cost profile (0.05% fee +
0.05% slippage per leg, real funding; `PROFILES[1]`, `netR`), clustered
ranges (`summarize`), the half-year walk-forward with a 7-day embargo
(`halfYears`), logistic regression (`fitLogit`) and the in-repo GBDT.

## Fixed choices

**Trades.** Every F1 entry on the 24 markets, F1's own entry, stop and exit
unchanged. Each trade's R is net of the conservative profile. Sizing only
multiplies that R.

**Label (meta-label).** The barriers are F1's own: its stop and its trend
exit. Label y = 1 when the trade's net R > 0 (candidates A, C) or net R ≥ +1
(candidate B).

**Inputs (10), all known at the signal bar's close:**

| # | Input | Idea |
|---|---|---|
| 1 | coin ATR as % of price | volatility level |
| 2 | coin ATR % rank in its own trailing 365 days (0–1) | volatility regime |
| 3 | close above EMA(300), in ATR | distance to the trend line |
| 4 | EMA(300) slope over 30 bars, in ATR | trend strength |
| 5 | close above previous 20-bar high, in ATR | breakout strength |
| 6 | previous 20-bar range, in ATR | base width |
| 7 | BTC distance from EMA(200), in ATR | BTC trend |
| 8 | share of coins above their EMA(50) | breadth |
| 9 | coin funding, 3-day average (bps) | positioning |
| 10 | share of the last 30 F1 trades (any coin) closed by this entry that made money | F1's recent hit rate |

**Candidates (3, settings fixed, no tuning):**

- A: logistic regression, L2 λ = 10, inputs scaled on training rows, label R > 0.
- B: the same logistic, label R ≥ +1.
- C: small GBDT (60 trees, depth 2, learning rate 0.1, other settings the
  in-repo defaults, seed 7), label R > 0.

**Sizing rule.** For each refit, the model's probabilities on its own
training rows give two cut points (the 1/3 and 2/3 quantiles). A new F1
signal gets 0.5× below the first, 1.5× at or above the second, 1× between.
So the average size is about 1 and the comparison is not just "more risk".

**Walk-forward (purged + embargoed).** Refit at every half-year start
(1 Jan, 1 Jul) on all F1 trades that **closed** at least 7 days before it
(purge: a trade still open, or closed inside the embargo, is not used);
expanding window, at least 300 training trades. The model for a half-year
sizes only the signals in that half-year.

**Periods.**

- Design: every half-year before 2025-01-01 (folds starting 2020 or later,
  as soon as 300 trades are available). Used once to choose **one**
  candidate: the highest out-of-fold mean paired difference (sized − plain
  R per trade).
- Unseen: 2025-01-01 to the latest cached bar, run **once** with the chosen
  candidate, refitting each half-year by the same rule. No change after it
  is run.

**Metrics (conservative costs).** For sized and plain on the same trades:
R per trade, total R, max drawdown in R (trades in entry order); paired
difference d = (size − 1) × R per trade with a 95% range clustered by
entry day / week / 30 days (widest). Also shown, not used for pass: moderate
(bot) costs, by year, average size, and a "skip the bottom third" variant.

## Pass rule (all must hold)

1. Design: the chosen candidate's out-of-fold mean d > 0.
2. Unseen: sized total R > plain F1 total R (mean d > 0).
3. Unseen: the 95% clustered range of mean d is entirely above zero (it
   excludes a loss for the difference).
4. Unseen: sized max drawdown ≤ 1.10 × plain F1's max drawdown (X = 10%).

PASS → at most an env flag (default OFF) and a proposal for paper trading,
on the owner's approval. FAIL → reported and stopped; no second round on the
same unseen period.

## Known limits (stated in advance)

- The 2025+ period is unseen **by this model**, but not by the research
  team: the Nov 21 filter study already reported F1's weak 2025–2026. No
  choice here is tuned to it, yet it is not a pristine holdout.
- Survivorship (today's 24 coins), funding before ~2019-09 is a default
  rate, 4h candles (a bar touching stop and target counts as the stop).
- Per-trade R sums ignore the bot's portfolio limits (concurrent positions).
- F1 has a few hundred trades per year; a real but small edge may not
  clear rule 3. A fail then means "not proven", not "proven useless".
