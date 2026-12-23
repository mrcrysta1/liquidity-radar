# F1 meta-labeling — results (2026-12-20)

**Findings (written after the run; numbers below are the script's output, `npm run f1-meta-label`, run once).**

- **FAIL** by the pre-registered rule (3 of 4 checks passed; the one that
  decides whether it is luck did not). Nothing goes to the bot; no env flag
  was added.
- **Design (2021–2024, out-of-fold):** sizing adds nothing. Best candidate
  (A, logistic on "R > 0") +0.003R per trade (−0.044 … +0.049); total 323R vs
  317R plain, but max drawdown worse (78R vs 60R). B was the same, the GBDT
  (C) was worse. The model's 0.5× bucket still earned +0.150R/trade vs +0.187R
  for 1.5×: in F1's good years every breakout pays about the same.
- **Unseen (2025-01 → 2026-11, 957 trades):** sized +0.072R/trade vs plain
  +0.033R; total 68.5R vs 31.9R; max drawdown 60R vs 67R. The difference
  +0.038R/trade has a 95% range of −0.018 … +0.095, so it includes zero.
- **Where the unseen gain came from:** all of it from 2025 (+0.077R/trade,
  range above zero on its own); in 2026 it was −0.008R and the drawdown was
  worse (60R vs 45R). One good year, then nothing.
- **Reading:** this is the same pattern as the Nov 21 take/skip filter: the
  model helps when F1 is weak (2025) and does nothing or hurts when F1 is
  strong. Sizing (instead of skipping) did fix the old problem of throwing
  away profit in good years (design total R kept: 323 vs 317), but it did not
  add a provable edge. Not worth a live or paper change; more F1 live/paper
  data is the only way to settle the 2025 effect.

Plan: docs/research/f1-meta-label-plan-2026-12-20.md (committed before this run). 3272 F1 trades with all inputs on 24 markets (2018-09-21 → 2026-11-11), net of 0.05% fee + 0.05% slippage per leg and real funding. Inputs (10): coin_atr_pct, coin_atr_rank_1y, above_ema300_atr, ema300_slope30_atr, breakout_atr, range20_atr, btc_dist_ema200_atr, breadth_above_ema50, coin_funding_3d_bps, f1_hit30. Refit each half-year on trades closed ≥ 7 days before it (purge + embargo), ≥ 300 trades; sizes 0.5× / 1× / 1.5× by the training terciles. Ranges 95%, clustered by entry day / week / 30 days (widest).

## Verdict: **FAIL — meta-label sizing does not go further**

| Check | Pass | Value |
|---|---|---|
| 1. Design: out-of-fold mean difference > 0 | yes | +0.003 R/trade (-0.044 … +0.049) |
| 2. Unseen: sized total R > plain F1 total R | yes | 68.5 vs 31.9 R |
| 3. Unseen: 95% range of the difference above zero | **no** | +0.038 (-0.018 … +0.095) |
| 4. Unseen: sized max DD ≤ 1.10 × plain | yes | 60.4 vs 66.7 R (limit 73.4) |

## Design (half-years before 2025, out-of-fold)

| Variant | Trades | Avg size | Plain R/trade | Sized R/trade (95%) | Difference/trade (95%) | Total R plain / sized | Max DD R plain / sized |
|---|---|---|---|---|---|---|---|
| A logistic, R > 0 | 1885 | 0.98 | +0.168 | +0.171 (+0.031 … +0.311) | +0.003 (-0.044 … +0.049) | 317.4 / 322.8 | 60.3 / 77.6 |
| B logistic, R ≥ +1 | 1885 | 0.99 | +0.168 | +0.169 (+0.021 … +0.318) | +0.001 (-0.046 … +0.047) | 317.4 / 319.3 | 60.3 / 64.8 |
| C GBDT depth 2, R > 0 | 1885 | 0.98 | +0.168 | +0.147 (+0.012 … +0.282) | -0.022 (-0.068 … +0.025) | 317.4 / 276.3 | 60.3 / 87.6 |
| Skip bottom third (A, info only) | 1885 | 0.63 | +0.168 | +0.112 (+0.017 … +0.208) | -0.056 (-0.138 … +0.026) | 317.4 / 211.9 | 60.3 / 66.4 |

Chosen by the fixed rule: **A logistic, R > 0** (highest out-of-fold mean difference).

Size buckets (A, design): 0.5×: 703 trades, plain +0.150 R/trade · 1×: 561 trades, plain +0.171 R/trade · 1.5×: 621 trades, plain +0.187 R/trade

By year (chosen, design):

| Year | Trades | Avg size | Plain R/trade | Sized R/trade (95%) | Difference/trade (95%) | Total R plain / sized | Max DD R plain / sized |
|---|---|---|---|---|---|---|---|
| 2021 | 393 | 0.87 | +0.347 | +0.304 (-0.086 … +0.693) | -0.044 (-0.175 … +0.087) | 136.5 / 119.3 | 32.2 / 35.9 |
| 2022 | 313 | 0.82 | -0.064 | -0.074 (-0.248 … +0.100) | -0.011 (-0.066 … +0.045) | -19.9 / -23.2 | 37.6 / 37.0 |
| 2023 | 563 | 1.14 | +0.147 | +0.173 (-0.109 … +0.455) | +0.026 (-0.074 … +0.126) | 82.7 / 97.3 | 60.3 / 55.4 |
| 2024 | 616 | 0.98 | +0.192 | +0.210 (-0.067 … +0.487) | +0.018 (-0.050 … +0.087) | 118.1 / 129.4 | 42.5 / 43.2 |

## Unseen (2025-01-01 on), run once

| Variant | Trades | Avg size | Plain R/trade | Sized R/trade (95%) | Difference/trade (95%) | Total R plain / sized | Max DD R plain / sized |
|---|---|---|---|---|---|---|---|
| A logistic, R > 0 — conservative costs | 957 | 0.99 | +0.033 | +0.072 (-0.175 … +0.319) | +0.038 (-0.018 … +0.095) | 31.9 / 68.5 | 66.7 / 60.4 |
| A logistic, R > 0 — moderate (bot) costs, info | 957 | 0.99 | +0.045 | +0.084 (-0.164 … +0.331) | +0.039 (-0.018 … +0.095) | 43.0 / 79.9 | 61.8 / 59.3 |
| Skip bottom third (info only) | 957 | 0.64 | +0.033 | +0.057 (-0.106 … +0.220) | +0.024 (-0.062 … +0.109) | 31.9 / 54.5 | 66.7 / 43.4 |

Size buckets (unseen): 0.5×: 346 trades, plain -0.065 R/trade · 1×: 287 trades, plain +0.013 R/trade · 1.5×: 324 trades, plain +0.156 R/trade

| Year | Trades | Avg size | Plain R/trade | Sized R/trade (95%) | Difference/trade (95%) | Total R plain / sized | Max DD R plain / sized |
|---|---|---|---|---|---|---|---|
| 2025 | 516 | 0.92 | +0.003 | +0.081 (-0.188 … +0.349) | +0.077 (+0.029 … +0.126) | 1.6 / 41.6 | 46.4 / 37.6 |
| 2026 | 441 | 1.07 | +0.069 | +0.061 (-0.411 … +0.533) | -0.008 (-0.113 … +0.098) | 30.3 / 26.9 | 44.8 / 60.4 |

## Limits

- 2025+ is unseen by this model but not by the research team (the Nov 21 F1 filter study reported it). Nothing here was tuned to it.
- Survivorship (today's 24 coins); funding before ~2019-09 is a default rate; 4h candles; per-trade R sums ignore the bot's position limits.
- Few F1 trades per half-year, so ranges are wide; a fail means "not proven", not "proven useless".
