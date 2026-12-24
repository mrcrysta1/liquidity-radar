# Pro Desk request audit — 2026-12-24

Branch `fix/pro-perf-tests`. Every network call the Pro Desk sections, the
dashboard's Pro snapshot tile and the derivatives data layer make, with its
poll interval and Binance request weight, the duplicates found, and what the
shared cache (`src/features/pro/shared/cache.ts`) changed. Measured with a
headless-Chrome request log against the production build (scripts in the OS
temp dir, not committed).

Binance weights are the published USDⓈ-M futures schedule (per minute, per IP,
budget 2400 → the client caps itself at half): klines 1 / 2 / 5 / 10 by limit
(<100 / <500 / ≤1000 / >1000); `ticker/24hr` all symbols 40, one symbol 1;
`premiumIndex` all 10, one 1; `exchangeInfo` 1; `openInterest` 1;
`futures/data/*` (OI history, long/short, taker, basis) are outside the weight
budget and IP-limited per endpoint instead. Spot (`api.binance.com`):
`ticker/price` one symbol 2, klines 2. Note `src/api/client.ts` `weightOf`
prices some of these higher than Binance does (exchangeInfo 20, all-tickers
80, klines limit 150 → 2); it is a smoothing estimate, left as is.

## Calls per section

Only one Pro section is mounted at a time (ProDesk renders the active one),
so "per minute" is for that section open; the tile is mounted whenever the
dashboard has been visited.

| Where | Call | Every | Binance weight |
|---|---|---|---|
| Derivatives · funding table | HL `predictedFundings` (POST) | 60 s | — |
| Derivatives · OI by venue | fapi `openInterest?symbol` | 60 s | 1 |
| | fapi `premiumIndex?symbol` | 60 s | 1 |
| | Bybit `tickers?symbol` | 60 s | — |
| | HL `metaAndAssetCtxs` (POST) | 60 s | — |
| Derivatives · long/short + taker | 4 × `futures/data/*Ratio` (1h × 48) + Bybit `account-ratio` | 5 min | 0 (IP limit) |
| Derivatives · basis | 2 × `futures/data/basis` | 5 min | 0 |
| Derivatives · OI vs price | `futures/data/openInterestHist` (48) | 5 min | 0 |
| Liquidation Map · estimate | `openInterestHist` 500, `klines` 501, `takerlongshortRatio`, `globalLongShortAccountRatio` | 60 s (5m) / 120 s (15m) | 5 (klines) + 0 |
| Liquidation Map · live | Bybit `tickers` all, OKX `instruments` once per mount; 2 WebSockets + the app's shared Binance forceOrder socket | mount | — |
| Perp Screener | fapi `exchangeInfo`, `fundingInfo` | 6 h | 1, — |
| | fapi `premiumIndex` all, `ticker/24hr` all | 60 s | 10 + 40 |
| | Bybit `tickers` all, HL `metaAndAssetCtxs` | 60 s | — |
| Options | Deribit book summary (~0.5 MB) + index price | 60 s | — |
| | Deribit DVOL + historical vol | 5 min | — |
| Whale Tracker | leaderboard (proxy, else 40 MB raw) | 5 min | — |
| | 30 × HL `clearinghouseState`, 250 ms apart | 2 min | — |
| | open wallet: `clearinghouseState` + `userFills` | 30 s | — |
| Heatmaps | fapi `exchangeInfo` (6 h), `ticker/24hr` all (3 min) | | 1, 40 |
| | 40 coins × 4 TFs = 160 × `klines` limit 150 | 3 min | 160 × 2 = 320 |
| Macro | DefiLlama stables ×2 (10 min), DEX (10 min); CoinGecko global (5), categories (10), treasuries (30 min) | | — |
| | spot `klines` 1d ×2 pages | 15 min | 2 × 2 |
| | Coinbase ticker + spot `ticker/price` | 30 s | 2 |
| Trader Tools, Briefing | none | | |
| Dashboard Pro tile | HL `predictedFundings`, fapi `premiumIndex?symbol=BTCUSDT`, `openInterestHist` 25, `globalLongShortAccountRatio` 1, Coinbase + spot price | 2 min | 1 + 2 |
| | Deribit BTC book summary | 10 min (own cache) | — |

Steady-state Binance weight with the heaviest section open: Heatmaps ≈ 360
per 3 min (~120/min); Perp Screener ≈ 51/min; the rest ≤ 5/min. All far under
the client's 3000/min cap; the risk was never the budget but the *queue* (below)
and the repeats on tab switches.

Derivatives alerts: no alert code exists under `features/pro/derivatives` on
this base; nothing to audit yet (another branch is adding whale alerts).

## Duplicates found

| Answer | Asked by | Before |
|---|---|---|
| HL `predictedFundings` | Derivatives (60 s), tile (2 min) | two POSTs, nothing shared |
| HL `metaAndAssetCtxs` | Derivatives OI card (60 s), Perp Screener (60 s) | two POSTs per minute when switching |
| fapi `exchangeInfo` (~1 MB) | Heatmaps, Perp Screener | one 6 h cache *each* |
| fapi `ticker/24hr` all (weight 40) | Heatmaps (3 min cache), Perp Screener (none) | re-fetched on every Screener mount |
| fapi `premiumIndex?symbol=BTCUSDT` | Derivatives OI card, tile | two calls |
| Bybit `tickers?category=linear` | Perp Screener, Liquidation Map live feed | two calls per Map mount |
| Deribit BTC book summary (~0.5 MB) | Options (60 s), tile (10 min) | two downloads |
| Coinbase + Binance spot price | Macro premium card (30 s), tile (2 min) | `loadPremium` shared the code but not the answer |

`jget` already merges *concurrent* identical GETs (`mdReqs`), which hides none
of these: they are seconds apart, and the Hyperliquid calls are POSTs.

## What changed

- `src/features/pro/shared/cache.ts`: `cached(key, ttlMs, load, {failTtlMs})`
  — TTL + in-flight dedupe keyed by URL or POST body; a rejection is not kept
  unless `failTtlMs` says so (used for the 6 h listings so a failure retries
  after 5 min, as the old per-module code did). `cachedGet(url, ttl, opts)` is
  jget through it. `cacheStats()` for measuring, `clearCache()` for tests.
- `shared/hyperliquid.ts` `hlInfo(body)` — one POST per body per 30 s.
- `shared/binance.ts` — `loadCryptoPerpSet()` (exchangeInfo, 6 h, parsed
  once), `loadTicker24h()` and `loadPremiumIndexAll()` (30 s).
- Fetchers switched to them, names and signatures unchanged: derivatives
  `api.ts`, perps `api.ts`, heatmaps `rsiScan.ts`, options `deribit.ts`
  (+ `fetchBookSummaryRaw`), macro `macroData.ts` (its private cache now *is*
  the shared one; `loadPremium` cached 10 s), liqmap `api.ts`, and the tile's
  `proSnapshot.ts`.
- TTLs are at most half the fastest poll that uses them (30 s against 60 s
  polls, 10 s against the 30 s premium card), so no card ever shows an answer
  older than its own refresh promise.

### Heatmap scan vs the chart

`jget`'s Binance slot queue (`src/api/slotQueue.ts`) hands out one slot per
50 ms, `high` before `normal`; only the visible chart's own history asks for
`high`. The heatmap's 160 klines were `normal`, so a scan starting while the
chart or the signal scanner loaded shared the queue with them first come first
served. Added a third tier, `low`, served only when nothing else waits, and
the scan's klines use it (`rsiScan.loadTf`, `priority: 'low'`). Batch size
stays 4 coins (16 requests in flight) — with `low` it cannot delay anything
else, and the 3-minute page cache and `isStale` drop keep a tab switch free.
Covered by `src/api/slotQueue.test.ts`; `scripts/test-engines.mjs` still passes.

## Before / after

Sub-tab sweep **Derivatives → Perp Screener → Heatmaps → Derivatives → Perp
Screener → Options**, 3 s on each, 18 s in all, started ~5 s after boot (the
dashboard tile had just made its first read). Counts of the shared calls only.

| Call | Before (from the code paths) | After (measured) |
|---|---|---|
| HL `predictedFundings` | 2 | **0** (the tile's read, 30 s old at most, served both Derivatives visits) |
| HL `metaAndAssetCtxs` | 4 | **1** |
| fapi `exchangeInfo` | 2 | **1** |
| fapi `fundingInfo` | 1 | 1 |
| fapi `ticker/24hr` all (w 40) | 3 | **1** |
| fapi `premiumIndex` all (w 10) | 2 | **1** |
| fapi `premiumIndex?symbol=BTCUSDT` | 2 | **0** (tile's) |
| Bybit `tickers` all | 2 | **1** |
| Deribit BTC book | 1 (+1 tile at boot) | **0** in the window (tile's) |
| **Total** | **19** | **6** |
| Binance weight of the above | 1+1+120+20+2 = 144 | 1+40+10 = 51 |

The heatmap scan itself is unchanged in volume (160 klines per 3 min, 31 of
them landed in this 18 s window) — it is now just last in the queue.

Full-app smoke (`npm run smoke`, port 8717) with the new Pro Desk step: 14/14
gates PASS, 0 app-level JS errors, 36 s total (the Pro step adds ~16 s). Each
of the 9 sections mounted a card and no ErrorBoundary fired; at 360 px wide
Derivatives and Heatmaps have no horizontal page overflow.

## Not changed (follow-ups)

- The tile's `openInterestHist limit=25` and `globalLongShortAccountRatio
  limit=1` differ from the Derivatives section's `limit=48` URLs, so they do
  not share; they are weight-free `futures/data` calls, left alone.
- `premiumIndex?symbol=X` could be answered from a fresh `premiumIndex` (all)
  answer when the Screener is open; not done, the saving is weight 1.
- `client.ts` `weightOf` over-prices `exchangeInfo` (20 vs 1) and all-tickers
  (80 vs 40); harmless smoothing, left for a client-side change.
- Whale Tracker's 30 serial `clearinghouseState` POSTs are not cached here
  (another branch owns that section).
