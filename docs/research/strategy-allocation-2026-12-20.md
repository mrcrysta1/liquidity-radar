# Strategy allocation — results (2026-12-20)

Plan (fixed before the run, committed first): [strategy-allocation-plan-2026-12-20.md](strategy-allocation-plan-2026-12-20.md).
Code: `radar-worker/src/research/allocation.ts`, `radar-worker/scripts/strategy-allocation.ts`
(`npm run strategy-allocation`). Data: 24 markets, 4h, 17,859 trades of F1, F1X, C2, X1, X2, C6,
conservative costs + real funding, last entry 2026-12-15.

## Plain findings

- **Verdict: E (inverse volatility, 180-day window) passes the four pre-registered
  criteria. C (Thompson sampling) and D (Hedge) fail.**
- **But the pass is weak, and we do not recommend switching it on now.**
  - On the unseen period (2025-01 → 2026-12) every portfolio, including F1
    alone, made its money in **one month (Aug 2026)**. Without that month all
    of them lose (E −11.4R, equal −16.3R, F1 only −34.0R). E passes the
    "without the best month" test only because it loses *less*.
  - On the design period E was **not** better than plain equal weight
    (return/DD 10.12 vs 10.20). Its unseen win over equal weight (0.83 vs
    0.60; +11.6R) is small and could be noise.
  - E's weights hardly move (average 15–20% each, turnover 0.085/month): it is
    close to "equal weight with a small tilt". Most of its edge over F1 alone
    comes from simply **spreading the budget over the other trend variants**
    (X2 +68.8R and C6 +59.0R vs F1 +31.9R at unit risk in 2025–26). Those
    strategies were designed after the Feb 2026+ holdout had been seen
    (strategy audit), so this part of the evidence is not independent.
  - Learning "who is hot" did not help: Thompson sampling chased winners with
    ~80% of the budget moved per month (fails turnover); Hedge with a 90-day
    window was the worst allocator unseen (21.3R, below F1 only).
- As the plan said, the passing allocator is built into the bot **behind
  `BOT_ALLOCATION=invvol`, OFF by default and not set in `trading-bot.yml`**.
  Note what turning it on would mean today: the budget is shared with
  strategies that are only paper, so with F1 the only live strategy F1's real
  risk per trade would drop to its share (~15–20%). It only makes sense if the
  owner later approves more of the trend strategies for live orders.

## Unseen period (entries 2025-01-01 → 2026-12-15), run once

| Allocator | Total R | Max DD (R) | Return / DD | Best month | Total R w/o best | Max DD w/o best | Return / DD w/o best | Monthly turnover | Exposure (Σw) |
|---|---|---|---|---|---|---|---|---|---|
| A equal weight | 35.6 | 59.2 | 0.60 | 2026-08 (51.9) | -16.3 | 59.2 | -0.27 | 0.000 | 850.7 |
| B F1 only | 31.9 | 72.9 | 0.44 | 2026-08 (65.9) | -34.0 | 72.9 | -0.47 | 0.000 | 957.0 |
| C thompson(H=730d) | 48.4 | 61.7 | 0.78 | 2026-08 (62.4) | -14.1 | 61.7 | -0.23 | 0.787 | 766.8 |
| D hedge(η=0.01) | 21.3 | 60.9 | 0.35 | 2026-08 (50.1) | -28.8 | 60.9 | -0.47 | 0.139 | 862.0 |
| **E invvol(W=180d)** | **47.2** | **57.2** | **0.83** | 2026-08 (58.6) | -11.4 | 57.2 | -0.20 | 0.085 | 843.5 |

R is in units of the bot's risk per trade; weights sum to 1, so F1 only = today's bot.

### Pass criteria (unseen)

**C thompson(H=730d): FAIL**
- ✓ return/DD 0.78 vs equal 0.60, F1 only 0.44
- ✓ total R 48.4 vs F1 only 31.9
- ✓ without best month: return/DD -0.23 vs equal -0.27, F1 only -0.47
- ✗ monthly turnover 0.787 (max 0.25)

**D hedge(η=0.01): FAIL**
- ✗ return/DD 0.35 vs equal 0.60, F1 only 0.44
- ✗ total R 21.3 vs F1 only 31.9
- ✗ without best month: return/DD -0.47 vs equal -0.27, F1 only -0.47
- ✓ monthly turnover 0.139 (max 0.25)

**E invvol(W=180d): PASS**
- ✓ return/DD 0.83 vs equal 0.60, F1 only 0.44
- ✓ total R 47.2 vs F1 only 31.9
- ✓ without best month: return/DD -0.20 vs equal -0.27, F1 only -0.47
- ✓ monthly turnover 0.085 (max 0.25)

### Average weights (unseen)

- A equal weight: F1 17%, F1X 17%, C2 17%, X1 17%, X2 17%, C6 17%
- B F1 only: F1 100%
- C thompson(H=730d): F1 11%, F1X 18%, C2 0%, X1 23%, X2 25%, C6 24%
- D hedge(η=0.01): F1 17%, F1X 17%, C2 15%, X1 17%, X2 18%, C6 17%
- E invvol(W=180d): F1 15%, F1X 15%, C2 18%, X1 16%, X2 16%, C6 20%

### Each strategy alone at unit risk (unseen)

| Strategy | Trades | Total R |
|---|---|---|
| F1 | 957 | 31.9 |
| F1X | 924 | 32.6 |
| C2 | 1135 | -20.0 |
| X1 | 817 | 41.5 |
| X2 | 780 | 68.8 |
| C6 | 491 | 59.0 |

## Design period (entries 2019-01 → 2024-12, exits before 2025)

| Allocator | Total R | Max DD (R) | Return / DD | Best month | Total R w/o best | Max DD w/o best | Return / DD w/o best | Monthly turnover | Exposure (Σw) |
|---|---|---|---|---|---|---|---|---|---|
| A equal weight | 412.2 | 40.4 | 10.20 | 2021-04 (57.5) | 354.7 | 40.4 | 8.78 | 0.000 | 2075.7 |
| B F1 only | 531.6 | 67.4 | 7.89 | 2021-04 (83.0) | 448.6 | 67.4 | 6.66 | 0.000 | 2598.0 |
| C thompson(H=730d) | 377.2 | 53.4 | 7.06 | 2024-11 (64.4) | 312.8 | 53.4 | 5.85 | 0.829 | 2023.7 |
| D hedge(η=0.01) | 410.1 | 42.7 | 9.62 | 2021-04 (64.9) | 345.2 | 42.7 | 8.09 | 0.120 | 2130.6 |
| E invvol(W=180d) | 367.8 | 36.3 | 10.12 | 2024-11 (56.9) | 311.0 | 36.3 | 8.56 | 0.114 | 1907.6 |

### Settings tried on the design period

| Allocator | Setting | Total R | Max DD | Return / DD | Turnover |
|---|---|---|---|---|---|
| C | thompson(H=90d) | 311.3 | 81.1 | 3.84 | 1.018 |
| C | thompson(H=180d) | 338.7 | 66.8 | 5.07 | 0.919 |
| C | thompson(H=365d) | 367.6 | 56.7 | 6.48 | 0.870 |
| C | thompson(H=730d) **(chosen)** | 377.2 | 53.4 | 7.06 | 0.829 |
| D | hedge(η=0.01) **(chosen)** | 410.1 | 42.7 | 9.62 | 0.120 |
| D | hedge(η=0.02) | 402.2 | 48.5 | 8.30 | 0.232 |
| D | hedge(η=0.05) | 396.9 | 51.2 | 7.75 | 0.429 |
| D | hedge(η=0.1) | 414.1 | 45.0 | 9.19 | 0.605 |
| D | hedge(η=0.2) | 417.2 | 44.9 | 9.29 | 0.779 |
| E | invvol(W=90d) | 351.5 | 46.2 | 7.60 | 0.242 |
| E | invvol(W=180d) **(chosen)** | 367.8 | 36.3 | 10.12 | 0.114 |
| E | invvol(W=365d) | 377.5 | 37.6 | 10.03 | 0.050 |

Note on C: no Thompson setting met the turnover rule on the design period
(the plan did not say what to do then); the script took the best design
return/DD among all four. It fails the turnover criterion unseen either way.

## Limitations

- Sleeves trade independently; the bot's one-real-position-per-market rule
  and the heat caps are not modelled.
- Survivorship bias of the 24 markets (see the strategy audit) applies to all.
- The strategy set (F1X, C2, X1, X2, C6) was designed with the 2026 holdout
  in view; only the allocators' settings are untouched by the unseen period.
- 2 years unseen, one dominant month: the ranking between allocators is not
  statistically established.

## What was built (off by default)

`radar-worker/src/bot/allocation.ts`: `BOT_ALLOCATION=invvol` computes, once
per UTC day, inverse-volatility weights (180 days, 0–50% each) over the
configured strategies among F1, F1X, C2, X1, X2, C6 from their closed real +
shadow trades (closed before that day's 00:00 UTC), stores them in bot_state
`allocation`, and scales each live rule strategy's risk per trade by its
weight (on top of probation's ×0.5). Unset / `off` (the default): no change.
`trading-bot.yml` is not changed.
