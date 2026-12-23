# Funding-rate carry — pre-registered plan (2026-12-20)

Status: **fixed before the first run.** Research only. Nothing in the bot is
changed or turned on by this test.

Question (owner): funding-rate arbitrage was skipped — is it worth doing for
this bot in 2025–2026? BTC/ETH funding is said to be ~3–5%/yr in 2026;
altcoin perps often pay more. Test it instead of skipping it.

## The trade

Market-neutral cash-and-carry, positive funding only:

- **Long spot** (Binance spot, `<COIN>USDT`) and **short the USDT-M perp** for
  the same coin quantity. Price moves cancel; the short perp receives funding
  while funding is positive (pays it when negative).
- The reverse (short spot via margin borrow, long perp) is **not** tested:
  borrow is often unavailable / expensive on alts. Noted as a limit.
- The perp short is an isolated position at **2× leverage** (margin = ½ of
  notional). Capital per $1 of hedged notional = $1 spot + $0.50 margin =
  **$1.50**. All returns are on that **total capital**, not on the margin.

## Data (Binance public archive, data.binance.vision — no API key)

- Funding: `futures/um/monthly/fundingRate/<SYM>/…` — every real settlement
  (any interval: 8h / 4h / 1h), same files as PR #278's archive loader
  (same zip reader).
- Prices: daily klines, monthly files, spot `spot/monthly/klines/<COIN>USDT/1d`
  and perp `futures/um/monthly/klines/<SYM>/1d` (close, high, quote volume).
- Universe: **every** USDT-M perp listed in the archive (incl. delisted ones,
  so no survivorship bias) that has a matching spot `…USDT` pair. Perps like
  `1000PEPEUSDT` are mapped to `PEPEUSDT` with the 1000× factor.

## Fixed rules

- **Rebalance weekly**, Mondays 00:00 UTC, at the previous day's closes.
- **Signal:** trailing 30-day funding of each perp, annualised
  (sum of settled rates in the 30 days before × 365/30). Only settlements
  before the rebalance are used.
- **Eligible:** ≥ 30 days of funding history; spot and perp both trading,
  each with ≥ **$10M** average daily quote volume over the last 30 days;
  trailing funding ≥ the **entry threshold**; data guard: perp and spot
  closes within 2% of each other on the decision day (after the 1000×
  factor) — a bigger gap means a wrong spot/perp match or a broken market.
- **Select** the top **N** eligible by trailing funding; new positions are
  sized equal-weight (equity / N); cash left over (fewer than N eligible)
  earns **0%** (conservative; it does not earn the T-bill rate).
- **Hysteresis (fixed):** a held coin is kept while its trailing funding is
  ≥ ½ the entry threshold and it ranks within the top 2N; otherwise closed.
  Kept positions are not resized (saves turnover).
- **Costs (every trade, both legs):** spot taker 0.10%, perp taker 0.05%,
  slippage 0.05% per leg per side. A full open + close therefore costs
  0.50% of notional (~0.33% of capital).
- **Re-hedge:** at a daily close, if the short's loss has used ≥ 50% of its
  margin (price up ≥ 25% from entry), the position is resized at current
  prices to the same equity (sell part of the spot, buy back the same
  quantity of perp, margin reset to ½ notional); fees and slippage are paid
  on the traded part.
- **Liquidation:** if a day's perp high reaches the isolated liquidation
  price (entry × 1.5 / 1.01, 1% maintenance margin) before a re-hedge, the
  short is liquidated at that price with a 1% clearance fee on notional; the
  spot is sold at that day's close (fees + slippage) and the coin waits for
  the next rebalance.
- **Funding** is paid on quantity × that day's perp close × rate, for every
  settlement while held. Basis (spot vs perp gap) P&L is the daily marked
  difference of the two legs.
- Delisted perp or spot while held: closed at the last available close.

## Design vs unseen

- **Design:** 2021-01-04 → 2024-12-30 (4 years; 2020-12 used only as the
  first 30-day look-back). On design data only, choose one of
  **N ∈ {3, 5, 10} × entry threshold ∈ {10%, 20%}/yr** = 6 variants, by the
  highest annual return on capital (ties: lower max drawdown).
- **Unseen:** 2025-01-06 → 2026-11-30 (last full archive month), **run once**
  with the chosen variant. No change after seeing it.
- Context lines (not the test): the same 6 variants on unseen data; and a
  "BTC + ETH always" carry (50/50, same costs, never rotated).

## Statistics

- Annual return on capital = compounded daily equity, annualised.
- Max drawdown on daily equity. Funding earned, costs, basis P&L, number of
  trades / re-hedges / liquidations reported.
- **95% range:** stationary block bootstrap of daily returns (30-day blocks,
  2000 resamples, fixed seed), annualised.

## Pass rule (all on the unseen period, after all costs)

T-bill rate taken as **4.0%/yr**.

1. Annual return on total capital **≥ 7.0%** (T-bill + 3 points: the extra
   work, exchange counterparty risk and operational risk must be paid).
2. The 95% range's **lower end > 4.0%** (beats T-bills beyond luck).
3. Max drawdown **≤ 10%**.

All three → PASS (then a separate proposal; still nothing turned on).
Otherwise FAIL.

## Script

`radar-worker/scripts/funding-carry.ts` (`npm run funding-carry`):
`--design` runs the design grid; `--unseen` runs the chosen variant once and
writes the report numbers. Data cached in `radar-worker/.scratch/carry/`.
