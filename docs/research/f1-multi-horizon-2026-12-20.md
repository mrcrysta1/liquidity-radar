# F1 at several trend speeds — test A (2026-12-20)

**Findings (written after the single unseen run; numbers are the script's output).**

- **FAIL.** Trading three speeds at once did not beat F1 in either period.
  Design (2018-07 → 2024): blend +0.206R/trade vs F1 +0.212, total 470R vs
  513R, Sharpe-like 1.00 vs 1.02. Unseen (2025 → 2026-12): blend +0.015R vs
  F1 +0.033, total 14R vs 32R, Sharpe-like 0.10 vs 0.21.
- Blend − F1 per month: −0.55R (design), −0.73R (unseen, 95% −2.64 … +1.18).
- The only plus: drawdown slightly lower on unseen (69.9R vs 72.9R) — the
  speeds are so correlated that blending barely diversifies.
- The slow leg (EMA 600 / 55) lost on unseen (−0.013R); the fast leg made
  more total R in design but with lower R per trade. Nothing changes in the bot.

Plan (fixed before the run): [f1-multi-horizon-plan-2026-12-20.md](f1-multi-horizon-plan-2026-12-20.md). Script: `radar-worker/scripts/f1-multi-horizon.ts` (`npm run f1-multi-horizon -- --unseen`). 24 markets, 4h, F1's own engine (`trendBacktest`), conservative costs (0.10% per leg) + real funding. Blend: legs fast (EMA 100, 20-bar breakout, 10-bar exit), F1 (EMA 300 / 20 / 10) and slow (EMA 600 / 55 / 20), each at 1/3 R. No entry before bar 1800 of a market for any strategy.

## Verdict: **NOT PASSED — the blend does not go to the bot**

| Criterion | Pass | Value |
|---|---|---|
| 0. Design: blend − F1 mean monthly R > 0 | **no** | -0.545 R/month (95% -1.256 … +0.166) |
| 1. Unseen: blend − F1 monthly R, 95% range above 0 | **no** | -0.731 R/month (95% -2.642 … +1.179) |
| 2. Unseen: blend max DD ≤ 1.10 × F1 max DD | yes | 69.9R vs 72.9R (limit 80.2R) |

## Design (entries 2018-07-02 → 2024-12-31)

**Conservative costs (the test)**

| Strategy | Trades | Expectancy R/trade (95%) | Total R | Max DD R | Return ÷ DD | Sharpe-like (monthly ×√12) |
|---|---|---|---|---|---|---|
| F1 (current, 1R) | 2420 | +0.212 (+0.085 … +0.339) | 513.0 | 68.9 | 7.45 | 1.02 |
| Blend (3 legs × 1/3 R) | 6853 | +0.206 (+0.083 … +0.329) | 470.5 | 72.5 | 6.49 | 1.00 |
| · leg fast alone (1R) | 3072 | +0.186 (+0.071 … +0.300) | 570.4 | 71.2 | 8.02 | 1.01 |
| · leg f1 alone (1R) | 2420 | +0.212 (+0.085 … +0.339) | 513.0 | 68.9 | 7.45 | 1.02 |
| · leg slow alone (1R) | 1361 | +0.241 (+0.085 … +0.397) | 328.1 | 87.7 | 3.74 | 0.91 |

Blend − F1, R per entry month: -0.545 (95% -1.256 … +0.166, 78 months, widest grouping: day).

**Stress costs (information)**

| Strategy | Trades | Expectancy R/trade (95%) | Total R | Max DD R | Return ÷ DD | Sharpe-like (monthly ×√12) |
|---|---|---|---|---|---|---|
| F1 (current, 1R) | 2420 | +0.150 (+0.029 … +0.272) | 363.5 | 104.1 | 3.49 | 0.76 |
| Blend (3 legs × 1/3 R) | 6853 | +0.144 (+0.027 … +0.261) | 329.4 | 106.9 | 3.08 | 0.74 |
| · leg fast alone (1R) | 3072 | +0.128 (+0.018 … +0.238) | 393.9 | 116.1 | 3.39 | 0.72 |
| · leg f1 alone (1R) | 2420 | +0.150 (+0.029 … +0.272) | 363.5 | 104.1 | 3.49 | 0.76 |
| · leg slow alone (1R) | 1361 | +0.170 (+0.018 … +0.321) | 230.8 | 105.7 | 2.18 | 0.68 |

Blend − F1, R per entry month: -0.437 (95% -1.141 … +0.266, 78 months, widest grouping: day).

## Unseen (entries 2025-01-01 → 2026-12-20), run once

**Conservative costs (the test)**

| Strategy | Trades | Expectancy R/trade (95%) | Total R | Max DD R | Return ÷ DD | Sharpe-like (monthly ×√12) |
|---|---|---|---|---|---|---|
| F1 (current, 1R) | 957 | +0.033 (-0.191 … +0.257) | 31.9 | 72.9 | 0.44 | 0.21 |
| Blend (3 legs × 1/3 R) | 2825 | +0.015 (-0.196 … +0.227) | 14.3 | 69.9 | 0.21 | 0.10 |
| · leg fast alone (1R) | 1387 | +0.013 (-0.195 … +0.220) | 17.4 | 108.4 | 0.16 | 0.09 |
| · leg f1 alone (1R) | 957 | +0.033 (-0.191 … +0.257) | 31.9 | 72.9 | 0.44 | 0.21 |
| · leg slow alone (1R) | 481 | -0.013 (-0.251 … +0.225) | -6.3 | 45.2 | -0.14 | -0.07 |

Blend − F1, R per entry month: -0.731 (95% -2.642 … +1.179, 24 months, widest grouping: day).

**Stress costs (information)**

| Strategy | Trades | Expectancy R/trade (95%) | Total R | Max DD R | Return ÷ DD | Sharpe-like (monthly ×√12) |
|---|---|---|---|---|---|---|
| F1 (current, 1R) | 957 | -0.014 (-0.235 … +0.208) | -13.0 | 96.0 | -0.14 | -0.09 |
| Blend (3 legs × 1/3 R) | 2825 | -0.031 (-0.240 … +0.178) | -29.0 | 96.5 | -0.30 | -0.21 |
| · leg fast alone (1R) | 1387 | -0.032 (-0.237 … +0.173) | -44.1 | 143.6 | -0.31 | -0.23 |
| · leg f1 alone (1R) | 957 | -0.014 (-0.235 … +0.208) | -13.0 | 96.0 | -0.14 | -0.09 |
| · leg slow alone (1R) | 481 | -0.062 (-0.297 … +0.173) | -29.8 | 63.8 | -0.47 | -0.35 |

Blend − F1, R per entry month: -0.665 (95% -2.647 … +1.317, 24 months, widest grouping: day).

## Limits

- Survivorship (today's 24 coins); 4h bars; funding before ~2019-09 is a default rate.
- F1 was chosen on data up to 2026-01, so the unseen period is unseen for the extra legs, not for F1 itself.
- Three legs on one market are one netted position on the exchange; here they are separate (same R, no min-size rounding). No portfolio caps for either strategy.
- The monthly-difference range treats months as independent (trend trades can span months).
