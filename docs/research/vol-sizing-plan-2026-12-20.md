# Volatility-forecast sizing for F1 — pre-registered plan, 2026-12-20

Written and committed **before** any result was computed. The run that
follows (`npm run vol-sizing`, radar-worker/scripts/vol-sizing.ts) must use
exactly the choices below; anything changed afterwards is reported as a
deviation in the results doc.

## Question

Past work: direction models have no skill (ml-skill-2026-11-21,
ml2-eval-2026-11-21); F1 (long-only breakout, 4h, 24 markets, 0.75% risk a
trade) is the only proven edge, and 2025–2026 is about flat. ML is known to
forecast *volatility* well. Does sizing F1's risk by a volatility forecast
improve its risk-adjusted result?

Note: F1 already sizes by its ATR stop, so a trade's dollar risk is the same
whatever the coin's volatility. Vol sizing changes the *R risked*
(0.75% × scale): less risk when forecast vol is high. It helps only if F1's
R outcomes are worse (or more correlated) in high-vol periods.

## Data

- The 24 markets: the cached public Binance 4h spot bars and real funding the
  audit uses (scripts/research-data.ts `load()`).
- Pool for "more data" (idea C): Binance USDT-M perpetuals, status TRADING,
  quote USDT, contract PERPETUAL, onboarded on or before 2024-12-20 (≥ 2
  years of history), the top 100 by 24h quote volume (fapi
  `/fapi/v1/exchangeInfo` + `/fapi/v1/ticker/24hr`), non-crypto (TradFi /
  gold / silver / stocks) excluded. Their 4h fapi klines and funding. The
  pooled training set = the 24 spot series **plus** the pool's other markets
  (the 24's own perp duplicates are dropped), so pooled ⊇ 24-only.
- Cached under radar-worker/.scratch/ (gitignored).

## Target and inputs (per market, per 4h bar i, only data up to bar i's close)

- r = 4h log close-to-close return. rvN = sqrt(mean r² over the last N bars).
- Target: y = log rv_fwd, rv_fwd = sqrt(mean r² over bars i+1 … i+42)
  (next 7 days; F1 trades typically last days).
- Ridge inputs (12): log Parkinson range of bar i; log rv6; log rv42;
  log rv180; log mean Parkinson over 6 and over 42 bars; log(mean volume 6 /
  mean volume 180); 42-bar log return; funding mean of the last 9
  settlements (3 days, bps) and its absolute value; BTC (spot) log rv6 and
  log rv42 at the same time.

## Forecasters

- **EWMA** (variant b): variance = EWMA of r² with a 21-bar half-life
  (3.5 days); forecast vol = its square root. No fitting.
- **Ridge-HAR** (variant c): ridge regression of y on the 12 standardised
  inputs, penalty λ·n on the diagonal (n training rows,
  λ = 1e-3), intercept unpenalised. Walk-forward: refit every 6 months
  (1 Jan / 1 Jul) from 2020-01-01, each fit on rows whose 42-bar target
  window closed before the fold starts. Two versions: **24-only** (trained on
  the 24 spot series) and **pooled** (24 + pool). Before 2020-01-01 there is
  no ML forecast.
- Accuracy (out of sample, on the 24 markets' bars, 2020-01 → 2024-12 and
  2025-01 → end, separately): MSE of log vol (forecast log vol vs y) and
  QLIKE on variance (σ²/h − ln(σ²/h) − 1, σ² = realised forward variance,
  h = forecast variance), for naive (rv42), EWMA, ridge 24-only, ridge pooled.
  The sizing variant (c) uses the pooled ridge if its design (2020–2024)
  QLIKE is lower than 24-only, otherwise 24-only. Decided on design only.

## Sizing variants (all on the same F1 candidate trades)

- **(a) base**: 1 unit = 0.75% risk on every trade.
- **(b) EWMA vol targeting** and **(c) ridge vol targeting**:
  w = clip(scale, 0.5, 1.5) units, with scale by source:
  - coin: T_c / f_coin
  - btc ("market risk-off"): T_b / f_btc
  - both: (T_c / f_coin) × (T_b / f_btc), then clipped
  where f is the forecast vol at the signal bar and T is the q-quantile of
  that forecaster's forecasts on all design F1 signal bars (q ∈ {0.35, 0.50,
  0.65}; q = 0.5 makes the median trade 1 unit). 3 sources × 3 targets = 9
  configs per forecaster. Clip fixed at [0.5, 1.5].
- Choice: for each forecaster, the config with the best **design**
  return / max drawdown. That one config is the variant carried to unseen.
  All configs are printed on unseen for transparency, but only the
  pre-picked ones count for the verdict.

## Portfolio replay (as the bot runs it; reuses the correlation-cap replay)

Candidates: every bar where the bot's F1 signals, each with the trade the
bot's F1 stop / trail / exit makes from the next bar's open, net R under the
conservative profile (0.10% a leg) with the market's real funding.
One position per market; exits before entries on each bar; markets in
alphabetical order; max 4 open; 10 entries a UTC day; long side cap 2.4% of
equity (3.2 units of 0.75%), total 3.15% (4.2 units). A sized trade that
does not fit the heat cap is refused (as the bot's heatCheck does), never
shrunk. R of a trade = w × net R.

## Periods

- Design: entries 2018-01-01 → 2024-12-31 for base and EWMA; the ridge has
  forecasts only from 2020-01-01, so **all** configs are chosen on design
  entries 2020-01-01 → 2024-12-31 (same window for every variant), and base
  2018–2024 is shown for reference.
- Unseen: entries 2025-01-01 → end of data, run once.

## Pass criteria (unseen, per pre-picked variant vs base)

1. Return / max drawdown (R, closed-trade curve) higher than base.
2. Total R not lower than base by more than 10%: R_v ≥ R_base − 0.10 × |R_base|.
3. Worst calendar month (by exit) not worse than base's.
4. Not driven by one market: in leave-one-market-out (drop each of the 24 in
   turn, rerun base and variant) the variant's return / DD beats base in at
   least 20 of 24 runs; per-market R also reported.

A variant passes only if all four hold. If one passes, it is added to the bot
behind an env var, off by default (not enabled in trading-bot.yml).
If none passes, the bot is not changed.
