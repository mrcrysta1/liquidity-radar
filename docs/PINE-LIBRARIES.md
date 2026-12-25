# Pine library imports

A script's `import Author/Library/N as alias` lines are resolved like this:

1. `src/features/charts/pine/libraries.ts` fetches each path through `/api/pine-lib?path=` (nested imports too), caches the source in memory and `localStorage` (`lr-pineLib:*`; a library version never changes) and hands the sources to `runPine`.
2. `api/pine-lib.mjs` (Vercel function) looks the library up on TradingView — the author's library list (cached per author for 10 min), then the public search, then `pine-facade get/{PUB;id}/{version}`. Each TradingView request has its own 6 s timeout inside a 22 s budget (`vercel.json` gives the function 30 s). A renamed author (`HeWhoMustNotBeNamed` → `Trendoscope`) still resolves when exactly one library of that name exists; the body then carries `renamedTo`.
3. `src/features/charts/pine/link.ts` links the libraries in front of the script: every top-level name is prefixed `Author/Library/N::`, methods are registered under their short name too and each call site knows which modules it can see, so two libraries' same-named methods never collide. A library's example code (plots, inputs, tables) is dropped; only its declarations and the constants they read stay.

Failures: a 429 / 5xx / network error is retried with back-off (2 s, 5 s, 15 s, 60 s); a 400 / 403 / 404 is kept for 10 min. The editor shows a `Library check:` line in the problems strip with the exact reason and a **Retry** button (`retryLibraries()`), and every proxy error says what to change (`Version 4 of Acme/gone does not exist … change the import line to Acme/gone/3`).

In `vite dev` the same `/api/pine-lib` route is served by a middleware in `vite.config.ts` that calls `loadLibrary()` from `api/pine-lib.mjs` directly (production is untouched).

## The fixture corpus

`liquidity-radar-react/scripts/fixtures/pine-libs/` holds real open-source TradingView libraries, one `<Author>__<Library>__<N>.pine` per path plus `index.json` (path, TradingView publication id, resolved version, sha256, capture date, nested imports). `scripts/test-engines.mjs` ("pine: real-library corpus") parses, links and runs a consumer snippet for every fixture offline; with no fixtures it skips loudly.

Refresh (network):

```
cd liquidity-radar-react
node scripts/refresh-pine-libs.mjs                     # the default corpus (DEFAULT_PATHS in the script)
node scripts/refresh-pine-libs.mjs Author/Lib/3 …      # add or refresh specific paths (nested imports follow)
```

The script uses the proxy's own `loadLibrary()`, so a fixture is exactly what the app receives. A path that cannot be fetched keeps its previous capture and is listed at the end. After adding a library, give it a consumer snippet in `CONSUMERS` (test-engines.mjs) that exercises one or two exports and plots finite values.
