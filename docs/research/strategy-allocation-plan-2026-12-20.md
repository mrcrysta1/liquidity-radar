# Strategy allocation — research plan, fixed before the run (2026-12-20)

Status: **pre-registered. Committed before any result was computed.**
Anything changed after this commit is reported as a new try, not as this test.

## Question

Today the bot gives every live strategy the same risk per trade (and only F1
is live). Would a *self-learning* allocator — one that moves the risk budget
toward strategies that have been doing well recently and away from weak ones —
have beaten (a) a fixed equal split and (b) F1 alone, on data it never saw?

## Data and trades

- The strategy audit's trade lists (`scripts/research-data.ts`, the bot's own
  code): **F1, F1X, C2, X1, X2, C6** on the same 24 markets, 4h bars, public
  Binance klines + real 8-hourly funding (cached in the gitignored
  `radar-worker/.scratch/audit`).
- Every trade priced at **conservative costs** (0.10% per market leg) plus the
  market's real funding (`netR(x, PROFILES[1])`).
- The model (`ml`) is not a candidate (retired by the audit).

## Portfolio model

- Each strategy is a sleeve trading its own signals independently (as if in
  its own sub-account). The bot's "one real position per market" rule is not
  modelled — a stated limitation.
- Weights `w_s ≥ 0`, `Σ w_s = 1` (the **total risk budget is fixed**): a trade
  of strategy `s` adds `w_s(t) × r` to the portfolio, where `t` is its entry
  time and `r` its net R at unit risk. F1-only = F1 at weight 1 = today's bot.
  No allocator ever risks more per trade than F1-only does.
- Weights are recomputed **once a day at 00:00 UTC** from trades whose exit is
  **before** that instant only (closed and known at the decision time — no
  look-ahead). A trade uses the weights in force at its entry and keeps them.
- P&L is booked at the trade's exit time; equity curve, drawdown and months
  are by exit time.
- Bounds for (c)–(e): each strategy **0–50%** (floor 0, cap 0.5), applied by
  clipping and redistributing the excess proportionally (water-filling) so
  the weights still sum to 1. Before any trade has closed: equal weights.

## Candidate allocators (fixed)

| Id | Allocator | Hyper-parameter grid (chosen on design only) |
|---|---|---|
| A | Equal weight, 1/6 each (baseline) | none |
| B | F1 only, weight 1 (today's live) | none |
| C | Thompson sampling: per strategy a Normal posterior on mean R per trade from its closed trades with exponential time forgetting (half-life H days); prior mean 0 worth 30 trades; weights = share of 2000 posterior draws in which the strategy has the highest mean (fixed seed 20261220), then bounds | H ∈ {90, 180, 365, 730} |
| D | Exponential weights (Hedge): `w_s ∝ exp(η × R90_s)`, `R90_s` = sum of the strategy's net R (unit risk) over trades closed in the trailing 90 days, then bounds | η ∈ {0.01, 0.02, 0.05, 0.1, 0.2} |
| E | Inverse volatility (naive risk parity): `w_s ∝ 1/σ_s`, `σ_s` = std of the strategy's daily R (by exit day, zero-trade days count as 0) over the trailing W days; a strategy with σ = 0 gets the smallest positive σ; then bounds | W ∈ {90, 180, 365} |

## Periods

- **Design**: trades entered from 2019-01-01 and exited before 2025-01-01.
  For C, D, E the hyper-parameter with the best design return / max drawdown
  is chosen, among settings whose design turnover passes the turnover rule.
  Allocators learn from all earlier closed trades (from 2017) as warm-up.
- **Unseen**: trades entered from **2025-01-01 to the end of the data**, run
  **once** with the chosen settings. The allocator's state carries over
  (it keeps learning from trades as they close; that is legitimate).
- Caveat stated up front: F1X, C2, X1, X2, C6 were designed after the
  Feb 2026+ holdout had been seen (strategy audit), so the *strategy set*
  itself is not fully independent of the unseen period. Only the allocators'
  settings are untouched by it.

## Measures (unseen, also shown for design)

Total R (portfolio), max drawdown in R (exit-time equity), return / max DD,
the same three without the portfolio's single best calendar month (by exit),
monthly turnover (mean over months of `Σ_days Σ_s |Δw_s| / 2`), average
weights per strategy, exposure (`Σ w` over trades).

## Pass criteria (all must hold for an allocator C, D or E)

1. Unseen **return / max DD better than both** A (equal) and B (F1 only).
2. Unseen **total R not lower than** B (F1 only).
3. **Not one lucky month**: with each series' own best month removed, its
   return / max DD is still better than both A's and B's (each also without
   its own best month).
4. **Sane turnover**: mean monthly turnover ≤ 0.25 (at most a quarter of the
   budget moved per month on average).

If more than one passes, the winner is the one with the best unseen
return / max DD. If none passes, **the idea stops here**: nothing is built
into the bot. If one passes, it is added to the bot behind an environment
variable that is **off by default** and is not switched on in
`trading-bot.yml`; going live would be a separate decision for the owner.
