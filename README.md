# Liquidity Radar

Crypto market-microstructure terminal: live order books, liquidity heatmaps,
charts, signals, news, an AI assistant, and a testnet trading bot with a
research pipeline.

Production: <https://liquidity-radar-seven.vercel.app/> (private: the site
sends `noindex` on purpose).

## Architecture

```
 Browser (React SPA)  ──── public market data ────►  Binance / OKX / Bybit REST + WebSocket
   │        │
   │        └── /api/* (Vercel functions) ──► LLM providers (chat, Discord)
   │                                      └─► allowlisted news hosts (fetch proxy)
   │
   └── Supabase (anon key, RLS) ◄──── radar-worker (GitHub Actions, DATABASE_URL)
         whale history, bot state/trades,        whale collector, testnet bot,
         market context, news, user settings     research + model training
```

| Folder                   | What it is                                                                   | Docs                                   |
| ------------------------ | ---------------------------------------------------------------------------- | -------------------------------------- |
| `liquidity-radar-react/` | The web app and its Vercel functions (`api/`); Pro Terminal in `pro-terminal/` | [README](liquidity-radar-react/README.md) |
| `radar-worker/`          | Always-on Node services: whale collector, testnet trading bot, research scripts; SQL migrations in `sql/` | [README](radar-worker/README.md)       |
| `.github/workflows/`     | CI for both packages, the hourly bot run, the bot watchdog and self-test     |                                        |
| `docs/`                  | Session history and research write-ups                                       |                                        |
| `agents/`, `tasks/`, `agent-os/`, `startup/` | Multi-agent process tooling (see `AGENTS.md`)            |                                        |

The browser only ever holds public keys (Supabase anon key with row-level
security on every table). LLM keys, the database URL and the Binance testnet
keys live in Vercel and GitHub Actions secrets.

## Quick start

```bash
cd liquidity-radar-react && npm install && npm run dev
cd radar-worker && npm install && npm test
```

Each package has a `.env.example` listing its variables.
