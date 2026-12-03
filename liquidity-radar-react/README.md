# Liquidity Radar — web app

React 19 + Vite + TypeScript single-page app, deployed on Vercel
(<https://liquidity-radar-seven.vercel.app/>). The serverless functions in `api/`
deploy with it. See the [root README](../README.md) for how this fits with the
worker and the database.

## Setup

```bash
npm install
cp .env.example .env.local   # fill in what you need; everything is optional
npm run dev                  # Vite dev server
```

Without any env vars the app still runs on public market data: the whale and
bot panels show empty states, and Radar AI falls back to its built-in rule-based
analyst. `.env.example` lists every variable and says which ones are
browser-visible (`VITE_*`) and which are server-only.

## Layout

| Path                   | What it is                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `src/components/`      | React components. `Shell.tsx` is the app frame; panels are lazy-loaded and wrapped in `<Guard>`.  |
| `src/features/<name>/` | One folder per feature (charts, news, chat, signals, selflearn, whales…): logic + DOM helpers.    |
| `src/services/`        | Shared data layer: `store`, `market`, `streams` (WebSocket multiplexer), `dataSources` (failover). |
| `src/engine/app.ts`    | Legacy boot/orchestration seam (`@ts-nocheck`), shrinking as features move out.                    |
| `api/*.mjs`            | Vercel functions: `chat` (LLM proxy), `discord`, `fetch` (allowlisted news proxy), `alert-webhook`. |
| `pro-terminal/`        | Pro Terminal sub-app, built separately and copied to `dist/pro` by `scripts/build-pro.mjs`.        |
| `scripts/`             | Build helpers, the test runners and the puppeteer smoke tests.                                     |

Charts use `lightweight-charts` v5. Styles live in `src/index.css` (plain CSS
with theme tokens on `:root`).

## Scripts

| Command                 | What it does                                                                     |
| ----------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`           | Vite dev server                                                                  |
| `npm run build`         | Builds the AI knowledge file, type-checks, builds the app and the Pro Terminal   |
| `npm run preview`       | Serves the production build                                                      |
| `npm run lint`          | ESLint                                                                           |
| `npm test`              | Engine unit tests (`scripts/test-engines.mjs`) + API tests (`scripts/test-api.mjs`) |
| `npm run check:bundle`  | Fails when a built asset exceeds its gzip budget                                 |
| `npm run smoke`         | Headless-Chrome smoke test of the built app (port 8717; needs local Chrome)      |
| `npm run smoke:layout`  | Chart layout smoke test                                                          |
| `npm run smoke:styles`  | Chart style smoke test (port 8719)                                               |
| `npm run format`        | Prettier `--write`                                                               |
| `npm run verify`        | lint → tsc → test → build → bundle check → smoke                                 |

Run the smoke scripts one at a time: they use fixed ports. Set `CHROME_PATH` if
Chrome is not in its default location.

## Bot account view setup

The Neural Net page's Binance account card calls `/api/bot-account`
(`api/bot-account.mjs`). The account snapshot is not readable with the public
anon key (`radar-worker/sql/013_bot_private.sql`), so the function reads it with
the Supabase service-role key and returns only the fields the card shows. Same
origin gate and per-IP rate limit as `/api/chat`.

In Vercel → **Project → Settings → Environment Variables** (server-only, never a
`VITE_` name, never in the browser bundle):

| Name | Value |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase *service_role* (or `sb_secret_…`) key |
| `SUPABASE_URL` | optional; Supabase Project URL, defaults to `VITE_WHALE_DB_URL` |

Then redeploy. Without the key the card says the account view is unavailable;
the bot's trades and activity still show.

The Discord `/ask` command and Radar AI read the account (and the risk state)
the same way when the key is set; without it they answer without them.

## Radar AI setup

The chat panel calls `/api/chat`, which forwards to a free LLM provider. Keys
stay on the server.

1. Get one or more free keys: [Groq](https://console.groq.com/keys),
   [Google Gemini](https://aistudio.google.com/app/apikey),
   [Mistral](https://console.mistral.ai/api-keys),
   [OpenRouter](https://openrouter.ai/settings/keys).
2. Add them in Vercel → **Project → Settings → Environment Variables**
   (`GROQ_API_KEY`, `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `OPENROUTER_API_KEY`).
3. Redeploy; new variables apply only to new deployments.

Providers with a key form a fallback chain (`LLM_PROVIDERS` sets the order); a
busy, failing or slow one is skipped. `*_MODEL` overrides the default model.

For the Discord bot, set `DISCORD_PUBLIC_KEY` and `DISCORD_APP_ID`, register
the commands with `node scripts/discord-register.mjs` (needs `DISCORD_BOT_TOKEN`
locally), and set `DISCORD_ALLOWED_USERS` so only you can spend the LLM quota.
