# Funding-rate carry (research test C) — 2026-12-20

Plan fixed before the run: [funding-carry-plan-2026-12-20.md](funding-carry-plan-2026-12-20.md).
Script: `radar-worker/scripts/funding-carry.ts` (`npm run funding-carry -- --design` / `--unseen`).
Nothing in the bot was changed or turned on.

## Verdict: **FAIL — not worth doing for this bot**

**Findings (written after the run; the tables below are the script's output).**

- **Unseen 2025-01 → 2026-11 (run once), chosen variant (top 5 coins,
  entry ≥ 20%/yr funding):** **−5.6%/yr on total capital** (95% range
  −14.5% … −0.2%), max drawdown −10.9%. T-bills pay ~4%/yr; the pass bar
  was 7%. All three checks failed.
- **Why:** in 2025–2026 hardly any liquid coin kept high funding. The
  strategy held 0.3 coins on average; funding earned only +0.4% of capital
  in 23 months, while the few high-funding coins were squeezes whose
  spot/perp gap and liquidation spikes cost −9.9%. High funding on an alt
  usually means a crowded market about to spike, not free money.
- **BTC + ETH always (the "safe" carry):** **+1.9%/yr on capital** in
  2025–2026 (~3%/yr on notional, matching the web's 3–5%). That is below
  T-bills, before counting exchange risk. In 2021–2024 it made +7.4%/yr,
  mostly from the 2021 bull market (+22.6%); 2022–2024 gave 0.8–5.7% a year.
- **Every** other variant also lost money on unseen data (−2.8% to
  −14.7%/yr). Even on design data (2021–2024) the best rotation made only
  +5.5%/yr with a −13.9% drawdown and lost 13% in 2023.
- Reading: funding carry paid in the 2021 bull market. Since 2022 the
  default rate (0.01% per 8h ≈ 11%/yr on notional, ≈ 7% on capital at 2×)
  is the ceiling for majors, and they often stay below it. Alts that pay
  more are traps. T-bills are the better "carry" for idle money.

## What was tested

- Long spot + short USDT-M perp with the same coin quantity. The perp short
  is isolated at 2×, so capital = 1.5 × notional, and returns are on all of it.
- Universe: all 936 USDT-M perps in the archive, including delisted ones;
  481 had a matching spot USDT pair and data. Rebalanced weekly on Mondays,
  holding the top N coins by trailing 30-day funding. Both legs needed at
  least $10M/day of volume, and a held coin stayed until it fell out of the
  top 2N or below half the entry threshold.
- Costs: spot taker 0.10%, perp taker 0.05%, slippage 0.05% per leg per
  side. The position is re-hedged once 50% of the margin is used. A
  liquidation happens at the isolated liquidation price and the margin is
  lost. Idle cash earns 0%.
- Design data (2021-01-04 → 2025-01-05) picked one of 6 variants. Unseen data
  (2025-01-06 → 2026-11-30) was run once.
- In the tables, Funding / Costs / Basis + liq. are totals over the whole
  period as a share of starting capital (not per year).

## Limits / risks (noted, not modelled further)

- Daily candles: liquidations use the perp's daily last-price high, but
  Binance liquidates on mark price, which wicks less, so liquidations are
  somewhat overstated. Even with zero liquidation cost, unseen data cannot
  pass: funding earned was only +0.4% of capital in 23 months.
- Funding is paid on the day's perp close, not the exact mark price at each
  settlement (small effect).
- Not tested: the reverse trade (borrow and short spot, long perp) on
  negative funding, because alt borrow is scarce and costly. Also not
  tested: maker-only execution, and cross / portfolio margin (less capital
  per $ of notional, but the liquidation risk then hits the whole account).
- Real risks left out of the numbers: exchange counterparty risk (all
  capital on one exchange), auto-deleveraging, spot/perp delistings, and
  funding-interval changes (1h/4h caps during squeezes).

## Design 2021-01-04 → 2025-01-05

| Variant | Annual return on capital (95% range) | Max DD | Funding | Costs | Basis + liq. | Entries | Re-hedges | Liquidations | Avg coins held | Median entry funding/yr |
|---|---|---|---|---|---|---|---|---|---|---|
| top 3, entry ≥ 10%/yr | -2.2% (-16.0% … +11.0%) | -31.6% | +52.0% | -16.9% | -43.8% | 147 | 38 | 13 | 2.2 | +16% |
| top 3, entry ≥ 20%/yr | +1.7% (-11.7% … +13.4%) | -21.9% | +43.4% | -8.5% | -27.8% | 68 | 18 | 9 | 1.1 | +43% |
| top 5, entry ≥ 10%/yr | +2.1% (-8.0% … +13.4%) | -20.6% | +55.0% | -14.4% | -31.9% | 199 | 56 | 23 | 3.5 | +15% |
| top 5, entry ≥ 20%/yr | +5.5% (-4.5% … +16.0%) | -13.9% | +46.5% | -7.4% | -15.1% | 95 | 37 | 13 | 1.7 | +39% |
| top 10, entry ≥ 10%/yr | +4.8% (-1.4% … +11.6%) | -9.8% | +51.3% | -11.3% | -19.2% | 305 | 106 | 37 | 6.6 | +16% |
| top 10, entry ≥ 20%/yr | +5.3% (-0.8% … +11.9%) | -7.4% | +42.4% | -5.9% | -13.4% | 158 | 72 | 26 | 3.5 | +39% |
| BTC + ETH always (context) | +7.4% (+3.6% … +12.7%) | -0.2% | +33.7% | -0.6% | +0.0% | 0 | 10 | 0 | 2.0 | — |

Per year:
- top 3, entry ≥ 10%/yr: 2021: +11.3% · 2022: -1.3% · 2023: -20.6% · 2024: +4.8% · 2025: -0.1% (5 d)
- top 3, entry ≥ 20%/yr: 2021: +30.4% · 2022: -0.0% · 2023: -21.3% · 2024: +4.5% · 2025: -0.1% (5 d)
- top 5, entry ≥ 10%/yr: 2021: +15.4% · 2022: -1.4% · 2023: -11.8% · 2024: +8.5% · 2025: -0.1% (5 d)
- top 5, entry ≥ 20%/yr: 2021: +31.7% · 2022: -0.0% · 2023: -13.2% · 2024: +8.6% · 2025: -0.1% (5 d)
- top 10, entry ≥ 10%/yr: 2021: +17.7% · 2022: +0.4% · 2023: -6.2% · 2024: +9.2% · 2025: -0.3% (5 d)
- top 10, entry ≥ 20%/yr: 2021: +22.9% · 2022: +0.0% · 2023: -6.9% · 2024: +7.9% · 2025: -0.3% (5 d)
- BTC + ETH always (context): 2021: +22.6% · 2022: +0.8% · 2023: +2.0% · 2024: +5.7% · 2025: -0.1% (5 d)

**Chosen on design:** top 5, entry ≥ 20%/yr

## Unseen 2025-01-06 → 2026-11-30 (run once)

| Variant | Annual return on capital (95% range) | Max DD | Funding | Costs | Basis + liq. | Entries | Re-hedges | Liquidations | Avg coins held | Median entry funding/yr |
|---|---|---|---|---|---|---|---|---|---|---|
| top 5, entry ≥ 20%/yr | -5.6% (-14.5% … -0.2%) | -10.9% | +0.4% | -0.7% | -9.9% | 13 | 3 | 2 | 0.3 | +26% |

Per year: 2025: -9.3% · 2026: -1.1% (334 d)

| Criterion | Pass | Value |
|---|---|---|
| Annual return on capital ≥ +7.0% | **no** | -5.6% |
| 95% range lower end > T-bill +4.0% | **no** | -14.5% |
| Max drawdown ≤ 10% | **no** | -10.9% |

### Context only (not the test): the other variants and BTC + ETH on unseen

| Variant | Annual return on capital (95% range) | Max DD | Funding | Costs | Basis + liq. | Entries | Re-hedges | Liquidations | Avg coins held | Median entry funding/yr |
|---|---|---|---|---|---|---|---|---|---|---|
| top 3, entry ≥ 10%/yr | -14.7% (-29.9% … -1.5%) | -26.7% | +2.1% | -4.8% | -23.2% | 52 | 9 | 4 | 1.3 | +13% |
| top 3, entry ≥ 20%/yr | -9.2% (-23.3% … -0.4%) | -17.6% | +0.7% | -1.2% | -16.3% | 13 | 3 | 2 | 0.3 | +26% |
| top 5, entry ≥ 10%/yr | -11.1% (-22.2% … -1.3%) | -20.6% | +1.5% | -3.4% | -18.1% | 62 | 10 | 5 | 2.0 | +12% |
| top 10, entry ≥ 10%/yr | -5.9% (-12.3% … -0.6%) | -11.4% | +1.2% | -2.3% | -9.8% | 81 | 10 | 5 | 2.7 | +12% |
| top 10, entry ≥ 20%/yr | -2.8% (-7.4% … -0.1%) | -5.5% | +0.2% | -0.4% | -5.0% | 13 | 3 | 2 | 0.3 | +26% |
| BTC + ETH always (context) | +1.9% (+1.2% … +2.6%) | -0.2% | +3.9% | -0.3% | -0.0% | 0 | 2 | 0 | 2.0 | — |

- top 3, entry ≥ 10%/yr: 2025: -6.7% · 2026: -20.7% (334 d)
- top 3, entry ≥ 20%/yr: 2025: -15.3% · 2026: -1.8% (334 d)
- top 5, entry ≥ 10%/yr: 2025: -8.5% · 2026: -12.6% (334 d)
- top 10, entry ≥ 10%/yr: 2025: -4.8% · 2026: -6.4% (334 d)
- top 10, entry ≥ 20%/yr: 2025: -4.7% · 2026: -0.5% (334 d)
- BTC + ETH always (context): 2025: +2.7% · 2026: +0.9% (334 d)
