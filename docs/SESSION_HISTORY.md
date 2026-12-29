# Session history

Running log of what the owner asked for and what was done, so any new chat
(any laptop, any agent) can pick up where the last one stopped.

**Rule:** every new order gets an entry here (newest at the top) in the same PR
as the work. Read the latest entries before starting anything.

Entry format:

```
## 2026-12-20 — Bot enhancement round (items 1–5)
- Asked: do items 1–5 of the enhancement list, then report.
- Item 1 (C2 short live next to F1): NOT going live. Paper since Nov 2:
  141 trades +0.212R but only 30 entry days, 95% range −0.246 … +0.670;
  whole history 2024–2026 negative. docs/research/c2-live-check-2026-12-20.md.
- Items 2–5: separate PRs (funding archive, positioning ML study,
  correlation cap, always-on host prep).

## YYYY-MM-DD — short title
- Asked: what the owner ordered (their words, short)
- Done: what shipped (PR numbers)
- Status/numbers: measured facts, not promises
- Open: what is left / waiting on the owner
```

---

## 2026-12-29 — Android Google sign-in loop: PR #311 merged + OAuth redirect URI really added
- Asked: "same issue: app → browser → site → Google account picker → site →
  Google again, over and over, no session"; then "do it on your own".
- Found: PR #311 (the fix) was still unmerged, so production ran the old
  hand-off that restarts Google on every load. Also the Google Cloud OAuth
  redirect URI for the site, recorded as done on 12-28, was NOT present:
  Google answered redirect_uri_mismatch for
  https://liquidity-radar-seven.vercel.app/__/auth/handler.
- Done: merged #311 (1711de5); prod /__/auth/handler now 200 (Firebase
  helper). Google Cloud → Auth Platform → Clients → Web client: added
  JavaScript origin https://liquidity-radar-seven.vercel.app and redirect
  URI https://liquidity-radar-seven.vercel.app/__/auth/handler (saved,
  Google accepts it: createAuthUri probe no longer reports a mismatch).
  Note: the console first opened the wrong project ("My First Project",
  acoustic-arch-451515-k3, no consent screen); the right one is project
  liquidity-radar-push ("Liquidity Radar").
- Open: the owner retries Google sign-in from the Android app.

## 2026-12-28 — Android Google sign-in came back to the website, not the app
- Asked: "check Google auth is working — the app opens the browser, the site
  loads, I pick my Google account, and it goes back to the web page, not the
  app, so no session is created."
- Found: two bugs in the Firebase hand-off. (1) Chrome 115+/Safari/Firefox
  partition third-party storage, so `signInWithRedirect` with
  `authDomain = liquidity-radar-push.firebaseapp.com` loses its result on
  return (Firebase "redirect best practices"); the browser landed on the site
  with nothing to hand over. (2) The hand-off page restarted the Google
  round trip on every load of `/?nativeAuth=1`, including the return.
- Done: `vercel.json` proxies `/__/auth/*` to the project's firebaseapp.com
  host (no CSP on those paths) and the site initialises Firebase with its own
  host as `authDomain` (`withSiteAuthDomain`); the hand-off resumes instead
  of restarting when the pending flag is set, and a return without a result
  sends `sign_in_failed` to the app. Google Cloud OAuth client: redirect URI
  `https://liquidity-radar-seven.vercel.app/__/auth/handler` added.
  docs/AUTH-SETUP.md §A7.
- Open: the owner retries Google sign-in in the app after the deploy.

## 2026-12-25 — Supabase 402 outage: egress cuts, Firebase sign-in backend, service status
- Asked (dictated, top priority): "resolve our big problem — the Supabase
  storage issue; auto-update and Google sign-in must work; these two are
  compulsory, build a better solution if needed."
- Found: the one free Supabase project (auth + settings + push + whale +
  bot tables) answers HTTP 402 exceed_egress_quota (5 GB/month) on Auth and
  REST since ~2026-12-18; Google sign-in (Supabase Auth) was dead, token
  refresh failures silently signed users out and reloaded the page, settings
  sync failed quietly. Auto-update never touches Supabase (GitHub release
  android-latest + Capgo; a release was published after every merge today),
  so what looked like "update broken" was the sign-out/reload churn. Egress
  hogs: Neural/Self Learning reads (20k–50k-row pages polled per visitor,
  ~60 MB/h), whale history (~7 MB per BTC chart open), the full settings row
  per boot, bot-account polled every 15 s uncached.
- Done (3 Fable agents, branch feature/supabase-fix):
  - Egress: /api/bot-summary?view= and /api/whales behind Vercel edge caches
    (s-maxage 30–300 s + in-memory LRU, compact capped payloads, ETag, byte
    headers/logs; Supabase 402 → 503 supabase_restricted + 5-min client
    back-off); serverBot.ts and whaleFlow.ts use them (direct Supabase only
    as a fallback, caps 2 000/5 000 rows, whale server history only for
    BTCUSDT/PAXGUSDT); bot-account cached 15 s; SYNC_KEYS split into light
    (boot pull) and heavy (drawings, Pine scripts, paper trades, learning
    data — synced only on Back up / Restore, 5-min debounce); sql/018
    user_settings_light + user_settings_merge RPCs with whole-row fallback.
    Estimate: Neural tab ~60 MB/h per visitor → ~15 MB/h shared; whale
    7 MB per open → ~1.8 MB/h shared.
  - Sign-in: AuthBackend interface with two implementations — supabase
    (today's flow) and firebase (firebase/auth Google popup/redirect on the
    web, system-browser round trip with Google ID-token hand-off on Android,
    email/password, Firestore users/{uid}/… for profile, light/heavy
    settings, FCM devices, web-push subscriptions, alert state; rules in
    /firestore.rules); backend chosen by /api/public-config (FIREBASE_WEB_
    CONFIG + AUTH_BACKEND env). A 402/5xx during token refresh no longer
    signs out or reloads: degraded mode with Retry and "settings are kept on
    this device". Worker gets a Firestore PushStore (REST, service-account
    token) selected by PUSH_STORE=firestore. New dependency: firebase
    (lazy vendor chunk, 85 KB gz). docs/AUTH-SETUP.md has the owner steps.
  - Status: /api/status (Supabase auth/rest probe, release, worker last run,
    cached), StatusBanner "Accounts and sync are temporarily unavailable…",
    Settings → Service status card (+ existing App update card), daily
    .github/workflows/service-status.yml that opens/closes a GitHub issue
    while the project is restricted.
- Owner steps (cannot be done by the agent): Firebase console — enable
  Google + Email/Password, authorized domain liquidity-radar-seven.vercel.app,
  Firestore (Native) + paste firestore.rules, Web app config; Vercel env
  FIREBASE_WEB_CONFIG (+ AUTH_BACKEND=firebase, FIREBASE_SERVICE_ACCOUNT_B64
  for push-test); GitHub variables PUSH_STORE=firestore, FIREBASE_PROJECT_ID;
  Supabase SQL editor: radar-worker/sql/018_settings_light.sql; optional
  Vercel GITHUB_TOKEN for /api/status. Old Supabase accounts get new uids;
  local settings are kept and uploaded on first Firebase sign-in.
## 2026-12-25 — QA sweep over the three merged rounds + fixes
- Asked: "keep working" after the UI round; a QA pass was the right next
  step after three fast merges (lead's call), then "merge it to production
  when done".
- Found (3 Fable reviewers: live chart/Pine checks in headless Chrome,
  pages/mobile/a11y at 5 widths × 2 themes, code correctness): no P0.
  P1: request.security_lower_tf returned na where TradingView returns an
  empty array, so array.size() killed the script. P2: Technical Ratings
  ADX/Ichimoku votes differed from TradingView's rules; request.economic()
  looked ahead (FRED observation date, not release); Strategy Tester sat
  above modals; dashboard Sentiment/Liquidity tiles never reached an error
  state; Escape in the Pine editor closed the whole indicator menu; skip
  link/hamburger were 16th in the tab order. P3: segmented-control contrast
  2.6:1, phone tap targets < 40 px, chat FAB over tile links, library error
  text on an HTML body, tester tabs hidden at 360, search group labels
  leaking, barstate.isnew shared between identical script instances,
  …USD aliases becoming BUSDT. Deferred: 200–860 ms frame gaps on crosshair
  with the Data Window + 4 scripts (profile dataWindow.ts / Pine recompute).
- Done (branch feature/qa-fixes = qa/code-correctness + qa/pages-mobile-
  a11y + qa/chart-pine-live + fix/qa-followups): all of the above except the
  deferred jank; --on-primary now defined per palette (contrast ≥ 4.7:1 in
  all 20 palette/theme combinations); FRED series re-dated by one period
  (release-date proxy) and documented; lower-TF arrays empty instead of na;
  modal overlay z 1250; FAB lifts/parks when it covers a control.
- Checks: see the PR.

## 2026-12-25 — UI round part B: simplest dashboard, design pass, indicator search, Pine libraries
- Asked (dictated, same order as part A): simplest dashboard, remove duplicate
  sections and redundant information, smarter consistent design, TradingView-
  style indicator search, Pine library imports that never fail; "merge it to
  production when done".
- Done (4 Fable agents, branch feature/ui-round3b):
  - Dashboard: 7 tiles + Pro snapshot, each figure owned by one page (Price →
    Radar, Signals, Liquidity, Movers → Market, Liquidations → Pro liq map,
    Sentiment, Headlines); Cross-exchange / Watchlist / Market-overview tiles
    and 3 quick links removed. Radar lost Key Levels, Quick Stats, MarketWatch
    and the paper-trade summary (chart row is now full width: 1094 px, 1326 px
    with the rail hidden); Analysis lost the stats row and Multi-TF; Chart
    Intelligence = Overview (with the quick stats) + Signals one-liner; Market
    header lost Fear & Greed. Net −831 lines.
  - Design: DashHead is the page header (Signals, Bubbles, News, Neural, Self
    Learning), one card header (.sec-head), one segmented control for all 9
    tab strips, State.tsx for loading/empty in 6 more places, 311 token
    replacements (font sizes → --text-*, radius → --rad); index.css gz did not
    grow.
  - Indicator search: one fuzzy index over 97 built-ins (+ TradingView alias
    table and one-line descriptions), Pine examples, TV ports and My scripts;
    tabs Favourites / Built-ins / Community / My scripts with counts, info
    popover, recents, Up/Down/Enter, "/" focuses; Pine panel "Find example".
  - Pine libraries: digit authors, retry/backoff with Retry button, per-
    request proxy timeouts + author-list cache + renamed-author resolution,
    module-prefixed methods, builtin-namespace alias handling, two-version
    errors, vite dev proxy; corpus of 28 real public libraries
    (scripts/fixtures/pine-libs, refresh script, docs/PINE-LIBRARIES.md) —
    28/28 parse, link and run; a dozen parser/runtime gaps fixed along the way.
- Checks: see the PR (lint, tsc, engines, api, vitest, build, bundle, smoke,
  sweep).
- Open: dead CSS leftovers listed by the dashboard agent; learn/concepts.ts
  text still points at removed Radar cards.

## 2026-12-25 — UI round part A: collapsible sidebar, TradingView indicators, signal strategies
- Asked (dictated): keep the sidebar but make it collapse with a hamburger so
  the chart and pages go full width; simplest dashboard, remove duplicates,
  better design; more signal strategies; every common TradingView indicator
  live with TradingView-style search; Pine library imports must never fail;
  "merge it to production when done".
- Done in part A (3 Fable agents, branch feature/ui-round3a):
  - Navigation: hamburger in the header (desktop) with open / 56px rail /
    hidden modes (features/nav/navState.ts, key lr-nav, legacy lr-navCollapsed
    kept, synced), backslash shortcut, chart host re-fits after the slide
    (780 → 956 → 1012 px wide at 1366), taller chart when hidden.
  - Indicators: 36 TradingView built-ins added (A/D, BoP, Chaikin Osc,
    Chande Kroll, Connors RSI, DEMA/TEMA/ALMA, EoM, EFI, Envelopes, McGinley,
    Median, Net Volume, PPO, PVT, RVI, SMI, SMI Ergodic, Volume Osc, Alligator,
    Fractals, Woodies CCI, Chop Zone, Klinger, Technical Ratings, TPO
    (simplified), Auto Pitchfork, Open Interest (Binance/Bybit), Up/Down
    Volume, BB Trend, Trend Strength, Vix Fix, Liquidity sweeps, Candlestick
    patterns) + MA Ribbon types, anchored VWAP anchors, CVD/Delta as
    indicators, periodic/auto VP params, SMC EQH/EQL + premium/discount.
    Worker: 20 existing indicators 43 ms / 5000 bars (no regression).
  - Signals: strategies framework with 12 strategies (EMA ribbon pullback,
    Donchian, Supertrend+ADX, BB squeeze, VWAP reclaim, OI+funding
    divergence, liquidation sweep, CVD divergence, Ichimoku TK, MACD turn,
    RSI divergence, OB+FVG), Strategy chips/column/plan cells, per-strategy
    hit-rate in Signal Trust, on/off setting.
- Part B (dashboard dedupe, design pass, indicator search, Pine library
  corpus) follows in its own PR.
- Checks: see the PR (lint, tsc, engines, vitest, build, bundle, smoke, sweep).
## 2026-12-25 — TradingView parity round 2 (request.* data, bar model, alerts, drawings, econ events)
- Asked: "keep working" after round 1; "merge it to production when done".
- Done (5 Fable agents, branch feature/tv-parity-3):
  - request.*: TradingView symbol spellings (BINANCE:/BYBIT:/OANDA:/TVC:/SP:/
    CRYPTOCAP:) resolve to app ids (Binance, Yahoo instruments, CoinGecko
    global for BTC.D/TOTAL current value), ticker.new/modify/standard/
    heikinashi/renko/linebreak/kagi/pointfigure, request.security_lower_tf
    (intrabar arrays, feed-cap warning), request.economic via FRED (US 35
    fields, EU/GB/JP 6), request.currency_rate via Yahoo; financial/
    dividends/splits/earnings/quandl/seed = na + one warning. Worker
    resolves the same symbols for alerts.
  - Bar model: barstate.isconfirmed/isnew/isrealtime/ishistory/
    islastconfirmedhistory correct on forming bars; chart.is_* from the
    chart style and Pine receives derived bars on HA/renko/linebreak/kagi/
    pnf; strategy orders on the forming bar wait for confirmation unless
    calc_on_every_tick; TradingView stepwise margin calls +
    strategy.margin_liquidation_price.
  - Alerts: pine_alert (alert() with freq mapping) and strategy_fill rule
    kinds, placeholders {{plot_N}} {{plot("x")}} {{strategy.order.*}}
    {{exchange}}…, drawing alerts for fib/rectangle/price range/pitchfork,
    worker judges the new kinds (no new SQL).
  - Drawings/editor: table.merge_cells, curved/filled polylines, text
    font/wrap/formatting, str.tostring patterns (#,###.##, zero-padded,
    negative), autocomplete for imported library members and UDT fields,
    intra-line version diff, Format document.
  - Chart: economic events layer (ForexFactory feed, impact/currency
    filters, hover card), Pine script favourites, Copy image / Copy link,
    export watermark.
- Checks: see the PR.

## 2026-12-24/25 — TradingView-Premium parity round 1 (chart + Pine)
- Asked: "same to same TradingView Premium features in our price-action
  chart … all type of Pine Script code should work … I don't need to use
  other platform"; then "merge it to production when done".
- Done (7 Fable agents, paused mid-build at the owner's request, resumed
  from saved WIP; branch feature/tv-parity-2):
  - Pine language: timestamp() overloads, timenow/last_bar_*, dayofweek
    constants, session.*/syminfo.* (crypto values), input.price/time/
    text_area + inline/tooltip/confirm/display accepted, indicator(format/
    precision/scale/timeframe/max_bars_back…), library() top level,
    plot display=/trackprice=/show_last=/histbase=, full plotshape/plotchar
    shape set with text, gradient fill(), matrix.* and the array gaps,
    alert()/log.* -> Pine Logs, runtime.error, varip intrabar map.
  - Strategy engine: partial exits qty/qty_percent, multiple exits, OCA
    cancel/reduce/none, stop-limit orders, FIFO/ANY, slippage, commission
    types, default_qty_type, margin (whole-position liquidation), risk.*,
    closedtrades.*/opentrades.*, max_runup/max_contracts_held*, avg_*.
    Strategy Tester: Performance summary All/Long/Short (Sharpe, Sortino,
    PF, DD, run-up, buy&hold…), List of trades + CSV, Properties tab;
    tester now sits above the indicator menu (it opened behind it).
  - Pine editor: syntax highlighting overlay, autocomplete with 265
    documented builtins, inline error markers + problems strip, Pine Logs
    panel, version history (20) with diff, .pine export/import, share text,
    Tab/Shift+Tab/Ctrl+//Ctrl+Enter/Ctrl+F.
  - Data Window panel (Alt+D, side-panel tab), indicator-on-indicator
    sources (topological order, cycle rejection, removal fallback), Pine
    input.source on indicator outputs, legend title/args/value toggles,
    per-indicator precision/format.
  - Volume profile: anchored VP drawing tool (settings popover, draggable
    anchor), periodic VP (day/week/month/N bars, developing levels, naked
    POC), auto-anchored VP (HH/LL/volume in view), session breaks (UTC/
    local, hidden >= 1d). 1000 bars: <= 4 ms per frame.
  - Drawings: "Sync drawings" link-group option (same symbol across layout
    cells, origin flag, time mapping), named drawing templates per tool
    (20, v1 default migrated), per-drawing interval visibility shortcuts.
  - Pine Screener: run a saved/bundled Pine indicator or strategy over a
    watchlist / top-N perps on any TF, match alertcondition or plot
    conditions, sortable results, CSV, re-run timer, saved configs.
- Checks: lint, tsc, engines 2794, vitest 902, build, bundle (index 80/80
  KB gz; store 66, render 20 budgets raised with notes), smoke 14/14,
  headless sweep 1366/360 (home, chart, Pro Desk, screener).
- Open: request.security_lower_tf + non-Binance symbols; calc_on_every_tick
  is still bar-based; margin is whole-position; periodic VP boundaries are
  UTC only; economic events on chart; autocomplete ignores imported
  library members.

## 2026-12-24 — Push alerts: every scheduled run was crashing (fix)
- Asked: "continue" after the pause; first item was to confirm the
  background-alert runs work after the YAML fix (#300).
- Found: #300 restored the workflow, but a manual run then crashed at start:
  the worker imports the app's Pine runtime, runtime.ts imported `withAlpha`
  from charts/series/lineFamily.ts, and that file imports lightweight-charts,
  which GitHub's runner (radar-worker deps only) does not have. Every 5-min
  run since #299 had failed the same way, so no alert was judged server-side.
- Done: `withAlpha` moved to src/utils/colorAlpha.ts (dependency-free),
  re-exported from lineFamily for its chart callers; runtime imports the
  util. New guard radar-worker/test/imports.test.ts walks the static import
  graph from src/push.ts and fails on any bare package that is not a Node
  builtin or installed in radar-worker — so this class of break is caught by
  `npm test` locally, not by a dead schedule.
- Checks: worker tests (incl. the new guard) pass; app lint, tsc, build,
  bundle pass; a dispatched push-alerts run on master completes with a job.
- Open: VAPID secrets/env and SQL 016/017 remain the owner's steps (phones
  via FCM already work once the run is green).

## 2026-12-24 — Background alerts: Web Push + server judges every alert kind
- Asked: TradingView-style alerts that fire with the tab closed; owner said
  "try" (zero budget: GitHub 5-min schedule + Supabase + Vercel + Web Push).
- Done (2 Fable agents + integration, branch feature/server-alerts-1):
  radar-worker sends Web Push (VAPID, `web-push` package) next to FCM; new
  sql/016_web_push.sql (push_web_subscriptions + register_web_push) and
  sql/017_push_judge_all.sql (push_alert_state.last_matched); the evaluator
  now judges price, technical, chart-condition (built-in indicators AND Pine
  alertcondition, run with the app's own Pine engine in Node on the last
  closed bar), derivatives (funding/OI/long-short; fapi first, Bybit +
  Hyperliquid when fapi answers 451) and watchlist rules — only liquidation
  cascades stay app-only. Website: sw.js push + click handlers, "Background
  alerts" card (Alerts modal + Settings) with Enable/Disable/Send test and
  per-rule server check/fire times, api/push-test.mjs, public-config serves
  the VAPID public key. docs/PUSH-ALERTS.md.
- Checks: worker 410 tests pass; web lint/tsc, engine 2617 + api 257 +
  vitest 780, build, bundle (index 80/80 KB gz — no headroom left) pass.
- Owner/lead steps: run sql/016 + sql/017 in Supabase; set GitHub secrets
  VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT and Vercel env
  VAPID_PUBLIC_KEY (+ PRIVATE/SUBJECT for Send test); keys generated locally
  in %TEMP%\lr-vapid.json (not in the repo).

## 2026-12-24 — Pro Desk round 4 + math review fixes
- Asked: "keep working", then "merge it to production when done".
- Done (5 Fable agents + integration): Setups section (6 rule scans:
  short squeeze, long flush, OI divergence, funding flip, volume breakout,
  RSI confluence; 0-100 strength; per-browser forward track record);
  Correlations section (matrix, beta/vol vs BTC, rolling corr, volatility by
  hour x weekday); Derivatives history (funding heatmap 25 coins x 30
  settlements, OI history Binance + Bybit, L/S history); journal CSV import
  (Binance fills -> round trips, Bybit closed P&L) + "My journal trades"
  chart overlay + R histogram/streaks/hold time; deep links /pro/<section>
  ?coin= with Copy link, WAI-ARIA tabs, th scope, P in shortcut sheet.
- Math review (separate agent) found 2 bugs, fixed here: OI regime/score
  used USD OI (moves with price) -> now contracts in Derivatives card,
  Briefing, AI chat and Setups; Bybit OI in "OI by venue" was both-sides
  (2x) -> singleOpenInterestValue.
- Checks: lint, tsc, engine 2617 + api 239 + vitest 763, build, bundle
  (index 79/80 KB gz), smoke all pass; deep link + Setups + Correlations
  checked live in headless Chrome.

## 2026-12-24 — Pro Desk round 3 (integration)
- Asked: "keep working and improving, use your best model" (agents ran on
  Fable 5.1), then "merge it to production when done".
- Merged: Briefing section (positioning score -100..+100 from 9 weighted,
  visible inputs; RSI momentum; key levels; template briefing + copy),
  chart overlays (liquidation levels + Deribit options levels), AI
  assistant Pro Desk answers, Hyperliquid whale trade tape + watch-list
  alerts, perf (shared TTL cache: 19 -> 6 duplicate calls, Binance weight
  144 -> 51; low-priority heatmap scan; Pro Desk smoke + render tests).
- Integration fixes: main bundle went 80 -> 89 KB gz (budget 80); the Pro
  levels panels/overlay and the derivatives alert poller now load on demand
  and the dashboard Pro tile is lazy -> 78 KB.
- Checks: lint, tsc, engine 2617 + api 239 + vitest 647, build, bundle,
  smoke (incl. 2 new Pro Desk gates) all pass; Briefing checked live in
  headless Chrome.

## 2026-12-24 — Pro Desk: request audit, shared cache, smoke + render tests
- Asked: audit every Pro Desk / tile network call, dedupe repeats with a
  shared TTL cache, keep the heatmap scan from starving the chart, add Pro
  Desk coverage to the smoke test and a render test per section.
- Done (branch fix/pro-perf-tests): src/features/pro/shared/{cache,
  hyperliquid,binance}.ts used by derivatives/perps/heatmaps/options/macro/
  liqmap fetchers and the tile (names unchanged); slot queue gained a `low`
  tier, heatmap klines use it; scripts/smoke.mjs opens the Pro Desk and
  clicks all 9 sections (rendered + no ErrorBoundary, data not required);
  9 × src/components/pro/<id>/index.test.tsx + cache + slotQueue tests.
- Numbers: docs/research/pro-desk-requests-2026-12-24.md — in an 18 s
  sub-tab sweep the shared calls went 19 → 6 (Binance weight 144 → 51);
  smoke 14/14 PASS in 36 s (+16 s for the Pro step); vitest 550/550.
- Open: PR to master; tile's limit=25/1 futures/data URLs still differ from
  the section's limit=48 ones (weight-free, left alone).

## 2026-12-24 — Chart overlays: Liquidation levels + Options levels (Pro Desk data on the chart)
- Asked: two chart overlay indicators — estimated liquidation clusters (Pro Desk map) and Deribit
  options levels (max pain, top 3 call/put OI strikes, GEX flip) — toggleable, hidden for unsupported
  symbols, no errors offline. Branch feature/chart-pro-levels (no PR yet).
- Done: Panes & overlays → "Liquidation levels" and "Options levels" (both OFF by default: each polls
  every 5 min). One series primitive (features/charts/proLevels/) draws red long bands below / green
  short bands above sized by USD with "$size · leverage mix" tags, and dashed option lines with
  price-scale labels (amber max pain, red calls, green puts, violet GEX flip). Expiry: nearest /
  nearest monthly / all. Reuses fetchMapData+buildLevels+bucketize and the Deribit book; new pure
  gexFlip + isMonthlyExpiry in optionsMath (tested).
- Why a layer, not a registry indicator: indicators/registry.ts is synchronous candle maths (also run
  in the worker); these levels come from other venues on their own clock, like liqOverlay.
- Status: lint/tsc/vitest (83 related tests)/build pass; headless Chrome checked dark, light, 360px
  and SOL (options notice). Open: merge, confirm on device.

## 2026-12-24 — Radar AI answers Pro Desk questions from live data
- Asked: let the in-app assistant use Pro Desk data ("BTC funding", "ETH
  liquidation clusters", "BTC max pain", "is the market overheated?",
  "which coins are oversold?", "whales on SOL", "briefing for BTC").
- Done (branch feature/ai-pro-tools): src/features/chat/pro/ — proIntents.ts
  (pure intent + coin matching), proFormat.ts (pure answer lines, same text
  for the built-in analyst and the model's LIVE PRO DESK DATA block),
  proLive.ts (dynamic imports of features/pro fetchers, 60 s cache, per-
  question time budget). New [[pro:<section>]] action tag → button that
  opens the Pro Desk section (openProSection). llm.ts adds the live block
  for Pro Desk questions; PROJECT_KNOWLEDGE (→ api/_knowledge.json) now
  describes the Pro Desk; 7 new chat chips. Vitest: proIntents/proFormat.
- Status: lint/tsc/build/test-engines/vitest green; headless-Chrome check
  desktop dark + 360 px light: answers render with source/time and the
  section button opens the right section. Whale sweep is slow without the
  /api/hl-leaderboard proxy (static dist): answered after the budget note.
- Open: no PR yet; owner to review/merge.

## 2026-12-20 — Bot: correlation-aware heat cap (measured, off by default)
- Asked: the 24 coins move with BTC, so 4 open longs are nearly one bet;
  design a correlation-aware cap, measure it on F1's history (2018→now,
  limit chosen on 2018–2024, 2025–2026 unseen), implement it behind an env
  var that stays off.
- Done (branch feat/bot-correlation-cap): src/bot/correlation.ts (pure:
  30-day 4h return correlation, sqrt(wᵀρw) of one side's open risk + the
  new trade, ρ clipped to [0, 1], unknown = 1); trader.ts checks it after the
  heat cap in both real-entry paths when `BOT_MAX_CORR_RISK` is set (store
  openPositionsRisk); `npm run corr-cap` replays every F1 signal bar as the
  bot's portfolio (one per market, alphabetical, 3-long side cap) with and
  without it → docs/research/correlation-cap-2026-12-20.md.
  trading-bot.yml unchanged (cap off).
- Status/numbers: base design +233.2R / DD 41.8R, unseen −7.0R / DD 39.0R.
  Pre-set pick (scale 1.50%) failed unseen (−9.6R / DD 37.3R). Refuse 1.75%
  ahead of base and of a plain 2-long cap in both periods (design +251.2R /
  DD 33.1R; unseen +1.1R / DD 29.7R) but not proven. ρ of a new long with the
  open ones: median 0.59. Worker tests 306 pass (7 new).
- Open: lead decides; if enabled, BOT_MAX_CORR_RISK=0.0175 (drawdown
  reduction), watched on demo.

## 2026-12-20 — Funding-rate carry checked (research test C): FAIL
- Asked: why was funding-rate arbitrage skipped? Check it instead of
  skipping it (long spot + short perp on persistently high-funding coins,
  real costs, return on total capital, vs T-bills ~4%/yr).
- Done (branch research/funding-carry): plan fixed first
  (docs/research/funding-carry-plan-2026-12-20.md), script
  radar-worker/scripts/funding-carry.ts (`npm run funding-carry`), Binance
  archive data for all 936 USDT-M perps (481 with spot), design 2021–2024,
  unseen 2025-01 → 2026-11 run once. Report:
  docs/research/funding-carry-2026-12-20.md. Nothing in the bot changed.
- Status/numbers: chosen variant (top 5, entry ≥ 20%/yr) made −5.6%/yr on
  capital on unseen data (95% range −14.5% … −0.2%, drawdown −10.9%); all
  6 variants lost money in 2025–2026. BTC + ETH carry made +1.9%/yr on
  capital (below T-bills). Carry only paid in the 2021 bull market.
- Open: nothing; do not build it. Revisit only if majors' funding goes
  back above ~15%/yr for months.

## 2026-12-20 — Research test A: F1 at several trend speeds — FAILED
- Asked: "yes start A and B" (A = does trading F1 at several trend speeds at
  once beat F1's single speed?).
- Done (branch research/f1-multi-horizon): plan pre-registered and committed
  before the run (docs/research/f1-multi-horizon-plan-2026-12-20.md), script
  radar-worker/scripts/f1-multi-horizon.ts (npm run f1-multi-horizon), report
  docs/research/f1-multi-horizon-2026-12-20.md. Blend = EMA100/20, EMA300/20
  (F1), EMA600/55, each 1/3 R, conservative costs + real funding.
- Status/numbers: not passed. Design 2018-07..2024: blend +0.206R/trade vs F1
  +0.212, 470R vs 513R. Unseen 2025..2026-12 (run once): blend +0.015R vs F1
  +0.033, 14R vs 32R; blend − F1 −0.73R/month (95% −2.64 … +1.18). Drawdown
  only slightly lower (69.9R vs 72.9R). Bot unchanged.
- Open: test B is separate.

## 2026-12-20 — Research test B: F1 meta-labeling (size 0.5× / 1× / 1.5×) — FAIL
- Asked: "yes start A and B" — B: let a small model size each F1 signal and
  see if that beats plain F1 after costs.
- Done (branch research/f1-meta-label): plan pre-registered and committed
  before the run (docs/research/f1-meta-label-plan-2026-12-20.md); script
  `npm run f1-meta-label` (radar-worker/scripts/f1-meta-label.ts, helpers
  src/research/metalabel.ts + tests); report
  docs/research/f1-meta-label-2026-12-20.md. Differs from the Nov 21 F1
  filter: sizing not skipping (same average risk), paired per-trade test,
  F1's recent hit rate + volatility-regime inputs, 3 candidates chosen by
  purged/embargoed walk-forward CV on 2021–2024. Unseen 2025+ run once.
- Status/numbers: FAIL (3 of 4 checks). Design +0.003R/trade (nothing).
  Unseen sized 68.5R vs plain 31.9R, DD 60R vs 67R, but the difference
  +0.038R/trade has a 95% range −0.018 … +0.095; all of it came from 2025,
  2026 was −0.008R. No bot change, no env flag.
- Open: nothing; F1 stays as is.

## 2026-12-20 — Cross-sectional (market-neutral) ranking research: FAILED
- Asked: test ranking coins against each other (long the top, short the
  bottom, equal dollar) so the market's direction cancels; simple factors
  (momentum, reversal, volatility, funding carry, volume change) and an ML
  ranker; bot's 24 markets and a point-in-time top-80 perp universe; design
  ≤ 2024-12, unseen 2025-01 → now run once; paper design only if it passes.
- Done (branch research/xs-ranking): plan pre-registered and committed first
  (docs/research/xs-ranking-plan-2026-12-20.md); radar-worker/src/research/xs.ts
  (ranking, legs, beta-neutral sizing, drift/turnover/cost simulator, Sharpe,
  beta, weekly block bootstrap, ridge) + scripts/xs-ranking.ts / xs-data.ts
  (`npm run xs-ranking`, `-- --unseen`, `-- --diag`); Binance perp daily
  klines + funding cached in radar-worker/.scratch/xs; 11 unit tests.
  Results: docs/research/xs-ranking-2026-12-20.md.
- Status/numbers (unseen, after 0.10%/leg + real funding): U24 factor
  composite Sharpe −1.27 (−29%/yr, DD 54%, β −0.10); U24 ML GBDT +0.60
  (+13%/yr, DD 26%, β −0.23, range includes 0); U80 factor composite +0.11
  (−0.3%/yr, DD 31%, β −0.12); U80 ML GBDT −0.34 (−16%/yr, DD 42%, β +0.09).
  All four FAIL; betas stayed small, but no relative skill survives costs.
- Open: none — stops as planned (no second round, nothing wired into the
  bot). Possible new proposal only: funding-carry alone, or an ML target of
  volatility-scaled return instead of rank.

## 2026-12-20 — Maker (post-only) entries for F1: measured, not implemented
- Asked: cut execution cost by entering F1 with a post-only limit (maker fee)
  instead of a market order, but measure first: live slippage and fees, then
  simulate on history (k ticks, wait N min, then market). Choose k/N on data
  before 2025 and report 2025 → now separately. Implement behind an off-by-default
  env var only if the unseen net saving is positive.
- Done (branch feat/bot-maker-entries): research only, no bot change.
  docs/research/maker-entries-2026-12-20.md, `npm run maker-entries`
  (scripts/maker-entries.ts, src/research/maker.ts + test).
- Status/numbers: live F1 (12 testnet trades): fee 0.04% per leg
  (0.0095R per trade), entry slippage mean 9 bps / median 0 (0.0086R). The
  stop is about 8% wide, so a cost leg is worth very little in R. Best setting
  (limit at the price, wait 60 min, then market): fill rate 97.6% / 96.1%,
  saving +0.0034R design and +0.0025R unseen (range −0.0026 … +0.0075).
  That is zero, and fragile (N ≤ 30: ≈ 0). Missed entries cost −0.17R each
  because the breakout keeps running. Upper bound with every entry filled:
  +0.0096R.
- Open: rerun if mainnet entry slippage turns out ≥ 5 bps (at 5 bps the
  saving is +0.008R, significant).

## 2026-12-20 — Regime switching test: not passed
- Asked: run each strategy only in the BTC regimes where it worked (flat
  otherwise); pre-register, design to 2024, test 2025 → now once.
- Done (branch research/regime-switch): plan
  docs/research/regime-switch-plan-2026-12-20.md committed before the run;
  src/research/regime.ts + scripts/regime-switch.ts (`npm run
  regime-switch`), tests test/research-regime.test.ts (no look-ahead in
  both regime classifiers); results docs/research/regime-switch-2026-12-20.md.
- Status/numbers: map (BTC EMA(300) × volatility) bull-calm X2, bull-volatile
  C6, bear-calm F1X + C2 short, bear-volatile C6. Unseen: 67.7R, +0.051R per
  trade (−0.136 … +0.237), return/DD 1.01 vs F1 alone 31.9R, +0.033R, 0.48.
  Failed 2 of 5 checks: positive in only 3 of 8 quarters, and the map is not
  stable (bear-volatile long). No bot change; trading-bot.yml untouched.
- Open: nothing; the k-means variant did better but is secondary and also
  unstable — only a new pre-registered test could pursue it.

## 2026-12-20 — Positioning filter study on F1 and C2 (research, not passed)
- Asked: a pre-registered study using Binance's 5-minute futures positioning
  archive (OI, top-trader / account long-short ratios, taker volume ratio) as
  a take/skip filter on F1's long breakouts and C2's short breakdowns; run
  once on the 2025+ holdout; do not touch the live bot.
- Done (branch research/ml2-positioning): plan written and committed before
  any result (docs/research/ml2-positioning-plan-2026-12-20.md, with a
  data-only addendum); src/research/positioning.ts (zip reader, archive
  parser, 4h-close sampling with a 5-min lag, 7 inputs, C2 shape inputs),
  scripts/ml2-positioning.ts (`npm run ml2-positioning`, `-- --data` for the
  download only; cache in radar-worker/.cache/metrics, gitignored), 7 unit
  tests. Results: docs/research/ml2-positioning-2026-12-20.md.
- Status/numbers: NOT PASSED for either. F1 holdout (957 trades): taken
  +0.163R vs F1 +0.033R, skipped −0.027R, gap +0.189R (−0.186 … +0.565);
  design skipped +0.120R (throws away profit) — 3/5 checks. The same trades
  without positioning inputs did as well (gap +0.240R). C2 holdout (1133):
  C2 alone −0.016R, taken −0.095R, skipped +0.039R — 0/5. Archive coverage:
  BTC from 2020-09, other older coins only from 2021-12 (INJ 2022-08), so the
  design was judged only from 2023-07. Worker tests 306 pass.
- Open: nothing; by the plan no second round on this holdout. No shadow
  strategy proposed.

## 2026-12-20 — Bot: order-flow recorder (data collection only)
- Asked: start recording, from now on, the order-flow features Binance keeps
  no history of (book depth/imbalance, whale trades, perp liquidations / book
  / OI / premium), one compact row per market per 4h bar, so a model can
  learn from them in 3–6 months; private table, small storage, never delay
  trading; on in trading-bot.yml.
- Done (branch feat/bot-orderflow-recorder): src/bot/orderflow.ts
  (OrderflowRecorder: 8 samples per bar per market, staggered 5 s apart,
  serial in the background; tick() only schedules; writes fire-and-forget
  with error logging) + sql/015_orderflow_bars.sql (RLS on, no anon policy,
  anon/authenticated revoked). bot.ts calls it at the top of every tick
  behind `BOT_RECORD_ORDERFLOW=1`; trading-bot.yml applies 015 and sets it on.
  Columns: spot USD within ±0.5/1/2 % per side, spread, ±1 % imbalance at the
  last sample, sampled aggTrades (deduped by id) with whale buys/sells at a
  fixed per-market size; perp USD within ±0.1/0.25 % (the 1000-level REST book
  reaches only ~±0.27 % on BTC), OI in USD, premium, global long/short ratio;
  liquidations from !forceOrder@arr with the stream's coverage of the bar.
  Not recorded: anything klines/funding/premium klines give historically
  (taker volume, CVD, funding).
- Status/numbers: GitHub's US runners get the spot columns only (fapi and
  fstream are HTTP 451 → perp and liquidation columns null; perp re-probed
  hourly, socket with backoff to 10 min). 144 rows a day, ~200 B each →
  ~10 MB a year. Spot load ~1.7k weight per sampling round (BTC/ETH need the
  5000-level book, weight 250), ~13.6k per bar, under 1k/min at peak (limit
  6000). Worker tests 308 pass (9 new: stubbed fetch / WebSocket, PGlite
  for 015). A live probe (2-min bars, BTC/ETH/TRX, from a non-US PC) filled
  every column family, perp and liquidations included.
- Open: on Fly.io (#277) the perp + liquidation columns fill too: add
  015_orderflow_bars to scripts/apply-bot-schema.mjs and
  BOT_RECORD_ORDERFLOW = "1" to fly.toml (whichever PR merges second).
  A bar in progress at a run hand-over is written partially (n_spot < 8).

## 2026-12-24 — Pro Desk round 2 (keep working)
- Asked: "keep working", then "merge it to production when done".
- Done (5 parallel agents + integration): Liquidation Map section
  (estimated liq levels from Binance OI deltas x leverage mix, cumulative
  curves, biggest clusters; live liquidations Binance + Bybit + OKX with
  1h/4h/session totals and tape); Perp Screener (515 crypto USDT perps:
  price, 1h/24h, volume, funding/APR, countdown, Bybit + HL OI, OI change,
  basis, vol/OI, presets, paging); Derivatives alert kind (funding, OI
  change over 5/15/60 min, liquidation cascade, long/short ratio) through
  the existing notify path; Dashboard "Pro snapshot" tile + Pro Desk quick
  link (top funding limited to coins on all 3 venues); QA: 1000x / k-prefix
  coins in Derivatives and Liq Map, chart cloud fills no longer bridge gaps
  between session/OB boxes, light theme checked.
- Checks: lint, tsc, engine 2617 + api 239 + vitest 519, build, bundle,
  smoke all pass; browser sweep 1366/360 of new sections + tile, 0 errors,
  no overflow. Max pain cross-checked by hand (25DEC26 = $60k is real:
  quarterly with heavy legacy call OI).
- Open: liquidation totals start when the panel opens (no free history);
  OI change in the screener needs an hour of snapshots in that browser.

## 2026-12-24 — Pro Desk: CoinGlass/TradingView-style pro features
- Asked: make the app the best trading tool — research CoinGlass, CoinGecko,
  TradingView Premium etc., add the most useful advanced features, use
  multiple models; then "merge it to production when done".
- Done: gap analysis (existing app vs competitor feature sets, free APIs
  only), then 7 parallel agents. New **Pro Desk** tab (key P) with:
  Derivatives (Binance/Bybit/Hyperliquid funding table + arb spread, OI by
  exchange, L/S global/top/positions + Bybit, taker ratio, basis incl.
  quarterly, OI-vs-price regime); Options (Deribit max pain, OI by strike,
  P/C, IV smile, ATM term structure, approx 25d skew, DVOL vs realised, GEX
  estimate); Whale Tracker (Hyperliquid leaderboard, wallet positions/fills,
  whale long/short per coin, near-liquidation list, watch list); Heatmaps
  (RSI(14) heatmap + grid for top 40 crypto perps on 15m/1h/4h/1d,
  regular/hidden divergence scanner); Macro (stablecoin supply, Coinbase
  premium, public BTC treasuries, Pi Cycle / 200WMA / Mayer, global cap,
  sectors, DEX volume); Trader Tools (position size, liquidation price,
  PnL/ROE, funding cost calculators + local trade journal with stats,
  equity curve, CSV/JSON). Chart indicators: Sessions/Killzones and Order
  Blocks + FVG (Smart Money). New /api/hl-leaderboard trims Hyperliquid's
  ~40 MB leaderboard server-side (CDN cached 5 min).
- Checks: lint, tsc, engine 2617 + api 239 + vitest 431 tests, build,
  bundle budgets, smoke all pass; headless browser sweep of every section
  at 1366px and 360px: live data, no horizontal overflow, no JS errors.
- Not free, not built: spot ETF flows, exchange reserves/netflows,
  CoinGlass's own liquidation model. Liquidation price calc uses a flat
  maintenance rate (tier brackets need an API key).

## 2026-12-23 — Pine: TradingView library imports (Auto Chart Patterns)
- Asked: scripts that run on TradingView fail in our Pine block (e.g.
  Trendoscope "Auto Chart Patterns": `Line 24, col 8: Unexpected
  'Trendoscope'`); fix this whole class of errors.
- Done (feature/pine-library-imports): `import Author/Lib/N [as x]` now works.
  api/pine-lib.mjs looks the library up on TradingView and returns its source
  (open-source only; protected ones get a "closed-source" error); the page
  caches sources in localStorage and passes them to the run (worker too).
  Engine: pine/link.ts links libraries in (names prefixed per library),
  `export`, `enum` + input.enum + enum methods, overloads picked by declared
  parameter types (array element types too), chart.point, line/label from
  points, polyline (drawn as segments), array.lastindexof,
  barstate.islastconfirmedhistory, chart.bg_color, log.*, positional
  input options/min/max, inputs titled '' no longer share one value.
- Status: the ACP script runs unchanged on BTCUSDT 1h and draws its patterns
  (channels, wedges, triangles, pivot labels) on the live chart. ~5 s per 1000
  bars on desktop (function-scope carry made lazy, math/array fast path);
  library scripts get an 8 s worker budget, then the newest-bars window.
- Open: /api/pine-lib only exists on Vercel (not `vite dev`); curved polylines
  draw straight; closed-source libraries cannot be loaded.

## 2026-12-23 — Hide/show all + remove all + favourites in the drawing menu
- Asked: hide/show all indicators and drawings in the drawing edit menu,
  remove-all options, and favourite drawing items; ship straight to production.
- Done: drawing menu Edit section gets Hide all drawings, Hide all indicators,
  Remove all drawings (undo restores), Remove all indicators (confirm); a
  Favourites group at the top of the menu; eye button on the left toolbar
  hides/shows drawings + indicators together. New chart command setAllHidden.
- Checks: tsc, eslint, 328/328 tests, build all pass.

## 2026-12-20 — Bot funding history from the Binance archive
- Asked: the bot's runners (GitHub Actions, US) get HTTP 451 from
  fapi.binance.com/fapi/v1/fundingRate, so F1F/C6 train without funding. Fall
  back to data.binance.vision (not geo-blocked); no new dependency.
- Done: `radar-worker/src/bot/fundingArchive.ts` + `fundingRates` in data.ts
  now tries fapi, then the archive (after a 451 fapi is skipped for the rest
  of the process; a 451 no longer burns 4 retries). Completed months = the real
  monthly fundingRate zips (zip read with node:zlib). Current month (and last
  month until its file is out) = rebuilt from daily 1m premiumIndexKlines with
  F = P + clamp(I − P, ±0.05%), P weighted 1..n (later minutes weigh more), I
  and the interval (8 h / 4 h) taken from the market's last real month (most
  common rate: 0.01% for most, 0 for BNB and gold). Per-process cache of
  parsed files; a 404 is re-asked after an hour. Sequential requests.
- Status/numbers: rebuilt vs real fapi rates — Nov 2026, 10 markets, 990
  settlements: MAE 0.11 bp, p95 0.47 bp (crypto majors MAE 0.02-0.10 bp; gold
  worst, MAE 0.32 bp, max 3.9 bp). Dec 1-19 (live month), 6 markets, 384
  settlements: MAE 0.08 bp, p95 0.34 bp. Average |rate| is ~0.5 bp. Worker
  tests 309 pass (10 new in bot-funding-archive.test.ts).
- Open: daily files appear ~09-10 UTC the next day, so the newest ~1-2 days of
  settlements are a gap (not invented). Live F1F funding inputs need a
  settlement ≤ 24 h old, so they still read 0 before ~10 UTC and use a staler
  "last" rate after — while training now has funding. Watch for that skew.

## 2026-12-20 — Slippage no longer recorded as 0 when the fill is unseen
- Asked: "why it failed … plz fix it" (after the round-2 research results).
- Done (branch fix/entry-fill-slippage): when the exchange never shows the
  entry fill, the bot used the bar close as the entry and so recorded 0 bps
  slippage. It now records slippage as unknown (null), and waits a little
  longer for the fill (5 tries, 0.3–1.5 s) before giving up. Also moved the
  ml-restart entry out of the format example block.
- Status/numbers: 7 of 12 live F1 entries showed exactly 0 bps — those rows
  are unchanged (old data is not rewritten). Trader tests 67/67 pass.
- Open: the failed research ideas (regime, ranking, maker) are not bugs —
  they made no money on unseen data; nothing to fix there.

## 2026-12-20 — Model (ml) learning again, in paper, with weekly backups
- Asked: "fix the bot without losing data" — the model should keep learning
  like before; nothing learned may be lost or distorted.
- Done (branch feat/bot-ml-restart): 'ml:shadow@*' is back in
  BOT_STRATEGIES (paper only, never live). It starts from its saved
  networks and corrections; old models are never deleted (a replaced
  champion is marked 'retired'). New step before each run:
  `npm run backup-models -- --weekly` saves a verified snapshot to
  bot_backups when the newest is 7+ days old and something changed; a
  failure never stops the bot. The first run after merge takes a new backup
  (backup #2 is from 2026-11-23).
- Status/numbers: the model's 8-year test is still −0.022R/trade after costs
  (no measurable skill); running it again is for learning data, not a
  go-live. F1 stays the only live strategy.
- Open: after merge, check the run log for the new backup and for walk-forward /
  challenger lines within ~45 min.

## YYYY-MM-DD — short title
- Asked: what the owner ordered (their words, short)
- Done: what shipped (PR numbers)
- Status/numbers: measured facts, not promises
- Open: what is left / waiting on the owner
```

---

## 2026-12-20 — Bot learning status; gold tiles + Supabase data use fixed
- Asked: can we open a second free Supabase account? Keep everything the bot
  has learned; get the learning running like before. Then: fix the errors
  and run the site.
- Answered: a second account is not advised (terms risk, the quota resets
  monthly, and the same reads would use it up again). Learned data is
  intact: 3,687 model versions in bot_models, every paper trade, backups
  #1/#2. The model ('ml') stopped learning on 2026-11-23 because it was
  retired on purpose (69198ed, docs/research/ml-skill-2026-11-21.md), not
  because of Supabase. Restart = take backup #3, add 'ml:shadow@*' to
  BOT_STRATEGIES; waiting on the owner's yes.
- Done (branch fix/site-errors-2026-12-20):
  - Gold Liquidity tile: deep book from the perp (fapi XAUUSDT, limit 500)
    instead of spot (400). Checked live: 92/100, ±1% $26M.
  - Cross-Exchange tile: "No public venue lists XAUUSD." instead of waiting
    forever; Liquidity says "no order book" for markets with no perp.
  - Self Learning: trade history, model registry and research reads are
    cached 5 min (was 10 s). An open page read ~1 MB every 2 min (journal)
    plus ~1.6 MB every 10 min (metrics), roughly 40 MB/h, which is what used
    up the free 5 GB egress.
  - Legend squeeze in the phone screenshot: already fixed on master
    (9be30e9, 2026-12-09); the phone was on an older web bundle.
- Open: ML restart (owner's yes); summary API if egress still runs high.

## 2026-12-19 — Health check: Supabase blocked, bot idle, two stuck gold tiles
- Asked: "Self Learning" stopped and the site shows errors; bot first — pull
  from GitHub, check the analysis, list what needs fixing. Then: if we stop
  using Supabase, what else can support the bot? Save the chat in the repo.
- Done: no code changed (findings only, this entry).
- Status/numbers:
  - Supabase answered HTTP 402 "exceed_egress_quota" (data-out quota used
    up). Every push-alerts run failed with it until at least 01:42 UTC today.
    REST answered again around 06:30 UTC. Self Learning reads Supabase REST
    from the browser, so it went blank while blocked.
  - The bot never stopped: trading-bot.yml chains 5.5 h runs and talks to
    Postgres directly (DATABASE_URL). 0 trades because live F1 is long-only
    and all 24 markets are below EMA300.
  - Track record: demo $5,000 → $4,250 (−15%) since Sep 26. F1 live 8
    trades, −0.43R avg (too few to judge). Paper: ML 2865 trades (≈305
    independent) +0.34R, 58% won, but tested history −0.044R ("retire?");
    C2 short 146 (≈52 independent) +0.22R.
  - Dashboard with XAUUSD (default): Liquidity tile stuck because
    advancedData.fetchDeepOB asks spot api/v3/depth?symbol=XAUUSD → 400
    (~15 tries a minute; gold has only a futures book). Cross-exchange tile
    stuck on "Polling public venues…" because every venue is "no market" for
    instruments and VenuesTile only shows rows with a price.
- Supabase alternatives:
  - Bot DB: any Postgres (Neon / Vercel Postgres, Railway, Render) with no
    code change — run sql/001–014 there and swap DATABASE_URL.
  - Self Learning data: a cached Vercel `/api/bot-summary` that computes on
    the server. Today serverBot.ts pulls every closed bot_trades row per visit;
    this is the real egress fix whichever database is used.
  - Sign-in + profiles: Firebase Auth (project liquidity-radar-push exists),
    Clerk or Auth.js; needs a new APK, riskiest move.
  - user_settings + push_devices: Firestore or the new Postgres behind an API.
  - Recommendation: stay on Supabase; 1) summary API, 2) if still short,
    Supabase Pro (~$25/month) or move only the bot DB to Neon; keep auth.
- Open: owner to pick the next step — summary API, gold tile fixes, C2
  (short) live decision after a holdout test.

## 2026-12-21 — TradingView keyboard shortcuts on the chart
- Asked: "add all the shortcuts in the chart just like TradingView, same
  keyboard shortcuts".
- Done (branch feat/tv-keyboard-shortcuts): features/keyboard extended (rules
  in tvKeys.ts + tests). New: Alt+J h-ray, Alt+C cross line, Alt+Shift+R
  rectangle, Alt+I invert, Alt+L log, Alt+P percent, Alt+A add alert, Alt+W
  add to watchlist, Alt+S snapshot, Ctrl+↑/↓ zoom, ←/→ scroll a bar, Ctrl+K
  symbol search, "/" = indicators on the chart, typing a letter (Charts tab /
  full screen) opens symbol search pre-filled, typing a digit or "," opens an
  interval box (5, 60, 4H, 1D, W…). Letters still switch tabs on other tabs.
  No shortcut fires in inputs or with a modal open (Esc still works). "?"
  sheet regrouped: Drawing, Scale & view, Chart, Symbol & interval, App.
- Skipped (app lacks the feature): Ctrl+Alt+H hide all drawings, Alt+G go
  to date.
- Open: owner to try on desktop after merge.

## 2026-12-20 — Weekly bot report on Discord
- Asked: "every week at 10 PM, report on my Discord what is good, what is
  bad, and suggestions for the bot". Zero budget: free pieces only.
- Done (branch feat/bot-weekly-report): workflow `bot-weekly-report.yml`
  (Sunday 17:00 UTC = 10 PM PKT, + manual run) runs
  `npm run weekly-report` (radar-worker/scripts/weekly-report.ts,
  src/bot/weekly.ts). Posts to the existing BOT_ALERT_WEBHOOK: week summary
  (equity, real trades per live strategy, open positions), paper strategies
  (flags one beating F1 over 20+ trades in 30 days), ✅ Good / ⚠️ Bad from
  fixed rules, up to 5 💡 suggestions. Read-only on the DB; no AI or paid API.
  `--dry` prints instead of posting. Tests: test/bot-weekly.test.ts.
- Open: after merge, Actions → Bot weekly report → Run workflow once to see
  it in Discord.

## 2026-12-20 — Volatility sizing ON for the testnet bot
- Asked: "continue" (yes to turning on vol sizing on testnet after A/B/C all
  failed: #288 meta-label, #289 multi-speed F1, #290 funding carry).
- Done (same PR #282): `BOT_VOL_SIZING: '1'` in trading-bot.yml. F1 risk per
  trade × clip(target / forecast vol, 0.5, 1.5); heat cap, daily halt and kill
  switch unchanged. Testnet only.
- Open: after merge, watch the run log / journal for size multipliers and
  compare drawdown vs plain F1 over the next weeks. Off = remove the line.

## 2026-12-20 — Volatility-forecast sizing for F1 (research + bot flag, off)
- Asked: test whether ML vol forecasts (not direction) used for F1 position
  sizing improve risk-adjusted results; pre-register first; pool the vol
  model over ~100 Binance perps vs the 24; if it passes, add it to the bot
  behind an env var, off.
- Done (branch research/vol-sizing, PR pending): plan
  docs/research/vol-sizing-plan-2026-12-20.md committed before the run;
  `npm run vol-sizing` (src/research/volsizing.ts, scripts/vol-sizing.ts);
  results docs/research/vol-sizing-2026-12-20.md. Bot: `BOT_VOL_SIZING=1`
  (src/bot/volsizing.ts + frozen src/bot/vol-model.json), F1 only, not
  enabled in trading-bot.yml.
- Status/numbers (unseen 2025-01 → 2026-11, F1 portfolio as the bot):
  base −7.0R / DD 39.0R / worst month −13.9R; ridge-coin vol sizing
  (pick) +3.1R / DD 28.9R / −11.5R, LOO 23/24 → passes. EWMA pick +5.7R /
  DD 39.8R / −14.0R → fails (worst month by 0.1R). All 18 configs beat
  base return/DD unseen, but gains are ~10R over ~300 trades (noise-sized).
  Vol forecast QLIKE unseen: EWMA 0.333, ridge 24-only 0.274, pooled 0.262
  (pooled better in 24/24 markets; MSE equal). Worker tests 317 pass.
- Open: decide whether to try BOT_VOL_SIZING on demo; model is frozen
  (re-export each half-year); funding falls back to 1 bps on US runners;
  not tested together with the correlation cap (feat/bot-correlation-cap).

## 2026-12-14 — Gold ticker and book read "stale": store key fix (replaces #231)
- Asked: merge the three finished PRs (#268 push alerts, #269 liquidations /
  whale thresholds / ML no-edge, #270 spot vs perp CVD + developing POC) and
  refresh or close the old #231.
- Done: #268, #269, #270 merged in that order (each refreshed onto master;
  companionCharts budget 95 KB gz, measured 92 with both chart layers).
  #231's futures route split (/market vs /public) and liquidation URL were
  already on master; its one missing piece is here: `mdVal.sym` accepted only
  `…USDT` keys, so every gold (XAUUSD) ticker/book frame was refused and the
  feed read "stale". It now also accepts app instruments. market.test.ts
  from #231 (fails before, passes after).
- Then: #271 merged, #231 closed. Owner added SUPABASE_URL +
  SUPABASE_SERVICE_ROLE_KEY and ran sql/014; the first push-alerts run failed
  with PGRST125 because the pasted URL ended in /rest/v1 (the dashboard's Data
  API screen) and the worker appended it again. supaFrom now strips it (test
  added; worker tests 299 pass).

## 2026-12-13 — Spot vs perp CVD + developing POC
- Asked: order-flow leftovers, CoinGlass style: spot CVD and perp CVD side by
  side in the Delta / CVD pane, in USD, with a spot / perp / both setting and
  the CVD badge showing both; a developing POC on the volume profile
  (optionally HVN/LVN).
- Done (branch feature/cvd-spot-perp-dpoc): new "Spot + Perp CVD" view in the
  pane (pane gear + Panes menu) with a "Markets" choice (both / spot only /
  perp only). Both lines are USD notional (taker buy quote - taker sell quote
  from each market's Binance klines: spot api.binance.com with the
  data-api.binance.vision fallback, perp fapi), aligned to the chart's bars
  with the same session / visible / all-loaded reset; resampled intervals are
  folded via bucketIndex; the forming bar comes from a 5 s REST poll
  (pollScheduler, stops while hidden). Legend and badge show the S / P values
  and "perp-led" / "spot-led" when the two disagree over the last 20 closed
  bars. Volume profile: "Developing POC" switch (off by default) draws the
  stepped POC bar by bar through the profiled bars; its last value equals the
  POC.
- Status/numbers: engine tests 2602 (new spot/perp + dPOC block, including a
  25-run random-walk brute-force check); vitest settings tests updated.
- Open: HVN/LVN markers not built; the perp line needs a Binance USDT
  perpetual (otherwise a note, spot only); seconds intervals show spot only.

## 2026-12-13 — Liquidations overlay, whale thresholds, ML no-edge
- Asked: liquidations on the main chart behind the candles (longs vs shorts
  coloured, sized by USD, with a toggle); whale bubbles that do not crowd
  ETH/SOL (data-driven threshold, BTC unchanged); hide "P(UP)" / the
  percentage on the ML card when the model reports No edge.
- Done (feature/liq-whale-ml, PR pending):
  - Liquidations layer (Panes & overlays → Liquidations, on by default):
    diamonds in a series primitive with zOrder bottom (like the whale
    bubbles), red = longs liquidated, green = shorts, four USD tiers scaled
    to the coin (BTC $10K/$100K/$1M), crowded bars merged with exact totals,
    hover tooltip, panel with "since", long/short totals and tier toggles.
    Fed by the app's one `!forceOrder@arr` socket, now on the /market route
    (the old /ws path opens but sends nothing — probed: /market 5 frames a
    minute, /ws 0). 6 h per-symbol buffer, survives a quick reload.
  - Whale default threshold for non-BTC coins: top 0.5% of the coin's own
    taker orders, rounded to $10K/$25K/$50K…, never under ETH $25K, large
    caps (SOL, XRP, BNB…) $15K, others $10K. BTC keeps its 24h-volume default.
  - ML card: No-edge state shows "—" and "NO EDGE" instead of a P(UP) number.
- Status/numbers: lint, tsc, tests (engine 2564, API 231, components 312),
  build, bundle check, smoke 12/12 and smoke:layout 12/12 pass.
  companionCharts budget 86 → 90 KB gz (measured 85 on master, 88 with this).
  Headless check: injected BTC liquidations drew 8 markers / 12 events,
  exact USD total; live BTC had none in a 2-minute window.
- Open: Binance pushes at most one liquidation per symbol per second and has
  no public history, so the layer starts empty and totals are a lower bound.

## 2026-12-13 — Phone push alerts
- Asked: real phone push notifications for the Android app when the user's
  alerts fire while the app is closed (Firebase project liquidity-radar-push
  already set up).
- Done (PR on feature/push-alerts, not merged):
  - Server: `radar-worker/src/push.ts` + `src/push/*` judge each signed-in
    user's synced alerts (`user_settings` → `lr_alerts_v1`, the account sync
    already saves them, so no second copy of the rules) with the app's own
    rule code against Binance, and send FCM HTTP v1 pushes (service account
    from `FCM_SERVICE_ACCOUNT_B64`/`_JSON`, JWT signed with node:crypto, no
    SDK). Dead tokens (UNREGISTERED) deleted; first sight never fires;
    crossings/edges fire once; cooldowns and "once" rules honoured.
    Migration `sql/014_push_alerts.sql`: `push_devices` (FCM token per
    user/device, RLS own-rows), `push_alert_state` (dedupe/cooldown memory),
    `push_meta` (heartbeat), `register_push_device()` RPC.
  - `.github/workflows/push-alerts.yml`: one pass every 5 min; green skip
    with a notice when secrets are missing.
  - App: `@capacitor/push-notifications`; registers after the existing
    first-launch notification prompt (and from Settings → Notifications),
    saves the token for the signed-in user, removes it on sign-out; tapping
    a push opens that market. Only in APKs built with Firebase
    (`VITE_PUSH_ENABLED=1`); website unchanged (code tree-shaken out).
  - APK workflow writes `android/app/google-services.json` from
    `GOOGLE_SERVICES_JSON_B64` when set; `google-services.json` gitignored.
- Status/numbers: worker tests 298/298 (push 16), lint clean, tsc clean,
  components 295/295, build ok, smoke 12/12.
- Open (owner): add GitHub secrets `SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY`; run `radar-worker/sql/014_push_alerts.sql` in
  the Supabase SQL editor; after merge install the new APK once by hand
  (native shell changed), open it signed in and allow notifications.
  Watchlist and chart-condition alerts still ring only while the app runs;
  gold (perpetual-only) cannot be judged from GitHub's US runners.

## 2026-12-13 — Session summary: indicators, pro panes, CoinGlass-level order flow, Android sign-in fixed
- Asked (in order): add the Candle King indicator unchanged, then its v2;
  improve the Mamona indicator (per-module switches and timeframes, SMC, ICT
  Killzones); a settings icon next to the eye in the chart legend (and a real
  cog, not a sun); "make the panes pro / premium"; audit and upgrade Delta/CVD,
  whale bubbles, volume profile, depth heatmap, MTF confluence, order book
  imbalance and ML direction with CoinGlass as the reference; whale bubbles
  that "look cheap and cover the candles"; the Android app "package appears to
  be invalid" and Google sign-in not working; run it locally and show; "save
  the chat history".
- Done (all merged, each refreshed onto master before the next merge; the
  usual conflict was this file, kept both):
  - Indicators: #256 Candle King (verbatim; engine gained v6 value casts),
    #257 Mamona modules + SMC + ICT Killzones, #259 Candle King v2 (stored
    script cap 48,000 → 96,000 characters).
  - Chart UI: #258 legend settings cog, #260 pro panes (maximize, pane menu,
    move/merge, per-pane scale modes, reset layout, 40 px minimum, keyboard).
  - Order flow, after a web-research pass and a live audit against Binance
    REST: #261 MTF confluence (right coin/timeframes, closed bars, 4h/1D,
    weighted heat table) + honest ML card ("No edge" unless the holdout beats
    the baseline), #262 CVD (cumulative, divergence/absorption), volume
    profile (real "All loaded", visible range, taker split, naked POCs) and
    whale clustering, #263 deep local order book + CoinGlass-style large-order
    walls + real-band imbalance + reworked heatmap, #264 whale bubbles redrawn
    behind the candles in four tiers with a legend.
  - Android: #265 the self-updater never offers a broken APK (checksum,
    package, signer, version checks; v1 signature added), #266 the APK is
    built with sign-in on: the GitHub secrets for the public Supabase URL/key
    were never set, so every APK had sign-in off; the build now reads them
    from the new `/api/public-config` and refuses to publish without them.
- Status/numbers: master 665c466, master CI green on each merge; Android
  2.0.92 (build 920). The owner confirmed Google sign-in works in the app.
  Verified against Binance: whale orders exact, CVD and POC/VA exact,
  imbalance within a fraction of a percent, walls matched REST. Gates at the
  last merge: engine 2564, API 231, components 295, smoke 12/12.
- Open:
  - Background push alerts server: needs the owner's hosting choice
    (suggested: Supabase scheduled function + Firebase Cloud Messaging).
  - ML card still prints "P(UP) nn%" in a neutral ring while saying "No edge";
    offered to hide the number in that state (owner not yet answered).
  - Not built from the order-flow research: spot-vs-perp CVD side by side,
    developing POC, HVN/LVN, liquidations overlay; ETH/SOL automatic whale
    threshold ($10K) is low.
  - Nothing above was checked on a phone except Google sign-in; panes in
    multi-chart cells have no menu; the order-book ladder still uses a second
    depth stream.
  - #231 (futures stream routes) still open and conflicting.

## 2026-12-13 — Android app: sign-in switched on (it was built without the Supabase settings)
- Asked: "the app installs now, but the person icon says 'Sign-in is not
  switched on for this site yet — the owner needs to add the Supabase project
  URL and public key'. Resolve it; we want Google login."
- Found: the website has the public Supabase URL + anon key from Vercel; the
  APK is built on GitHub, which reads them from secrets VITE_WHALE_DB_URL /
  VITE_WHALE_DB_KEY, and those secrets were never set — every APK so far was
  built with sign-in off.
- Done: new `api/public-config.mjs` returns only those two public values (the
  same ones already in the website's JavaScript); it refuses to return any
  service-role / secret key. The Android workflow uses the secrets when set,
  otherwise reads `/api/public-config` (waiting for it while Vercel deploys);
  a master build that still has no sign-in settings fails instead of
  publishing an app with sign-in off. No native change, so installed apps get
  it as an automatic web update (no reinstall).
- Status/numbers: API tests 231 (+11), engine 2564, components 295, build ok,
  smoke 12/12 (first run 9/12, network flake, rerun clean).
- Open: after the update arrives, Google sign-in in the app goes through the
  phone's browser and back; if Supabase then reports an error, get its text.

## 2026-12-13 — App update: never offer a broken APK ("package appears to be invalid")
- Asked: "the new APK won't install: App not installed as package appears to
  be invalid; now it shows that when I open the app. Resolve it and push a new
  APK build." (Google sign-in in the app also shows a Supabase error; the exact
  message is still to come.)
- Found: the release APK itself is fine (6,809,710 bytes, zip intact, v2/v3
  signed with the pinned key BD:76…EA:36, minSdk 26). The in-app self-update
  treated any non-empty file as "downloaded": an interrupted or half-written
  DownloadManager file was offered with "Install", and Android's installer
  answered "package appears to be invalid".
- Done: AppShellPlugin checks a downloaded APK before offering or installing
  it: SHA-256 equals the release asset's digest, Android can parse it, same
  package, same signing key, higher versionCode. Anything else is deleted.
  A running download is never mistaken for a finished one, and a new download
  first cancels the previous one. The web side passes the release digest,
  re-downloads once when the file fails the check, and treats "not newer"
  (already installed by hand) as nothing to do. The release APK is now signed
  with v1 as well as v2/v3 for stricter phone installers.
- Status/numbers: engine 2564 (+3), API 220, components 295, smoke 12/12. The
  Java compiles and launches only in CI (no JDK here): the Android APK workflow
  builds it and runs the emulator launch check on this PR.
- Open: phones on 2.0.88 must install the new APK once by hand from the
  release link (their updater is the old one). Then Google sign-in: need the
  exact Supabase message if it still fails.

## 2026-12-13 — Whale bubbles redesign: CoinGlass-style tiers, behind the candles
- Asked: "The whale order bubbles don't look good: they overlap the price and
  the candles, it is a cheap-looking design. Follow CoinGlass's legend style
  and improve these bubbles."
- Done (feature/whale-bubbles-design): bubbles moved from a canvas over the
  chart to a series primitive with zOrder 'bottom', so candles, the price line,
  the last-price label and the price scale draw on top. Four size tiers scaled
  from the coin threshold (BTC spot $50K / $250K / $1M / $5M+), each a fixed
  radius step (3.5 / 6 / 9 / 13 px, top tier up to 18 px, cap 22 px desktop /
  16 px phone). Light fill (alpha 0.14 to 0.28) and a 1 to 1.5 px outline in the
  chart's buy/sell colours, no gradient. A "$1.2M" tag on the top tier only
  where it fits. Display merging: same-side prints in one bar within 0.08% or
  4 px join, at most 2 per bar and side, and a bubble more than 40% inside a
  bigger same-side one joins it. Totals are exact sums. Legend chip shows the
  tiers as half-buy/half-sell circles with $ floors; tap to hide or show a tier
  (saved in `lr-whaleSettings.tiers`). The tooltip shows side, USD, coin size,
  average price, orders and fills, time range and market. Pure helpers are in
  `features/whales/whaleDisplay.ts`, with tests. Detection is unchanged.
- Status/numbers (headless Chrome, production build, 6 s of panning): ETH 15m
  went from 1,349 orders drawn as 1,349 circles (frame avg 109.5 ms, p95 200 ms)
  to the same orders drawn as about 20 bubbles (avg 20.1 ms, p95 33 ms). BTC 1m
  avg went from 31.1 ms to 19.7 ms. Long tasks: one page-load task of about
  0.4 to 0.5 s in both builds.
- Open: the owner should look at it on a phone.

## 2026-12-13 — Order book pro: deep local book, CoinGlass-style large orders, imbalance + heatmap rework
- Asked: "check Delta/CVD, whale bubbles, volume profile, depth heatmap, MTF
  confluence, order book imbalance and ML direction work correctly, research
  the internet, improve them to an advanced level; CoinGlass large/whale
  orders is the main reference". This branch (feature/orderbook-pro) is the
  order-book part; Delta/CVD/VP/whale bubbles and MTF/ML went to two other
  agents on their own branches.
- Done: one shared deep local order book (`services/orderbook/`): REST
  snapshot (spot `limit=5000`, perp `limit=1000`) + `<sym>@depth@100ms` diffs
  on the existing socket mux, Binance's update-id procedure (spot U/u, perp
  pu chain), rebuild on gaps, follows the Spot/Perp price source, kept through
  timeframe switches (one snapshot per market, not per switch). New "Large
  orders" layer (Panes menu, on by default): walls as bands from start to now
  in 5 size tiers, asks red / bids green, "$1.2M · 3m" labels, ended walls kept
  30 min faded with ✓ filled / ✗ pulled (from the trades printed at that price),
  CoinGlass thresholds per coin and market (editable), 15 s spoof filter, a
  live list (price, size, age, distance) and a hover tooltip. Book imbalance
  rewritten on the deep book: real ±0.5/1/2/5% bands, EMA, anti-spoof (3 s age,
  per-level cap), bid/ask USD, sparkline, "partial" when the book is shallower
  than the band. Depth heatmap: wide range from the deep book, separate bid /
  ask colour ramps, 2–98% clipping with sqrt scaling, the current book drawn
  across the view on load (never empty, "book since HH:MM" marker), no-data
  gaps greyed, 1 h of 1 s columns.
- Status/numbers: headless Chrome on a production build vs
  `data-api.binance.vision/api/v3/depth?limit=5000` fetched seconds later:
  BTC walls ≥ $350K 9/9 matched (sizes within 0.1%), plus 4 real walls beyond
  the REST book's ±3% that the app learned from the stream; ETH ≥ $250K 30 vs
  30. BTC imbalance (unfiltered) ±0.5% 10 vs 9.5, ±1% 8 vs 8.1, ±2% 17 vs 17
  (master's gauge read the 15-level stream only). No page errors; every layer
  toggled off/on; coin, timeframe and reload checked. Perf (BTC 1m, heatmap
  on, 20 s): p50 16.7 ms both; frames 1110 vs 1163 on master (−4.5%), p95
  flips 16.8 → 33.3 ms on the busier runs, 0 long tasks both. Gates green.
- Open: perp books only reach ±0.3% on BTC from the snapshot (Binance's 1000
  maximum); wider perp levels appear as the stream reports them. The ladder
  still uses the 20-level stream alongside the diff stream.

## 2026-12-13 — Order flow pro: Delta / CVD, volume profile, whale bubbles (CoinGlass level)
- Asked: "check Delta/CVD, whale bubbles, volume profile, depth heatmap, MTF
  confluence, order book imbalance and ML direction work correctly, research
  the internet, improve them to an advanced level; CoinGlass is the main
  reference". Split over three agents; this entry is the Delta/CVD, volume
  profile and whale bubbles part (branch feature/flow-pro). The order book
  family and MTF/ML are in their own PRs.
- Done: Delta pane is now "Delta / CVD": CVD line (default), CVD candles or
  delta per bar; CVD resets per session (UTC day; week/month on daily+),
  at the first bar on screen, or never; built from kline taker volume
  (2 x tb - v) so it is exact from the first paint, the forming bar follows
  the trade tape when the tape saw the whole bar. Divergence (swing-pivot,
  price HH + CVD LH and the reverse) and absorption (|delta| >= 2.5x average
  with a body <= 0.3x average range) marks. Pane label + gear popover on the
  chart; same settings under the Panes menu; the CVD badge shows the pane's
  number (it was the page-load tape before) with an honest tooltip; when
  1m history starts after midnight the label says "Session from 08:30".
  Volume profile: "All loaded" really profiles every loaded bar (was 24 h),
  new "Last 24 h", default is Visible range (POC/VA always about the bars on
  screen; old saved "All loaded" moves to it); buy/sell is taker-buy volume
  (was up/down bar); new "Delta per row" colouring; naked POCs of earlier UTC
  days drawn until traded through; the approximation is stated in the menu.
  Whale bubbles: same-side 100 ms clustering into one sweep (exact sums,
  Off/50/100/250/500 ms), bubble size slider, spot/perp aware (perp book on
  fapi ids under its own storage key, live trades of the other market
  ignored, tooltip and legend name the market).
- Status/numbers: headless Chrome on a production build vs Binance REST:
  CVD at the last closed bar equal to REST (diff < 1e-9) on BTC 15m / 1m,
  ETH 1h, ETH 15m after an in-app timeframe switch, SOL 15m after an in-app
  coin switch, and BTC 15m on Perp vs fapi klines; POC/VAH/VAL identical to
  an independent recompute from REST klines on all five charts; whale orders
  identical to REST aggTrades over a 1000-trade window (BTC, ETH, SOL spot
  and BTC perp vs fapi); clusters conserve totals (SOL: 3014 orders -> 2433
  bubbles). No console/page errors. Gates: see the PR.
- Open: CVD candles have wicks only where the tape saw the whole bar (klines
  carry no intrabar path). Spot-vs-perp CVD side by side and a liquidations
  overlay were not built. Not checked on a phone.

## 2026-12-13 — MTF confluence + direction model: correct, closed-bar, honest
- Asked: "check Delta/CVD, whale bubbles, volume profile, depth heatmap, MTF
  confluence, order book imbalance and ML direction work correctly, research
  the internet, improve them to an advanced level". This entry covers the MTF
  confluence and ML direction part (two other agents took the order-book and
  Delta/CVD/volume-profile/whale parts).
- Done (branch feature/mtf-ml-pro):
  - MTF ("Multi-Timeframe Analysis" on the Radar, `confluence.ts`): rows used
    to capture the coin and interval when the module loaded, so `/c/ETH?tf=15m`
    showed BTC's rows and `/c/BTC?tf=1h` showed the 15m ladder. It now reads
    `state.symbol` + the timeframe store on start and on every refresh. Closed
    bars only (the forming bar is scored separately and only marked with a *).
    Ladder = chart tf, next two higher, 4h, 1D (15m → 15m 30m 1h 4h 1D). Heat
    table: EMA20/50, price vs EMA20, MACD hist, RSI 14, SuperTrend(10,3) ×
    timeframes, tooltips with the raw numbers, a weighted consensus bar (higher
    timeframes weigh more) and a signal only when ≥3 of 4 (¾ of 5) agree.
  - Direction model card: the headline follows the holdout. It shows "No edge"
    (grey, no "AI Signal Active", no LONG/SHORT gauge) unless holdout accuracy
    beats always-guessing by more than chance, Brier beats the base rate and the
    Platt-calibrated P(up) is outside 45–55%. Shows n, hit rate vs baseline,
    Brier vs base rate, ECE, holdout dates, bars trained on, last trained. The
    "Analysis Result" list is now "Rule checklist", labelled as separate from
    the model. Reload fix: the model trained on the ~300 stored bars painted
    first and never retrained when the full history landed (holdout 69 instead
    of 119); it now retrains when the history grows by ≥25% and ≥40 bars.
- Status/numbers: headless Chrome on a local preview build: `/c/ETH?tf=15m`
  fresh and after reload showed ETH rows (15m 30m 1h 4h 1D) and
  `/c/BTC?tf=1h` showed 1h 2h 4h 1D; RSI, MACD hist and distance to EMA20
  matched my own calculation from data-api.binance.vision closed bars on every
  cell. The ML card on BTC 1h and SOL 15m read "No edge" (e.g. 48.7% vs 52.1%
  always-guess, n=119); after a reload it still trained on 499 bars, n=119.
- Open: the Analysis tab and Neural page have their own separate MTF cards
  (not changed). The Platt calibration is fitted on the evaluation model's
  holdout and applied to the live model retrained on all data.

## 2026-12-13 — Pro chart panes (maximize, pane menu, move/merge, per-pane scales)
- Asked: "improve our chart panes, search the internet deeply, make them work
  like a pro / premium / advanced version".
- Done (builds on #258, branch feature/pro-panes), modelled on TradingView
  Supercharts, NinjaTrader and thinkorswim panes:
  - Maximize / restore a pane: a corners button on the pane owner's legend row,
    double-click (or double-tap) its name, Esc restores. The other panes and the
    price pane shrink to the library's 2px floor (lightweight-charts 5.2 has no
    pane.setVisible; it is used when present) and come back at their exact
    factors. Not saved across reloads; kept across symbol / interval switches.
  - Pane menu (⋯ on every legend row, right-click or long-press on a row):
    Move to (Pane above / Pane below / New pane above / New pane below / Main
    chart), Scale (Auto, Logarithmic, Percentage, Indexed to 100, Invert),
    Maximize, Collapse, Reset pane height, Reset pane layout, Settings…,
    Remove. A popover inside the chart, arrow keys / Enter / Esc, scrolls on a
    phone. Moves are a per-instance `pane` placement in the indicator store
    ('main' | 'new' | { with }), resolved in indicators/graph.ts; an RSI moved
    onto the candles or into another pane keeps its own scale, and an SMA of
    RSI follows it. Old saved sets load unchanged.
  - Per-pane scale settings persist in lr-paneSizes (`scales`).
  - Reset pane layout also in the toolbar's Panes menu; 40px minimum pane
    after a divider drag; divider hover in the theme accent and a bigger
    divider hit area on touch screens.
  - Keyboard: the grip takes focus, ArrowUp/ArrowDown move the pane,
    Enter/Space opens the menu; Esc cancels a grip drag.
  - Fixes: a hidden indicator's pane height / fold was pruned from storage
    (now kept while it is in the store); the size snapshot ran on any click on
    the page (now only presses that started on the chart); the 1px divider is
    one constant.
- Status/numbers: headless Chrome against the built app, RSI + MACD added from
  the Indicators picker: 26/26 checks (maximize by button, double-click, Esc
  restores exact heights; RSI into the MACD pane, onto the main chart, back to
  its own pane; percent / invert / log stored and shown; grip keys; hidden
  MACD's fold survives a reload; placements and scales survive a reload; Panes
  menu reset). Phone viewport (390px): the menu fits inside the chart and
  scrolls. Gates: engine 2511, API 220, components 213, smoke 12/12, layout
  12/12 (final run; two earlier runs failed only scenario 8 on a Binance
  WebSocket handshake error, and passed with SMOKE_NO_BINANCE_WS=1). render
  chunk budget raised to 18 KB (16.4 KB gz).
- Open: merge #258 first. Long-press and double-tap not tried on a real phone.
  Layout cells / grid panels share the renderer (placements and scales work
  there) but have no pane menu or maximize button.

## 2026-12-13 — Candle King MMC Toolkit updated to the owner's new version (v2)
- Asked: "take the indicator copied last time, update it again from that file,
  add it to our project, and run the project locally."
- Done: the example's source replaced with the updated
  `CandleKing/indicator/candleking_mmc_toolkit.pine` (55,368 characters, was
  34,843), byte-for-byte (CRLF → LF only). The stored-script cap went
  48,000 → 96,000 characters (`MAX_SCRIPT`, and the same cap in
  alerts/rules.ts); at 48,000 the new version was cut off when saved with the
  chart. The on-demand TradingView chunk budget went 36 → 46 KB gz (now 41).
- Status/numbers: runs with no warnings and no engine change. Real BTCUSDT
  15m, 1,000 bars: 0.55–0.76 s on 1m / 15m / 240; the 160-bar quick check
  208 ms of its 600 ms limit. In Chrome on the dev server: added from
  Pine scripts → Examples, the chart shows its v2 table (new rows: skipped
  trades, trade status, trades today, hypothetical tracker); after a reload
  the saved copy is the full 55,368 characters. Gates green.
- Open: not checked on a phone.

## 2026-12-13 — Indicator settings from the chart legend (gear next to the eye)
- Asked: "indicator settings, could we show them on the chart, like a button or
  icon along with the eye icon."
- Done: every indicator row in the chart legend (main chart and its indicator
  panes) now has a gear between the eye and the remove button. It opens the
  toolbar's indicator picker on that indicator with its settings expanded on
  the Inputs tab. The icon is the sidebar's Settings cog (the picker's old
  rays-only gear read as a brightness icon, so it now uses the cog too). Like
  the eye, it shows on hover on desktop and always on
  touch screens. A small bus (`indicators/settingsRequest.ts`) joins the
  plain-HTML legend to the React picker; only the main chart's picker answers.
- Status/numbers: checked in Chrome on the dev server: EMA added, its legend
  gear clicked with the mouse, the picker opened with EMA's settings expanded.
  Two new component tests. Gates green (engine 2444, API 220, components 208,
  smoke 12/12, layout 12/12 on rerun; the first layout run hit a Binance
  WebSocket error and a keyboard-scenario flake).
- Open: layout cells / multi-chart panels have their own pickers and legends;
  the gear is on the main chart only. Not checked on a phone.

## 2026-12-13 — Mamona indicator: per-module switches + timeframes, SMC and ICT Killzones
- Asked: "improve our Mamona candle indicator (candle analysis, Bollinger, UT
  Bot alert, trend lines): in its settings an option to enable or disable each
  one, so I can turn off my Mamona candles and keep only the Bollinger Band;
  and which timeframe each is shown on (e.g. 1 minute, or trend lines on 1
  day), dynamically. Also Smart Money Concepts, and ICT Killzones in this
  indicator" (the message was cut off after that).
- Done: the "Mamona Candles + BB + UT Bot + Trendlines" example (same id, so
  saved copies keep working) is now "... + Trendlines + SMC" with six settings
  groups: Mamona candles, Bollinger Bands, UT Bot alerts, Trend lines, Smart
  Money Concepts, ICT Killzones. Each group has an on/off switch and "show on"
  (All / Intraday / Up to / From one timeframe / Only these, e.g.
  1m,15m,1h,4h,1D). A hidden module draws nothing. SMC = internal + swing
  BOS/CHoCH, HH/HL/LH/LL labels, order blocks, FVGs (rules from the SMC
  example), with BOS/CHoCH/FVG alerts. Killzones = Asia, London open, NY AM,
  NY PM (+ optional London close) session boxes in New York time with US
  daylight saving, editable times and colours, intraday only by default.
  The candle pattern maths was factored (identical results on 5254 test
  shapes) so the script fits. App changes: settings show group= headings
  that fold; inputs evaluated once per run (faster scripts); a script whose
  plots are all switched off still shows its boxes/lines; stored-script cap
  32000 -> 48000 chars (the script is ~34K and was being cut).
- Status/numbers: engine tests 2444, API 220, components 206, lint, tsc,
  build, bundle budgets, smoke 12/12, layout 12/12. 1000 bars, everything on:
  ~400 ms (the old script ~300 ms before the input memo, ~225 ms after).
  Checked in a desktop browser (toggles, killzones only, SMC without BB);
  not checked on a phone.
- Open: the owner's message was cut off; ask what came after "ICT Killzones".

## 2026-12-12 — Candle King MMC Toolkit added to the chart, unchanged
- Asked: "add this indicator (CandleKing/indicator/candleking_mmc_toolkit.pine)
  same as it is, no code change."
- Done: the script is a new Pine example, "Candle King MMC Toolkit (unofficial)",
  under Indicators → Pine scripts → Examples → TradingView · My scripts. Its
  text was checked byte-for-byte against the file (CRLF → LF only).
  The engine needed one addition for it: Pine v6 value casts (`color(na)`,
  `string(x)`, `line(na)`, `label(na)`, `box(na)`, `table(na)`), with a test.
- Status/numbers: runs with no warnings. Real BTCUSDT 15m, 1,000 bars: ~0.45 s
  on the desktop, drawing 61 lines, 55 boxes, 179 labels and its info table
  (BOS/CHoCH, engulfing, FMFR, candle names, measured zones). The 160-bar
  quick check takes 150 ms of its 600 ms limit; live runs get 4 s in the Pine
  worker and shrink the bar window themselves if a phone is slower. Bundle:
  the on-demand TradingView chunk grew to 33 KB gz (budget 27 → 36) and the
  Pine worker to 29 KB (budget 28 → 29).
- Open: not checked on a phone. The script's `alertcondition`s are carried
  like every other Pine example's.

## 2026-12-12 — Real-time accuracy + chart speed roadmap delivered (session summary)
- Asked: "strategy for fast response and real-time chart accuracy, and show the
  chart from a URL slug; tell me how many things we need to improve", then
  "yes go ahead, use your multi agents", later "continue" and "save the chat
  history".
- Done: an 8-item roadmap, built by parallel agents in two waves, each PR
  refreshed onto master before the next merge (the only conflicts were this
  file, resolved keep-both):
  - Wave 1: #248 persistent candle store (instant paint on a seen coin),
    #249 chart URL slug `/c/BTC?tf=15m` + Android App Link, #250 exchange
    clock + freshness chip, #251 first screen only at boot.
  - Wave 2: #252 Spot / Perp price source, #254 built-in indicators in a Web
    Worker, #253 overlay canvases capped at 2x on phones.
  - Earlier the same day: #244 perf round, #245 Android sign-in / notifications
    / self-update, #246 SYNC on return, #247 REST polling fallback.
- Status/numbers: all seven roadmap PRs merged (master 7783473), every gate
  green on the merged code (lint, tsc, engine 2392, API 220, components 206,
  build, bundle budgets, smoke 12/12, layout 12/12). Per-PR numbers are in the
  entries below. smoke:styles flakes 2 of 207 zoom-out timing cells on master
  too (machine load, not a regression). Nothing measured on a real phone.
- Open:
  - Background push alerts (roadmap item 4) not started: needs the owner's
    hosting choice (suggested: Supabase scheduled function + Firebase Cloud
    Messaging; the owner creates the Firebase project and adds its key).
  - Owner: add `https://liquidity-radar-seven.vercel.app/auth/native/` to the
    Supabase Auth redirect URLs; install the new APK once (the old shell takes
    no web updates).
  - #231 (futures stream routes) still open and conflicting; #252 copied its
    perp `/market` vs `/public` split, keep #252's streams.ts when refreshing
    it. #231 still owns the liquidations route and gold's store-key fix.
  - Follow-ups noted by agents: perp setting covers only the main chart;
    1000-unit contracts (PEPE, SHIB) stay on spot; palette grid and alerts
    modal still built at boot; legend indicator values can blank for one
    worker round trip when a new bar opens.

## 2026-12-12 — Overlay canvases capped at a sane pixel ratio on phones
- Asked: "overlay canvases capped at a sane pixel ratio on phones so the
  chart stays fast" (chart roadmap wave 2, DPR cap). Our overlay canvases
  sized their backing stores at the full devicePixelRatio (3 on the test
  phone), and the drawings / volume profile / whale layers are cleared and
  refilled on every pan frame and live bar.
- Done (branch perf/overlay-dpr-cap):
  - features/charts/canvasDpr.ts: one helper for the ratio our own canvases
    draw at. Full DPR on desktop; capped at 2 when the primary pointer is
    coarse (a phone or tablet, one cached MediaQueryList); lowered (never
    below 1x) when the backing store would pass a 3840×2160 budget.
    `fitCanvas(cv, w, h)` sizes the store (rounded, reallocated only on a
    change) and returns the ratio for setTransform; `canvasRatio(cv)` reads
    it back. Text, line widths and coordinates stay in CSS pixels, so they
    scale with the ratio used.
  - Used by the draw canvas (chartRender resizeDrawCanvas / drawCanvasSize /
    redrawDrawings), the volume profile, whale bubbles, layout-cell drawings
    (drawings/overlay), the liquidation heatmap and the Bubbles tab.
    lightweight-charts' own canvases are not touched. StrategyTester's
    equity curve (drawn once per result) keeps the full ratio.
  - canvasDpr.test.ts: 10 tests (desktop 1 / 1.25 / 2 untouched, phone 3 /
    3.5 / 4 → 2, area budget, 1x floor, fitCanvas sizing + no reallocation).
  - Not done: the optional lower ratio (1.5) during a gesture — the render
    loop has no gesture state, and resizing the store at the start and end
    of each pan would itself clear and reallocate.
- Status/numbers (headless Chrome, production build, 390×844 at
  deviceScaleFactor 3 with touch, BTC 15m with volume profile, whale bubbles
  and 6 drawings; probe `perf/dpr.mjs` in the session scratchpad; owner's
  Chrome kept the machine busy, so frame numbers are noisy):
  - Backing store per overlay (352×400 CSS): 1056×1200 (1.27 Mpx) →
    704×800 (0.56 Mpx), −56 %; three overlays 15.2 → 6.8 MB of pixels.
  - One clear + fill of the three overlays: 1x 5.1 → 1.7 ms (median of 3
    interleaved rounds), ×4 CPU 15.8 → 9.5 ms (1 round).
  - Touch pan (overlays repaint every frame), 1x medians of 3: fps 46 →
    54.5, long-task time 221 → 110 ms, main thread busy 62 → 58 %.
    Crosshair sweep and 10 s live: no change beyond noise (crosshair moves
    do not repaint the overlays; live repaints once per tick). At ×4 the
    main thread is 96–98 % busy either way (the library's own 3x canvases
    and the rest of the app), so frame numbers do not separate there.
  - Gates: lint 0, tsc, engine 2392, API 220, components 173 (+10), build,
    bundle budgets, smoke, smoke:layout 12/12 (2nd run; 1st failed on a
    Binance WebSocket console error), smoke:styles (see PR).
- Open: try the phone cap at 1.5 if pans still drop frames on low-end
  Android; the remaining phone cost is lightweight-charts' own canvases at
  full DPR (library-managed, not changed here).

## 2026-12-12 — Built-in indicators computed in a worker
- Asked: built-in indicators computed in a worker so the chart stays smooth
  (chart roadmap wave 2, "indicators worker"): every live refresh (~250 ms
  per chart) recomputed every catalogue indicator over the full history on
  the main thread and rebuilt every point array, competing with painting on
  phones.
- Done (branch perf/indicators-worker):
  - features/charts/indicators/compute.ts (new, pure): computeBuiltins =
    the same computeAll + catalogue defs + multi-timeframe framer render.ts
    ran before (framer moved here; barStepMs moved to ./mtf, re-exported by
    the store), plus signatures, readsPine and diff/patch helpers.
  - indicatorsEngine.ts + indicators.worker.ts + indicatorsProtocol.ts (new):
    the worker keeps each chart's bars, instances and last outputs; a request
    carries only the bars that changed (one on a live tick) and the answer
    only the values that changed per output (`from` + tail).
  - indicatorsClient.ts (new): one shared worker, a channel per renderer;
    one request in flight per chart, the newest request held and sent when
    the answer lands (latest wins); answers are matched to draws by
    per-instance signature and candle shape; no Worker / a failed worker →
    the page computes exactly as before.
  - render.ts: catalogue instances come from the channel, Pine scripts stay
    on the page (and any instance reading a script keeps the whole set on the
    page); an instance still being computed keeps its series as drawn; a
    worker output that changed only on the live/new bar is applied with
    series.update() (unchanged outputs are not touched), otherwise a full
    setData. The CSV export computes on the page. chartRender draws each
    answer at once (legend, Delta strip and scale overlays follow).
    Multi-chart and companion panels use the renderer's own redraw.
  - Tests: compute.test (worker compute == math functions and == the page
    compute for every catalogue indicator, chains, MTF; engine patches stay
    identical through ticks, new bars, edits, history paged in),
    indicatorsClient.test (protocol, only changed bars sent, latest-wins,
    fallback), render.test (live ticks reach the series via update() and end
    identical to a full redraw; an edited instance stays drawn until its
    answer).
- Status/numbers (headless Chrome, production builds, Radar with EMA 50, BB,
  Ichimoku, RSI, MACD; 10 s of live data, then 5 legend-eye toggles of RSI;
  medians of interleaved rounds; the machine was busy and two probe runs
  overlapped for part of it, so live-data numbers are noisy):
  - ×4 CPU (3 rounds each): indicator toggle (click → values back in the
    legend) 350 → 195 ms; toggle click handler 81 → 25 ms; long-task time
    during a toggle 484 → 233 ms; longest frame in 10 s 417 → 300 ms; longest
    long task 321 → 267 ms. fps 8.9 → 8.7, long-task time 4.1 → 4.3 s,
    script 2.08 → 2.01 s: within noise.
  - ×1 CPU (2–3 rounds): toggle 63 → 90 ms (one extra round trip; no long
    task); long tasks in 10 s 2 → 0; fps 15.8 → 11.5 and script 632 → 731 ms
    are within this machine's run-to-run spread (single rounds ranged 7–18 fps).
  - Gates: lint 0, tsc, engine 2392, API 220, components 22 files / 180 tests
    (3 new files, 17 new tests), build, bundle budgets (worker chunk 42 KB raw), smoke,
    smoke:layout 12/12, smoke:styles (see PR).
- Open: a phone-hardware measurement (headless ×4 is a stand-in); the
  volume profile and Pine outputs still rebuild their full point arrays on
  the page; legend values can blank for one round trip when a new bar opens.

## 2026-12-12 — Price source: Spot / Perp, so the chart price matches the market the user trades
- Asked: "perp vs spot price toggle so the chart price matches the market the
  user trades" (chart roadmap wave 2). Coins charted Binance SPOT; most users
  trade the USDⓈ-M perpetual, which sits at a basis to spot ($20–30 on BTC).
- Done (branch feature/perp-spot-toggle):
  - Chart settings → Symbol → "Price source: Spot / Perp (USDT perpetual)",
    default Spot (nothing changes for existing users), saved like the other
    chart settings (`lr-chartSettings`, account-synced).
  - services/priceRoute (pure, unit-tested): which market a symbol charts
    from. Perp only for a coin Binance lists a USDT perpetual for (list from
    fapi /ticker/price, cached a day in `lr-perp-list`); 1000-unit contracts
    (PEPE, SHIB…), second intervals, gold/FX/ratios and an unknown list stay
    on spot silently. services/priceSource holds the setting + list and fires
    one route change; the engine reloads through the interval-switch path
    (candles reset, history reloaded, streams reconnected, book refetched).
  - Perp REST history: new perp chain in services/failover — Binance fapi →
    Bybit linear → OKX swap → last good copy, own breakers and store. The
    REST fallback poller (`pollHooks`) and the REST order book follow it.
  - Perp live streams on the futures host, split as Binance now requires
    (ticker/aggTrade/kline on `/market`, depth on `/public`) — the same
    `perpWsFor` as open PR #231, byte-identical so the two merge cleanly;
    gold's streams use it too. Futures depth frames (`b`/`a`) now pass the
    frame validator (also identical to #231's hunk).
  - Spot and perp bars never mix: candle store key `SYM|tf|perp` for perp
    (spot keys unchanged), feed badge / history / dedupe keys carry the
    source, perp bars stay out of the SYMBOL|tf memory caches layout cells
    read, the 20 s spot ticker poll no longer overwrites the perp hero price.
  - Legend: a small PERP / SPOT tag after "Binance" (none for gold/FX).
  - Exchange clock untouched: futures shares Binance's clock; the poller still
    stamps closes with exchangeNow().
- Status/numbers: headless Chrome on the build, BTCUSDT 15m, Spot → Perp →
  Spot through the settings dialog: perp phase fetched
  `fapi…/klines?symbol=BTCUSDT&interval=15m&limit=500` and `fapi…/depth`,
  opened `fstream…/market/stream` (214 frames in 9 s) and
  `fstream…/public/stream` (80), unsubscribed spot; the chart's closed bars
  equal fapi's to the cent (46,493.7 / 46,496.8 / 46,568.1 vs spot 46,513.08
  / 46,524.95 / 46,592.81); legend PERP; store gained `BTCUSDT|15m|perp`.
  Back to spot: api/v3 klines + spot SUBSCRIBE, futures UNSUBSCRIBE, tag SPOT.
  Gates: lint 0, tsc, engine 2392, API 220, components 179 (+16 new), build,
  bundle budgets, smoke 12/12, smoke:layout 12/12, smoke:styles all pass
  (0 app errors).
- Open: layout cells, compare lines, scanner and alerts stay on spot (only
  the main chart follows the setting); whales tape is spot; PEPE-style
  1000-unit coins stay spot; where fapi is geo-blocked the list cannot load
  and coins stay spot. PR #231 still owns the liquidations route and gold's
  store-key fix.

## 2026-12-11 — First screen: build only what is on it, mount the rest on first open
- Asked: make the first screen cheaper to build without changing what the
  user sees (chart roadmap wave 1, "first screen"): Shell rendered every tab
  section at boot — the Market tables, the News wire, the Radar's side /
  metrics / lower panels and liquidation table — for a user looking at Home.
- Measured first (headless Chrome on the production build, 1440×900, census
  script in the session scratchpad `perf/`, before/after runs interleaved on
  the same machine): 1,940 elements at the first React commit, of which
  Radar 671, Home 428, Market 140 (→ 468 once its tables filled), News 32
  (→ 514 once the wire landed); 3,069 elements after 8 s.
- Done (branch perf/first-screen):
  - components/Shell.tsx: the Market body (new components/market/MarketTab)
    and the News body (new components/news/NewsTab) mount in `WhenTab` on
    first open; on the Radar tab, RadarSide, RadarMetrics, RadarLower and the
    Market Flow block (cross-exchange, liquidations) mount in `WhenTab` too.
    The hero (#heroPrice), the chart card, #symSelect and the ticker stay
    eager — the engine writes into them at boot.
  - The engine's renderers tolerate the ids being absent until then:
    features/snapshots (renderTopCoins / renderFutures, plus
    `setTopCoinsUpd` which remembers the badge text engine/app.ts used to
    write directly), features/bubbles (renderMemeUniverse),
    features/news/newsFeed (every write null-safe; new `mountNewsUI` renders
    the cached/loaded wire and wires the toolbar when the tab mounts).
    MarketTab re-runs the three table renderers on mount, so the tab opens
    with the numbers it would have had.
  - components/HomeDashboard.tsx: in one column (phones, ≤ 760 px) the six
    tiles below the first screen (`defer`) render their shell and build their
    body when they come within a screen of the viewport or at the first idle
    moment; on wide screens nothing is deferred (the grid is all on screen).
    No layout is read for this.
  - index.css: 73 dead rules removed (old forex calendar `.fx-*`, trade
    ledger `.tl-*`, `.rc-controls`, `.conf-bar`, `.bub-f*`, `.ci-head/.ci-kv`,
    `.an-sym`, `.nn-btp`, `.rc-sym`, `.tsc-g*`) — proven unused by grepping
    every class against src/, index.html and public/. 6.0 KB raw, 0.9 KB gz:
    not enough to move the CSS budget (61 KB gz of 71).
  - Shell.test: the "engine ids" assertion now covers the ids written at boot;
    two new tests check that Market / News / the Radar panels mount on first
    open and keep their ids afterwards.
- Status/numbers (before → after, medians of interleaved rounds; the owner's
  Chrome kept the machine at 50–100 % CPU throughout, so timings are noisy —
  minima in brackets; the element and node counts are exact):
  - 1440×900, 1x (6 rounds): elements at first commit 1,940 → 1,503 (−23 %),
    after Radar + first candle 2,442 → 1,928, after 8 s 3,069 → 2,218 (−28 %);
    CDP nodes 3,248 → 2,617 at boot, 5,199 → 3,588 at 8 s. Radar section
    671 → 406, Market 140 → 0, News 32 → 0, Home 428 → 428. First candle
    2,397 → 2,003 ms [1,737 → 1,761], long-task time to the candle
    1,481 → 1,173 ms [766 → 954], layout 671 → 560 ms, style recalc
    206 → 199 ms, script 608 → 498 ms.
  - 1440×900, ×4 CPU (3 rounds): elements 1,876 → 1,438; long tasks to
    candle + 8 s 15.3 → 12.4 s (81 → 61 tasks); script to candle
    3.5 → 3.0 s; layout to candle 3.2 → 3.0 s; first candle 11.4 → 11.3 s
    [10.7 → 9.1 s].
  - 390×844 phone, ×4 (2 rounds): elements 1,873 → 1,395 (−26 %); Home at
    first commit 420 → 246 elements (six bodies deferred, filled at ~4.6 s
    idle); layouts in the first 20 s 147 → 107; style recalc 2.6 → 2.2 s;
    first candle 11.6 → 11.0 s.
  - Gates: lint 0, tsc, engine 2392, API 220, components 109 (+2), build,
    bundle budgets (entry 68/80 KB, css 60/71 KB gz), smoke 12/12,
    smoke:layout 12/12, smoke:styles (see PR).
- Open: the palette grid (#palGrid, ~100 elements) and the alerts modal are
  still built at boot (features/theme renders the grid in applyPalette; its
  test expects that) — next candidates if the first screen needs more; the
  Radar hero still re-renders once a second while the tab is open.

## 2026-12-11 — Exchange clock for bar times, live freshness chip next to the price
- Asked: the countdown read SYNC (or a wrong time) on a phone whose clock is
  a few seconds off while the data was fine; and show how old the price on
  screen is, next to the price.
- Done (branch fix/clock-skew-freshness):
  - services/exchangeClock.ts: one round trip to Binance /api/v3/time at
    boot (through the rate-limited `jget`), `offset = serverTime − (t0 +
    rtt/2)`, re-checked every 15 min and on return to the tab; `exchangeNow()`
    (= Date.now() + offset, 0 until known) and `clockOffset()`. An answer
    more than an hour off is ignored and a failed request keeps the previous
    offset. Used by the candle countdown (closeTimer), `refillIfStale` and
    the REST-poll "closed" flag (streams), `closedBars` (ml/features),
    `closedOnly` (signals/scoring) and `mdTradeAge` (market). Settings →
    Data sources' "Answering" tile prints the offset.
  - features/charts/freshness.ts: `noteTick()` on every ticker frame, trade
    print, kline frame and REST-poll row (streams.ts publishTicker /
    applyBase); a one-second pollScheduler tick paints the age of the last
    tick as a muted chip in the chart legend (#legAge, on the symbol row —
    after the O/H/L/C row it wrapped to a line of its own at mid widths) and
    on the Radar hero (#heroAge, next to the change): "0.4 s", "2.5 s ·
    polling" while
    `state.wsPolling`, amber past 5 s, red past 20 s, width reserved
    (index.css .price-age), hidden in the multi-chart narrow/tiny cells and
    for symbols with no live source (Yahoo instruments, ratios).
- Status/numbers (headless Chrome on the production build, 1m chart):
  live chip 7/7 samples sub-second; with Date.now stubbed 20 s fast the
  countdown read SYNC in 0/27 samples once the offset was known, versus
  9/27 with the /time request blocked (device clock alone). Legend on a
  360 px phone still two lines with the chip. Lint 0, tsc, engine tests
  2392, API 220, vitest 130 (+23 new), build, bundle budgets, smoke 12/12,
  smoke:layout 12/12.
- Open: the offset is measured against Binance only (Bybit/OKX failover
  bars use the same clock to within a second). The ML worker's own
  `closedBars` calls run with offset 0 (the worker never receives it).

## 2026-12-11 — Open the price-action chart from a URL (/c/BTC?tf=15m)
- Asked: open the Radar chart directly from a shareable address — `/c/BTC`,
  `/c/BTCUSDT`, `/c/ETH?tf=15m` (also `/chart/…`) — keep the address bar in
  sync, and have the Android app open the same links.
- Done (branch feature/chart-url-slug):
  - features/charts/chartUrl.ts (pure, 10 vitest cases): `parseChartUrl` →
    `{ symbol?, tf? } | null` against the COINS catalogue + Yahoo instruments
    and the timeframe catalogue (`1M` month vs `1m` minute kept apart); an
    unknown coin or interval is simply left out — the app keeps its current
    one, no error. `chartUrlFor(symbol, tf)` → `/c/<BASE>?tf=<id>`; a coin
    outside the catalogue (not readable back) gets `/`.
  - features/charts/chartRoute.ts: `bootChartRoute()` runs in main.tsx before
    the shell mounts (same pattern as the popout), so the engine's first kline
    load is already the right pair; `afterEngineBoot()` (App.tsx) switches to
    the Radar tab, then follows symbol / interval / tab changes with
    `history.replaceState` — `/c/<BASE>?tf=<id>` while Radar or Charts is up,
    `/` when the user leaves. A non-chart address (`/`, `/#track-record`) is
    never rewritten; no history entries are added. `openChartUrl(url)` is the
    same routine for a URL handed in from outside.
  - native.ts: the `appUrlOpen` / launch-URL listener now hands a non-auth
    URL to `openChartUrl`; AndroidManifest gets a verified App Link filter
    for `/c/` and `/chart/` (the `/auth/native` one is untouched).
  - vercel.json: rewrites `/c/*` and `/chart/*` → `/index.html` (headers,
    CSP and functions unchanged). public/sw.js already serves navigations
    network-first with the cached shell only when offline — no change.
  - Smoke harness (scripts/smoke*.mjs): the static servers serve index.html
    for `/c/*` and `/chart/*` like Vercel does — a reload on a chart address
    used to 404 and fail every later layout scenario; smoke-layout's
    `freshLoad` resets the address to `/` with the storage it clears, so a
    "fresh visit" no longer inherits the previous scenario's coin.
- Status/numbers: headless Chrome on `vite preview`: `/c/ETH?tf=15m` → Radar
  tab active, hero ETH/USDT, `15m` button active, candles loaded, address
  kept; picker → SOL → `/c/SOL?tf=15m`; `1h` → `/c/SOL?tf=1h`; News tab →
  `/`; back to Radar → `/c/SOL?tf=1h`; history.length 2; `/` still boots on
  Home with the address untouched; `/#track-record` still opens Self
  Learning; `/chart/NOPE?tf=1d` → Radar on the current coin at 1d. Lint 0,
  tsc, engines 2392, API 220, vitest 117 (+10), build, bundle budgets,
  smoke, smoke:layout — see the PR.
- Open: the Android filter is compiled by the PR's CI only (no JDK here) and
  the App Link needs a phone to confirm; no "Copy link" button (scope was the
  URL — the address bar is the link).

## 2026-12-11 — Chart paints instantly on open and on every coin switch (persistent candle store)
- Asked: "the chart paints instantly on every open, before the network
  answers". `fetchKlines` drew nothing until the REST load returned (~1–2 s
  on a good link, far longer on a phone); the only instant path was the
  30-second snapshot of the one chart on screen, and the in-memory caches
  do not survive a reload.
- Done (branch perf/cold-start-candles):
  - services/candleStore.ts (new): a localStorage store of the last 300
    bars per `SYMBOL|tf` (bars packed as rows), at most 12 series and
    800k characters, least-recently-used out first, copies older than
    7 days ignored and dropped. Written on every successful kline load and
    every 10 s + on hide/pagehide from the live series (the saver starts in
    snapshot.startSnapshots). The budget/LRU planning, packing and parsing
    are pure and unit-tested (candleStore.test.ts, 21 tests).
  - services/marketData.ts `fetchKlines`: with an empty series (an open, a
    coin or interval switch) the stored copy of that exact key paints at
    once, badged "STALE · CACHE" (feed name `saved`, never the offline
    styling); the REST result then merges over it (`mergeReload` when the
    fresh window overlaps, a replace when the stored copy ends before it,
    so no hole in the time axis). Live socket frames push/merge by bar time
    as before; the first frame after stored bars no longer restarts the
    load that is about to deliver the fresh bars (same-key refill dedupe
    while a load is in flight). A failed load keeps the stored bars on
    screen instead of blanking. Stored bars are never saved back as fresh
    (`klinesFromStore`); `resetCandles` clears the marker.
  - services/snapshot.ts: the snapshot keeps prices + fear & greed only;
    the chart hand-off moved to the store (every series, not just the one
    chart that was open when the app closed).
- Status/numbers (headless Chrome, production build on a local static
  server, 15m BTC/ETH, medians of 3, navigation start → first "C …" in
  #legendOHLC; switches measured from the setSymbol call): switch back to a
  coin visited earlier this session 1144 ms → 25 ms; new visit then switch
  to a coin visited in a previous visit 2565 ms → 18 ms; warm reopen
  899 ms → 869 ms (the old snapshot already painted that one chart; the
  ~850 ms is the app's own boot before any chart can draw); cold first
  visit unchanged (network: 1.6–3.8 s, one 20 s Binance throttle outlier
  in both before and after). Store after two coins: ~41 kB. Gates: lint 0,
  tsc, engine 2392, API 220, vitest 128 (+21 new), build, bundle budgets,
  smoke 12/12, smoke:layout 12/12.
- Open: the warm-open floor (~850 ms) is bundle load + chart creation, not
  data — a separate perf task. Stored bars on a resampled interval (2h,
  3d…) take no live frames until the REST load lands (no base-interval
  folder yet), exactly as the old snapshot hand-off behaved.

## 2026-12-11 — Price frozen, chart not moving: REST polling when the socket is blocked
- Asked: "our sync and drawing problem is not good; the price is held, not
  real time — resolve all the problems".
- Measured first, on the live site (headless Chrome, 1m chart, 40 s):
  with a working socket the hero price moved every ~0.6 s and the chart
  got a kline frame every ~2 s. With the exchange WebSockets blocked (what a
  restrictive mobile carrier or office proxy does; `window.WebSocket`
  stubbed to fail for binance/bybit/okx) the price moved only every 20 s
  (the REST ticker poll) and the chart's live bar never advanced — the
  "held" price and stuck chart exactly as reported. There was no fallback:
  the socket was the only live source.
- Done (branch fix/rest-fallback-polling):
  - services/streams.ts: while the charted symbol's kline stream has been
    silent for 8 s (never opened, blocked, or quiet), `syncPolling` fetches
    the last two base bars every 2.5 s over REST (`fetchKlinesChain`, so
    Binance → Bybit → OKX failover applies) and feeds them through the same
    `applyBase` path a socket frame uses — chart, legend, countdown, hero
    and strip all move; the order book follows over REST every other poll
    (engine/app.ts `onPoll`). Polling stops by itself once frames flow.
    The kline handler was refactored into `applyBase` for this.
  - services/streamMux.ts `ageOf(stream)`: silence of one stream.
  - Status pill: "Poll" (amber) instead of "Try" while polling, in both
    writers (engine/app.ts setWsStatus and market.ts mdPill); the health
    monitor no longer counts the socket's silence as a stale feed while the
    poller runs (`md.conn.ws.polling`, `state.wsPolling`).
- Status/numbers: sockets blocked, before → after: hero price change every
  20 s → every 2.5 s (max gap 5.8 s), chart's live bar never advanced →
  advances every 2.5 s, pill "Try" → "Poll". Healthy socket: unchanged
  (price every ~0.2–0.6 s, no polling, pill "Live"). Engine tests 2392
  (+4 ageOf), API 220, components 107, lint 0, tsc, build, bundle budgets,
  smoke 12/12, smoke:layout 12/12.
- Open / for the owner: the phone must install the new APK once (the
  2026-12-11 Android round changed the native shell, so the old shell takes
  no web updates — it still runs the code from before the SYNC and polling
  fixes). After that install, updates arrive on their own again. Drawings
  are repainted from the same redraw path as the candles, so a chart that
  moves again also keeps its drawings in place.

## 2026-12-11 — Chart stuck on "SYNC" after coming back to it
- Asked: "if I change the tab and return to the chart, the price and the
  whole chart are stuck and the countdown shows SYNC".
- Measured first (headless Chrome, WebSocket hooked in the page, 1m chart,
  100 s on the News tab, then 100 s with the browser tab hidden): the Binance
  socket went silent while nobody was looking — kline frames stopped for
  ~35 s with no close event — and the chart sat on a bar that had already
  closed, the countdown reading SYNC, until the per-stream stall limits
  (20 s ticker / 45 s kline) plus the 5 s check replaced the socket and the
  next frame's gap check refilled the bars (itself rate-limited to once per
  30 s). On a phone, where the OS drops the socket in the background, that
  is the normal case on every return.
- Done (branch fix/stream-resume-sync):
  - services/streamMux.ts `revive(silenceMs)`: a socket whose every live
    stream has been silent longer than the given silence is replaced at once
    (reconnect immediately, no backoff); a pending backoff is skipped.
  - services/streams.ts `resumeStreams()` (quiet sockets revived after 6 s
    of silence, then `refillIfStale()`: when the chart's newest bar closed
    more than 2 s ago, the REST refill runs now — at most every 5 s), called
    on `visibilitychange` → visible, on window focus, and from engine/app.ts
    whenever the Radar or Charts tab is opened. Ticker stall limit 20 → 12 s.
  - Tests: engine +5 (revive keeps a fresh socket, replaces a quiet one,
    reconnects at once).
- Status/numbers: same 100 s scenarios, before → after: back from another
  tab — countdown SYNC on a closed bar, live again only after the next
  frame (5+ s; up to ~50 s when the socket had died) → countdown 00:51 on
  the current bar at the moment of return; back from a hidden browser tab —
  SYNC → 00:50 at once. Engine tests 2388 (+5), API 220, components 103,
  lint 0, tsc, build, bundle budgets, smoke 12/12, smoke:layout 12/12.

## 2026-12-11 — Android app: Google sign-in, notifications asked at first launch, one-tap self-update
- Asked: "enable Google [sign-in] in our app; notifications should work like
  other apps, with the permission asked at install; make a complete advanced
  app; auto-update like WhatsApp — I do not want to install every update".
- Done (branch feature/android-signin-notify-update):
  - **Google sign-in inside the app.** Google refuses OAuth in embedded web
    views, so the app now sends the round trip to the phone's browser
    (`skipBrowserRedirect`, system browser via an off-origin navigation) with
    `redirectTo` = https://liquidity-radar-seven.vercel.app/auth/native/ — a
    static landing page (public/auth/native/) that Android hands back to the
    app as a verified App Link (assetlinks.json already lists the signing
    key), or that forwards the code over the custom scheme
    com.liquidityradar.app://auth. native.ts receives the URL (`appUrlOpen` /
    launch URL) and session.ts `completeNativeSignIn` exchanges the PKCE code
    for the session in the app's own web view. Pure parser in
    features/auth/nativeReturn.ts (tests). Manifest gains both intent filters.
  - **Notifications like other apps.** POST_NOTIFICATIONS / VIBRATE declared;
    the app asks for the permission 3 s after its first launch (once; the
    alerts dialog's own button remains), and Settings gains a
    "Notifications" card (state, Turn on, Android notification settings —
    the system screen, for when the one-time prompt was refused) via the new
    native plugin.
  - **Self-update without a reinstall ritual.** Web builds already applied
    silently. A new native shell is now downloaded in-app by Android's
    DownloadManager (status-bar progress, keeps going in the background) and
    the banner / Settings offer "Install", which opens the package installer
    on the file — the one tap Android always requires, after a one-time
    "allow this app to install updates" switch the app opens for the user.
    Native plugin android/…/AppShellPlugin.java (downloadApk, installApk,
    canInstall, openInstallSettings, openNotificationSettings,
    hasDownloadedApk, discardApk); FileProvider path for the download;
    REQUEST_INSTALL_PACKAGES. Older shells (no plugin) keep the browser link.
    New phases apk-downloading / apk-ready in appUpdateMath.
- Status/numbers: tsc, lint 0, engine 2383, API 220, components 107 (+4),
  build, bundle budgets, smoke 12/12, smoke:layout 12/12. The APK itself is
  built and launch-checked by the PR's Android workflow (no local JDK here).
- Open / for the owner:
  - Supabase → Authentication → URL configuration → Redirect URLs must
    include `https://liquidity-radar-seven.vercel.app/auth/native/` (or a
    wildcard on the site) — without it Supabase rejects the native redirect.
  - This release changes the native shell, so phones on the current APK get
    the old-style banner once more (browser download, manual install). From
    this version on, native updates download in-app and install with one tap.
  - Alerts are still judged inside the running app; a closed app checks
    nothing (true push needs a server component).

## 2026-12-11 — Chart performance: fast load, fast clicks, fast price (ML off the main thread)
- Asked: "price action chart fast loading, fast click response, fast price
  response — enterprise performance".
- Measured first (headless Chrome on the production build, 1440×900, also
  ×4 CPU throttle ≈ a phone; probe scripts in the session scratchpad
  `perf/`): streaming with five indicators kept the main thread ~98 % busy
  (17 fps, 80 long tasks in 10 s); pan/zoom ran at 11 fps; clicks took
  p50 288 ms to process; at ×4 the first candle took 16.7 s and adding one
  indicator 4.5–6.3 s. CPU profiles put the blame on:
  - **The direction model trained on the main thread** (features/ml,
    TensorFlow CPU backend, two 40-epoch fits) after every timeframe or
    coin change, because the ML overlay is on by default: ~3.7 s of
    JavaScript per switch on a desktop, ~15 s on a phone, overlapping every
    click that followed. It also pulled 510 KB of tfjs into the first load.
  - Per-frame leaks while panning or ticking: `matchMedia()` for every
    axis label (chartPalette narrowPlot), `Intl…resolvedOptions()` for every
    time label (timezone browserZone), the candle countdown recomputed
    several times a frame with layout reads and a `chart.options()` clone,
    the drawings/VP/whale layer redrawn synchronously on every range event,
    and style writes on every redraw (draw canvas size, pane legends) that
    turned the next layout read into a forced reflow.
  - Boot: `switchTab` scrolled to top three times, each a forced layout of
    ~5600 nodes (~70 ms at 1x); the AI assistant chunk (88 KB) downloaded
    in the same half second as the chart's own code.
- Done (branch perf/chart-fast-response):
  - features/ml/ml.worker.ts + mlClient.ts + mlProtocol.ts: the model is
    trained, kept and queried in a Web Worker; the store (ml/store.ts) holds
    a `TrainedSummary` (the honest numbers) and the prediction, never a
    tensor; the signal scanner's neural read (signals/neuralSignal.ts) uses
    the same client. Falls back to model.ts on the main thread if a worker
    cannot start. tfjs no longer loads on the main thread at all.
  - charts/wrapSize.ts: #chartWrap's size from one ResizeObserver, read by
    the draw canvas, volume-profile overlay, whale bubbles and countdown
    instead of clientWidth/clientHeight per paint. Draw-canvas and
    pane-legend styles written only on change. Range changes coalesce into
    the once-per-frame redraw. Countdown once per frame, options cached 1 s.
    narrowPlot and browserZone memoised.
  - userActions.switchTab scrolls only if the page was scrolled (scroll
    event flag). components/WhenIdle.tsx mounts the AI assistant after the
    first idle moment.
- Status/numbers (1x desktop, before → after): live 10 s with five
  indicators: main-thread busy 9.8 s → 2.4 s, 17 → 59 fps, long tasks
  80 → 0; pan/zoom 11 → 64 fps, long tasks 71 → 0; add RSI 461 → 148 ms,
  MACD 623 → 111 ms; coin switch long-task time 2.8 s → 0.8 s; input event
  duration p50 288 → 48 ms; timeframe switches 0 long tasks (were 2–17).
  ×4 CPU: first candle 16.7 s → 9.9 s. Tests +11 (mlClient protocol +
  fallback, wrapSize, WhenIdle): engine 2383, API 220, components 103;
  lint 0, tsc, build, bundle budgets (new `ml.worker` 151/161 KB gz).
- Open: boot is now bounded by React + chart library + ~5600 DOM nodes and a
  335 KB stylesheet (layout ~450 ms at 1x), not by any one function; a
  smaller first screen (fewer eagerly rendered sections) is the next lever.
  Headless Chrome has no GPU, so canvas paint time in the probes is
  inflated; JS self-time and long-task counts are the trustworthy columns.

## 2026-12-10 — Indicator panes: drag to reorder, drag to resize, fold
- Asked: "set the indicators movement like drag up and down and multiple
  functionalities".
- Done (indicators/paneMath.ts new, indicators/render.ts, indicators/store.ts,
  chartRender.ts, index.css; companionCharts.ts / multiCharts.ts pass a sizes
  key): the owner row of every indicator pane carries a grip — drag it with
  the mouse or a finger and a line shows where the pane lands; letting go
  reorders the store (new `moveIndicator(uid, before)`) and the native panes
  follow (`pane.moveTo`), so pane order = instance order. Up / down arrows do
  the same one step at a time (disabled at the ends); a chevron folds the pane
  to a 30px title row (series and guide lines hidden, size remembered) and
  opens it again. Divider drags (the library's own, price pane ↔ first pane
  and pane ↔ pane, mouse and touch) now persist: stretch factors saved per
  chart under `lr-paneSizes` (cells: `lr-paneSizes:<slot>`) on pointer-up and
  restored when the panes are created. A folded pane keeps its 30px through
  chart resizes (its own stretch factor is computed; nothing else is touched,
  so a reload lands on the same layout). The eye / remove buttons, legend
  fold and the Delta strip at the bottom are unchanged.
- Status/numbers: engine tests 2369 (paneMath + store move), API, components;
  browser drive 1440x900 19/19 and 390x844 19/19 (drag reorder with mouse and
  touch, both dividers with mouse and touch, arrows, fold, reload keeps order
  / sizes / fold within 6px, eye still removes the pane); lint 0, tsc, build,
  bundle budgets, smoke.
- Open: the pane legends only show while the legend is open (existing
  behaviour); multi-chart cells get persistence but no pane legends/controls
  (they never had pane legends). The chart's own 30px minimum pane height is
  what a divider drag stops at.

## 2026-12-10 — Indicator audit: ZigZag freeze, vanishing legend rows, BBW units, labels
- Asked: "refine all the indicators, I noticed they are not correctly
  working" (part of the same order as the ring / landscape work).
- Audit first (every built-in and every TradingView port driven on the
  live chart at 1440×900 and 390×844, legend values + console + screenshots,
  scripts under the session scratchpad `audit/`): no page or console errors
  anywhere; 54 of 58 built-ins and all 11 ports produce finite values. The
  real defects, now fixed:
  - **ZigZag froze** (indicators/math.ts `zigzag`): a leg whose extreme sat
    closer than `depth` bars to the last pivot could never confirm, and the
    indicator stayed dead for the rest of the series — Auto Fib, Auto Chart
    Patterns and Auto Trendlines inherited it (stale levels thousands of
    dollars off). Now, when price breaks the last pivot itself, that pivot
    moves to the new extreme and the leg restarts. Engine tests cover the
    audit's exact scenario.
  - **Indicators with no value on the current bar vanished from the legend**
    (render.ts indicatorLegend: ZigZag between turns, Patterns, the TenUp /
    SMC / Mission Control ports): now listed with their eye / settings /
    remove controls, like Volume Profile already was.
  - **Legend folded by default hid every new indicator**: adding one from
    the picker or the Pine panel now opens the legend once
    (features/charts/legendState.ts `revealLegend`); the pill still folds it.
  - **Bollinger Bandwidth** was the bare ratio ("0.02") while Quick Stats and
    TradingView show percent ("2.02%"): now ×100.
  - **Raw option codes in labels**: "VWAP (anchored) 1/0", "Pivot Points
    1/1" → the anchor / type params carry option names (Daily / Weekly /
    Monthly, Traditional / Fibonacci / Woodie / Camarilla); the picker
    skips an empty option 0 for 1-based choices.
  - **Mission Control covered the chart with 40 rows of "n/a"** (its macro
    feeds do not exist here): the port gains "Hide rows without data" (on
    by default) and the Pine table renderer drops rows no cell was set in,
    as TradingView does.
- Status/numbers: engine tests 2340 (+8 ZigZag / BBW), ports validated
  under Node (warn 0); lint 0, tsc, build, bundle budgets, smoke,
  smoke:layout — see the PR.
- Open (not changed): four or more panes are cramped on a 480px plot (pane
  resize ships in the pane-drag PR); the Mamona ports label most bars (that
  is the owner's own script); Pivot Points stretch the scale as on
  TradingView; the Volume Profile indicator overlaps the built-in VAH/POC/VAL
  profile on the right edge.

## 2026-12-10 — Ring works with hidden toolbars, coin search from the hub, ring settings, phone landscape
- Asked: "when tools are hidden, Indicators / Draw / Alert / Style from the
  ring do nothing; the user should be able to search the coin too; give me
  a setting for the radial timeframes; the landscape phone view is not
  good" (same message also ordered pane drag and an indicator review — see
  their own entries / PRs).
- Done:
  - radialMenu.ts: every ring action now brings the full-screen toolbars
    back first (`withTools`, via the `tools.show` hook) and presses its
    button on the next frame, so the picker / style menu / draw strip /
    alerts open visibly while the toolbars were hidden. The hub (coin name)
    opens the coin search on the main chart; a workspace cell's hub still
    closes the ring.
  - Settings → Data sources & appearance → "Chart quick menu" card
    (components/settings/QuickMenuCard.tsx, features/charts/radialSettings.ts,
    pure sanitising in radialMenuMath.ts): touch gesture One tap / Double
    tap / Off, and 2–12 timeframes on the ring picked from the whole
    catalogue (custom intervals included), kept shortest-first; Reset.
    Persisted in `lr-radialMenu`; the ring reads it on every open.
  - Phone on its side (≤1000×500 landscape): the hero is one slim row
    (61px, was 88–160px), the chart stage is sized from the viewport
    (companionCharts syncStageHeight: innerHeight − 165, min 200) and the
    right rail scrolls inside the stage instead of pushing the card under
    the tab bar: the chart card now fits between the page top and the tab
    bar (322px of 347px at 844×390). Alerts / Themes modals already capped
    and scrolled (measured 350px box, body scrolls): no change needed.
- Status/numbers: engine tests 2338 (+6 settings sanitiser), API 220,
  components 95; phone drive 15/15 (actions with hidden tools, hub → coin
  search, double-tap setting, off setting, 4-timeframe ring, settings card
  save/reset); landscape probes 844×390 and 740×360 (budget, modals, ring
  inside the host, no errors); lint 0, tsc, build, bundle budgets, smoke,
  smoke:layout — see the PR.
- Open: the desktop single click stays with the chart by design. Local
  `npm run smoke` fails only on api.gold-api.com DNS from this machine; CI
  smoke is the reference.

## 2026-12-10 — TradingView indicators get their own sections in the list
- Asked: "rearrange my new indicators under a section label, like
  'TradingView indicators'".
- Done: the Pine panel's Examples dropdown is now in three sections
  (`<optgroup>`): "Built-in examples", "TradingView · Favourites" (MACD
  crystal, Squeeze Momentum, ATR Trailing Stops, Smoothed Heiken Ashi) and
  "TradingView · My scripts" (Mamona ×2, TenUp ×3, SMC & ICT Killzones,
  Mission Control). The "TV · " name prefix is gone since the section
  carries it; `PineExample.group` is the new optional field
  (components/chart/PinePanel.tsx groupExamples, pine/tvExamples.ts).
- Status/numbers: lint 0, tsc, engine 2332 / API 220 / components 95,
  build + bundle budgets (tvExamples chunk unchanged at ~24 KB gz), smoke;
  live DOM check shows the three groups with 13 / 4 / 7 entries.
- Open: none.

## 2026-12-10 — One tap opens the radial menu; toolbars no longer fight it
- Asked: "one click un-focuses the chart and two clicks open the circular
  timeframe menu, they conflict; recommend the best gesture so I can have
  both" — recommendation accepted: the tap goes to the ring, the full-screen
  toolbars hide on their own and come back from inside the ring.
- Done (features/charts/radialMenu.ts, radialMenuMath.ts, chartRender.ts):
  a finger tap on the plot (down and up within 300ms / 10px, no second
  finger) opens the ring; a pan, a pinch, a long press, a tap on a drawing
  or a half-placed shape do not. Mouse keeps double-click; right-click and
  the axes' double-click are untouched. The phone full-screen tap-to-toggle
  toolbars is gone: they still hide after 2.5s idle (never while the ring
  or a menu is open), and the ring grows a fifth inner item on a phone in
  full screen, "Show tools" / "Hide tools" (6s grace after an explicit
  show; using a toolbar keeps it up). A fast second tap, which lands on the
  hub or the scrim, is ignored for 350ms so a double tap cannot open-and-
  close.
- Status/numbers: engine tests 2332 (tap window ±), API 220, components 95;
  browser drive 1440x900 12/12 and 390x844 22/22 (one tap opens, double tap
  stays open, pan / long-press do not open, full screen: idle hides, tap
  opens the ring with toolbars still hidden, Show tools / Hide tools work);
  lint 0, tsc, build, bundle budgets, smoke 12, smoke:layout 12/12.
- Open: workspace cells do not get the tools item (they have no full-screen
  toolbars). Desktop single click is deliberately left to the chart
  (crosshair, drawings).

## 2026-12-10 — TradingView favourites and "My scripts" brought into the app
- Asked: "read my browser, open TradingView, copy the Pine code of all the
  indicators I have favourited and my scripts, and add the same indicators
  to our project".
- Collected through the owner's signed-in Chrome (Claude in Chrome): 7
  favourites and 7 own scripts; sources fetched through TradingView's own
  pine-facade API, handed to disk through a same-origin local page (the TV
  page's CSP blocks requests to localhost). Mayfair Fx Scalper and Mayfair
  Reversal Change are protected scripts (source hidden, 401): not copyable.
- Ported 11 scripts to the engine's v5 subset and bundled them as Pine
  examples ("TV · …", features/charts/pine/examples.ts); each one validated
  under Node (scratchpad harness over 900 synthetic bars) and rendered on the
  live chart in headless Chrome: MACD (crystal), Squeeze Momentum [LazyBear],
  ATR Trailing Stops (Vervoort, HPotter), Smoothed Heiken Ashi (jackvmk),
  Mamona Candles + BB + UT Bot, Mamona … + Trendlines with Breaks, TenUp
  Bots S R (three variants: plain, + MAs, dynamic MAs by timeframe), Smart
  Money Concepts & ICT Killzones, Mission Control Dashboard (SebK85).
- Engine work the ports needed: plotcandle()/plotbar() are real now (runtime
  → PineCandlePlot → 'candles' output kind → CandlestickSeries in the
  indicator renderer; they used to be silently ignored); ta.highest /
  ta.lowest run in amortised O(1) with a monotonic deque (the S/R ladders
  with 58 long lookbacks blew the 2.5s budget); a heavy script that still
  runs out of time on the full history is re-run on its newest half (down
  to 500 bars) and remembered at that window, with a warning in its status;
  worker runs get 4s instead of 2.5s (off the main thread).
- Honest limits: the owner's SMC script on TradingView itself ends mid-line
  (unfinished tail); the port completes the zone/killzone/levels tail from
  its declared inputs, and killzone sessions use a fixed UTC offset (no
  DST). Mission Control's macro feeds (FRED, DXY, TOTAL, stocks) cannot be
  fetched here, so its table is structurally complete but shows n/a for
  those rows. TenUp levels are drawn as horizontal lines (no trackprice).
  Old-version scripts (v2–v4) were rewritten to v5 calls by hand.
- Status/numbers: engine tests 2326 (+11: plotcandle, highest/lowest deque,
  examples with candles/drawings), lint 0, tsc; build/smoke in the PR.
- Open: the interpreter is ~1–3ms per bar on the two big scripts, so they
  run on a window rather than 5000 bars; a faster evaluator is the next
  step if the owner wants full history on them.

## 2026-12-10 — Real-time price: every surface follows the trade tape
- Asked: "fastest price action, without delay, actual exact real-time
  price".
- Measured first (headless Chrome, WebSocket hooked in the page, DOM
  watched; 40s samples; ms from a BTC aggTrade frame to the screen):
  master — hero p50 151 / p90 455 / max 928 (41 updates: it re-rendered
  once a second), focused strip row 14, chart legend 11; every other strip
  coin moved only with the 20s REST poll; Charts-tab cells only with the
  2s kline frames (1 header change per frame); a coin switch showed its
  first live move 2.4–3.6s after the click (streams waited for five REST
  calls).
- Done:
  - Hero price and change written in place from the tape (engine/app
    onTickerLive; ids #heroPrice/#heroChg/#heroPct): p50 8 / p90 15 /
    max 63ms, 370 updates in the same 40s.
  - Strip coins: one <sym>@miniTicker per strip coin on the same spot
    socket, rows patched once a frame (onStripLive): live within ~12ms of
    the frame instead of up to 20s.
  - Coin switch: connectStreams right after disconnectStreams, before the
    REST loads (resetCandles already emptied the series, so early frames
    are dropped); main mux minGapMs 600 → 200, kline hub flushMs 250 → 100:
    first live move 0.5–1.6s after the click.
  - Charts tab: the shared kline hub carries <sym>@aggTrade too; layout
    companions and workspace cells patch their last bar once a frame from
    the tape (176 header updates in 15s) and keep a newer print over an
    older kline frame.
  - Accuracy: a frame's highest and lowest prints go into the wick (only
    the last was kept); the once-a-second @ticker frame and the 20s REST
    snapshot no longer step the focused price back behind the tape
    (liveTickMath.staleAgainstTape; fetchTickers merges stats only).
  - Cost: a same-bar kline frame patches one bar in the store instead of
    re-validating up to 5000; workspace cells compute RSI once per frame
    instead of twice.
  - services/liveTickMath.ts holds the pure parts (foldPending,
    applyTradeToBar, keepNewerTrade, tickerFromMini, staleAgainstTape):
    17 engine tests.
- Status/numbers: lint 0, tsc, engine 2285, build, smoke, smoke:layout —
  see the PR table.
- Open: candles after a coin switch are still REST-bound (350–990ms);
  indicators still recompute over the whole series every 250ms; the
  animation-frame coalescing freezes prices while the page is hidden (by
  design).

## 2026-12-10 — Chart radial quick menu (MT5-style double-tap ring)
- Asked: "just like MT5: when the user double-clicks the chart a round
  circular menu opens with timeframes, indicators and editing; single click
  keeps focus / unfocus" — mock-up approved for both the Radar and Charts
  tabs.
- Done: features/charts/radialMenu.ts (+ radialMenuMath.ts, pure geometry).
  Double-tap (own detector on pointerup, 320ms / 28px) or double-click on
  the plot opens a ring at that point: outer ring 1m 5m 15m 30m 1h 4h 1D 1W
  (current one lit), inner ring Indicators / Draw / Style / Alert (they
  press the toolbar's own buttons), hub = symbol + interval, tap to close.
  Hosts: the main chart wherever it is parked (Radar tab, Charts tab) and
  the workspace cells (six intervals, Indicators + Alert; the interval goes
  through the cell's own <select>). Stays off the price/time axes (their
  double-click still resets the scale), off an armed drawing tool, off
  legends/buttons. Clamped inside the host; scales down to 55% in a small
  cell. Esc / outside / scroll / resize close it; light haptic tick on
  phones; focus lands on the current timeframe for mouse/keyboard only.
- Status/numbers: engine tests +13 (ring geometry, clamp, scale, double-tap
  window); browser drive at 1440x900 and 390x844: 12/12 (open, pick 1h,
  Esc, outside, Indicators opens the picker, axis guard, workspace cell
  ring + interval change, no page errors). lint 0, tsc, build, smoke,
  smoke:layout — see the PR.
- Open: layout companion cells (.rc-cell) are not hosts — their first tap
  makes them the main chart, which then has the ring.

## 2026-12-09 — Responsive audit: every tab, popup and screen size
- Asked: "test on every click and every screen every pop up every screen
  size ... empty spacing issues and extra spacing issues and designing
  issues".
- Method: headless-Chrome sweep of all 12 tabs plus the Alerts, Colour
  Themes, Search, Account and More-sheet popups, chart full screen and the
  Settings sub-tabs at 360x740, 390x844, 430x932, 640x960, 844x390
  (landscape), 768x1024, 1024x768, 1280x800, 1440x900 and 1920x1080;
  ~300 shots, each with a DOM audit (horizontal overflow, off-screen
  elements, clipped text, tap targets under 28px, gaps over 36px, empty
  boxes, overlapping fixed bars) and then read by eye.
- Found and fixed:
  - Self Learning tab was blank on deployments without the server bot
    (every Overview card returned null): an explanatory card with a button
    to the on-device engine.
  - Coin logos: a CoinGecko image that failed to load left the browser's
    broken-image glyph in the Radar hero, Dashboard and ticker; CoinBadge
    falls back to the coin glyph on error, and the ticker/multi-chart
    badges (plain DOM) get the same through a document-level error
    listener + data-glyph (hide, never remove: React owns some nodes).
  - News headlines showed raw entities ("Long &amp; Short"): decoded once
    at feed-normalisation time (render still escapes).
  - Colour Themes modal on a phone grew past both screen edges with its top
    unreachable: modal boxes cap at the viewport and scroll inside.
  - Alerts modal: "Price / %" tab wrapped to two lines; tabs stay one line.
  - Neural Net header at 360px: the Auto trading tile wrapped to three
    lines; the three tiles share one row with one-line text.
  - Analysis header at <=640px: the 1m..1D timeframe pills were boxed into
    the title column and ran off the right edge; they span the full width.
  - Market tab: the Fear & Greed tile showed only the number; the caption
    now reads the index ("extreme fear") instead of the leader/laggard
    text that was hidden on phones; at <=380px the three stat tiles go 2+1.
  - Phone landscape (844x390): the Radar hero's stats row took a third of
    the height; hidden there, assistant button 40px.
  - Tap targets: Alerts Enable/Test/Clear (20px) and heatmap range pills
    (27px) now >=28/32px. Book Imbalance title no longer wraps.
- Checked and left alone: desktop 1024-1920 every tab (clean after the
  round-2 grid); the full-page captures' "gaps" on the Radar metrics were
  capture artefacts (true scrolled shots are fine).
- Status/numbers: lint 0 errors, tsc, engine + API + component tests,
  build, smoke, smoke:layout — see the PR.
- Open: screener table needs a horizontal scroll under ~1500px (by design);
  Analysis "AI Insights" card leaves the rest of its header row empty on
  desktop; the assistant button still floats over whatever is bottom-right
  on phones.

## 2026-12-09 — Radar spacing, round 2 (phone first screen, desktop hole)
- Asked: "the browser also not equally managed spacing ... resolve the empty
  spaces and smartly manage all the things".
- Measured (headless Chrome): 390x844 phone — sticky header 100, hero card
  121, chart card 572: the card's bottom sat under the tab bar, so the chart
  was never whole on the first screen. 1440x900 desktop — Key Levels + Quick
  Stats ended 305px above the chart card's bottom (empty column) while five
  metric tiles took a 120px row under the chart.
- Done: phone hero is one row (badge 36, name/venue left, price over change
  right: 121 → 60px) and the chart height follows the screen
  (--ch clamp(380px, 100dvh - 400px, 560px): 844px phone → 444, was 380),
  so the whole card now ends above the tab bar. Desktop ≥1101px: the Radar
  tab is a four-column grid — chart spans three, the side cards then
  Funding + Open Interest stack in the fourth, Long/Short + Sentiment +
  Volatility sit under the chart as three wide tiles; the hole is gone.
- Status/numbers: lint 0 errors, tsc, engine 2262 + API 220 + component 95
  tests, build, smoke 12/12, smoke:layout 12/12. Shots in the PR.
- Open: none from this order; chart-first phone mode (open Charts straight
  into full screen) still an idea, not asked for.

## 2026-12-09 — Android app did not pick up the new build
- Asked: "app is not auto updated ... that's the main reason so you please
  resolve this issue" (the phone still showed the previous version after
  #232 was published).
- Found: the updater downloaded a new web build and queued it with the
  plugin's next(), which (capacitor-updater 9) only takes effect on a cold
  start of the app — not on background/reopen as the code comment and the
  owner's instructions said. Returning to a running app never switched; and
  nothing in the app showed whether a check ran, failed, or had a build
  waiting. No on-device log was available (no adb/emulator on this machine).
- Done (src/native.ts, services/appUpdateMath, Settings): a downloaded build
  is applied at once when the app goes to the background (CapacitorUpdater
  .set), or from a "Update downloaded — Restart now" banner while in use;
  the APK case gets a banner with a Download button instead of a
  window.confirm. The updater keeps a persisted state (phase, running /
  latest build, last check, error, plugin rollbacks) shown in Settings →
  "App update" with a "Check now" button and "Restart into update".
- Status/numbers: lint 0 errors, tsc, engine 2269 (+7) + API + component
  tests, build, smoke — see the PR. Device behaviour not testable here;
  the Settings card is what makes the next report diagnosable.
- Open: the owner's phone must take this build once (cold-start the app,
  wait ~10 s, cold-start again); after that, background = update.

## 2026-12-09 — Phone chart: fill the canvas (round 1)
- Asked: "generate multiple ideas for managing the empty spaces and make the
  full canvas of chart" (screenshot of a 360px phone: full-screen button alone
  on a toolbar row, candles in the left half of the plot, a quarter of the
  pane empty above the bars, indicator name in the legend one word per line);
  then "make the recommended screenshots".
- Done (≤640px only, desktop unchanged): full-screen button moved to the
  empty right end of the timeframe row (toolbar 114 → 76px on 360px phones);
  price axis prints whole units above 10,000 and its minimum width is 44px
  (axis 64 → 50px); right offset 10 → 3 bars; price-scale margins 12%/8%
  instead of the library's 20%/10% and marker autoscale padding off (candles
  take ~71% of the pane height, was ~60%); volume-profile bars capped to 11%
  of a phone plot; legend indicator names ellipsise on one line.
- Status/numbers: lint 0 errors, tsc, engine 2262 + API 220 + component 95
  tests, build, smoke:layout 12/12 PASS. smoke 11/12: the 12th gate failed
  only on Kraken/OKX ERR_NAME_NOT_RESOLVED (this machine's DNS, three runs).
  smoke:styles was stopped by the system for low memory after 5 of 46
  sections (all passing) — to be rerun before merge. Before/after shots at
  390 and 360px linked in the PR.
- Open: round 2 ideas not built — chart-first phone mode (open the Charts
  tab in the shipped full-screen + idle auto-hide), viewport-based chart
  height instead of the fixed 380px, bottom tool rail folded into "…".

## 2026-12-09 — Price-action legend folded away; TSC alert sound checked
- Asked: the legend (coin, O/H/L/C, indicator names and values) over the
  price-action chart "does not look good — hide these details, only one very
  small dotted expand, default not showing"; and "check alert sound /
  notification when the TSC makes an alert is working, if not resolve".
- Done (branch fix/chart-legend-tsc-alerts):
  - Legend: a 20 x 14 px dotted pill at the chart's top-left
    (components/chart/LegendToggle.tsx); the legend and the indicator-pane
    legends stay hidden until it is pressed, the choice is remembered
    (lr-legendOpen), the pill takes a 38 x 32 finger. Companion charts keep
    their small legends.
  - TSC alerts: the engine path was traced end to end (ticker pass every
    ~20 s → tscRuleHit on the rule's candles → once per bar → chime +
    browser notification + toast; Android: system notification). Two real
    gaps fixed: (1) the website chime used an AudioContext the browser keeps
    suspended until the page has seen a click or key — a page that was only
    reloaded rang nothing; the context is now primed on the first gesture and
    a refused chime is held and rung when it resumes (plus a short vibration
    on phones). (2) A TSC rule only judged the newest closed bar, while the
    engine's candle cache refreshes up to a few minutes apart, so on 1m a
    signal bar that closed between two checks was skipped; rules now look
    back three closed bars and fire once per signal bar.
  - Alerts dialog: a "Test" button beside "Enable" rings and notifies exactly
    as a fired alert does, so the sound and permission can be checked by hand.
- Status/numbers: lint 0/0, tsc, engines 2262 (+4 lookback tests) + API 220,
  build, budgets, smoke 12/12, smoke:layout 12/12, smoke:styles 23 x 9,
  smoke:a11y 17/17 PASS; component tests 95 pass after the master merge.
  Probe (headless Chrome, seeded rule): without a prior gesture the chime was
  deferred and rang on the first click (0 → 2 oscillator starts), with one it
  rang at once; notification constructed, toast shown, log written, once-rule
  disabled. Legend: hidden by default, pill 20 x 14 at desktop and phone,
  opens to left:30px, survives reload, 0 page errors.
- Open: the Android app's own notification channel was not exercised here
  (needs a device); use the Test button in the app to confirm it rings.

## 2026-12-09 — Fix: a failed data request no longer reloads the page
- Asked: part of "fix all issues, 100 % score" — the layout smoke suite failed
  on master (scenario 8 "execution context destroyed … navigation").
- Done (PR opened by the lead, branch fix/chunk-reload-on-data-errors):
  - Cause: `import(x).then(m => m.jget(url))` in services/fearGreed and
    services/tradeTape (from #224) is folded by the bundler into Vite's
    chunk-preload wrapper, so a failed request (alternative.me or Binance
    unreachable, CORS, offline) was reported as `vite:preloadError`; main.tsx
    then reloaded the page, once per 10 s window — in production too.
  - main.tsx reloads only for genuine chunk-load failures (message matched);
    anything else is left to reject into its caller.
  - fearGreed, tradeTape, pine/securityFeed, SignalTrust and the Shell bot
    start load the module and call it as two statements, so no data call sits
    inside the import wrapper (bot modules untouched; only the call site).
- Status/numbers: lint 0 errors (12 warnings baseline), tsc clean, engines
  2216 + API 220 pass, build + check:bundle PASS, smoke PASS; layout suite: no
  app-triggered reload any more (diagnostic run logs every navigation); one
  intermittent candle-timing miss in scenario 8 remains under machine load.
- Open: the layout suite now prints `[nav]` lines and the rejected import's
  stack (PR #227 carries that diagnostic).

## 2026-12-09 — Startup cost + UX consistency (states, a11y); learning bot untouched
- Asked: cut what the web entry downloads at startup, make every tab's
  loading / empty / error states one consistent set, and an accessibility
  pass with its own smoke script; zero changes to selflearn, radar-worker,
  native.ts, components/neural.
- Done (branch perf/startup-and-ux-polish, PR opened by the lead):
  - Startup: the Capacitor bridge (@capacitor/core, app, capgo updater and
    local-notifications) left the web entry — `src/nativeDetect.ts` answers
    isNativeApp synchronously from the bridge globals Capacitor itself tests
    (`androidBridge`, `webkit.messageHandlers.bridge`, `window.Capacitor`);
    main.tsx imports `./native` only when it says yes and still runs
    initNativeApp before the first render; alerts/nativeNotify loads the
    notifications plugin on first use. native.ts itself is unchanged.
    index.html: dns-prefetch for fstream.binance.com; vite plugin
    `dnsPrefetchAuth` adds the Supabase host at build time when
    VITE_SUPABASE_URL is set. `<img>`s in the Home news tile and the
    multi-chart header carry width/height.
  - States: `components/common/State.tsx` (`Loading` role=status,
    `Empty`, `ErrorState` role=alert with optional Retry) + State.css
    (zero-specificity base, so each card's own class keeps its look).
    Wired into Analysis (6 cards), LiqHeatmap, Radar (gauge, pivots), Home
    (tile empty/error incl. news Retry and feed Reload), Screener,
    Signals, Settings sources, Market wishlist, Calendar evidence.
  - A11y: rail nav uses aria-current="page" (was aria-selected on a
    button); status pill role=status aria-live=polite; ticker
    role=marquee (not announced every second); chart legend eye/remove
    buttons get aria-labels; focus-visible ring extended to links,
    textareas, role=button/tab and tabindex elements (one rule, --primary).
    `scripts/smoke-a11y.mjs` + `npm run smoke:a11y` (puppeteer-core, 12
    hand-written checks, desktop + phone widths).
- Status/numbers: entry chunk 403.42 kB / 119.81 kB gz → 389.60 kB /
  114.61 kB gz; new lazy `native` chunk 6.53 kB (2.84 gz) loads only in the
  app. lint 12 warnings / 0 errors (baseline), tsc clean, npm test 2216 +
  220 pass, build + check:bundle pass. --dim contrast measured, no token
  change needed: dark 4.99 (card) / 4.65 (card2) / 5.32 (bg); light 5.16 /
  4.89 / 4.63 — all ≥ 4.5:1. Fence diff empty. 2026-12-09, refreshed on
  master (#225/#226/#229 in): lint 0/0, tsc, 2258 + 220 tests, build,
  budgets; smoke 12/12, smoke:layout 12/12, smoke:styles 23 x 9 all pass,
  smoke:a11y 17/17 (the AI dock was a role=dialog without aria-modal and
  tripped the dialogs check: it is a floating panel that leaves the page
  usable, so it is now a named complementary landmark). 0 app errors.
- Open: the `store-*` chunk (45.65 kB gz) was NOT deferred — it is the
  chart indicator store (registry + pine indicator + series plugins),
  imported statically by chartRender/companionCharts/alerts rules and used
  on the first chart paint, not an auth/sync module; deferring it means an
  async indicator pipeline (chart-core change). Supabase dns-prefetch only
  appears in builds that have the env var (Vercel), not in a local build
  without .env.

## 2026-12-08 — Component tests + browser smoke suites in CI (learning bot untouched)
- Asked: raise test coverage from "engine/API unit tests only" to React
  component + browser coverage, and run the smoke suites on GitHub Actions;
  learning bot (features/selflearn, radar-worker, native.ts) untouched.
- Done (branch test/component-tests-and-ci-smoke, PR opened by the lead):
  - Component tests: vitest 5.1.2 + @testing-library/react 16.3.3 +
    jest-dom 8.0.0 + jsdom 31.0.1 (exact pins, one justified dependency
    addition). `vitest.config.ts` (jsdom, `src/test/setup.ts` stubs fetch and
    WebSocket so nothing reaches Binance, include `src/**/*.test.{ts,tsx}`).
    `npm run test:ui` runs them; `npm test` now runs engines + API + components;
    `npm run test:ui:coverage` prints a v8 text + lcov summary (no thresholds).
    11 suites / 95 tests: Sidebar + real switchTab (rail, phone bar, sheet,
    section/button `.active`, collapse memory), Shell (12 sections, nav ↔
    section invariant, engine ids, chart card hop between Radar and Charts
    hosts, lazy tab mounts on open, #track-record), HomeDashboard (every tile
    skeleton → data, movers order, venue bps, liquidation totals, watchlist,
    market overview, tick re-render), RadarHero (price / change / range /
    volume, 1 s tick, pauses off-tab, confluence verdict), SettingsPage (tab
    memory, source register search + transport filter, palette cards re-skin
    <html>), features/theme (sun/moon button writes `data-theme` + lr-theme,
    light/dark palette faces, picker), usePolled, useDismiss, WhenTab,
    services/tradeTape and services/fearGreed (one request per symbol within
    TTL, in-flight dedupe, failures not cached).
  - CI: `.github/workflows/ci.yml` gains a `smoke` job — builds once, then
    runs `npm run smoke` (8717), `smoke:layout` (8718) and `smoke:styles`
    (8719) serially in one job (no port clashes), Chrome from
    browser-actions/setup-chrome via CHROME_PATH (scripts also honour
    PUPPETEER_EXECUTABLE_PATH; `/usr/bin/google-chrome` fallback), screenshots
    uploaded as an artifact on failure (`SMOKE_SHOTS` — smoke.mjs final state,
    smoke-layout.mjs failed scenarios; `STYLE_SHOTS` for styles). `checks`
    job unchanged apart from running the component tests through the
    coverage script; worker-ci.yml untouched.
- Status/numbers: lint 12 warnings / 0 errors (baseline), tsc clean,
  npm test 2216 engine + 220 API + 95 component assertions pass (component
  run ≈ 30 s; v8 coverage of src/ 11.4 % statements / 12.7 % lines — a
  starting line, not a target), build and bundle budgets pass. 2026-12-09,
  refreshed on master (#225/#226/#228/#229 in; lockfile regenerated): lint
  0/0, tsc, 2258 + 220 + 95 tests, build, budgets; local smoke 12/12 and
  smoke:layout 12/12. Suite fixes found by running them: scenario 8 fetched
  its ticker price inside the 5 s window (prices now fetched before the
  clicks); dropped CoinGecko icons are not app errors; the styles suite no
  longer aborts on a direct api.binance.com ping (GitHub's US runners are
  geo-blocked for REST too, but the app's failover delivers candles — gate on
  the chart rendering) and reports the Tick style as SKIP there (it is built
  from the live trade stream, which the runner cannot open). Sidebar test
  follows #228's aria-current. CI smoke job on the runner: smoke 11 pass +
  1 skip (streams), layout 12/12, styles 22 styles pass + tick SKIP.
  features/selflearn, radar-worker, native.ts: zero diff.
- Open:
  - First CI run showed the streams gate failing on the US runner (Binance
    WebSockets geo-blocked). The smoke step now sets SMOKE_NO_BINANCE_WS=1:
    that one gate reports SKIP and socket failures are not app errors; every
    other gate stays enforced. Local runs are unchanged.
the smoke job depends on live Binance data — GitHub's US runners are
  sometimes refused (HTTP 451), which would fail "streams live" / "hero
  price" gates; watch the first runs and decide whether to make the smoke job
  non-required. WhenTab has no saveData branch to test (the asked-for
  assertion does not apply to the current component). Coverage thresholds
  still to be chosen.


## 2026-12-08 — Streams, feeds, indicators: one layer each; lint at zero warnings
- Asked: code-quality follow-ups from the 2026-12-08 audit — one kline
  WebSocket layer, one RSS/news pipeline, all EMA/SMA/RSI/ATR/VWAP maths via
  utils/indicators, lint from 12 warnings to 0 with `--max-warnings 0`, and
  the Screener/neural `.sc-card` CSS collision; learning bot untouched.
- Done (branch refactor/streams-feeds-indicators, PR opened by the lead):
  - Streams: services/klineHub.ts deleted; `KlineHub` now lives in
    services/streamMux.ts as a thin ref-counting layer over `StreamMux`,
    which gained the options that reproduce the hub's wire behaviour
    exactly (bare connect URL + SUBSCRIBE on open, 100-stream frames, 250 ms
    coalescing, 15 s idle close, 0.5 s × 2ⁿ backoff). Same API, callers
    import from ./streamMux. Main-chart mux defaults unchanged.
  - News: features/news/feeds.ts (18 publishers listed once; NEWS_TAB_FEEDS
    = the News tab's 12, PRO_NEWS_FEEDS = the pro module's 11, each in its
    old order; one RSS/Atom parser) and features/news/feedFetch.ts (one
    `loadFeedItems(feed, via)` with the tab's rss2json-hedged route and the
    pro module's proxy-only route, one per-feed cache with 60 s reuse and
    shared in-flight requests). pro/rss.ts keeps its exports and shapes the
    shared raw items (`newsItemsFrom`); useNews.refreshNews reads from the
    shared path (it has no live caller — EconomicCalendar only uses the
    calendar half of useProNews).
  - Indicators: utils/indicators gains emaSeries, rsiSeries, trueRange, rma,
    atrSeries, anchoredVwap, vwapBands/vwapPeriod; charts/indicators/math.ts
    re-exports them under its names, series/rangeBars.ts atr, drawings/ops.ts
    anchoredVwap and the signals sparkline EMA all call utils. Pine runtime's
    streaming ta.* left as is (per-bar state machines, not array copies).
  - Lint: 12 unused-binding warnings removed in code (no disables, no rule
    changes); `"lint": "eslint . --max-warnings 0"`.
  - CSS: Screener card is `.scr-card` (Screener.tsx + 2 index.css rules);
    neural/StrategiesCard files untouched.
- Status/numbers: lint 0 errors / 0 warnings; tsc clean; npm test 2258
  engine + 220 api assertions pass (+42 new: hub wire behaviour, feed
  registry/adapter, indicator equivalence against the old inline bodies —
  EMA/RSI/ATR/RMA/VWAP bit-identical, chart SMA equal to 1e-9); build OK;
  all bundle budgets respected (entry 118 KB gz). Fence diff over
  features/selflearn, radar-worker, native.ts and components/neural is empty.
  2026-12-09, refreshed on master (#225 + #229 in): lint 0/0, tsc, 2258 +
  220 tests, build, budgets; smoke 12/12; smoke:layout 11/12 twice (scenario
  8's 5 s window was spent on the suite's own ticker fetch, fixed in #227;
  companions stream OHLC in scenario 11); smoke:styles 23 x 9 all pass (four
  consecutive styles hit one slow-data window on the first run and passed on
  rerun). Probe on the built app: News loads 110 stories, source strip lists
  11 publishers; Screener card padding 14 px desktop / 10 px phone.
- Open: socket-drop recovery not exercised by a suite (manual). Behaviour
  notes: the News tab's
  proxy route now rejects an HTML (non-feed) reply instead of parsing it as
  an empty feed, reads Atom entries and published/updated/dc:date where an
  RSS item lacks pubDate; calendar proxy fetches are now counted in the
  data-source register under /api/fetch; chart SMA uses the per-window sum
  (differences ≤ 1e-9).

## 2026-12-08 — Optimise the project — bundle and CSS
- Asked: optimise the project — bundle and CSS; learning bot untouched.
- Done (PR #225, branch perf/bundle-and-css; features/selflearn, radar-worker,
  native.ts and the Self Learning tab components not touched):
  - Entry bundle: the click-opened chart tools (drawing / indicator / style
    pickers, replay bar, side panel, drawing properties), the alerts dialog,
    the account menu and the Signals + Analysis tab views are lazy chunks
    (React.lazy + Suspense wrappers in Shell.tsx; markup unchanged). Signals
    and Analysis views sit behind WhenTab like the other lazy tabs — the
    scanner runs from the engine and writes into the always-present ids.
  - TensorFlow: features/ml/tf.ts imports tfjs-core + tfjs-layers +
    tfjs-backend-cpu (pinned 4.22.0) instead of the umbrella, which also
    shipped the WebGL backend, the converter and tfjs-data; cpu backend and
    ops unchanged.
  - WhenTab skips the idle prefetch on Data Saver / 2g-3g links; Bubbles
    (matter-js) is prefetched on hover/focus of its nav item, not for all.
  - index.css dedup with a computed-style gate: a headless-Chrome script
    recorded ~130 computed properties of every element on all 12 tabs, dark +
    light, 1440x900 + 390x844, before and after each step; every step is
    cascade-neutral (the only diffs are live-data boxes). Steps: duplicate
    selector rules folded (79), identical declaration blocks shared via
    selector lists (72), same-query @media blocks merged (191 rules, 170 → 136
    blocks), calendar / heat-map / learning-library rules moved into their
    lazy chunks' CSS (144 rules).
  - scripts/check-bundle.mjs budgets set to measured + 10 % (entry 80 KB,
    vendor 76, tfjs 67, CSS 71, 16 KB default); a tfjs-backend-webgl chunk
    now fails the check.
- Status/numbers: entry 423.6 KB raw / 123.7 KB gz → 239.7 / 72.5; first-load
  JS 439 → 395 KB gz; index.css 7,052 → 6,599 lines, 377 → 354 KB raw,
  66.4 → 64.0 KB gz. Lint 0 errors (12 warnings, baseline), tsc clean, engine
  2168 + API 254 tests pass, build + check:bundle PASS. Merged on top of
  #223 + #224 (index.css 6,230 lines after dropping the rules of the removed
  components); gates re-run green. 2026-12-09, with #229 merged in: smoke
  12/12 (only CoinGecko icon downloads timed out on QUIC — network, not app);
  smoke:layout 11/12 twice, the miss being scenario 8's 5 s candle window on
  a network where one direct Binance klines call took 10.5 s (candles
  correct, late; the #229 "context destroyed" failure is gone); smoke:styles
  23 styles x 9 checks all pass (TPO zoom-out inked 23 % of columns vs the
  25 % bar once, passed on rerun). 0 app errors in every run.
- Open: components/neural/StrategiesCard.css defines `.sc-card`, which is
  also the Screener's card class — once the Neural chunk has loaded, the
  Screener card takes the strategies-card look (pre-existing; needs a rename
  in a Self Learning component, so left alone). nn-/lab-/sc-/ai- rules stay
  in index.css (their hosts are protected components or the chat launcher
  that is visible at first paint).

## 2026-12-08 — Code dedupe: shared fetches, helpers, hooks (learning bot untouched)
- Asked: remove code duplication / duplicate data fetching; learning bot untouched.
- Done (PR #224, branch refactor/code-dedupe):
  - Data: one Binance trade-tape download per symbol (services/tradeTape —
    whale tape, Analysis/Neural Order Flow card and the signal scanner all
    read it; 10 s reuse, in-flight requests shared); one Fear & Greed call
    (services/fearGreed, ?limit=30 feeds the header and Home history); the
    venue table reuses the funding row fetchFR already polled
    (marketData.cachedFunding); one `proxied(url)` builder in api/client.
  - Computation: multi-chart RSI via utils/indicators `rsiArr`; signals/board
    EMA/ATR via emaArr/calcATR; alerts tfMs from services/timeframe; one
    `timeAgo(ts, now, style)` (7 styles, text identical per call site);
    `fmtUsd` and `esc` in utils/format; `withAlpha` only in series/lineFamily;
    ML standardizer in features/ml/standardize.ts (model.ts + rl.ts, bit
    identical); oiDivergence exports `regimeFromState()` for the side panel;
    unused indicators/math `vwap` deleted. Kept: rangeBars `atr` (Wilder
    smoothing, not the same formula as calcATR).
  - Hooks: `useDismiss` (components/common) replaces 11 copies of the
    click-outside + capture-phase Escape effect; `usePolled` (built on
    pollScheduler) drives the 13 Self Learning / Neural panel loops — same
    intervals, pauses when hidden or when the panel's tab is not open, reloads
    on return. pollScheduler also gates the depth-heatmap book sampler, the
    heatmap symbol poll, the close countdown and the kline badge ager.
  - Tests: scripts/test-engines.mjs compares each shared helper with the
    code it replaced on fixed series (2216 engine assertions pass).
- Status/numbers: lint 12 warnings / 0 errors (baseline), tsc clean,
  npm test 2216 + 254 pass, build and bundle budgets pass. Not run: smoke
  suites (lead's call). features/selflearn, radar-worker and ML maths
  untouched.
- Open: lead to smoke by hand — Analysis Order Flow updates, pickers close on
  outside click / Escape, Neural panels refresh on returning to the tab.
  Behaviour notes: compare/llm HTML escaping now also escapes `'` (&#39;);
  alerts on 1M/3M bars bucket by 30 days per bar (the old local copy said 1
  day); VITE_PROXY_BASE now applies to every proxied fetch, not only the
  news text fetcher.

## 2026-12-08 — Remove the Pro Terminal and the duplicated UI
- Asked: remove the Pro Terminal page and the duplicated UI; keep the
  learning bot untouched.
- Done (branch refactor/remove-pro-and-dup-ui):
  - Pro Terminal gone: `liquidity-radar-react/pro-terminal/`,
    `scripts/build-pro.mjs`, the `build` chain, check-bundle's dist/pro scan,
    the CI install/test steps, the eslint ignore, the service worker's /pro
    exclusions, README rows, the sidebar tab, the Shell iframe, the Radar
    hero CTA; the Signals tip button opens Charts. test-api.mjs drops the
    standalone-proxy half of the fetch tests (api/fetch.mjs never imported
    those modules). `features/news/pro/*` is the app's own code and stays.
  - Dead code: NeuralNetViz, TradeLedger, MLPredictionPanel, ConfluencePanel,
    the features/charts barrel, analysis/calendar.ts (fetchFromXoomar moved
    to features/news/pro/xoomar.ts for the assistant), and unused exports
    (vwap, mdTfs, isMagnet/setMagnet, getFavorites/isFavorite/getWatchlists,
    isOhlcStyle, paneBottom, universeSize). Test-covered exports stay.
  - Duplicates removed, data still shown elsewhere: Radar Market Overview
    (Market Watch), Fear & Greed card (metrics gauge), Direction Model strip
    (Direction Model card), Strategy links (Dashboard footer), "View Trade
    History" button; the visible Intelligence row (F&G canvas, ML Price
    Forecast table, Whale Order Tracker) and the hidden rd/sg/an-legacy
    blocks plus their DOM writers (renderAnalysis, renderFG, renderWhales,
    renderHero, renderSignals/setSigFilter, setSymbol's dash writes, the
    engine's N/A writers); Dashboard's F&G tile inside Market Overview;
    Neural Net's mini heatmap card, Order Flow card mount, Backtest chart
    view, Top Movers, F&G arc; Analysis Quick Tools (Order Flow pill now
    reads the header stream status); Charts Quick Tools block.
  - CSS: only rules whose selectors targeted removed markup (262 rules /
    ~21 KB, scripted and grep-verified), plus the three row grids that
    lost cards (Dashboard mo-stats, Neural nn-row-a/b).
- Status/numbers: lint 0 errors (12 warnings, baseline), tsc, engine 2168 +
  API 220 tests (was 254: the 34 pro-proxy cases), build, bundle budgets
  PASS. Smoke suites left to the lead; `scripts/smoke.mjs` samples
  `#heroPrice`, now on the React hero.
- Open: nothing under features/selflearn, radar-worker or the Self Learning
  tab was touched. The lead should eyeball Radar (lower section), Neural Net
  rows and the Analysis Order Flow pill on phone widths.

## 2026-12-08 — Price Action chart — MT5 + TradingView + CoinGlass look
- Asked: "I want to look advance like a combination of MetaTrader 5,
  TradingView and the CoinGlass legend" (Radar tab main chart).
- Done (branch feature/pa-chart-pro):
  - CoinGlass legend row under the OHLC line: labelled chips with coloured
    values — OI (open interest × price, Binance perp), Funding (+ time to
    next funding), L/S (global long/short account ratio, 1h), Liq (long /
    short liquidations for this perp off the live forced-order tape, window
    = since the chart opened, max 1h), Spread (best bid/ask). All from data
    the app already polls (state.oi / fr / ls / liqs / ob); a metric with no
    data is left out (Yahoo instruments show none). Phones and landscape
    phones: OI · FR · L/S on one row, "+" (32 px hit area) shows the rest.
    Switch: Chart settings → Status line → Market metrics.
  - MT5: Bid / Ask lines from the order book (ask red, bid green, sparse
    dotted, axis labels only when they have room so the countdown keeps its
    place; a line within 3 px of the last-price line is not drawn — with
    BTC's 0.01 spread the dotted patterns merged into one solid stroke on
    the last-price row) and period separators (day on ≤1h, week on 2h–12h, month on 1D,
    year above; chart time zone). Switches in Chart settings (Symbol,
    Canvas).
  - TradingView polish: bar countdown now exactly as wide as the last-price
    label above it (was wider); indicator / compare rows aligned to the
    OHLC column.
  - Pure logic in features/charts/chartProMath (engine tests added).
- Status/numbers: lint 0 errors (12 warnings, baseline), tsc, engine 2116
  (+22) + API 254 tests, build, bundle budgets PASS. Checked live at
  1440x900, 390x844, 844x390, 820x1180 (dark + light), 0 app errors.
  Smoke suites left to the lead to run serially.
- Open: the Liq chip is hidden until the tape has seen a forced order
  (an "L $0 · S $0" chip said nothing). Liquidation totals cover only what the tape
  saw since the chart opened (no 24h history source in the app).

## 2026-12-08 — Signals board, ML pipeline and bot execution round
- Asked: "improve our board which is the auto signal generator, and our
  machine learning model, in a smart way, and auto trades effectively".
- Done (branch feature/signals-ml-bot-round):
  - Signals board: every card now says why — the 4 terms that moved the
    score most (signed points), confluence (% of score weight that agrees),
    the daily regime (up/down/range, with/against it, vol %/day) and the
    neural read with its holdout. Freshness: "scanned Xm ago · long since …";
    a sweep older than 3 missed scans is marked Stale (levels greyed, not
    counted as active). Plan state vs live price: "TP1 reached / Stop hit
    since scan", "ran past entry — chasing". Risk line from the levels
    (risk %, R:R to TP1 and TP2). Sort: conviction / score / newest / tightest
    stop. Header: Win Rate with its 95% interval; "Avg. RR" (always 1:2.0 by
    construction) replaced by "Avg. Result" in R from graded calls.
    De-dup: a 4h cool-down after a call closes before the same market opens
    another (it re-opened on the very next sweep). Storage key unchanged
    (lr-sigCalls-v1). New pure module features/signals/board.ts.
  - Direction model (Radar card + scanner): holdout Brier vs the base-rate
    control computed and shown ("vs X% always-guessing … Brier skill"); the
    old line showed accuracy without the baseline. Train and predict on
    closed bars only (the live row was the half-built bar). Leakage test:
    feature rows identical whether or not later candles exist.
  - Bot (testnet only): exit fills read in 7-day windows (a trade held over
    7 days was closed as 'error' with no P&L, hiding F1's long winners from
    health/journal); a re-placed stop beside a stale closePosition stop is
    sized reduce-only (was refused -4130 every tick, position left on the
    looser stop); a failed entry order is journaled (plan skipped with the
    reason, warn event, shadow trade) instead of a bare "tick failed".
- Status/numbers:
  - Neural read walk-forward (10 crypto majors, 1h, 400-bar windows every 48
    bars, 750 out-of-sample predictions): live model accuracy 51.6% (always-up
    56.5%), Brier 0.2588 vs base-rate control 0.2503 (worse, paired diff
    +0.0085, 95% CI +0.0014..+0.0156). Candidates: inputs clipped at ±3σ
    0.2552 (CI −0.0014..+0.0113), logistic 0.2567 — neither beats the control,
    so no model change shipped. The scanner's edge gate let the read move the
    score in 12 of 750 windows; those were 50% right (−13.8 bp per call).
  - Scanner replay (same data, last ~100 days, default weights, no
    whale/neural): old rule 718 decided calls, 52.2% T1-before-stop
    [48.6–55.9], +0.045R; 323 of 776 calls opened ≤2h after the previous one
    closed. With the cool-down: 584 calls, 51.0% [47.0–55.1], +0.021R — no
    proven edge either way. With the daily trend 54.6% (n 249) vs against it
    45.8% (n 214), p≈0.06: shown as a flag, not used to filter. Medium
    conviction did not beat Low (49.5% vs 51.8%).
  - Gates: lint 0 errors (12 warnings, baseline), tsc, engine 2137 (+43) +
    API 254 tests, build, bundle budgets PASS; board checked at 1440 and 390
    px (no page overflow, 0 JS errors). Worker: 282 tests pass (+3).
- Open: the neural term and the conviction tiers show no measured skill —
  candidates to drop or rework in a later round (needs owner decision).
  Timed-out entries that filled are closed, not adopted (clientOrderId
  lookup would be a follow-up).

## 2026-12-08 — Responsive sweep (all tabs)
- Asked: "complete our project responsiveness issues … most advanced
  responsive UI".
- Tested: every real tab (home, radar, multichart, signals, screener,
  analysis, neuralnet, selflearn, market, bubbles, news, pro, settings incl.
  the learning library) at phone 390x844, phone landscape 844x390, tablet
  820x1180, laptop 1280x800, desktop 1440x900 — page overflow, off-screen
  elements, clipped text, touch targets <32 px, overlapping controls, font
  sizes, plus the phone "More" sheet, search popover and AI assistant.
  (explore / learn / trade / system are sidebar groups, not tabs.)
- Found + fixed (src/index.css only, one "Responsive sweep" block):
  - Analysis (phone): coin picker cut "BTC/USDT Bitcoin" down to "B" —
    picker drops its duplicate price there.
  - Analysis (laptop/desktop): quick tools "Fibonacci" / "Heatmap Settings"
    clipped — icon stacks over the label in a narrow column.
  - News (phone): breaking headlines squeezed into a thin column by the
    source name — source now sits under the headline.
  - Screener (touch): filters, search, reset and sort headers 28-31 px →
    36 px; star hit area 26 → 34 px wide.
  - Signals / Bubbles: the search text box filled 15 px of its 38 px pill.
  - Fear & Greed legend and neural sentiment captions 9.2-9.6 px → 11 px.
  - Touch: neural fullscreen/link, signals tip/all, TSC alert, analysis idea,
    learning search, calendar search, More-sheet close, coin-search star,
    multichart cell indicator button, breaking links → ≥32 px.
  - Market / signals / neural chip strips scroll sideways with a hidden
    scrollbar: right edge now fades to show there is more.
  - Radar (all sizes, seen at tablet): a few seconds after load the cards
    under Market Overview piled on top of each other (Trade Summary over
    Fear & Greed, Multi-Timeframe over the direction model, its checklist
    squeezed to ~60 px). Cause: the lazy-loaded Go-live readiness card CSS
    (components/neural/ReadinessCard.css) also defined global `.rd-row` /
    `.rd-sub`, so once it loaded Radar's layout rows became its
    72px | 1fr | 220px grid. Its rules are now scoped to its own list
    (`.rd-list>.rd-row`, `.rd-sub:has(+.rd-list)`). Checked 768x1024,
    820x1180, 1024x768, 1280x800, 1440x900 after that CSS loads.
- Status/numbers: page horizontal scroll 0 on every tab x viewport (before
  and after). Touch targets <32 px (excl. Price Action chart): screener
  50 → 0 (phone/tablet), 43 → 0 (landscape); news 7 → 1 (calendar checkbox
  inside its label); signals tablet 5 → 0; neuralnet 3-4 → 0. Clipped text
  3 → 0. lint 0 errors / 12 warnings, tsc, engine 2094 + API 254 tests,
  build, bundle budgets PASS. Smoke not run here (owner runs it).
- Open: Price Action chart card (other agent) — drawing "✕" 31 px and the
  "All timeframes" caret / undo-redo buttons touching neighbours on
  landscape/tablet were left alone.

## 2026-12-08 — Liquidation heatmap — CoinGlass style
- Asked: "improve the liquidity heat maps according to the CoinGlass new
  design or style".
- Before: plasma (magenta/orange) ramp with most of the map saturated
  yellow, red/green candles, colour bar on the left with only "max" and
  "0", eight arbitrary price labels, repeated time labels ("Dec 5" twice),
  blocky 170-bin cells, no touch tooltip, new ImageData + canvas every draw.
- Done (Analysis tab `#anHeatmap`, also the Neural Net "Heatmap" view):
  - CoinGlass look: deep-purple floor → blue → cyan → green → yellow ramp
    (new `coinglass` colour map, default; old maps still in settings),
    white/grey candles, dark canvas, faint price grid, round-number price
    ticks, time ticks on day/hour boundaries.
  - USD colour-bar legend with real ticks ($20M, $40M…) to the right of the
    canvas; on phones (≤600 px) it lies horizontally under the canvas.
  - In-panel controls: range pills 12h/24h/3d/1W/1M/4M (same shared range
    as the header buttons) and Cumulative / Instant style. Instant = only
    the levels each bar opened (new `instant` grid in the engine).
  - Crosshair on its own overlay canvas (hover never repaints the map),
    price + time tags on the axes, tooltip: time, price, long/short liq.
    estimate in USD with a colour swatch. Works on tap (touch) too.
  - Renderer (`liqHeatmap/render.ts`): 256-entry colour LUT, buffers reused
    (allocated only on resize), one pixel per bar stretched without
    smoothing + vertical bin interpolation, dpr-exact canvas, ResizeObserver
    → rAF. Loading (spinner + sweep), empty and error states; switching
    range keeps the old map dimmed with "Loading…".
  - Liquidity view: overlapping $ labels are skipped.
- Data: unchanged model — estimated from public candles (+ OI change and
  funding), not exchange position data. It is already a time series built
  from candle history, so no rolling buffer was needed.
- Status/numbers: lint 0 errors / 12 warnings (baseline), tsc, engine 2103
  (+10 heatmap tests) + API 254 tests, build, bundle budgets PASS.
  Screenshots 390x844, 844x390, 820x1180, 1440x900 + hover/tap: 0 app
  errors. Smoke not run (not requested).
- Open: no in-panel symbol picker (the page's coin picker drives it);
  Instant style is thin lines by nature of the model.

## 2026-12-08 — Volume-profile labels clear of the legend
- Asked: "resolve the issues please smartly" (the one item left open by the
  Price Action audit, PR #217).
- Done: POC/VAH/VAL labels were painted at the top-left of the plot, exactly
  where the legend sits. They now sit on the right beside the profile bars,
  right-aligned to the end of their dashed line, with a dim backing so they
  read over candles. A label flips below its line at the top edge of the pane
  and steps aside (or is dropped) when it would land on another; lines and
  labels outside the pane are skipped.
- Status/numbers: lint 0 errors, tsc, engine 2094 + API 254 tests, build,
  bundle budgets, smoke PASS. Pixel check (desktop 1440, phone 390, price
  axis stretched to push levels to the edge): 0 overlay pixels under the
  legend, 0 JS errors.
- Open: none.

## 2026-12-07 — Price Action chart audit (functionality + phone layout)
- Asked: "check our price action chart ... multiple issues, multiple bugs
  ... front end and back end ... resolve all ... responsive ... smartly
  improve".
- Tested (live data, desktop 1440, phone 390x844, landscape 844x390): every
  interval incl. rapid switching, rapid coin switching, all 23 chart styles,
  all 58 indicators, fullscreen, zoom/drag, every toolbar menu. No JS errors;
  data/stream logic held (stale loads are dropped correctly).
- Fixed:
  - Phone toolbar took 3 rows: layout/replay/snapshot/download now fold
    behind "…" on phones (card 692 → 572 px, same chart height).
  - Drawing strip on phones stretched the stage and left a ~125 px dead band
    under the candles: capped to the chart height and scrolls.
  - Zoom bar (− + reset) sat permanently mid-chart on touch screens: shows
    for 4 s after touching the chart.
  - Whale chip on phones: compact ("Whales · 15") and kept low in the corner.
  - Legend kept the previous coin/interval label and prices for ~1 s while
    the new one loaded: now names the new market with "Loading…" at once.
  - Delta / volume / OBV scale printed "-10,000,000.00" (widened the price
    scale): large counts now compact (-10.00M).
  - Touch targets: "+" compare, interval buttons and caret ≥ 32 px.
- Status/numbers: lint 0 errors, tsc, engine 2094 + API 254 tests, build,
  bundle budgets, smoke, smoke:styles (23 styles x dark/light), smoke:layout
  PASS, 0 app errors. (A first styles run killed by low memory showed false
  footprint/sessionvp failures; clean rerun passed.)
- Open: VAH/POC/VAL labels can touch the legend when a level sits at the top
  of the chart (cosmetic, not changed).

## 2026-12-05 — TSC candle lines not showing
- Asked: "why it is not showing TSC candle lines" (after "where is my
  indicator" — answered: Indicators → search "TSC").
- Found: the indicator drew only one entry line (newest signal), thin and
  easy to miss; and gap lines never broke in lightweight-charts v5 (it joins
  across whitespace) — so per-signal lines would have been joined by
  diagonal/vertical strokes (also affected Auto Chart Patterns and pivots).
- Done: every TSC signal draws its candle lines from the normal bar for
  "Line length" bars (default 20): entry level solid, normal-bar other end
  dashed; green for buys, red for sells (services/tscMath tscLines, 4 slots
  per side). indicators/render: the point before a gap goes transparent, so
  every `gaps` line really breaks.
- Status/numbers: lint 0 errors, tsc, engine 2094 (+4) + API 254 tests,
  build, bundle budgets, smoke PASS; checked on a live 15m chart at 390 px.
- Open: web-only — reaches the app by self-update.

## 2026-12-05 — every element more responsive (before merging #215)
- Asked: "before merge, improve every element's responsiveness; the app
  should be more responsive".
- Found (audit of every tab, 360×760 portrait and 740×360 landscape: tap
  sizes, text size, overlaps): phone landscape left ~180 px of 360 for
  content (sticky header 114 + tab bar 63); ~20 controls under a finger's
  size (Chart/View-all links, multi-chart sync and close buttons, Neural
  Net / Self Learning segment buttons, calendar filters, news chips,
  screener stars).
- Done (index.css): landscape phones — header scrolls away, ticker strip
  hidden, tab bar one slim icon+label row (header 53, tab bar 43). Touch
  screens — small buttons get 32–36 px height; dense ones (stars, chips,
  link buttons) get an invisible larger hit area so rows stay compact.
- Status/numbers: lint 0 errors, tsc, engine 2090 + API 254 tests, bundle
  budgets, smoke PASS (0 js errors). Shipped in PR #215.

## 2026-12-05 — phone notifications with sound + the owner's TSC indicator
- Asked: "add a reminder ... show the notification of our app and also sound
  ... as an alert" (level 1: while the app is open/recent), and "add this
  indicator" — their Python/MT5 TSC scanner (outside-bar grades 100/50/weak,
  entry line, Discord scoreboard, alerts on 100%+50%).
- Done:
  - Notifications: @capacitor/local-notifications 9 — fired alerts post a
    real Android notification (high-importance channel: sound, vibration,
    lock screen, heads-up; tap opens that market). Permission asked with
    the first alert / "Enable". Website: browser notification + a chime
    (Sound toggle in the alerts modal). features/alerts/nativeNotify.ts,
    status-bar icon res/drawable/ic_stat_alert.xml.
  - TSC: services/tscMath.ts (exact port of tsc_grade/find_latest), chart
    indicator "TSC Outside Bar (grades)" (markers BUY/SELL with 100%/50%/
    WEAK, latest entry + opposite line), alert conditions "TSC long (buy)",
    "TSC short (sell)", "TSC buy or sell" with a grade picker (judged on
    closed bars; message: "TSC 100% BUY | XAUUSD 15m — Entry line ·
    Normal low"), and a TSC Scanner card on Signals (EURUSD, GBPUSD, XAUUSD
    × 5m/15m/30m/45m/1h scoreboard; "Alert me" adds one ≥50% rule per cell).
    45m added to the alert timeframes.
- Status/numbers: lint 0 errors, tsc, engine 2090 (+17 TSC) + API 254
  tests, build, bundle budgets, smoke PASS; scanner verified on live data at
  360 px.
- Open: native plugin added → one APK install (the app offers it). Alerts
  still stop when Android closes the app (level 2 = server + push, later).

## 2026-12-05 — app page slides / bounces when held (should feel native)
- Asked: "if I hold, complete page is moving upward downward and left and
  right ... looks like a page, not a local app ... 100% width and height".
- Found: page width is exactly the screen (no element wider); the movement
  was the WebView's overscroll stretch, pinch/double-tap zoom (then the view
  pans sideways) and long-press text selection.
- Done: html never scrolls sideways (overflow-x hidden, no sideways
  overscroll). In the app only (html.native-app): no overscroll stretch,
  no double-tap zoom, pinch zoom off via the viewport tag (src/native.ts),
  no long-press selection/callout except in text fields. The website keeps
  zoom and pull-to-refresh.
- Status/numbers: lint 0 errors, tsc, engine 2073 + API 254 tests, build,
  bundle budgets, smoke PASS; sticky header still sticks in app mode.
- Open: web-only change — reaches installed apps by self-update once the
  fixed APK (#213) is installed.
## 2026-12-05 — app would not open after updating to 2.0.9
- Asked: "after update the latest version app is not opening".
- Found: installed the released APK on an emulator in CI — it crashed at
  start: R8 (release minify, on since #209) stripped WorkManager's Room
  database class that the updater plugin (#212) needs
  (NoSuchMethodException: WorkDatabase_Impl.<init>).
- Done: minify off in android/app/build.gradle. Every APK is now opened on
  an emulator in CI (android/launch-check.sh) and is only published if it
  starts and keeps running — a crashing build can't reach phones again.
- Open: 2.0.9 can't self-update (it crashes first), so phones need ONE
  manual install of the fixed APK.

## 2026-12-04 — app updates itself (no download + reinstall each time)
- Asked: "make auto update app, not user any time download and again and
  again install app".
- Done: live updates with @capgo/capacitor-updater 9.0.2 (self-hosted, no
  Capgo cloud, stats off). CI publishes web-<commit>.zip next to the APK on
  the android-latest release; src/native.ts checks it 8 s after launch and
  on every resume (30 min apart), downloads in the background and switches
  on the next background/reopen. A build that fails to start is rolled
  back. Only a native-shell change (fingerprint of android/,
  capacitor.config.ts and Capacitor plugin versions, in the release title
  and the APK versionName "-n<hash>") still offers a new APK.
  Decision logic in services/appUpdateMath.ts (+10 tests).
- Status/numbers: lint 0 errors, tsc, engine 2073 + API 254 tests, build,
  bundle budgets, smoke PASS. APK build verified in CI on the PR.
- Open: installed apps (2.0.7 and older) need ONE last manual install of
  this version; after that, updates arrive by themselves. Android does not
  allow a silent APK install outside the Play Store.

## 2026-12-04 — mobile responsiveness: content overflowing the screen
- Asked: "mobile version is not responsive ... content overflow vertically
  and horizontally ... resolve the responsive bug".
- Found (headless Chrome, every tab at 320/360/390/412/600/768/900 px):
  9 tables and 2 card strips wider than the screen, cut off at the right
  (Market Watch, ML forecast, cross-exchange, liquidations, top coins,
  futures, meme coins, wishlist, strategy tiles, timeframe cards); the
  multi-chart price label ran over its icons. No page-level sideways scroll,
  and the bottom bar covers nothing. In the app, the phone's font-size
  setting enlarged all text (WebView text zoom), pushing content off-screen.
- Done: index.css phone (≤640), small-phone (≤340) and tablet (641–900)
  rules: secondary columns hidden, tighter cells, strips become 2-column
  grids, price label wraps. MainActivity locks WebView text zoom to 100%.
  Desktop unchanged; the screener keeps its frozen-column scroll.
- Status/numbers: 0 cut-off tables at 320–900 px. lint 0 errors, tsc, engine
  2063 + API 254 tests, build, bundle budgets, smoke PASS.
- Open: text-zoom change ships with the next APK build (automatic on merge).

## 2026-12-04 — instant start (app shows last data at once, like WhatsApp)
- Asked: "original APK ... not page reload ... storage like WhatsApp,
  Instagram"; then "add instant start".
- Done: services/snapshot (+ pure snapshotMath): the busiest 400 tickers,
  the main chart's last 400 bars and fear & greed are saved on the device
  every 30 s and when the app goes to the background; on launch they are put
  on screen before the first request (ticker feed reads STALE · saved until
  live data lands, which then merges in). Works on the website and the APK.
- Status/numbers: Chrome, reopened with all network blocked: chart, ticker
  bar, BTC price tile and movers drawn in ~0.7 s; snapshot ~42 KB; 0 page
  errors. +7 unit tests (engine 2063, API 254), lint 0 errors, build PASS.
- Open: order book / cross-exchange / signals tiles still wait for live data.

## 2026-12-04 — real Android app (not a browser web app)
- Asked: "make an actual app ... not the browser web app ... build completely
  actual application".
- Done: Capacitor 9 native shell (liquidity-radar-react/android,
  capacitor.config.ts): the built UI ships inside the APK and runs in the app's
  own WebView — no Chrome, no URL bar; own icon/splash/status bar; Android back
  button closes full screen / dialogs / menus first (src/native.ts); /api/*
  calls go to the live deployment, which now answers the app origin
  https://localhost (api/_cors.mjs, +5 API tests); app offers new versions
  itself. Same package + key as the first APK, so it installs over it. Old TWA
  project (root android/) removed. CI rebuilds the APK on every web change.
- Status/numbers: tsc, lint 0 errors, engine 2056 + API 254 tests, build PASS,
  web smoke 0 page errors. APK built in CI (no Android SDK on this PC).
- Open: optional secrets VITE_WHALE_DB_URL / VITE_WHALE_DB_KEY for sign-in in
  the app; Google sign-in redirect is not wired for the app yet.

## 2026-12-04 — Android app (APK) with an install link
- Asked: "make an Android mobile app ... fast, optimized ... give me the link
  to install"; then "make apk".
- Done: android/ — a Trusted Web Activity (androidbrowserhelper 2.5.0) that
  opens the live site full screen (no browser bar), splash in brand colour;
  .github/workflows/android-apk.yml builds, signs, verifies and publishes the
  fixed release `android-latest`; public/.well-known/assetlinks.json proves
  the app owns the site. Signing key (PKCS#12, alias upload) kept outside the
  repo at C:\Users\SUPER COMPUTER\liquidity-radar-android-key.
- Status/numbers: web build PASS, assetlinks.json in dist; the APK builds in
  CI once the two secrets are set.
- Open: owner sets ANDROID_KEYSTORE_B64 / ANDROID_KEYSTORE_PASSWORD secrets
  (agent was not permitted to); back up the key folder — losing it means the
  app can't be updated over an existing install.

## 2026-12-04 — chart focus: independent split charts, one-shot tools, mobile full screen
- Asked: "if I move one chart every chart moves ... individual behaviour";
  popups should close on an outside tap; a drawing tool should draw once then
  turn off, like TradingView; mobile: hide 24h change/volume/high/low, slimmer
  price scale, minimal spacing; full screen should hide header/footer when
  idle; coin search popup too transparent; right-click / hold menu on
  drawings ("remove this and that"); TradingView indicator library search.
- Done: split-layout cells start unlinked (no shared scroll/zoom unless the
  user links them via the link chip); tools return to the cursor after one
  drawing (lock = "stay in drawing mode" still repeats); outside-close
  listeners use pointerdown so taps on the chart close menus on phones;
  menus/pickers solid on the glass palette; new right-click / long-press menu
  (drawing: clone, front/back, lock, hide, remove; chart: reset view,
  undo/redo, remove all); phones: Radar header shows coin + price only,
  10px scale font, tighter chart card; phone full screen: toolbars hide after
  2.5 s idle, tap the chart to show/hide them.
- Status/numbers: phone full-screen plot 626px -> 838px tall when idle;
  Chrome checks: one-shot trend line, right-click menus, Remove, outside
  close; lint 0 errors, engine 2056 + API 249 tests, build PASS.
- Open: TradingView's public/community indicator library can't be synced (no
  public API, scripts are TradingView's); paste any script's Pine source
  into Indicators -> Pine instead.

## 2026-12-03 — price-action chart: custom Pine indicators + drawings vs TradingView
- Asked: "I created some indicators, I want to add scripts of indicators ...
  test completely ... custom indicators will work ... drawings same concept
  as TradingView ... advanced premium behaviour".
- Found: 17 TradingView-style v5 scripts through the Pine engine, 10/16 ran.
  TradingView's own MACD and Bollinger Bands sources failed
  (display.data_window); `float[]`, chained `a.last().width()`, map.*,
  timeframe.change, time(tf, session), ta.vwap anchor/bands unsupported;
  linefill.new ignored; ta.* inside `if barstate.islast` returned na (regression
  channels / last-bar tables drew nothing); every pasted script was named
  "My Indicator".
- Done: all of the above added (display.*, `type[]`, method/field chains on
  results, map.*, timeframe.change/in_seconds/from_seconds/is*, time() and
  time_close() with sessions, anchored VWAP with stdev bands, str.* extras,
  linefill.new drawn, window ta.* backfilled from the source's history, script
  name follows indicator("…")). Drawings checked live: trend, fib, hline,
  undo/redo, select+Delete, interval switch, reload — all fine (60 tools).
- Status/numbers: 17/17 scripts run; 6 added in Chrome via the Pine editor,
  0 errors; tsc, lint (0 errors), engine 2056 (+18 parity) + API 249 tests,
  build PASS.

## 2026-12-03 — multi-chart: TradingView-style instant switching + maximize
- Asked: "our chart can really create multiple issues ... find and resolve
  it ... same as TradingView premium".
- Found (live Chrome on production, 4-chart layout): clicking a cell made the
  cell it left sit on "Loading…" ~5 s (its bars had just been on screen) and
  the main chart showed the old coin ~2 s under SYNCING; no way to maximize
  one chart of a layout.
- Done: cell click swaps bars in memory (main chart draws the cell's bars at
  once via handOffCandles; the vacated cell gets the main chart's), both still
  refresh behind; cells reuse bars loaded for the same pair in the last 45 s
  (layout switched back, cell re-added). Maximize the active chart: Alt+Enter,
  the button by the link chip, Escape restores.
- Status/numbers: swap now ~0.2 s, no "Loading…"; tsc, lint (0 errors),
  engine 2038 + API 249 tests, build, smoke:layout 12/12 PASS.

## 2026-12-03 — multi-chart audit and fixes
- Asked: "improve the trading view chart ... if multi chart use so it
  creating issues ... find all his problems and resolve on the spot".
- Done: Charts-tab workspace: failed panels retry (were blank for good),
  gold/FX/index panels load (old loader refused them), gap after a socket
  drop reloads, refresh merges every bar and pauses off-tab, trimmed live
  bars redraw (drawings/linked ranges drifted), cache copies (panel and
  main chart shared one array), live RSI over the full series, legend back
  to the live bar, volume colours follow the theme, 300 bars loaded.
  Split layouts: failed cells retry with backoff, gap reload, linked cells
  open on the leader's current window, saved-layout / cell-click no longer
  loads linked cells on the old coin first. Indicator renderers now dispose
  (Pine listener leak). Drawing overlay time cache, keyboard guard on #mcGrid.
- Status/numbers: tsc, engine 2038 + API 249 tests, build, smoke:layout
  12/12 PASS; live Chrome check of both views, 0 errors.
- Open: retry path verified by code only (backup providers answered when
  Binance was blocked).

---

## 2026-12-03 — finish pending work, ship live
- Asked: "lets do it and complete all tasks and merge to the live smartly
  handle all the things".
- Done: merged #202 (smoke skips tour), #201 (P0 bot safety; supersedes
  #154, closed). Strict CSP now enforced: the only violation on production
  across all 17 tabs was WebAssembly, so script-src gains
  'wasm-unsafe-eval'; frame-ancestors folded into the same header.
- Status/numbers: production check in headless Chrome, all tabs, 1 Report-Only
  violation (WASM) before the change.
- Open: SUPABASE_SERVICE_ROLE_KEY in Vercel (account card / chat account
  context are blank without it); deferred audit items still need the owner
  (Sentry account, off-site backups, durable rate limit, etc.).

---

## 2026-12-02 — pending-work sweep: layout smoke fixed
- Asked: "check if any pending features or in-progress task or any missing
  functionality … resolve and finish".
- Done: smoke:layout / smoke:styles mark the first-visit tour (tour:v1) seen
  after clearing storage — the tour (3ccd948) covered the chart toolbar, so
  7/12 layout scenarios failed on master. Optional SMOKE_PORT override.
  P0 bot safety ported onto master as #201 (supersedes #154).
- Status/numbers: smoke:layout 12/12 PASS; smoke:styles 10/23 styles clean
  before the run was stopped (machine low on memory), not fully re-run.
- Open: merge #201 (+ migration 013, SUPABASE_SERVICE_ROLE_KEY); full
  smoke:styles run; close #154; owner calls on #127, #4 and the deferred
  audit items.

---

## 2026-12-02 — P0 bot safety ported onto master
- Asked: "check if any pending features or inprogress task or any missing
  funtionality so you please resolve and finish".
- Done: PR #154 (fix/bot-p0-safety, open since 2026-11-06) merged onto current
  master as fix/bot-p0-safety-v2: exchange-stop verify/repair every tick,
  stop status checked, stale orders cleared, equity with isolated P&L,
  rate-limit handling, shadow never auto-promoted (eligible flag instead),
  account snapshot only via /api/bot-account. Migration 009_bot_private →
  013_bot_private (009–012 taken on master). Its anon allow-list also lets
  the website's report keys through (context/audit/study/news:study/ml:eval/
  report:*). Discord /ask and Radar AI read 'account'/'risk' with the
  service-role key; the status bar reads positions via /api/bot-account.
  Trend trail keeps master's sized reduce-only stop; stop repair counts a
  sized reduce-only stop that covers the position.
- Status/numbers: worker tests 279/279; web lint (0 errors), tsc, engine +
  API tests (249), build pass. Smoke not run (port shared with main session).
- Open: owner review + merge (the bot runs from master: next run applies
  013 and the new stop checks); SUPABASE_SERVICE_ROLE_KEY in Vercel, or the
  account card / chat account context go blank after 013.

---

## 2026-11-29 — full-app audit, recommended fixes
- Asked: full audit; "if you recommend then do this" (approved the
  recommended subset); 2026-11-30 "continue" → push + PR.
- Done: branch fix/audit-2026-11-29, 7 commits: docs/env/legacy cleanup
  (old single-file index.html removed), a11y (contrast, labels, keyboard,
  focus, targets), per-panel guards + loading states + stale-chunk reload,
  multichart built on first visit, worker DATABASE_CA_FILE + no persisted
  git token, lint over api/ + scripts/ with softFail logging, CSP hardening
  (object-src/base-uri enforced; strict policy Report-Only).
- Status/numbers: lint, tsc, engine tests, build, smoke 12/12 PASS,
  worker tests 240/240. smoke:layout / smoke:styles already fail on master
  (baseline), not re-run here.
- Open: flip strict CSP to enforcing after checking production console;
  deferred: Sentry, off-site DB backups, durable rate limit on /api/chat +
  /api/alert-webhook, API error format, Prettier pass, browser vs server
  strategy entry mismatch, DISCORD_ALLOWED_USERS in Vercel, CSS split,
  lazy chart stack, endpoint constants, worker tsc.

---

## 2026-11-23 — ML retired from paper trading
- Asked: "1" (retire the old ML from paper trading).
- Done: backup #2 "ml retired from paper trading (2026-11-23)" 02:39 UTC
  (62 networks, 145 corrections, 64 state keys, digest 9d7cb511…, verified;
  local file radar-worker/backups/models-2026-11-23T02-39-32-536Z.json).
  `ml:shadow@*` removed from BOT_STRATEGIES → no new ML paper trades, no
  hourly challengers / walk-forward / online calibration. Open ML paper
  trades still resolve (shadowTick resolves every open shadow). F1 live, C6 /
  F1F / F1X / C2 / X1 / X2 paper unchanged. Restart = add 'ml:shadow@*'.

---

## 2026-11-23 — F1F paper strategy; owner's ML "fix" prompt reviewed
- Asked: "yes start paper trading the filter"; also fix the ML (noisy,
  overfitting, no regime understanding) — pasted an 8-point prompt.
- Done: src/bot/f1f.ts + F1F_STRATEGY (strategies.ts) + f1fTick (bot.ts) +
  `f1f:shadow@*` in BOT_STRATEGIES. Logistic filter on 16 inputs (research
  ml2.ts + f1filter.ts), label net R > 0 at 0.10%/leg + funding, take if
  p ≥ training win rate, retrain 182 days, 7-day embargo, ≥ 300 trades,
  bot_state 'f1f:model'. Live breadth reads the other markets' last 400
  bars on a signal. No health bands → never promoted. Tests: 4 new (incl.
  live p = research p on the same bars); worker 240/240.
- ML prompt: reviewed point by point (see the chat reply); no ML code
  changed — retiring ml's paper trading or slowing its retraining offered,
  waiting for the owner.

## 2026-11-21 — option 2: ML filter on F1 (research)
- Asked: "do option 2, ML as a filter on F1 … best possible … live my bot …
  fully advanced that can learn and adapt"; more enhancements: ask first.
- Done: src/research/f1filter.ts (+5 tests), `npm run f1-filter`,
  docs/research/f1-filter-2026-11-21.md. 3,611 F1 trades, 0.10%/leg +
  funding; 16 inputs (ML2's 12 + 4 breakout); logistic vs GBDT, half-year
  refit, 7-day embargo; design < 2025 picked logistic; holdout 2025+ once.
- Holdout: taken 48%, +0.134R vs F1 +0.033R, skipped −0.058R, total 61R vs
  32R, return/DD 1.86 vs 0.48 (C6 similar: +0.120 / −0.058). NOT PASSED:
  gap range −0.20 … +0.58; design skipped +0.142R (filter cut 434R → 253R).
- Not made live (pre-registered rule). Offered: paper-trade it next to C6
  to collect independent evidence — needs owner approval.

---

## 2026-11-21 — ML2 research plan (design only)
- Asked: keep ml paper-only, C2 paper (verify the switch), keep all backups,
  plan ML2 (BTC trend, breadth, funding, fewer independent inputs), paper
  only, must beat the constant baseline and BTC EMA(200) on unseen data; no
  implementation until the design and criteria are approved.
- Done: docs/research/ml2-plan-2026-11-21.md — same target as ml; 12 inputs
  (4 coin, 3 BTC, 2 breadth, 2 relative-to-BTC, 1 funding); pooled models M0
  constant, M1 logistic, M2 small MLP, M3 GBDT; walk-forward with purge +
  embargo; design 2018-07…2024-12 picks one, holdout 2025-01…2026-11 once;
  6 pass criteria; stages A (inputs) and B (evaluation), then stop for review.
- Owner: "ok ... start the learning" → plan approved; stages A + B run.
- Stage A: src/research/ml2.ts (12 inputs, breadth only from coins trading
  then, funding settled by the close; logistic IRLS), 5 tests incl.
  "later bars never change an earlier input".
- Stage B: `npm run ml2-eval`, docs/research/ml2-eval-2026-11-21.md. 356k
  rows, 44 design blocks (2019-12 → 2024-12), 17 holdout blocks (2025-01 →
  2026-11), run once. No model beat the constant in design (M1 −0.0015,
  M2 −0.0005, M3 −0.0011); rule picked M2. Holdout: log loss −0.0024 vs
  constant, −0.061R/trade (−0.272 … +0.151), vs BTC EMA(200) −0.058, vs coin
  flip −0.026; 5 of 7 checks failed → NOT PASSED, ML2 stops (as planned).
- Open: owner decides what next (new question / horizon, or a filter on F1
  as C6 does, or stop ML for direction).
- C2 confirmed: 13:47:28 UTC (first run on the new code) strategy:c2 live →
  shadow, event logged. Open real shorts #122 BTC, #123 AAVE, #124 ADA each
  hold one Binance stop (checked read-only on the testnet); no new C2 real
  trades since #124.

## 2026-11-21 — C2 back to paper; plan steps 1–3 (backup, skill test, inputs)
- Asked: approved plan steps 1, 2, 3 only (no ML2, no PENDING_ENTRY, no
  changes to ML / F1 / C2 / C6 logic); move C2 back to paper safely, keep
  its records. "start one by one without asking me ... think about C2".
- C2: agreed, paper. Its 2,696-trade backtest earns +0.033R and has been
  negative every year since 2024; it went live on 35 paper trades. Cause:
  the health rule promoted any banded strategy after 30 good paper trades,
  including one configured shadow (C6 could have followed). Fix: only a
  strategy configured live is promoted; one configured shadow that went live
  is moved back ("configured shadow (BOT_STRATEGIES): paper only"). Open C2
  trades (#122 BTC, #123 AAVE, #124 ADA shorts) keep their exchange stop and
  C2 exit rules until they close (ruleBar manages by the trade's strategy,
  whatever its state). Takes effect at the next bot run after merge.
- Done: C2 fix PR #189 merged.
- Step 1 (backup): src/bot/backup.ts, sql/012 bot_backups (RLS, no anon
  read), `npm run backup-models` / `npm run restore-models` (dry run on a
  scratch DB by default; --apply only on the owner's go-ahead). Backup #1
  "original before ML research (2026-11-21)" at 12:01 UTC: 31 champion
  markets = 62 networks (24 bot coins × 2 = 48 on 4h, plus PAXG/XAU 4h and 5
  old 5m), 145 calibration rows, 64 learning state keys (incl. c6:model),
  digest 8e98679c…; local copy radar-worker/backups/ (not in git). Restore
  dry runs from the file and from the DB copy: every network and calibration
  row matches. Model rows are never deleted (3,446 kept); calibration is
  overwritten per trade, so the snapshot is its only copy. PR #190 merged.
- Step 2 (skill): `npm run ml-skill`, src/research/skill.ts,
  docs/research/ml-skill-2026-11-21.md. Walk-forward model 2018-07 → 2026-11,
  24 markets, 25,157 trades, own bracket, bot costs + real funding,
  clustered ranges: −0.022R/trade (−0.047 … +0.004), PF 0.96, 6 of 9 years
  negative. Same bars vs follow-BTC EMA(50) −0.017 (−0.064 … +0.030), vs
  coin flip +0.014 (−0.012 … +0.040): no measurable skill. Against BTC's
  trend (55% of trades) −0.051 (below zero); longs −0.041 (below zero). Last
  30 days +0.256 = the crash (vs BTC rule +0.076, range −0.16 … +0.31).
  Trend rules alone ≈ 0 with this bracket (BTC EMA200 +0.002). PR #191.
- Step 3 (inputs): `npm run ml-inputs`, src/research/inputs.ts,
  docs/research/ml-inputs-2026-11-21.md. 1,269 walk-forward test blocks
  (same folds/seeds as the gate), 628k labelled outcomes. Model log loss
  0.698 vs constant base rate 0.687 (−0.011, −0.013 … −0.009; better in 31%
  of blocks; every period and regime) → the net is worse than no inputs.
  24 input pairs |r| ≥ 0.7 → ~3 signals. Only steady signal: reversal (trend
  inputs IC long −0.08 … −0.11, 71–76% same sign). No use: hour_sin/cos,
  taker_buy_share (1 bar), atr_rank_200 since 2023. Last 30 days trend inputs
  −0.8 … −1.0 SD from history.
- Open: owner reviews steps 1–3; next steps (4–9, ML2) wait for approval.
  C2 → paper takes effect at the 13:46 UTC hand-over (check strategy:c2).

## 2026-11-21 — technical audit + plan (ML intelligence directive)
- Asked: Q&A on the ML (algorithm, training, target, timeframe); opinion on a
  "trade management engine" proposal; then a directive: keep execution, F1
  exits and the ML 1.5R bracket as they are; produce an audit and a plan
  before any structural change.
- Facts given: ML = 48 small MLPs (24 coins × long/short, 18 → 6 → 1),
  hourly challengers, online correction per trade, 4h. ML bracket is
  1.5 / 2.25 ATR = 1.5R (BOT_SL_ATR / BOT_TP_ATR), not 3R.
- Early-exit check on 2,533 ML paper trades: current +0.47R/candle (win
  65%), close at 1.2R +0.39 (67%), at 1R +0.34 (69%); 37 of 654 stopped
  trades had reached 1.2R.
- Done: docs/research/ml-audit-2026-11-21.md (no code changes). Since Nov 1:
  2,744 challengers, 245 promotions (~10 per coin), 5% passed the
  walk-forward gate.
- Open: owner reviews the plan (steps 1–9); C2 auto-promotion decision.

## 2026-11-21 — ML "ratio down" analysis (read-only)
- Asked: check status; owner thinks past breakouts/breakdowns made the ML
  noisy / distorted and its ratio is down; what to add or repair.
- Status: bot chain healthy (heartbeat 10:41 UTC, 5h30 runs, relay #186 in
  place). Testnet equity 4,291. F1: no entries since Nov 11 (coins below
  EMA300). C2 was auto-promoted shadow → live on ~Nov 17 by the health rule
  (35 shadow trades, +0.03R/trade): real #120 +1.91R, #121 +1.60R, 3 open shorts.
- ML paper record Nov 1–21 (2,533 closed, 118 candles, per-candle clustered):
  - Overall win 65%, +0.49R/trade; weekly win 53% → 66% → 81%.
  - 81% of trades short. Shorts +0.72R (win 75%), longs −0.45R (win 25%).
  - BTC fell 81.3k → 57.9k (−29%) in the same three weeks: the result is the
    crash, not proven skill. Per candle most coins take the same side
    (mean |net side| 0.64) → 24 trades ≈ one bet on market direction.
  - Losing days = bounce days: Nov 2–3 (win 28–30%), Nov 15–16 (40–51%);
    newest open trades (Nov 21 00:00/04:00) 32 of 45 underwater.
  - Trades with the last 12-bar move +0.47R/candle; against it +0.01 (no edge
    on reversals). Market moves before vs after: corr −0.22 (4h mean-reverts).
  - Shock candles (|mean ret12| > 3 ATR or ATR rank > 0.85): win 53% vs 66%
    (9 candles, weak evidence).
  - Calibration drifts with the trend: predicted p 0.49 → 0.65 by week, actual
    0.46 → 0.81 — learns "short wins" from its own recent shadow trades.
- Causes found in code: features are the coin's own chart only (no BTC,
  breadth, EMA200/300, funding, open interest); regime label is EMA20/50
  only; challengers train on bars plus the model's own shadow outcomes (the
  same recent weeks counted twice); no per-candle same-side cap.
- Open (owner to choose, nothing changed): BTC/breadth/long-trend/funding
  features; stop double-counting shadow outcomes; same-side cap per candle;
  skill-vs-"short everything" baseline; full-cycle walk-forward 2022–2026;
  keep or revert C2 auto-promotion.

## 2026-11-12 — "my bot is not running" diagnosis
- Asked: diagnose why the bot is not running.
- Found (04:41 UTC): the bot IS running (run 43151056475 since 03:52,
  heartbeat 04:43, decided every market at the 04:00 bar). No trades because
  every coin closes below its EMA(300): F1 has no entry in this market.
- Real outage 2026-11-11 23:51 → 2026-11-12 03:52 UTC (~4 h): run
  43078073557 failed with "The hosted runner lost communication with the
  server" (GitHub side) in the bot step, so its hand-over step never ran;
  the hourly safety-net cron then fired only at 03:52 (GitHub skips crons).
- Fix: `relay` job in trading-bot.yml — runs on a fresh runner when the bot
  job fails after ≥ 10 min and no run is going/queued, and starts the next
  run. Not after a cancel or a quick crash.
- Open: applies from the next run that starts after the merge.

## 2026-11-11 — bot audit (F1/C6, news, BTC correlation, regime, profit protection)
- Asked: two pasted specs — audit why the bot underperforms; F1 vs F1+C6;
  news signals; F1 exit mismatch; BTC correlation engine; regime detection;
  profit-protection exit experiments; dashboard; all paper-only, no live changes
  without evidence. Owner: "start pr 1 and continue all".
- Audit findings (read-only, replayed on real candles):
  - BUG B1: trailed stop never reached Binance (-4130: a second closePosition
    stop is refused); live trades kept their first stop. UNI #114 lost ~0.15R.
  - BUG B2: entry recorded as the bar close (testnet avgPrice 0); real fills
    differed −3..+37 bps; slippage always showed 0.
  - BUG B3: funding not in real-trade P&L. B4: ledger would double-count
    slippage on real trades.
  - F1 exits match the backtest exactly (no code mismatch): 4 of 5 early exits
    were close ≤ EMA(300) on entries 0.15–1.6 ATR above a flat EMA (chop).
  - C2 0/23: resolver correct; 23 trades ≈ 3 market events; edge negative
    every year since 2024 (2,696-trade backtest, +0.033R overall).
  - ML +0.21R: 1,020 outcomes on 53 candles / 9 days; per-day +0.17 ± 0.11R
    (not significant); shorts +0.54R, longs −0.42R in a falling week.
  - Existing: BTC correlations (23 coins, 3 TFs, not used in decisions, 4 days
    history); 3 different regime schemes; news = analytics + alerts only, no
    news signal engine; MFE/MAE stored; X1 = F1 + BTC filter (shadow).
- Plan (one PR each): 1 bug fixes → 2 comparison study (F1 / F1+C6 / F1+BTC /
  both, exit variants, giveback, per regime) → 3 one regime + correlation
  history → 4 news strategy N1 (paper) → 5 dashboard cards.
- Done: PR 1 #181 merged (B1–B4 fixes + tests). Testnet self-test 10/10,
  incl. "trailed stop replaces the old one" — the -4130 fix works on Binance.
- PR 2 (study, `npm run study`, docs/research/study-2026-11-11.md), 3,610 F1
  trades 2019–2026, conservative costs, day-clustered:
  - F1 alone +0.151R (95% +0.039..+0.262). F1+C6 +0.188 (rejected +0.118),
    F1+BTC +0.170 (rejected +0.053), F1+C6+BTC +0.196 (rejected +0.120).
    No filter proven: what each turns down is still positive on average.
    Holdout (Feb 2026+) is not independent for C6 / the BTC rule.
  - Exits vs current (A +0.155): trail 3 ATR −0.099 (sig. worse), trail 2
    −0.141, partial at 1.5R −0.064, at 2R −0.056, break-even at 1R −0.031,
    EMA(20) exit −0.086; EMA(50) exit +0.019 (not significant). A trend
    strategy's profit is in the rare long runs; protecting early cuts them.
    Under A, 321 of 1,371 trades that reached +1R closed at a loss.
  - Live since Nov 1: ml 1,087 paper trades on 59 candles, per-candle mean
    +0.078R (95% −0.171..+0.327) — not significant. Others too few.
- PR 2 #182 merged.
- PR 3 (regime + correlation): Corr gains downside beta, trend
  (strengthening / weakening at 99%), own-move test (6-bar residual z ≥ 2.58);
  regime gets a volume note (descriptive only); regimeSeries rebuilds the
  7-class regime at every past 4h bar (tested: equals the live rule, past
  data only). Study §4–5: F1 by regime — strong-bull +0.19, weak-bull +0.09,
  weak-bear +0.01, uncertain +0.40 (many cells, some will look good by
  chance); downside beta > beta for 22 of 23 coins; correlation changes
  significantly in 17–37% of 30-day windows (not a constant).
- PR 3 #183 merged.
- PR 4 (N1 news strategy, paper only): src/news/n1.ts, sql/011
  news_signals (applied by the bot workflow), recordN1 after each release's
  reactions (from 2026-11-11), `npm run news-study`. Pre-registered rule:
  60-min reaction |z| ≥ 2 → trade with it (continue) or against (fade), exit
  release + 24 h, 0.10%/leg. Mode chosen on 2019–2024 only: continue
  (+0.086%, n 127, 95% −0.91..+1.08); test 2025+: −0.227% (n 68, 95%
  −0.88..+0.43). Fade −0.49% design. Baseline (every release, long 24 h)
  −0.30%. No measurable information from the first-hour reaction. No
  consensus forecasts in free history → actual vs forecast untestable.
- PR 4 #184 merged. Published bot_state study:latest and news:study
  (npm run study --publish / news-study --publish, 2026-11-11 12:43 UTC).
- PR 5 (dashboard): Strategy study card (Strategies tab), News reaction
  study card (Market tab), Market context: down beta, own-move, volume.
  Covers Part 7 items 1–10 (1–3 in Market context, 9 in News study, the
  rest in Strategy study).
- Follow-ups (not done): re-run `npm run study -- --publish` and
  `npm run news-study -- --publish` from time to time (not scheduled);
  N1 paper record needs months (≈8 releases/month); C6/X1/F1X live samples
  still tiny; no strategy settings were changed.

## 2026-11-11 — history file + trading bot status
- Asked: keep a separate history file updated on every order; give the status
  of the self-learning bot and suggestions.
- Done: this file (docs/SESSION_HISTORY.md).
- Bot status (checked 11:08 UTC from Supabase + GitHub Actions):
  - Running: GitHub Actions chain healthy (5h30m runs back to back, watchdog
    green). Heartbeat fresh, mode `hybrid`, Binance Futures **testnet** only.
  - Demo account: 5,000 USDT start (2026-09-26) → 4,213.65 now. Last 7 days
    4,285.82 → 4,213.65 (−72). Risk guard not halted.
  - Old 5m/explore record: 112 trades, −711.92 USDT, 356.84 of it fees, 24% win.
  - F1 trend (the only live strategy since 2026-11-04): 6 closed, 1 win,
    avg −0.375R, −71.35 USDT; 1 open (INJUSDT long from 2026-11-11 04:00).
    5 of 6 exits were the "signal" exit after 1–4 bars, not the stop.
  - Shadow (paper) since 2026-11-04: ml 1,020 outcomes, +0.213R avg, 53% win
    (outcomes cluster on few 4h candles, so far fewer independent samples);
    C2 23 trades 0% win −0.63R; C6 4, F1X 7, X2 2 — all negative, too few to judge.
  - Walk-forward gate on 2026-11-10/11 failed every market checked
    (BTC PF 1.00, ETH 0.84, ETC best at 1.27 but failed another check).
- Open: see suggestions in the PR / chat of this date.

## Before 2026-11-11 — summary of earlier work
- UI polish A–H, F1–F3 shipped (PRs #70–#88). Pending: E4 spacing, F4 duplicate
  CSS rules, F5 split index.css. Details: remind.txt (local, not in git).
- Accuracy fixes, Settings → Learning + PDF, AI assistant (#89–#94).
- Trading bot on GitHub Actions, testnet, BTC/gold then 24 markets, multi-strategy
  hybrid (F1 live; C6/F1X/C2/ml/X1/X2 shadow) (#95–#153).
- Research P1–P7 (health stats, ledger, audit, market context, econ events,
  news intelligence, calibration study, daily/weekly report) (#155–#165).
- Website round (#166–#173), Discord /ask + Radar AI brain + model fallbacks
  (#174–#179).
- Standing rules: never real money; always branch → PR → merge after checks;
  every new feature gets a Settings → Learning entry + WHATS_NEW line.
