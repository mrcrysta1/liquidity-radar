# radar-worker

Always-on services for Liquidity Radar: the **whale collector** (`npm start`)
and the **testnet trading bot** (`npm run bot`, see the section further down).

## Whale collector

Always-on collector for Liquidity Radar. It reads **every** Binance spot trade
for the configured symbols (default `BTCUSDT`, `PAXGUSDT`), rebuilds whale
orders from them, and stores them in Postgres, so the chart's whale bubbles
cover its whole history instead of only what one browser session scanned.

- **Exact:** orders are rebuilt from aggTrades that share a transaction time
  and side (the same `groupAggTrades` the app uses). No estimates.
- **Complete:** a backfill walks REST pages back `BACKFILL_DAYS`, while the
  live websocket carries on forward. Reconnects and restarts are refilled.
  Coverage is only ever written after the orders inside it are stored.
- **Free:** Supabase free tier for storage, and a free always-on VM (or your
  own PC) for the worker.

The chart works without this: it falls back to scanning in the browser.

## 1. Database (Supabase, free)

1. Create a project at https://supabase.com. A region near you is fine.
2. **SQL Editor → New query**, paste `sql/001_whales.sql`, and click Run.
3. Note two values:
   - **Project Settings → Database → Connection string → Session pooler**
     (URI). This is `DATABASE_URL`, with your database password in it.
     It is secret: it goes only in the worker's `.env`.
   - **Project Settings → API**: the *Project URL* and the *anon public*
     key. These are public (read-only by RLS) and go in Vercel (step 4).

Size: BTC whale orders at the $50k floor are about 3k rows a day (~0.5 MB).
The 500 MB free tier holds years of BTC and PAXG.

## 2. Run it

```bash
cd radar-worker
npm install
cp .env.example .env      # then put your DATABASE_URL in .env
npm start
```

The first run backfills `BACKFILL_DAYS` (14 by default; about an hour for
BTC), then stays live. The logs show progress. Stop it with Ctrl+C; it saves
its place and resumes on the next start.

## 3. Keep it running 24/7 (free)

**Oracle Cloud Always Free** gives a small VM that never expires.

1. Sign up at https://www.oracle.com/cloud/free/. A card is needed for
   verification; Always Free resources are not charged.
2. Choose a **non-US home region** (e.g. Frankfurt, London or Mumbai).
   Binance blocks US IP addresses.
3. Create a VM using an *Always Free eligible* shape (Ampere A1 or
   E2.1.Micro) with Ubuntu, then SSH in.
4. Install Node 22+ and the worker:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs git
git clone <your repo url> liquidity-radar && cd liquidity-radar/radar-worker
npm install --omit=dev && cp .env.example .env && nano .env
```

5. Run it as a service, so it restarts on crashes and reboots:

```bash
sudo tee /etc/systemd/system/radar-worker.service >/dev/null <<EOF
[Unit]
Description=Liquidity Radar whale collector
After=network-online.target
[Service]
WorkingDirectory=$PWD
ExecStart=$(which node) src/index.ts
Restart=always
RestartSec=5
User=$USER
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload && sudo systemctl enable --now radar-worker
journalctl -u radar-worker -f      # watch the logs
```

**No VM?** Run `npm start` on your own PC. It collects while the PC is on,
and a restart backfills the hours it missed (up to `BACKFILL_DAYS`).

## 4. Point the site at it

In Vercel → Project → Settings → Environment Variables, add:

| Name | Value |
|---|---|
| `VITE_WHALE_DB_URL` | Supabase *Project URL*, e.g. `https://abcd.supabase.co` |
| `VITE_WHALE_DB_KEY` | Supabase *anon public* key |

Then redeploy. The whale legend shows a green **SERVER** badge when history
comes from the collector, or **COLLECTOR OFFLINE** if its heartbeat is more
than two minutes old.

## Trading bot (Binance Futures testnet)

`npm run bot` trades BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT and XAUUSDT (gold perpetual, follows
XAUUSD; set `BOT_SYMBOLS`) on 4h bars by default, long and short, by itself, with no
confirmation. It uses **fake testnet money only**: `FUTURES_BASE` must be exactly
`https://demo-fapi.binance.com` or `https://testnet.binancefuture.com`, otherwise the
bot refuses to start. There is no mainnet override.

**Setup rules** (all must pass before any order; `src/bot/setup.ts`, env in `.env.example`)
- R:R ≥ 1.5 after estimated fees and slippage, and a round-trip cost ≤ 0.15R.
- 30 min cooldown on a symbol after a stop-out.
- At most 4 positions open and 120 trades a day, across all symbols.
- Calibrated model expected value > 0 (and ≥ `BOT_MIN_EV`), plus the hard limits below.

**Learning from every trade** (`src/bot/learning.ts`, `sql/005_bot_learning.sql`)
- A setup turned down only by the model's verdict (EV, or the gate in gated / hybrid mode)
  becomes a **shadow trade**: no order, resolved on market bars (target or stop first).
- Every closed real or shadow trade updates an online win-probability
  **calibration** per symbol, side and regime (`bot_calibration`), which outlives retrains.
- Every hour, or after 20 closed trades, a **challenger** is trained on bars plus the
  stored trade outcomes. It replaces the **champion** only if it does better on a
  held-out recent slice on both log loss and expectancy. Every version is kept in
  `bot_models` with its version number, role and held-out scores.
- Win rate, expectancy, profit factor, max drawdown, trades/day, model versions and
  calibration error are written hourly to `bot_state` key `metrics` and `bot_metrics`.

**How it decides**
- **Features:** 18 per bar, computed from closed bars only (momentum,
  trend, volatility, volume, and taker-buy share, which is real order flow).
- **Model:** a small neural network per side. It estimates the probability
  that the trade the bot would place ends in profit: entry at the next open,
  stop at 1.5×ATR, target at 3×ATR, time exit after 12 bars.
- **Rule:** it takes the side with the higher expected value after fees
  and slippage, and only if that is at least 0.08R.

**How it proves itself (the gate)**
- Every day it retrains and re-runs a **walk-forward test** over about 2
  years. Each test block is traded by a model trained only on earlier bars,
  with a gap so no label leaks. Every score is therefore out-of-sample.
- In the default `gated` mode, a model trades only if it clears **all** of:
  at least 60 trades, ≥ 0.05R expectancy after costs, profit factor ≥ 1.15,
  and profit over the last 3 test blocks. Otherwise the bot stays flat and
  logs why.
- `npm run train` prints the same report without keys or a database.
- `BOT_MODE=explore` trades the model's best idea anyway (testnet only), to
  gather real trade records.
- `BOT_MODE=hybrid` places a real order only on a symbol whose gate passes, that
  is in `BOT_REAL_SYMBOLS` (default all), and only while open risk across all
  symbols stays ≤ `BOT_MAX_SIDE_RISK` per direction (1.5%) and ≤
  `BOT_MAX_TOTAL_RISK` in total (2%) — the majors move together, so same-side
  trades are one bet. Optional, off unless set: `BOT_MAX_CORR_RISK` caps the
  correlation-weighted risk of one direction, sqrt(wᵀρw) with ρ from 30 days
  of 4h returns (src/bot/correlation.ts; research
  docs/research/correlation-cap-2026-12-20.md). Every other signal that passes the hard rules is a shadow
  trade whose reject reason says why (gate, EV, heat, not listed); up to
  horizon + 1 shadows per symbol are open at once, so none is dropped.
- `BOT_VOL_SIZING=1` (off by default): F1's risk per trade × clip(target /
  forecast 7-day vol, 0.5, 1.5), the forecast from the frozen ridge model in
  `src/bot/vol-model.json` (docs/research/vol-sizing-2026-12-20.md; re-export
  with `npm run vol-sizing -- --export`). The heat caps apply to the sized risk.

**Trend strategy F1** (`BOT_STRATEGY=trend`, `src/bot/strategy.ts`, `sql/007_bot_trend.sql`)

With `BOT_STRATEGY=trend` real orders come from fixed rules, not from the model;
the model keeps deciding on every bar as **shadow trades only**, so calibration
and the challenger cycle go on. Long only, 4h bars, BTC / ETH / SOL / BNB:
- **Entry:** at a 4h close, close > EMA(300) and close > the highest high of the
  previous 20 bars → market buy right after the close.
- **Stop:** an exchange-side STOP_MARKET at entry − 3 × ATR14 (signal bar). No target.
- **Trail:** at each 4h close, stop = max(stop, highest high since entry − 4 × ATR14);
  it never moves down. The new stop is placed first, then the old one cancelled
  by id; if placing fails the old stop stays and the next bar retries.
- **Exit:** at a 4h close below the lowest low of the previous 10 bars, or not
  above EMA(300) → market close. No time exit.
- **Risk:** 0.5% of equity at the initial stop; the daily halt, drawdown kill
  switch, portfolio heat cap (1.5% per side) and `BOT_REAL_SYMBOLS` apply, and the
  round-trip cost against the 3 ATR stop must be ≤ `BOT_MAX_COST_R`. The model's
  walk-forward gate and R:R rule do not apply (there is no target).
- Trades are stored with mode `trend`, `tp` null and `sl` = the current stop;
  exit reasons `sl` (initial stop), `trail` (raised stop) and `signal` (rule exit).
- **Research** (Binance spot 4h, fees + slippage + funding, portfolio rules as above):
  2019 – Jan 2026 +0.376R/trade, PF 2.12, 615 trades; sealed holdout Feb – Nov 2026
  +0.179R/trade, PF 1.48, +4.5%, 63 trades — positive but **not significant** (t = 0.66).
  `test/bot-strategy.test.ts` checks the live code against the research simulation.

**Several strategies** (`BOT_STRATEGIES`, `src/bot/strategies.ts`, `src/bot/health.ts`, `sql/008_bot_strategies.sql`)

`BOT_STRATEGIES` lists the strategies in priority order as `id[:state][@markets]`,
each starting `live` or `shadow`, on `*` (all of `BOT_SYMBOLS`) or a comma list,
separated by `;` — e.g. `f1:live@*;c6:shadow@*;c2:shadow@*;ml:shadow@BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT`
(without market lists `,` also separates: `f1:live,ml:shadow`, which is what
`BOT_STRATEGY=trend` means). The model's pipeline (training, walk-forward,
challengers) runs only on the model's markets; elsewhere it is not loaded at all.
Strategies: `f1` (above), `c2` (the bear-market short: BTC and the market below
EMA(300), close under the 20-bar low; 3 ATR stop, trailed at the lowest low + 4
ATR; exit on a close above the 10-bar high or EMA(300) — it reads BTC's bars on
every market), `c6` (`src/bot/c6.ts`: F1's entries — on the bars where F1's
own trade sequence is flat — taken only when a GBDT on `FEATURES_V2` at the
signal bar rates P(F1 net R > 0) at least the training base rate; exits as F1;
the model is trained in the background on every market's whole history and
funding, F1 trades closed ≥ 7 days before, kept in `bot_state 'c6:model'` and
retrained every 182 days; until it exists C6 decides nothing; a signal it turns
down is only a `bot_events` line) and `ml`.
Every strategy decides on every bar of its markets. A live strategy's signal is a
real trade if every rule passes; any other signal (strategy in shadow, the
market's one real position already held by another strategy, a risk rule said
no) is that strategy's shadow trade, stored with its `strategy` id. A rule
strategy's shadow is resolved by its own exit logic (trail, exit rule).
- **Health** (`bot_state 'strategy:<id>'`, recomputed every minute from all closed
  real and shadow trades): `live` → `probation` (still real, at **half the risk
  per trade**) when the rolling 30-trade expectancy is under the strategy's
  research p5 or the drawdown from its peak over the last 100 trades is over
  p95; → `shadow` under p1 / over p99. Back to `live` only after
  ≥ 30 new shadow trades since the demotion with expectancy > 0 and drawdown
  within p95. A strategy without bands (the model) never moves on its own.
  Every transition is a `bot_events` line. F1's bands are in `F1_HEALTH`.
- Changing a strategy's state in `BOT_STRATEGIES` resets it to that state.
- **Many markets:** markets the futures venue does not trade (exchangeInfo status
  TRADING) are left out at startup with a warning. Closed bars are cached and
  shared (`BarCache`): a market's bars are requested only when a new candle is
  due (then just the missing bars), retried every 20 s while it is late — about
  one public request per market per candle. Markets act in alphabetical order,
  so when several real entries on one bar compete for the heat cap, the
  tie-break is the symbol name.

**How it trades**
1. A market entry.
2. An **exchange-side** STOP_MARKET for the whole position, so the stop works
   even if the bot is offline.
3. A post-only reduce-only limit target, which fills as maker.

If the stop can't be placed, the position is closed immediately. Positions
the database doesn't know about are closed.

**Hard limits** (`.env`)
- 0.5% of equity risked per trade.
- Position size capped at 2× equity, with 3× isolated leverage.
- A 3% daily loss halts entries until the next UTC day.
- A 15% drawdown from peak halts entries until you reset it.
- Kill switch: `update bot_state set value='{"enabled":false}' where key='control'`.

**Records** (`sql/002_bot.sql`)
- Every trade: entry, exit, stop, target, exit reason (tp/sl/time/error),
  fees, P&L in USDT and in R, win probability, expected value, the model
  version, and the exact inputs it saw.
- Every model version with its out-of-sample metrics and gate verdict.
- Hourly equity, and an event log explaining each decision.

**Setup**
1. Run `sql/002_bot.sql`, then `sql/005_bot_learning.sql`, `sql/006_bot_journal.sql` (trade journal) , `sql/007_bot_trend.sql` (trend strategy) and `sql/008_bot_strategies.sql` (several strategies), in Supabase.
2. Put your testnet keys in `.env` (Binance → Demo Trading → API Management).
3. Choose the mode: `BOT_MODE=gated` (default, trades only a proven model),
   `BOT_MODE=explore` (trades its best idea anyway, to gather real testnet fills) or
   `BOT_MODE=hybrid` (real only where proven and under the heat cap, shadow the rest).
4. **Free, no server:** the repo's GitHub Actions workflow `.github/workflows/trading-bot.yml`
   runs the bot non-stop: each run lasts 5 h 30 min (`BOT_RUN_MINUTES=330`, a GitHub job may
   last 6 h) and then starts the next run itself; an hourly cron only restarts the chain if it
   breaks (GitHub's cron alone ran a 15-minute schedule ~3 h apart). Add the secrets `DATABASE_URL`,
   `BINANCE_API_KEY`, `BINANCE_API_SECRET` under Settings → Secrets → Actions. GitHub's
   runners are in the US, so it uses `https://testnet.binancefuture.com` (reachable from
   the US; the same Demo account). Or run `npm run bot` on your PC, or on a VM run the one-shot installer, which sets up
   **both** services (collector and bot) under systemd:

```bash
curl -fsSL https://raw.githubusercontent.com/mrcrysta1/liquidity-radar/master/radar-worker/scripts/setup-vm.sh | bash
# first run creates radar-worker/.env and stops: fill it in, then run it again
journalctl -u radar-bot -f      # watch decisions and trades
```

**Alerts (optional):** create an incoming webhook (Discord: channel → Edit →
Integrations → Webhooks → New Webhook → Copy URL; Slack: an app with Incoming
Webhooks), then add it as the repository secret `BOT_ALERT_WEBHOOK` (Settings →
Secrets and variables → Actions → New repository secret). Never put the URL in
the repo or in `.env.example`. The bot then posts when the daily halt or the
drawdown kill switch trips, when a strategy moves between live, probation and
shadow, on `error` events (at most one per market per 30 min and 20 per hour)
and a daily summary after each UTC day (`src/bot/alerts.ts`; the body has both
`content` and `text`, so Discord and Slack-style hooks both work). A failed or
slow webhook (5 s timeout) never affects trading. The workflow
`.github/workflows/bot-watchdog.yml` checks the heartbeat every 30 min with the
same `DATABASE_URL` secret and posts if it is older than 30 min (the bot cannot
report its own silence); it never starts or cancels a run. Without the secret
both do nothing. Disable the watchdog too when you stop the bot on purpose.

**Weekly report:** `.github/workflows/bot-weekly-report.yml` posts to the same
webhook every Sunday 17:00 UTC (10 PM Pakistan time; or Actions → Run workflow):
the week's equity, real trades per live strategy, paper strategies (flagging one
that beat F1 over 20+ trades in 30 days), a ✅ Good / ⚠️ Bad list (heartbeat,
halts, strategy state changes, errors vs the week before, drawdown vs
MAX_DRAWDOWN, backup age, model training, slippage, vol sizing, F1 vs its
research band) and up to 5 💡 suggestions. Fixed rules, no AI or paid service,
read-only on the database (`src/bot/weekly.ts`). Preview locally without posting:
`npm run weekly-report -- --dry`.

The website's Self Learning tab shows the bot's trades and decisions (it reads
the same Supabase tables) once `VITE_WHALE_DB_URL` / `VITE_WHALE_DB_KEY` are set.

**Self-test** (testnet only): `npm run selftest` opens one small random trade the
way the bot does (market entry, exchange-side stop, resting take-profit), checks it
shows on Binance and in the website's account mirror, holds it (`SELFTEST_HOLD_SEC`,
default 60), closes it and checks the account is flat with fills recorded. On GitHub:
Actions → "Bot self-test (testnet)" → Run workflow.

## Push alerts (phone notifications while the app is closed)

`src/push.ts` judges every signed-in user's alerts (the ones the account sync
saves in `user_settings`, key `lr_alerts_v1`) with the app's own rule code,
and sends a Firebase Cloud Messaging push to each of their phones. Every kind
is judged on the server (`src/push/engine.ts` `whyAppOnly` is the single list
of exceptions the app shows next to a rule):

| kind        | data                                                          | notes |
| ----------- | ------------------------------------------------------------- | ----- |
| price       | Binance 24h ticker (+ 1m range between far-apart checks)      | |
| technical   | 300 klines                                                    | |
| cond        | 500 klines → indicators (`indicators/graph`) and Pine scripts (`pine/runtime`), `src/push/pine.ts` | Pine `alertcondition()`s are judged on the last **closed** bar; the script's message fills `{{ticker}}` etc. A failing script never fires: its error is kept in `push_alert_state.last_message` (prefix `⚠ `). Pine runs are capped per pass (`PUSH_PINE_MAX_RUNS`, 40) and shared out round-robin across users; one run serves every user on the same script and bars. |
| deriv       | funding, OI change, long/short — `src/push/deriv.ts`           | Binance `fapi` first; on a US address (HTTP 451) the same coin from Hyperliquid `predictedFundings` (Binance's own predicted rate) / Bybit tickers, Bybit `account-ratio`, Hyperliquid `metaAndAssetCtxs`, units as `pro/derivatives/derivMath.ts`. OI buffers persist in `push_meta` key `deriv_oi`. Liquidation cascades stay app-only (live stream). |
| watchlist   | the user's synced favourites (`lr-favCoins`, `lr-pinCoin`, `lr-watchlists`) → tickers or klines, `src/push/watch.ts` | "any symbol" rules remember the matched set in `push_alert_state.last_matched` (`sql/017`). |

1. Supabase SQL editor: run `sql/014_push_alerts.sql` once (devices, per-rule
   state, heartbeat; RLS on), then `sql/017_push_judge_all.sql` (the
   `last_matched` column for watchlist rules).
2. Env: `SUPABASE_URL` (or `VITE_WHALE_DB_URL`), `SUPABASE_SERVICE_ROLE_KEY`,
   and `FCM_SERVICE_ACCOUNT_B64` (base64 of the Firebase service-account JSON)
   or `FCM_SERVICE_ACCOUNT_JSON`. Optional: `PINE_LIB_BASE` (site whose
   `/api/pine-lib` relays TradingView libraries for scripts that `import`
   them; default the production site), `PUSH_PINE_MAX_RUNS`,
   `PUSH_PINE_MAX_MS` (per-script budget, 4000), `PUSH_FAPI_REST` /
   `PUSH_BYBIT_REST` / `PUSH_HL_REST` (test stand-ins).
3. `npm run push` (always on, a pass every 10 s) or `npm run push:once`. The
   GitHub workflow `push-alerts.yml` runs `--once` every 5 minutes as a
   fallback and skips itself while an always-on worker's heartbeat is fresh.

Dead tokens (FCM `UNREGISTERED`) are deleted; a rule fires once per crossing
or edge and honours its cooldown, and "once" rules are not fired again until
the app has caught up. A pass logs its data timings when it took over 5 s or
left rules for the next pass (`skipped` in the pass summary).

Browsers (the website, desktop, installed PWA) get the same alerts over Web
Push: run `sql/016_web_push.sql`, set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
and `VAPID_SUBJECT` (`npx web-push generate-vapid-keys`), and `npm ci --omit=dev`
once for the `web-push` package. Either channel works alone. Full setup and
limits: `docs/PUSH-ALERTS.md`.

## Development

```bash
npm test                              # tape reader, model, risk, trading loop, real SQL
npm run train                         # walk-forward report (no keys needed)
npm run audit                         # strategy audit: every strategy on the whole history, three cost levels,
                                      #   keep / watch / retire (--no-ml skips the slow model run; --publish
                                      #   stores it for the website, needs DATABASE_URL)
node test/mock-supabase.ts 4790 90    # local stand-in: real Binance data, Supabase-style API
```

To try the site against the mock, build it with
`VITE_WHALE_DB_URL=http://localhost:4790 VITE_WHALE_DB_KEY=dev`.
