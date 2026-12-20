# Positioning filter on F1 and C2 — pre-registered plan (2026-12-20)

Written **before** any positioning data was downloaded or any result was seen.
Everything below is fixed; the script (`npm run ml2-positioning`,
`radar-worker/scripts/ml2-positioning.ts`) implements exactly this. The
results go to `ml2-positioning-2026-12-20.md`. If it fails, it stops: no second
round on the same holdout.

## Why

The November studies found that price, BTC, breadth and funding inputs carry
no skill for the 1.5 / 2.25-ATR bracket (ml-skill, ml-inputs, ml2-eval). The
best ML result was a logistic filter on F1's entries (f1-filter): holdout
taken +0.134R vs F1 alone +0.033R, but the taken − skipped gap's 95% range
included 0 and the filter threw away profitable trades in 2019–2024.

All of those inputs came from candles and funding. One family was never used:
**futures positioning** — open interest, long/short ratios and taker
imbalance. Binance's public archive has them every 5 minutes per symbol since
2020-09-01 (`data.binance.vision/data/futures/um/daily/metrics/…`).

## Hypothesis

Positioning tells which F1 breakouts (long) and which C2 breakdowns (short)
follow through:

- A breakout with **rising open interest** (new positions entering in the
  direction of the move) follows through more often than one driven by
  short covering / long liquidation (OI falling while price moves).
- A move into an already **crowded** side (high long/short ratios for a long,
  low for a short) fails more often (crowded positioning unwinds).
- **Taker imbalance** in the direction of the trade over the last day shows
  real aggression behind the move.

The direction of each effect is not imposed: the logistic model learns the
signs from the training data. The hypothesis is only that these inputs add
something the candle/funding inputs did not.

## Data

- Markets: the bot's 24 (BOT_SYMBOLS in `.github/workflows/trading-bot.yml`,
  same as `SYMBOLS` in `scripts/research-data.ts`). None of them is a
  1000-multiplier perp (all are plain `…USDT`); the script reports it if any
  file set is missing.
- Daily files `<SYM>-metrics-YYYY-MM-DD.zip`, from the later of 2020-09-01 and
  the market's first 4h futures bar, to yesterday. Downloaded at most 8 at a
  time with retries; a 404 is recorded as a missing day (not retried). Cached
  in `radar-worker/.cache/metrics/` (gitignored).
- Columns used: `sum_open_interest` (OI in coins, so it is not price × OI),
  `sum_toptrader_long_short_ratio` (top traders' positions),
  `count_long_short_ratio` (all accounts), `sum_taker_long_short_vol_ratio`
  (taker buy / sell volume in the 5 minutes). Duplicate rows are dropped.
- **Sampling at the 4h bar close, with a 5-minute safety lag:** for the 4h bar
  that closes at `c`, the snapshot is the last row with `create_time ≤ c − 5
  min`, and it must be no older than 1 hour (else that bar's snapshot is
  missing). The taker figure uses rows with `create_time` in `(c − 24h − 5
  min, c − 5 min]`.
- Candles, funding, costs and the F1 / C2 trades come from the existing
  research code (`scripts/research-data.ts`), unchanged.

## Inputs

Seven new positioning inputs at the signal bar `i` (the bar whose close
triggers the entry), using only data up to that close:

| Input | Definition |
|---|---|
| `pos_oi_chg24_z` | Δ log OI over 6 bars (24h), as a z-score against that coin's own previous 540 values (90 days; at least 180 valid) |
| `pos_oi_chg72_z` | the same over 18 bars (72h) |
| `pos_oi_price24` | sign(Δ log OI 24h) × sign(Δ log close 24h): +1 new positions with the move, −1 positions closing into it |
| `pos_top_ls` | log of the top-trader position long/short ratio |
| `pos_top_ls_chg3d` | change of `pos_top_ls` over 18 bars (3 days) |
| `pos_acct_ls_z` | log of the all-accounts long/short ratio, z-scored against the previous 90 days (as above) |
| `pos_taker_24h` | mean of log(taker buy/sell volume ratio) over the 5-min rows of the last 24h (at least 144 rows) |

The z-score window ends at the bar before `i` (the current value is not part
of its own reference).

Existing inputs (as f1-filter): ML2's 12 (coin, BTC, breadth, relative,
funding) and the 4 breakout-shape inputs. For C2 the 4 shape inputs are the
mirror image: how far the close broke **below** the prior 20-bar low, how far
it sits **below** EMA(300), EMA(300)'s **downward** slope over 30 bars, the
20-bar range width — all in ATR.

A trade is in the study only when all its inputs exist (so the study period
starts once 90 days of positioning history exist, ~2020-12, later for markets
listed later). "Strategy alone" is always measured on the same trades.

## Model

The f1-filter approach, unchanged:

- Label: the trade made money (net R > 0) after 0.10% per leg and real
  funding (`PROFILES[1]`, `netR`).
- Logistic regression, L2 λ = 10, inputs standardised on the training set.
- Take a trade when its probability ≥ the training set's win rate.
- Walk-forward: refit every half-year (1 Jan / 1 Jul) on that strategy's
  trades **closed at least 7 days before** the half-year starts (expanding
  window), at least **200** training trades (300 in f1-filter; lowered because
  the positioning history starts in late 2020 and C2 trades fewer times;
  fixed before any trade was counted).
- F1 and C2 each get their own model, fitted only on their own trades.

Two candidates per strategy, chosen on the design period only:

- **PF** (full): the 16 existing inputs + the 7 positioning inputs (23).
- **PL** (lean): the 7 positioning inputs + the 4 shape inputs (11).

The candidate with the larger design taken − skipped mean R gap is chosen, as
f1-filter did. A third model, **REF** (the 16 existing inputs only, on the same
trades), is shown for reference in both periods and can never be chosen; it
shows what the positioning data adds.

## Periods

- **Design:** half-years starting 2020-09 → 2024-12 (in practice the first
  half-year with a 200-trade training set). Only here are settings chosen.
- **Holdout:** 2025-01-01 → the latest closed trade, run **once**, with the
  chosen candidate.

**Honest note:** 2025–2026 is not a pristine holdout. F1's 2025–2026 trades
were already looked at once in the November f1-filter study (with different,
candle-only inputs: the logistic filter helped there but failed the gap
check), and C2's 2025–2026 behaviour has been visible in the bot's shadow
journal and the audits. The positioning inputs themselves have never been
looked at on any period, and no setting here was chosen from 2025–2026.

## Pass criteria (each strategy on its own; all five must hold)

Copied from f1-filter, "strategy" = F1 or C2:

0. **Design:** taken mean R > strategy alone, and skipped mean R ≤ 0 (the
   filter does not throw away profit in the design period).
1. **Holdout:** taken mean R > strategy alone.
2. **Holdout:** taken − skipped mean R, with its 95% range (clustered by
   day / week / month, the two groups combined) **above zero**.
3. **Holdout:** skipped mean R ≤ 0.
4. **Holdout:** return / max drawdown of the taken trades ≥ the strategy alone.

With two strategies tested, one pass out of two is weaker evidence than it
looks; it would only justify paper (shadow) trading, never live use.

## If it passes

Describe (not build) a paper-only shadow strategy: the strategy's own entries
and exits, taken only when the filter says so, the model refit every
half-year, the positioning inputs read live from `/futures/data/*` endpoints
(the same series as the archive). It would not be wired into the bot in this
task, and the live bot and `trading-bot.yml` are not changed.

## Limits known in advance

- Survivorship (today's 24 coins); 4h bars; positioning history starts
  2020-09, so the design has fewer trades than f1-filter's.
- The taken − skipped range treats the two groups as independent (they share
  market days), so it is approximate.
- The archive's metrics are Binance's own aggregates; their exact
  timestamp convention (period start vs end) is not documented, hence the
  5-minute safety lag.

## Addendum after the download, before any model was fitted (2026-12-20)

`npm run ml2-positioning -- --data` downloads and checks the data only (no
trade outcome, no model). What it showed:

- **The archive does not start in 2020-09 for most markets.** Only BTCUSDT has
  files from 2020-09-01. The other 19 older markets start on **2021-12-01**
  (INJUSDT on 2022-08-17); the 404s before that are recorded as missing.
  ARB, APT, OP and SUI start at their listing (2022-06 … 2023-05). Inside
  those ranges there is one missing day (SUIUSDT 2023-12-13). No
  1000-multiplier perp is involved.
- With the 90-day z-score history, the altcoin trades therefore enter the
  study from about **2022-03**, and the design period is in practice
  2022-03 → 2024-12 (BTC from 2020-12). The design is smaller than planned.
- **Nothing is changed** because of this: same inputs, same models, same
  200-trade minimum, same periods and checks. A half-year without a
  200-trade training set is simply not judged.
