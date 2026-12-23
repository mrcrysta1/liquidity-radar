# Cross-sectional ranking — results (2026-12-20)

Plan (committed before the first run): docs/research/xs-ranking-plan-2026-12-20.md.
Script: `cd radar-worker && npm run xs-ranking` (design period, freezes the
choices), then `npm run xs-ranking -- --unseen` (run once). Research only:
nothing in the bot or trading-bot.yml changed.

## Verdict: **FAILED — all four candidates. The idea stops here as tested.**

No second round on the unseen period. No shadow strategy is proposed.

## Findings (plain)

- **Market-neutral did what it promised on the market side.** The
  long/short books had small betas to BTC (−0.23 … +0.09 on unseen data,
  three of four inside ±0.2) while BTC fell 50% and the equal-weight long of
  the coins lost 47–60% a year. The market's direction really does cancel.
- **But no steady relative skill is left after that.** None of the four
  frozen strategies passed; three lost money on unseen data.
  - U24 factor composite (momentum 7/30/90d, 3-day continuation, high
    volatility, low funding; daily rebalance): design Sharpe **+1.51**,
    unseen **−1.27** (−29% a year, max drawdown 54%). Its momentum parts
    worked in 2020–21 and faded; 2025–26 punished them.
  - U24 ML (GBDT, 7-day rebalance): unseen Sharpe **+0.60**, +13% a year,
    max drawdown 26% — but the 95% range of its mean daily return includes 0
    (−5.9 … +14.0 bp), its beta is −0.23 (fails |β| < 0.2), and the same
    model made nothing in design (Sharpe −0.03). One good unseen run of a
    strategy that was flat before is luck until shown otherwise.
  - U80 factor composite (30-day momentum, 1-day reversal, low funding;
    weekly): unseen Sharpe **+0.11**, −0.3% a year, 4 of 8 quarters up.
  - U80 ML (GBDT, 3-day): unseen Sharpe **−0.34**, −16% a year.
- **Costs are the wall.** A daily rebalance trades 0.6–1.0 of the book a
  day; at 0.10% per leg that is 23–37% a year, more than any factor earns.
  Weekly rebalancing cuts it to about 6%.
- **The one factor that held up in both periods in U24 is funding carry**
  (long the low-funding coins, short the high-funding ones): design +1.15,
  unseen +0.99, but its range (−1.0 … +9.7 bp/day) includes 0. In U80 the
  same factor flipped (design +1.15, unseen −0.54) although it *collected*
  about 45% a year in funding: the crowded high-funding coins it shorted
  kept rising by more. Context only — not a pre-registered candidate.
- **The reversal effect from the earlier 4h study did not carry over.** In
  daily cross-sectional form the 1–3 day and 1–3 month signals were
  momentum-like in U24's design period; in U80 a weak 1-day reversal
  (design +0.33) was gone on unseen data (−0.12). Single-factor signs
  changed from year to year (table below).
- **Why the ML rankers lost even in design (found in design, not fixed):**
  they predict the coin's *rank* of next-period return, which rewards the
  median outcome, while the book earns the *mean*. Ridge's largest weight
  was "low volatility ranks higher", but high-volatility coins had the
  higher mean return in 2020–24. A volatility-scaled return target would be
  a new proposal, not part of this test.
- **Survivorship:** U80 includes delisted perps while they traded (Binance
  still lists 140 settled USDT perps), which limits the bias; U24 is
  today's list (survivors). Both failed, so the bias does not change the
  verdict.

## Summary table — unseen 2025-01-01 → 2026-12-19, after 0.10%/leg costs and real funding

| Universe | Version (frozen in design) | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block) | Quarters up | Verdict |
|---|---|---|---|---|---|---|---|---|
| U24 | Factor composite, daily, q 20% | −1.27 | −29.4% | 53.7% | −0.10 | −8.7 (−18.4 … +1.3) | 2/8 | fail |
| U24 | ML GBDT, 7-day, q 20% | +0.60 | +13.3% | 26.0% | −0.23 | +4.4 (−5.9 … +14.0) | 6/8 | fail (range, beta) |
| U80 | Factor composite, 7-day, q 30% | +0.11 | −0.3% | 31.0% | −0.12 | +0.7 (−7.6 … +8.7) | 4/8 | fail |
| U80 | ML GBDT, 3-day, q 20% | −0.34 | −16.3% | 42.3% | +0.09 | −3.2 (−14.5 … +7.3) | 3/8 | fail |
| — | BTC perp buy and hold | −0.54 | total −49.7% | 65.4% | 1 | | | |

Design-period Sharpe of the same four: +1.51, −0.03, +0.63, +0.25.

## Design-period Sharpe by year (`--diag`, design data only)

| U24 | 2020 | 2021 | 2022 | 2023 | 2024 |
|---|---|---|---|---|---|
| composite | +2.90 | +2.64 | −0.35 | +0.86 | +0.94 |
| ML GBDT k=7 (chosen) | — | +0.39 | +0.70 | −0.94 | −0.18 |
| ridge k=1 | — | −2.12 | −1.09 | −1.84 | −0.63 |
| mom7 | +2.94 | +1.43 | +0.69 | +0.28 | −0.77 |
| mom30 | +3.18 | +1.55 | +0.71 | +1.74 | −0.52 |
| rev3 (continuation) | +4.21 | +0.79 | +0.01 | +0.71 | −1.21 |
| fund3 (low long) | +0.66 | +2.71 | −1.26 | +0.32 | +1.02 |

| U80 | 2021 | 2022 | 2023 | 2024 |
|---|---|---|---|---|
| composite | +0.48 | +0.31 | +0.52 | +1.34 |
| ML GBDT k=3 (chosen) | — | +1.67 | −0.70 | +0.55 |
| mom30 | −0.43 | −0.08 | +0.85 | +0.65 |
| rev1 (low long) | +0.73 | −0.12 | +0.12 | +0.98 |
| fund3 (low long) | +2.05 | +1.51 | −0.16 | +1.24 |

## Limits

- Four candidates went to the unseen period, so even one pass would have
  been weaker evidence than it looks; none passed.
- Daily close-to-close fills, no market impact. 0.10% per leg is
  conservative for the U24 majors and probably light for the smaller U80
  coins.
- 4h rebalancing was not tested (plan §3): daily already loses to costs.
- U80 needs ≥ 365 days of perp history, so freshly listed coins (often the
  most volatile) are never ranked.

---

The script's full output follows (design phase, then the single unseen run).
"Costs / funding per yr": costs paid / funding received (negative = paid).
"Max DD" is shown with a + sign (a fall of that size).

## Design period (≤ 2024-12-31)

### U24

Eligible coins per traded day: 10–24 (2388 traded days in the whole panel).

#### Single factors (best setting per factor, equal $)

| Factor | Sign | k | q | Design Sharpe | Return / yr | Beta | Other sign best |
|---|---|---|---|---|---|---|---|
| mom7 | high long | 1 | 20% | +0.95 | +38.0% | -0.04 | -0.77 |
| mom30 | high long | 3 | 30% | +1.21 | +40.9% | -0.01 | -0.95 |
| mom90 | high long | 1 | 30% | +0.87 | +25.0% | +0.00 | -0.68 |
| rev1 | high long | 7 | 30% | +0.00 | -5.0% | -0.01 | -0.23 |
| rev3 | high long | 3 | 20% | +0.76 | +26.2% | -0.06 | -0.81 |
| vol30 | high long | 3 | 30% | +0.73 | +24.0% | +0.15 | -0.23 |
| fund3 | low long | 3 | 30% | +1.15 | +38.1% | -0.01 | -0.40 |
| vchg | high long | 7 | 30% | +0.21 | -1.6% | +0.00 | -0.12 |

Composite members (design Sharpe > 0.3): +mom7, +mom30, +mom90, +rev3, +vol30, −fund3

#### Composite: k × q (equal $)

| Strategy | Period | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block range) | Quarters up | Turnover/day | Costs / funding per yr |
|---|---|---|---|---|---|---|---|---|---|
| composite k=1d, q=20%, equal $ | 2020-06-07 → 2024-12-31 | +1.51 | +72.0% | +29.7% | +0.00 | +17.2 (+7.0 … +27.8) | 14/19 | 0.63 | +23.1% / +3.9% |
| composite k=1d, q=30%, equal $ | 2020-06-07 → 2024-12-31 | +1.41 | +58.3% | +21.5% | +0.04 | +14.3 (+5.1 … +24.1) | 12/19 | 0.52 | +18.8% / +2.9% |
| composite k=3d, q=20%, equal $ | 2020-06-07 → 2024-12-31 | +1.08 | +44.6% | +36.0% | -0.01 | +12.5 (+2.0 … +22.8) | 13/19 | 0.34 | +12.4% / +3.9% |
| composite k=3d, q=30%, equal $ | 2020-06-07 → 2024-12-31 | +1.26 | +42.0% | +30.7% | +0.00 | +11.0 (+2.7 … +19.2) | 12/19 | 0.28 | +10.2% / +3.0% |
| composite k=7d, q=20%, equal $ | 2020-06-08 → 2024-12-31 | +0.75 | +25.6% | +42.3% | +0.03 | +8.6 (-1.4 … +18.7) | 12/19 | 0.18 | +6.6% / +4.0% |
| composite k=7d, q=30%, equal $ | 2020-06-08 → 2024-12-31 | +0.78 | +24.1% | +44.0% | +0.01 | +7.6 (-0.7 … +16.7) | 10/19 | 0.16 | +5.7% / +2.9% |

**Chosen factor strategy: composite, k=1d, q=20%, equal $** (equal-$ design beta +0.00).

#### ML ranker (walk-forward, equal $)

| Strategy | Period | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block range) | Quarters up | Turnover/day | Costs / funding per yr |
|---|---|---|---|---|---|---|---|---|---|
| ridge k=1d, q=20%, equal $ | 2021-06-08 → 2024-12-31 | -1.38 | -37.6% | +84.8% | -0.14 | -11.6 (-21.1 … -2.1) | 3/15 | 0.67 | +24.5% / +5.2% |
| ridge k=1d, q=30%, equal $ | 2021-06-08 → 2024-12-31 | -1.20 | -27.6% | +74.8% | -0.14 | -8.0 (-14.7 … -0.6) | 5/15 | 0.51 | +18.6% / +3.5% |
| ridge k=3d, q=20%, equal $ | 2021-06-11 → 2024-12-31 | -0.48 | -18.3% | +65.9% | -0.16 | -4.2 (-13.2 … +5.5) | 6/15 | 0.26 | +9.6% / +5.7% |
| ridge k=3d, q=30%, equal $ | 2021-06-11 → 2024-12-31 | -0.63 | -16.4% | +61.9% | -0.14 | -4.1 (-10.7 … +2.8) | 5/15 | 0.22 | +7.9% / +3.7% |
| ridge k=7d, q=20%, equal $ | 2021-06-14 → 2024-12-31 | -0.84 | -26.3% | +72.1% | -0.16 | -7.1 (-15.4 … +1.5) | 5/15 | 0.14 | +5.2% / +4.3% |
| ridge k=7d, q=30%, equal $ | 2021-06-14 → 2024-12-31 | -0.78 | -19.1% | +60.1% | -0.12 | -5.1 (-11.8 … +1.9) | 6/15 | 0.12 | +4.4% / +3.4% |
| gbdt k=1d, q=20%, equal $ | 2021-06-08 → 2024-12-31 | -0.97 | -28.3% | +77.1% | -0.13 | -7.9 (-16.0 … +0.6) | 4/15 | 0.80 | +29.4% / +4.5% |
| gbdt k=1d, q=30%, equal $ | 2021-06-08 → 2024-12-31 | -1.26 | -26.2% | +70.9% | -0.09 | -7.6 (-14.0 … -0.6) | 5/15 | 0.66 | +24.3% / +3.8% |
| gbdt k=3d, q=20%, equal $ | 2021-06-11 → 2024-12-31 | -0.38 | -12.9% | +62.7% | -0.10 | -2.8 (-11.0 … +5.3) | 7/15 | 0.37 | +13.3% / +4.3% |
| gbdt k=3d, q=30%, equal $ | 2021-06-11 → 2024-12-31 | -0.85 | -18.5% | +64.3% | -0.07 | -5.0 (-11.5 … +1.6) | 6/15 | 0.31 | +11.3% / +3.8% |
| gbdt k=7d, q=20%, equal $ | 2021-06-14 → 2024-12-31 | -0.03 | -4.7% | +39.1% | -0.11 | -0.3 (-8.3 … +8.1) | 9/15 | 0.16 | +5.8% / +3.1% |
| gbdt k=7d, q=30%, equal $ | 2021-06-14 → 2024-12-31 | -0.25 | -7.4% | +42.9% | -0.09 | -1.5 (-8.1 … +5.5) | 7/15 | 0.14 | +5.2% / +2.5% |

**Chosen ML strategy: gbdt, k=7d, q=20%, equal $** (equal-$ design beta -0.11).

### U80

Eligible coins per traded day: 25–80 (2013 traded days in the whole panel).

#### Single factors (best setting per factor, equal $)

| Factor | Sign | k | q | Design Sharpe | Return / yr | Beta | Other sign best |
|---|---|---|---|---|---|---|---|
| mom7 | high long | 7 | 20% | +0.07 | -1.8% | -0.03 | -0.45 |
| mom30 | high long | 7 | 20% | +0.31 | +4.6% | -0.02 | -0.29 |
| mom90 | low long | 3 | 30% | +0.19 | +1.9% | +0.01 | -0.40 |
| rev1 | low long | 7 | 20% | +0.33 | +5.3% | +0.01 | -0.84 |
| rev3 | high long | 7 | 30% | +0.30 | +3.7% | -0.03 | -0.27 |
| vol30 | high long | 3 | 30% | +0.26 | +3.5% | +0.12 | -0.13 |
| fund3 | low long | 1 | 30% | +1.15 | +17.2% | -0.02 | -1.47 |
| vchg | low long | 7 | 30% | +0.07 | -0.5% | +0.01 | -0.10 |

Composite members (design Sharpe > 0.3): +mom30, −rev1, −fund3

#### Composite: k × q (equal $)

| Strategy | Period | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block range) | Quarters up | Turnover/day | Costs / funding per yr |
|---|---|---|---|---|---|---|---|---|---|
| composite k=1d, q=20%, equal $ | 2021-06-17 → 2024-12-31 | -0.64 | -12.6% | +49.8% | -0.00 | -3.2 (-7.7 … +1.5) | 3/15 | 1.01 | +36.8% / +12.4% |
| composite k=1d, q=30%, equal $ | 2021-06-17 → 2024-12-31 | -0.82 | -13.6% | +49.9% | -0.01 | -3.6 (-8.0 … +0.9) | 5/15 | 0.84 | +30.7% / +9.9% |
| composite k=3d, q=20%, equal $ | 2021-06-17 → 2024-12-31 | +0.40 | +6.8% | +25.8% | -0.00 | +2.5 (-2.9 … +8.5) | 7/15 | 0.39 | +14.2% / +11.2% |
| composite k=3d, q=30%, equal $ | 2021-06-17 → 2024-12-31 | +0.43 | +6.4% | +17.8% | -0.00 | +2.2 (-2.2 … +7.0) | 7/15 | 0.33 | +12.1% / +8.9% |
| composite k=7d, q=20%, equal $ | 2021-06-21 → 2024-12-31 | +0.59 | +11.9% | +29.5% | -0.02 | +3.8 (-2.2 … +10.1) | 10/15 | 0.19 | +6.8% / +9.8% |
| composite k=7d, q=30%, equal $ | 2021-06-21 → 2024-12-31 | +0.63 | +10.4% | +24.8% | -0.01 | +3.2 (-1.7 … +8.3) | 12/15 | 0.16 | +5.9% / +7.9% |

**Chosen factor strategy: composite, k=7d, q=30%, equal $** (equal-$ design beta -0.01).

#### ML ranker (walk-forward, equal $)

| Strategy | Period | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block range) | Quarters up | Turnover/day | Costs / funding per yr |
|---|---|---|---|---|---|---|---|---|---|
| ridge k=1d, q=20%, equal $ | 2022-06-18 → 2024-12-31 | -0.90 | -18.9% | +53.5% | -0.09 | -5.1 (-12.2 … +1.6) | 4/11 | 0.61 | +22.4% / -9.0% |
| ridge k=1d, q=30%, equal $ | 2022-06-18 → 2024-12-31 | -0.97 | -15.9% | +45.9% | -0.07 | -4.4 (-9.5 … +0.7) | 5/11 | 0.51 | +18.7% / -6.3% |
| ridge k=3d, q=20%, equal $ | 2022-06-21 → 2024-12-31 | -0.51 | -12.1% | +44.1% | -0.10 | -2.9 (-9.3 … +3.4) | 5/11 | 0.30 | +10.8% / -7.6% |
| ridge k=3d, q=30%, equal $ | 2022-06-21 → 2024-12-31 | -0.44 | -8.4% | +36.4% | -0.09 | -2.0 (-6.9 … +2.9) | 6/11 | 0.25 | +9.2% / -5.2% |
| ridge k=7d, q=20%, equal $ | 2022-06-27 → 2024-12-31 | -0.82 | -18.5% | +51.1% | -0.12 | -4.9 (-11.1 … +1.3) | 4/11 | 0.16 | +5.7% / -7.4% |
| ridge k=7d, q=30%, equal $ | 2022-06-27 → 2024-12-31 | -0.55 | -10.3% | +39.2% | -0.09 | -2.6 (-7.8 … +2.5) | 5/11 | 0.13 | +4.8% / -5.0% |
| gbdt k=1d, q=20%, equal $ | 2022-06-18 → 2024-12-31 | -0.65 | -13.9% | +45.5% | -0.07 | -3.6 (-10.0 … +2.6) | 4/11 | 0.81 | +29.5% / -9.6% |
| gbdt k=1d, q=30%, equal $ | 2022-06-18 → 2024-12-31 | -0.92 | -14.8% | +43.7% | -0.06 | -4.0 (-8.9 … +0.9) | 5/11 | 0.66 | +24.1% / -7.1% |
| gbdt k=3d, q=20%, equal $ | 2022-06-21 → 2024-12-31 | +0.25 | +3.0% | +39.3% | -0.09 | +1.4 (-5.2 … +7.9) | 7/11 | 0.32 | +11.8% / -7.3% |
| gbdt k=3d, q=30%, equal $ | 2022-06-21 → 2024-12-31 | -0.01 | -1.5% | +34.1% | -0.08 | -0.1 (-4.9 … +4.7) | 6/11 | 0.26 | +9.6% / -5.8% |
| gbdt k=7d, q=20%, equal $ | 2022-06-27 → 2024-12-31 | -0.03 | -3.1% | +38.7% | -0.11 | -0.2 (-6.4 … +5.8) | 7/11 | 0.16 | +5.7% / -6.3% |
| gbdt k=7d, q=30%, equal $ | 2022-06-27 → 2024-12-31 | +0.07 | -0.2% | +31.0% | -0.09 | +0.3 (-4.6 … +5.0) | 7/11 | 0.13 | +4.8% / -4.8% |

**Chosen ML strategy: gbdt, k=3d, q=20%, equal $** (equal-$ design beta -0.09).

## Unseen period (2025-01-01 → 2026-12-19), run once

### U24

| Strategy | Period | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block range) | Quarters up | Turnover/day | Costs / funding per yr |
|---|---|---|---|---|---|---|---|---|---|
| **Factor composite (+mom7, +mom30, +mom90, +rev3, +vol30, −fund3), k=1d, q=20%, equal $** | 2025-01-01 → 2026-12-19 | -1.27 | -29.4% | +53.7% | -0.10 | -8.7 (-18.4 … +1.3) | 2/8 | 0.68 | +24.9% / +0.7% |
| ↳ same, design period | 2020-06-07 → 2024-12-31 | +1.51 | +72.0% | +29.7% | +0.00 | +17.2 (+7.0 … +27.8) | 14/19 | 0.63 | +23.1% / +3.9% |
| **ML gbdt, k=7d, q=20%, equal $** | 2025-01-01 → 2026-12-19 | +0.60 | +13.3% | +26.0% | -0.23 | +4.4 (-5.9 … +14.0) | 6/8 | 0.16 | +5.9% / +0.8% |
| ↳ same, design period | 2021-06-14 → 2024-12-31 | -0.03 | -4.7% | +39.1% | -0.11 | -0.3 (-8.3 … +8.1) | 9/15 | 0.16 | +5.8% / +3.1% |
| context: +mom7 k=1d, q=20%, equal $ | 2025-01-01 → 2026-12-19 | -1.11 | -26.4% | +49.4% | -0.11 | -7.6 (-16.4 … +0.1) | 2/8 | 0.70 | +25.4% / -1.5% |
| context: +mom30 k=3d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -0.50 | -12.7% | +35.9% | -0.16 | -3.0 (-11.4 … +5.4) | 3/8 | 0.16 | +6.0% / -0.3% |
| context: +mom90 k=1d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -0.39 | -9.5% | +28.3% | -0.13 | -2.2 (-9.6 … +5.0) | 2/8 | 0.18 | +6.7% / -0.7% |
| context: +rev1 k=7d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -1.53 | -25.8% | +45.0% | -0.06 | -7.7 (-15.4 … -0.8) | 2/8 | 0.20 | +7.2% / -0.2% |
| context: +rev3 k=3d, q=20%, equal $ | 2025-01-01 → 2026-12-19 | -1.69 | -40.6% | +67.7% | -0.12 | -13.1 (-25.8 … -1.9) | 2/8 | 0.54 | +19.8% / -1.1% |
| context: +vol30 k=3d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -1.12 | -25.8% | +46.9% | +0.20 | -7.4 (-16.2 … +1.4) | 2/8 | 0.08 | +2.9% / +0.5% |
| context: −fund3 k=3d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | +0.99 | +15.6% | +11.9% | -0.04 | +4.3 (-1.0 … +9.7) | 5/8 | 0.32 | +11.7% / +4.6% |
| context: +vchg k=7d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | +0.28 | +3.1% | +25.7% | -0.02 | +1.2 (-5.5 … +7.6) | 5/8 | 0.16 | +5.8% / -0.3% |
| context: equal-weight long of the universe (no costs) | 2025-01-01 → 2026-12-19 | -0.58 | -46.9% | +78.0% | +1.24 | -10.8 (-35.3 … +13.7) | 3/8 | 0.02 | +0.6% / -0.8% |

**U24 — Factor composite (+mom7, +mom30, +mom90, +rev3, +vol30, −fund3), k=1d, q=20%, equal $**: total -49.6% (arithmetic sum of daily net -62.4%), Sharpe -1.27, max DD +53.7%, beta -0.10.
Quarters: 2025Q1 -13.1%, 2025Q2 -14.6%, 2025Q3 -10.5%, 2025Q4 -4.0%, 2026Q1 -15.3%, 2026Q2 +7.7%, 2026Q3 +3.3%, 2026Q4 -16.0%.
Best coins: ARBUSDT +9.74%, LTCUSDT +7.40%, ETHUSDT +6.75%; worst: INJUSDT -20.26%, SUIUSDT -15.86%, NEARUSDT -13.29%; total minus the best coin -72.11%.

**U24 — ML gbdt, k=7d, q=20%, equal $**: total +27.8% (arithmetic sum of daily net +31.9%), Sharpe +0.60, max DD +26.0%, beta -0.23.
Quarters: 2025Q1 +21.2%, 2025Q2 +5.3%, 2025Q3 +6.9%, 2025Q4 +10.9%, 2026Q1 +2.5%, 2026Q2 -0.5%, 2026Q3 -18.5%, 2026Q4 +1.6%.
Best coins: APTUSDT +23.76%, OPUSDT +21.01%, SUIUSDT +19.32%; worst: ARBUSDT -17.03%, ETHUSDT -14.54%, FILUSDT -12.27%; total minus the best coin +8.14%.

### U80

| Strategy | Period | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block range) | Quarters up | Turnover/day | Costs / funding per yr |
|---|---|---|---|---|---|---|---|---|---|
| **Factor composite (+mom30, −rev1, −fund3), k=7d, q=30%, equal $** | 2025-01-01 → 2026-12-19 | +0.11 | -0.3% | +31.0% | -0.12 | +0.7 (-7.6 … +8.7) | 4/8 | 0.16 | +5.9% / +27.9% |
| ↳ same, design period | 2021-06-21 → 2024-12-31 | +0.63 | +10.4% | +24.8% | -0.01 | +3.2 (-1.7 … +8.3) | 12/15 | 0.16 | +5.9% / +7.9% |
| **ML gbdt, k=3d, q=20%, equal $** | 2025-01-01 → 2026-12-19 | -0.34 | -16.3% | +42.3% | +0.09 | -3.2 (-14.5 … +7.3) | 3/8 | 0.32 | +11.8% / -34.2% |
| ↳ same, design period | 2022-06-21 → 2024-12-31 | +0.25 | +3.0% | +39.3% | -0.09 | +1.4 (-5.2 … +7.9) | 7/11 | 0.32 | +11.8% / -7.3% |
| context: +mom7 k=7d, q=20%, equal $ | 2025-01-01 → 2026-12-19 | -0.81 | -26.4% | +53.6% | -0.07 | -7.0 (-16.8 … +2.8) | 1/8 | 0.23 | +8.2% / +3.2% |
| context: +mom30 k=7d, q=20%, equal $ | 2025-01-01 → 2026-12-19 | -0.40 | -16.4% | +60.5% | -0.15 | -3.5 (-14.7 … +7.9) | 4/8 | 0.13 | +4.7% / +19.1% |
| context: −mom90 k=3d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -0.06 | -4.9% | +29.7% | +0.11 | -0.4 (-9.9 … +9.0) | 4/8 | 0.12 | +4.3% / -10.6% |
| context: −rev1 k=7d, q=20%, equal $ | 2025-01-01 → 2026-12-19 | -0.12 | -9.5% | +39.0% | -0.01 | -1.1 (-12.7 … +11.0) | 3/8 | 0.22 | +8.1% / +5.1% |
| context: +rev3 k=7d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -0.34 | -10.0% | +29.1% | -0.04 | -2.1 (-8.9 … +4.4) | 3/8 | 0.21 | +7.5% / -0.4% |
| context: +vol30 k=3d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -0.72 | -21.5% | +55.2% | -0.02 | -5.6 (-14.1 … +3.5) | 2/8 | 0.10 | +3.5% / +25.6% |
| context: −fund3 k=1d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | -0.54 | -13.1% | +39.8% | -0.07 | -3.2 (-12.1 … +5.0) | 4/8 | 0.43 | +15.7% / +45.0% |
| context: −vchg k=7d, q=30%, equal $ | 2025-01-01 → 2026-12-19 | +0.68 | +14.2% | +33.1% | +0.00 | +4.4 (-4.1 … +13.6) | 4/8 | 0.15 | +5.7% / -4.6% |
| context: equal-weight long of the universe (no costs) | 2025-01-01 → 2026-12-19 | -0.87 | -60.1% | +88.1% | +1.22 | -17.6 (-42.6 … +7.5) | 2/8 | 0.06 | +2.1% / +20.6% |

**U80 — Factor composite (+mom30, −rev1, −fund3), k=7d, q=30%, equal $**: total -0.6% (arithmetic sum of daily net +4.8%), Sharpe +0.11, max DD +31.0%, beta -0.12.
Quarters: 2025Q1 +12.6%, 2025Q2 +10.5%, 2025Q3 -9.6%, 2025Q4 -4.5%, 2026Q1 +0.3%, 2026Q2 +12.0%, 2026Q3 -8.8%, 2026Q4 -9.6%.
Best coins: EVAAUSDT +9.99%, WIFUSDT +5.84%, MEMEUSDT +4.88%; worst: AINUSDT -15.10%, DASHUSDT -4.49%, XLMUSDT -4.20%; total minus the best coin -5.14%.

**U80 — ML gbdt, k=3d, q=20%, equal $**: total -29.6% (arithmetic sum of daily net -23.0%), Sharpe -0.34, max DD +42.3%, beta +0.09.
Quarters: 2025Q1 -0.6%, 2025Q2 +5.6%, 2025Q3 +15.9%, 2025Q4 -11.5%, 2026Q1 +6.1%, 2026Q2 -13.3%, 2026Q3 -0.3%, 2026Q4 -28.6%.
Best coins: HIFIUSDT +6.55%, TUTUSDT +3.63%, CRVUSDT +3.59%; worst: EVAAUSDT -13.99%, ZECUSDT -9.02%, BRUSDT -6.95%; total minus the best coin -29.54%.

BTC perp buy and hold over the unseen period: Sharpe -0.54, total -49.7%, max DD +65.4%.

### Pass criteria

| Candidate | Sharpe > 0.5 | Range above 0 | abs(beta) < 0.2 | Most quarters up | Not one coin | Verdict |
|---|---|---|---|---|---|---|
| U24 Factor composite (+mom7, +mom30, +mom90, +rev3, +vol30, −fund3), k=1d, q=20%, equal $ | **no** | **no** | yes | **no** | **no** | **FAIL** |
| U24 ML gbdt, k=7d, q=20%, equal $ | yes | **no** | **no** | yes | yes | **FAIL** |
| U80 Factor composite (+mom30, −rev1, −fund3), k=7d, q=30%, equal $ | **no** | **no** | yes | **no** | **no** | **FAIL** |
| U80 ML gbdt, k=3d, q=20%, equal $ | **no** | **no** | yes | **no** | **no** | **FAIL** |
