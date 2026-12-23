# Positioning filter on F1 and C2 (2026-12-20)

Pre-registered in [ml2-positioning-plan-2026-12-20.md](ml2-positioning-plan-2026-12-20.md). Inputs: positioning (pos_oi_chg24_z, pos_oi_chg72_z, pos_oi_price24, pos_top_ls, pos_top_ls_chg3d, pos_acct_ls_z, pos_taker_24h); existing (coin_ret48_atr, coin_dist_ema20_atr, coin_atr_pct, coin_log_vol_ratio, btc_dist_ema200_atr, btc_ret48_atr, btc_atr_pct, breadth_above_ema50, breadth_ret12_atr, coin_residual48, coin_corr_btc_30d, coin_funding_3d_bps); shape F1 (breakout_atr, above_ema300_atr, ema300_slope30_atr, range20_atr) / C2 (breakdown_atr, below_ema300_atr, ema300_fall30_atr, range20_atr). Net of 0.10% per leg and real funding. Logistic L2 λ = 10, refit every half-year on trades closed ≥ 7 days before (≥ 200); take when p ≥ training win rate. Design: half-years before 2025; holdout 2025-01-01 on, run once. Ranges 95%, clustered by day / week / month.

## Findings (written after the run; numbers below are the script's output, `npm run ml2-positioning`)

- **Neither filter passed the rules fixed before the run.** F1: 3 of 5
  checks; C2: 0 of 5. By the plan, the study stops here — no second round on
  the same holdout, nothing goes to the bot, and no shadow strategy is
  proposed.
- **F1 (long breakouts), holdout 2025-01 → 2026-11, 957 trades:** the
  chosen lean model (positioning 7 + breakout shape 4) took 32% of the trades.
  Taken +0.163R vs F1 alone +0.033R; skipped −0.027R. The taken − skipped gap
  +0.189R has a 95% range of −0.186 … +0.565, so it may be luck (check 2
  fails). And in the design period (2023-07 → 2024-12) the skipped trades
  still earned +0.120R, so the filter would have thrown away profit in F1's
  good months (check 0 fails) — the same two failures as the November
  f1-filter.
- **Positioning adds nothing visible on F1.** The reference model without any
  positioning input (the November inputs, same trades) did as well or better
  in the holdout: taken +0.154R, skipped −0.086R, gap +0.240R (−0.141 …
  +0.621). In design the full model (old inputs + positioning) was worse than
  F1 alone (taken +0.093R vs +0.194R).
- **C2 (short breakdowns) has no edge to filter, and positioning does not
  find one.** C2 alone is about zero both in design (−0.015R) and holdout
  (−0.016R, 1133 trades). The chosen full model took 41% and picked the
  *worse* trades in the holdout: taken −0.095R vs skipped +0.039R (gap
  −0.135R, −0.404 … +0.134).
- **Data:** the archive's positioning history is shorter than advertised —
  BTC from 2020-09, the other older markets only from 2021-12 (INJ 2022-08),
  newer ones from listing. With 90 days of z-score history and the 200-trade
  minimum, the design was judged only from 2023-07 (F1 947 trades, C2 494).
  A thin design, as noted in the plan's addendum
  before the run.
- **Reading:** across candle, BTC, breadth, funding and now positioning
  inputs, no filter separates F1's or C2's winners from losers with a range
  clear of zero. The consistent pattern on F1 — any filter looks good in
  2025–2026 (F1's weak period) and costs profit in its strong periods — fits
  "F1 does worse in choppy markets" more than a learnable trade-level signal.
  Paper trading of the existing F1F / C6 shadows is the place to gather
  independent evidence; this study does not add a candidate.

## Verdicts

| Strategy | Chosen | Verdict | Checks passed |
|---|---|---|---|
| F1 | PL | **NOT PASSED** | 3 / 5 |
| C2 | PF | **NOT PASSED** | 0 / 5 |

## F1

3611 F1 trades in all (3159 since 2020-09-01, 932 of those without positioning inputs); 2227 with every input, 2020-10-06 → 2026-11-11. First judged trade (design): 2023-07-01.

| Criterion | Pass | Value |
|---|---|---|
| 0. Design: taken mean > F1 and skipped mean ≤ 0 | **no** | taken +0.389 vs F1 +0.194; skipped +0.120 |
| 1. Taken mean R above F1 alone | yes | +0.163 vs +0.033 |
| 2. Taken − skipped, range above zero | **no** | +0.189 (-0.186 … +0.565) |
| 3. Skipped trades not profitable (mean ≤ 0) | yes | -0.027 over 653 trades |
| 4. Return / drawdown of taken ≥ F1 alone | yes | 2.78 vs 0.48 |

### Design (before 2025)

| Filter | F1 trades | Taken | F1 alone R | Taken R (95%) | Skipped R (95%) | Taken − skipped (95%) | Total R F1 / taken | Return÷DD F1 / taken |
|---|---|---|---|---|---|---|---|---|
| PF: existing 16 + positioning 7 | 947 | 31% | +0.194 | +0.093 (-0.158 … +0.343) | +0.240 (+0.035 … +0.444) | -0.147 (-0.471 … +0.177) | 184 / 27 | 4.05 / 1.01 |
| PL: positioning 7 + shape 4 | 947 | 28% | +0.194 | +0.389 (+0.019 … +0.759) | +0.120 (-0.058 … +0.298) | +0.269 (-0.141 … +0.679) | 184 / 102 | 4.05 / 5.94 |
| REF: existing 16 only (reference) | 947 | 43% | +0.194 | +0.207 (-0.046 … +0.461) | +0.185 (-0.025 … +0.395) | +0.023 (-0.307 … +0.352) | 184 / 84 | 4.05 / 2.36 |

Chosen: **PL: positioning 7 + shape 4** (larger taken − skipped gap in design).

### Holdout (2025-01-01 on), run once

| Filter | F1 trades | Taken | F1 alone R | Taken R (95%) | Skipped R (95%) | Taken − skipped (95%) | Total R F1 / taken | Return÷DD F1 / taken |
|---|---|---|---|---|---|---|---|---|
| PL: positioning 7 + shape 4 | 957 | 32% | +0.033 | +0.163 (-0.155 … +0.481) | -0.027 (-0.227 … +0.173) | +0.189 (-0.186 … +0.565) | 32 / 49 | 0.48 / 2.78 |
| REF: existing 16 only (reference) | 957 | 50% | +0.033 | +0.154 (-0.190 … +0.499) | -0.086 (-0.248 … +0.076) | +0.240 (-0.141 … +0.621) | 32 / 73 | 0.48 / 2.20 |

## C2

3086 C2 trades in all (2735 since 2020-09-01, 899 of those without positioning inputs); 1836 with every input, 2021-04-18 → 2026-12-15. First judged trade (design): 2023-07-24.

| Criterion | Pass | Value |
|---|---|---|
| 0. Design: taken mean > C2 and skipped mean ≤ 0 | **no** | taken -0.018 vs C2 -0.015; skipped -0.012 |
| 1. Taken mean R above C2 alone | **no** | -0.095 vs -0.016 |
| 2. Taken − skipped, range above zero | **no** | -0.135 (-0.404 … +0.134) |
| 3. Skipped trades not profitable (mean ≤ 0) | **no** | +0.039 over 665 trades |
| 4. Return / drawdown of taken ≥ C2 alone | **no** | -0.64 vs -0.22 |

### Design (before 2025)

| Filter | C2 trades | Taken | C2 alone R | Taken R (95%) | Skipped R (95%) | Taken − skipped (95%) | Total R C2 / taken | Return÷DD C2 / taken |
|---|---|---|---|---|---|---|---|---|
| PF: existing 16 + positioning 7 | 494 | 52% | -0.015 | -0.018 (-0.418 … +0.382) | -0.012 (-0.360 … +0.337) | -0.007 (-0.537 … +0.524) | -7 / -5 | -0.09 / -0.11 |
| PL: positioning 7 + shape 4 | 494 | 46% | -0.015 | -0.081 (-0.379 … +0.217) | +0.040 (-0.332 … +0.413) | -0.121 (-0.598 … +0.356) | -7 / -18 | -0.09 / -0.48 |
| REF: existing 16 only (reference) | 494 | 53% | -0.015 | +0.010 (-0.393 … +0.412) | -0.042 (-0.373 … +0.288) | +0.052 (-0.469 … +0.573) | -7 / 3 | -0.09 / 0.07 |

Chosen: **PF: existing 16 + positioning 7** (larger taken − skipped gap in design).

### Holdout (2025-01-01 on), run once

| Filter | C2 trades | Taken | C2 alone R | Taken R (95%) | Skipped R (95%) | Taken − skipped (95%) | Total R C2 / taken | Return÷DD C2 / taken |
|---|---|---|---|---|---|---|---|---|
| PF: existing 16 + positioning 7 | 1133 | 41% | -0.016 | -0.095 (-0.264 … +0.073) | +0.039 (-0.170 … +0.249) | -0.135 (-0.404 … +0.134) | -19 / -45 | -0.22 / -0.64 |
| REF: existing 16 only (reference) | 1133 | 43% | -0.016 | -0.124 (-0.271 … +0.024) | +0.064 (-0.165 … +0.293) | -0.188 (-0.460 … +0.085) | -19 / -60 | -0.22 / -0.74 |

## Data coverage (metrics archive)

| Market | Days from | Days expected | Files | Missing (404) | First row |
|---|---|---|---|---|---|
| BTCUSDT | 2020-09-01 | 2301 | 2300 | 1 | 2020-09-01 |
| ETHUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| SOLUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| BNBUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| AAVEUSDT | 2020-10-15 | 2257 | 1844 | 413 | 2021-12-01 |
| ADAUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| ARBUSDT | 2023-03-23 | 1368 | 1367 | 1 | 2023-03-23 |
| AVAXUSDT | 2020-09-22 | 2280 | 1844 | 436 | 2021-12-01 |
| BCHUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| DOTUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| ETCUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| INJUSDT | 2020-10-21 | 2251 | 1585 | 666 | 2022-08-17 |
| NEARUSDT | 2020-10-14 | 2258 | 1843 | 415 | 2021-12-01 |
| UNIUSDT | 2020-09-17 | 2285 | 1844 | 441 | 2021-12-01 |
| APTUSDT | 2022-10-19 | 1523 | 1522 | 1 | 2022-10-19 |
| ATOMUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| DOGEUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| FILUSDT | 2020-10-15 | 2257 | 1844 | 413 | 2021-12-01 |
| LINKUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| LTCUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| OPUSDT | 2022-06-01 | 1663 | 1662 | 1 | 2022-06-01 |
| SUIUSDT | 2023-05-03 | 1327 | 1325 | 2 | 2023-05-03 |
| TRXUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
| XRPUSDT | 2020-09-01 | 2301 | 1844 | 457 | 2021-12-01 |
