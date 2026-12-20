# Running the trading bot on an always-on host (Fly.io, Frankfurt)

Today the testnet bot runs on GitHub Actions (`.github/workflows/trading-bot.yml`):
5 h 30 min runs that start the next one themselves. That works, but GitHub's
runners are in the US, where `fapi.binance.com` answers HTTP 451, and every
hand-over is a short gap. This guide moves the bot to one small always-on
machine in Frankfurt. **Nothing here is deployed yet.** You create the account
and paste the secrets; the config is already in the repo.

| File | What it is |
| --- | --- |
| `radar-worker/Dockerfile` | node:24-slim, `npm ci --omit=dev`, runs as the `node` user, `CMD node src/bot.ts` |
| `.dockerignore` (repo root) | allow-list: `radar-worker/` and the one web-app file the bot imports (`whaleMath.ts`) |
| `fly.toml` (repo root) | the Fly app: region `fra`, 1 machine, 1 GB, restart always, 90 s stop timeout, all `BOT_*` settings |
| `radar-worker/scripts/apply-bot-schema.mjs` | applies sql/005–011 + 013 before every deploy, like the workflow does before every run |

The Docker build context is the **repository root** (the bot imports
`liquidity-radar-react/src/features/whales/whaleMath.ts` through `src/tape.ts`),
so always run `fly` and `docker build` from the repo root.

## Why Fly.io

- **Region:** Frankfurt (`fra`), outside the US; Binance serves it.
- **Cost:** Fly's price list (checked 2026-12-20) gives a `shared-cpu-1x`
  machine running all month as $2.19 (256 MB), $3.69 (512 MB), $6.70 (1 GB)
  in its cheapest regions; Frankfurt is slightly more. The Free plan includes
  $5 of usage a month once a card is added. Expect **about $2–3 a month** for
  the 1 GB machine after that credit (or about $0 at 512 MB). Prices change,
  so check https://fly.io/docs/about/pricing/ before you sign up.
- **Fit:** a worker with no web port, a restart policy, a stop signal with a
  grace period, and secrets, all in one file. Logs are in the dashboard and
  the CLI.
- **Memory:** 1 GB is a guess with headroom. On GitHub the bot never ran
  longer than 5 h 30 min on a 16 GB runner, so it has never been measured
  over days. Watch the memory graph (Dashboard → the app → Metrics) for the
  first week. If it stays well under 400 MB, set `memory = "512mb"` and
  `--max-old-space-size=384` in `fly.toml` to halve the cost.

**Alternative: a Hetzner VPS.** The smallest Hetzner Cloud server (shared
vCPU, 4 GB RAM or more, Falkenstein / Nuremberg / Helsinki, about €4–6 a month
including VAT; Hetzner raised prices in 2025, check the current list) has more
memory for the money and no per-second billing, but you look after the
machine yourself (updates, disk, firewall). Pick an EU location (never
Ashburn or Hillsboro, which are in the US), choose the "Docker CE" app image,
then on the server: `git clone` the repo, put the settings in `bot.env` (one
`NAME=value` per line: the secrets below plus the `[env]` block of `fly.toml`),
run `node radar-worker/scripts/apply-bot-schema.mjs` once with `DATABASE_URL`
set, and start it with
`docker build -f radar-worker/Dockerfile -t radar-bot . && docker run -d --name radar-bot --restart unless-stopped --stop-timeout 90 --env-file bot.env radar-bot`.
Logs: `docker logs -f radar-bot`; stop: `docker stop radar-bot` (the
switch-over rules below are the same). `radar-worker/scripts/setup-vm.sh`
also works but installs the whale collector too and reads `.env` instead.

## The secrets and settings

Secrets: the same names as the GitHub repository secrets that
`trading-bot.yml` uses. You set them once on Fly (step 3); they never go in a file.

| Name | Needed | Where to find it |
| --- | --- | --- |
| `DATABASE_URL` | yes | GitHub → Settings → Secrets → Actions shows only names, so copy it again from Supabase → Project Settings → Database → Connection string → Session pooler (URI) |
| `BINANCE_API_KEY` | yes | the Binance Demo / futures testnet API key the workflow uses |
| `BINANCE_API_SECRET` | yes | its secret |
| `BOT_ALERT_WEBHOOK` | optional | the Discord / Slack webhook URL (unset = no alerts) |
| `FRED_API_KEY` | optional | fred.stlouisfed.org key, for the news backfill |

Settings: already in `fly.toml` under `[env]`, copied from the "Run the bot"
step of `trading-bot.yml`: `BOT_STRATEGIES`, `BOT_LEARN_BACKGROUND`,
`BOT_MODE`, `BOT_SYMBOLS`, `BOT_INTERVAL`, `BOT_MIN_EV`, `BOT_MIN_MARGIN`,
`RISK_PER_TRADE`, `MAX_DAILY_LOSS`, `MAX_DRAWDOWN`, `BOT_SL_ATR`, `BOT_TP_ATR`,
`BOT_HORIZON`, `BOT_MIN_RR`, `BOT_MAX_COST_R`, `BOT_COOLDOWN_MIN`,
`BOT_MAX_OPEN`, `BOT_MAX_TRADES_DAY`, `BOT_MAX_SIDE_RISK`,
`BOT_MAX_TOTAL_RISK`, `BOT_SHADOW`, `BOT_SHADOW_MAX_OPEN`,
`BOT_LEARN_EVERY_MIN`, `BOT_LEARN_EVERY_TRADES`, `FUTURES_BASE`. **When you
change one in the workflow, change it in `fly.toml` too** (and the other way
round). `BOT_RUN_MINUTES` is deliberately **not** set: without it the bot runs
until it is stopped.

## How the bot behaves on an always-on host (checked in the code)

- `BOT_RUN_MINUTES` unset or 0: no deadline, the loop ticks every 15 s forever.
- `SIGTERM` / `SIGINT` (a deploy, `fly machine stop`, `docker stop`): no new
  entries; the tick in flight finishes (at most 60 s, `BOT_SHUTDOWN_MS`) so a
  fill always gets its stop; then it logs "bot stopping" and exits 0. Fly is
  told to wait 90 s (`kill_timeout`) before a hard kill. Open positions keep
  their exchange-side stops while it is down.
- Network trouble: the exchange clock is re-synced every 10 min and on a
  -1021 error; a failed tick is logged and the next tick tries again; the
  database pool reconnects on its own; startup retries the exchange with
  back-off. A crash is restarted by Fly (`[[restart]] policy = "always"`).
- No code change was needed for any of this.

## Step by step

### 1. Account and CLI (once)

1. Sign up at https://fly.io (add a card to get the monthly $5 usage credit).
2. Install the CLI on Windows (PowerShell):
   `pwsh -Command "iwr https://fly.io/install.ps1 -useb | iex"`
   (or `iwr https://fly.io/install.ps1 -useb | iex` in Windows PowerShell),
   then open a new terminal and run `fly auth login`.

### 2. Create the app (once)

From the repo root, on an up-to-date `master`:

```
fly apps create radar-bot
```

If the name is taken, pick another and change `app = "..."` in `fly.toml`.
Do **not** run `fly launch`: it would rewrite `fly.toml`.

### 3. Set the secrets (once; again only when one changes)

```
fly secrets set --stage DATABASE_URL="postgresql://..." BINANCE_API_KEY="..." BINANCE_API_SECRET="..."
fly secrets set --stage BOT_ALERT_WEBHOOK="https://discord.com/api/webhooks/..." FRED_API_KEY="..."
fly secrets list
```

`--stage` stores them without starting anything. Leave out the optional ones
you do not use.

### 4. Test the build (nothing runs yet)

```
fly deploy --build-only
```

It must end with the image pushed and no error. The GitHub bot keeps trading meanwhile.

### 5. Switch over: never two bots at once

Two bots on one account would both place orders. So stop GitHub's bot
completely first, then start Fly's. Use the GitHub CLI (`gh`) from the repo
root, or the web pages in brackets.

1. **Disable the workflow** (stops the hourly safety net, and makes the
   running job's "Start the next run" and the relay job fail instead of
   chaining):
   ```
   gh workflow disable trading-bot.yml
   ```
   (Actions → Trading bot (testnet) → "..." → Disable workflow.)
2. **Cancel the running and any queued run:**
   ```
   gh run list --workflow trading-bot.yml --limit 5
   gh run cancel <run id>        # for each run that is in_progress or queued
   ```
   Cancelling sends the bot a stop signal (GitHub allows only about 10 s
   before it kills the job; positions keep their exchange-side stops).
3. **Check that nothing is left:**
   ```
   gh run list --workflow trading-bot.yml --limit 5
   ```
   Every row must be `completed` (cancelled). Wait a minute and check again if not.
4. **Start Fly's bot, one machine only:**
   ```
   fly deploy --ha=false
   fly scale count 1
   fly status
   ```
   `--ha=false` matters: the default would create a second, standby machine.
   `fly status` must show exactly **one** machine, region `fra`, state `started`.
   The deploy first runs the schema files (release command); if that fails,
   the deploy stops and you see why.
5. **Leave `bot-watchdog.yml` on.** It only reads the heartbeat in the
   database, so it watches Fly's bot the same way and alerts if it goes quiet.
6. Within a minute the website's bot page should show a fresh heartbeat and
   a "bot starting on https://testnet.binancefuture.com" event.

The gap between steps 2 and 4 is a few minutes. Open trades keep their
exchange-side stop meanwhile, and on start the bot checks every open
position's stop again.

### Logs and everyday commands

```
fly logs                  # live log (Ctrl+C to leave)
fly logs --no-tail        # recent lines only
fly status                # the machine, its state and region
fly apps restart radar-bot  # restart the bot (graceful stop first)
fly deploy --ha=false     # ship new code from master (stop old, start new)
```

Logs are also in the dashboard: https://fly.io/dashboard → radar-bot →
Live Logs. Fly keeps only recent logs; the bot's own events stay in the
database as before.

After merging bot changes to `master`, the GitHub workflow used to pick them up
on its next run by itself. On Fly **you must redeploy**: pull `master` and run
`fly deploy --ha=false`. If a new `sql/0xx_*.sql` file is added for the bot,
add it to both `trading-bot.yml` and `radar-worker/scripts/apply-bot-schema.mjs`.

## Roll back to GitHub Actions

Same rule in reverse: stop Fly's bot completely, then start GitHub's.

1. `fly scale count 0 --yes`: stops and removes the machine (the bot gets
   SIGTERM and exits cleanly). The app, image and secrets stay, so going back
   to Fly later is `fly deploy --ha=false` again.
2. `fly status`: no machines left.
3. `gh workflow enable trading-bot.yml`
4. `gh workflow run trading-bot.yml --ref master` to start it now (otherwise
   the hourly safety net starts it at minute 17).
5. `gh run list --workflow trading-bot.yml --limit 3`: one run in progress.

To stop the bot for good, do step 1 (or the workflow disable and cancel
above) **and** disable `bot-watchdog.yml`, or it alerts every 30 min.
