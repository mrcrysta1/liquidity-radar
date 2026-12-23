# C2 (short) — should it trade live next to F1? (2026-12-20)

**Verdict: no. C2 stays in paper (shadow).**

- **Paper since 2026-11-02 (the only data nobody had seen when C2 was
  designed):** 141 closed trades, +0.212R per trade after costs, 29.9R in
  total, 35% won. They come from only 30 entry days, so they are about 30
  independent bets. The 95% range clustered by entry day is −0.246R …
  +0.670R and includes zero: it can be luck. November +0.190R (88), December
  +0.249R (53).
- **The paper period was a steady crash** (BTC from about $58k to $47k under
  its EMA(300)), the regime C2 is built for. That flatters it.
- **Whole history (strategy audit 2026-11-07, conservative costs):** +0.036R
  per trade (−0.072 … +0.145), and negative in 2024 (−0.064), 2025 (−0.051)
  and 2026 (−0.067). It earns in calm bear markets (+0.123R) and loses in
  volatile ones (−0.062R).
- **Its own live spell (2026-11-17 → 21):** 9 trades, −0.716R per trade.
- Going live needs the 95% range above zero on unseen trades. At the current
  pace (~30 entry days a month in a bear market) that is months of paper
  trading, and only if the mean holds.

Source: bot_shadow_trades where strategy = 'c2' and status = 'closed', read
2026-12-20 (r_net, costs included); docs/research/strategy-audit-2026-11-07.md.
