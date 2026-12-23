# Regime switching (2026-12-20)

**Findings (written after the run; numbers below are the script's output, `npm run regime-switch`).**

- **Not passed** by the rules fixed before the run: 2 of 5 checks failed, so
  regime switching stops here and nothing in the bot changes.
- **The map (A, chosen on pre-2025 trades):** bull-calm → X2; bull-volatile →
  C6; bear-calm → F1X long + C2 short; bear-volatile → C6. C2 is off
  everywhere except bear-calm.
- **2025 → now (run once):** the switch made 67.7R over 1336 trades
  (+0.051R per trade, 95% range −0.136 … +0.237) with a 66.9R max drawdown:
  return / drawdown 1.01. F1 alone: 31.9R, +0.033R, DD 66.7R, 1.01 vs 0.48.
  All strategies everywhere (stacked): 213.7R, +0.042R, DD 326.9R, 0.65.
- **Why it fails:** (1) it was not positive in 5 of 8 unseen quarters (F1
  alone lost in 6 of 8); the whole gain is three quarters (2025-Q3,
  2026-Q2, 2026-Q3), mostly 2026-Q3 (+64R).
  (2) The map is not stable: in bear-volatile the long side is "off" in
  2018–20 and 2021–22 and only "on" in 2023–24 and the whole design period.
  The per-trade range still includes zero, so the better total may be luck.
- **What it does show:** the switch did not hurt — every unseen number is at
  least as good as F1 alone — and C2 limited to bear-calm is the one
  assignment that held in 2 of 3 sub-periods. The k-means variant (B) did
  better (96.6R, return / DD 1.59, 5 of 8 quarters positive) but its map is
  also unstable, and it is secondary by the plan: it cannot rescue the test.
- **2025–2026 is not truly unseen** (see Limits). Even so the test failed.

Plan fixed before the run: docs/research/regime-switch-plan-2026-12-20.md. 24 markets, 4h, the bot's own strategy code, conservative costs (0.10% per leg) + real funding. F1 entries 2018-01-20 → 2026-11-11. Design: entries before 2025-01-01; unseen: 2025-01-01 → now, run once. Ranges 95%, clustered by day / week / month (the widest). Return / DD = total R ÷ max drawdown in R, trades in entry order.

## Verdict: **NOT PASSED — regime switching stops here**

| Criterion (A, primary) | Pass | Value |
|---|---|---|
| 1. Return / max drawdown better than F1 alone | yes | 1.01 vs 0.48 |
| 2. Total R not lower than F1 alone | yes | 67.7 vs 31.9 |
| 3. 95% range of mean R above 0, or its low end above F1 alone's | yes | +0.051 (-0.136 … +0.237) vs F1 +0.033 (-0.191 … +0.257) |
| 4. Positive in most unseen quarters | **no** | 3 of 8 |
| 5. Map stable (each on/off matches ≥ 2 of 3 sub-periods) | **no** | bear-volatile long on: 1/3 |

## Regime map A: BTC EMA(300) × ATR% vs trailing-year median

Chosen on the design period: mean ≥ +0.05R and ≥ 30 independent trades (sub-periods ≥ 10).

| Regime | Long | Short | 2018–2020 long / short | 2021–2022 long / short | 2023–2024 long / short |
|---|---|---|---|---|---|
| bull-calm | **X2** | **flat** | X2 / flat | F1 / flat | X2 / flat |
| bull-volatile | **C6** | **flat** | C6 / flat | C6 / flat | C6 / flat |
| bear-calm | **F1X** | **C2** | F1X / C2 | flat / C2 | F1X / flat |
| bear-volatile | **C6** | **flat** | flat / flat | flat / flat | F1X / flat |

Design-period evidence (ungated trades, mean R conservative, ≈ independent trades):

| Regime | F1 | F1X | X2 | C6 | C2 |
|---|---|---|---|---|---|
| bull-calm | +0.216 (n 1195, ≈565) | +0.225 (n 1120, ≈501) | +0.264 (n 1055, ≈510) | +0.161 (n 556, ≈296) | — (n 0, ≈0) |
| bull-volatile | +0.241 (n 1002, ≈517) | +0.281 (n 957, ≈449) | +0.248 (n 869, ≈426) | +0.360 (n 387, ≈235) | — (n 0, ≈0) |
| bear-calm | +0.042 (n 272, ≈127) | +0.112 (n 263, ≈144) | -0.045 (n 223, ≈112) | +0.029 (n 83, ≈60) | +0.178 (n 1124, ≈175) |
| bear-volatile | +0.080 (n 185, ≈82) | +0.081 (n 180, ≈70) | +0.064 (n 120, ≈86) | +0.112 (n 54, ≈43) | -0.040 (n 827, ≈90) |

## Regime map B: k-means (k = 4) on BTC 30-day return / volatility, refit yearly

Chosen on the design period: mean ≥ +0.05R and ≥ 30 independent trades (sub-periods ≥ 10).

| Regime | Long | Short | 2018–2020 long / short | 2021–2022 long / short | 2023–2024 long / short |
|---|---|---|---|---|---|
| k1 | **flat** | **flat** | flat / flat | X2 / C2 | flat / flat |
| k2 | **X2** | **flat** | X2 / C2 | C6 / C2 | F1 / flat |
| k3 | **F1X** | **C2** | X2 / flat | F1X / flat | C6 / C2 |
| k4 | **C6** | **flat** | C6 / flat | X2 / flat | X2 / flat |

Design-period evidence (ungated trades, mean R conservative, ≈ independent trades):

| Regime | F1 | F1X | X2 | C6 | C2 |
|---|---|---|---|---|---|
| k1 | -0.030 (n 30, ≈18) | -0.105 (n 27, ≈15) | +0.356 (n 21, ≈21) | -0.033 (n 4, ≈4) | +0.235 (n 154, ≈21) |
| k2 | +0.082 (n 801, ≈373) | +0.083 (n 773, ≈321) | +0.098 (n 662, ≈392) | +0.015 (n 233, ≈164) | +0.020 (n 1345, ≈163) |
| k3 | +0.253 (n 1556, ≈631) | +0.300 (n 1467, ≈609) | +0.266 (n 1373, ≈558) | +0.259 (n 786, ≈365) | +0.101 (n 336, ≈54) |
| k4 | +0.353 (n 213, ≈181) | +0.361 (n 200, ≈163) | +0.302 (n 179, ≈106) | +0.526 (n 57, ≈37) | -0.818 (n 5, ≈3) |

## Unseen (2025-01-01 → now), run once

| Portfolio | Trades | ≈ indep. | Mean R (95%) | Total R | Max DD R | Return / DD | Win % |
|---|---|---|---|---|---|---|---|
| Regime switch A | 1336 | 205 | +0.051 (-0.136 … +0.237) | 67.7 | 66.9 | 1.01 | 32 |
| Regime switch B (secondary) | 1260 | 166 | +0.077 (-0.137 … +0.291) | 96.6 | 60.6 | 1.59 | 30 |
| F1 alone (live today) | 957 | 140 | +0.033 (-0.191 … +0.257) | 31.9 | 66.7 | 0.48 | 28 |
| All strategies everywhere (stacked) | 5104 | 174 | +0.042 (-0.157 … +0.241) | 213.7 | 326.9 | 0.65 | 30 |
| X1 (F1 in bull regimes, reference) | 817 | 120 | +0.051 (-0.187 … +0.288) | 41.5 | 59.5 | 0.70 | 29 |

| Quarter | Regime switch A | F1 alone | All everywhere | Regime switch B |
|---|---|---|---|---|
| 2025-Q1 | -0.0R (185) | -16.8R (93) | -52.1R (533) | -16.1R (76) |
| 2025-Q2 | -12.7R (174) | -3.1R (165) | -37.0R (748) | -9.9R (155) |
| 2025-Q3 | +17.1R (254) | +29.6R (207) | +105.5R (962) | +32.2R (205) |
| 2025-Q4 | -8.1R (109) | -8.1R (51) | -18.8R (416) | +2.7R (57) |
| 2026-Q1 | -10.3R (99) | -24.8R (79) | -110.0R (517) | +8.2R (190) |
| 2026-Q2 | +31.7R (160) | -1.4R (131) | +31.1R (675) | +28.1R (185) |
| 2026-Q3 | +64.2R (249) | +93.3R (170) | +431.3R (822) | +66.7R (257) |
| 2026-Q4 | -14.2R (106) | -36.8R (61) | -136.3R (431) | -15.4R (135) |

## Design period (before 2025) — in-sample for the switch, shown for scale

| Portfolio | Trades | ≈ indep. | Mean R (95%) | Total R | Max DD R | Return / DD | Win % |
|---|---|---|---|---|---|---|---|
| Regime switch A | 3147 | 896 | +0.226 (+0.098 … +0.355) | 711.8 | 81.4 | 8.75 | 35 |
| Regime switch B (secondary) | 2688 | 1062 | +0.216 (+0.087 … +0.346) | 581.4 | 73.0 | 7.97 | 31 |
| F1 alone (live today) | 2654 | 1093 | +0.198 (+0.080 … +0.316) | 525.1 | 66.7 | 7.88 | 31 |
| All strategies everywhere (stacked) | 12755 | 1230 | +0.198 (+0.088 … +0.307) | 2523.2 | 250.0 | 10.09 | 32 |
| X1 (F1 in bull regimes, reference) | 2283 | 1007 | +0.236 (+0.105 … +0.366) | 537.8 | 66.5 | 8.09 | 32 |

## Secondary: B on the same pass criteria

B: **does not pass** (reported only).

| Criterion (B) | Pass | Value |
|---|---|---|
| 1. Return / max drawdown better than F1 alone | yes | 1.59 vs 0.48 |
| 2. Total R not lower than F1 alone | yes | 96.6 vs 31.9 |
| 3. 95% range of mean R above 0, or its low end above F1 alone's | yes | +0.077 (-0.137 … +0.291) vs F1 +0.033 (-0.191 … +0.257) |
| 4. Positive in most unseen quarters | yes | 5 of 8 |
| 5. Map stable (each on/off matches ≥ 2 of 3 sub-periods) | **no** | k2 short off: 1/3; k3 short on: 1/3 |

## Limits

- 2025–2026 is not truly unseen: earlier studies reported every strategy's 2025–2026 results and regime tables over the whole history, and C2, F1X, X1, X2 and C6 were designed after 2025 was seen. Only the map itself was chosen on pre-2025 trades.
- Survivorship (today's 24 coins); funding before ~2019-09 is a default rate; 4h candles.
- "All strategies everywhere" stacks 1R positions from six strategies that share most entries; compare its return / DD, not its total R.
- Gating is on entries only; a gated trade can still be open into a different regime, and two long sleeves can briefly hold the same market at a regime change.
