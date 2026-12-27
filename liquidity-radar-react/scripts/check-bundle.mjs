// Bundle-size budget check. Run after `vite build` (see "check:bundle" in
// package.json): it scans dist/assets and fails the build when a file crosses
// its budget, so a heavy import sneaking into the first load is caught in CI
// instead of on a user's phone.
//
// The app deliberately splits: vendor chunks (React, charts, Supabase) load on
// the first screen, while TensorFlow.js and other ML packages are dynamic
// imports that never touch the initial load. Budgets below reflect that:
// entry-critical chunks are held tight, lazy chunks get room.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Resolved from this file, not the cwd, so it works from any directory.
const ASSET_DIRS = ['../dist/assets'].map((p) => fileURLToPath(new URL(p, import.meta.url)))
for (const dir of ASSET_DIRS) {
  if (!existsSync(dir)) {
    console.error(`No build output at ${dir} — run \`npm run build\` first.`)
    process.exit(1)
  }
}

// name-fragment -> max gzip size in KB. The first matching fragment wins.
// Each budget is the measured size (2026-12-08, perf/bundle-and-css) + 10 %,
// so a gain cannot quietly regress; raise one only with a comment saying why.
const BUDGETS = [
  // The entry chunk: 73 KB after the click-opened chart tools, the alerts
  // dialog, the account menu and the Signals / Analysis views went lazy.
  { match: /^index-/, kb: 80 },
  // First load: vendor-react + charts (the Pro Terminal's React chunk is the
  // larger of the two apps at 69 KB).
  { match: /vendor-react|vendor-charts/, kb: 76 },
  // Supabase is a dynamic import (only when auth is used) but keep it bounded.
  { match: /vendor-supabase/, kb: 60 },
  // Firebase (firebase/app + firebase/auth + firebase/firestore/lite), the
  // other account backend: a dynamic import taken only when the site runs on
  // it (feat/firebase-auth-backend, 2026-12-25). Measured 85 KB gz
  // + 10 %. firebase/auth is the bulk (the popup / redirect / credential
  // flows); the lite Firestore client is used instead of the full one (REST
  // only, no realtime listeners: a third of the size).
  { match: /vendor-firebase/, kb: 94 },
  // The WebGL backend is not shipped: tfBackend.ts pins every model to the
  // CPU backend, and features/ml/tf.ts imports only core + layers + cpu. A
  // chunk with this name means the `@tensorflow/tfjs` umbrella crept back in.
  { match: /tfjs-backend-webgl/, kb: 0 },
  // The direction model's worker (features/ml/ml.worker.ts): TensorFlow core
  // + layers + CPU backend bundled into one file for its own thread, fetched
  // only when a prediction is shown. Measured 2026-12-11 (perf/chart-fast-
  // response) ~146 KB gz + 10 %.
  { match: /ml\.worker/, kb: 161 },
  // Lazy ML chunks: loaded on demand (core 61, layers 51, cpu backend 33).
  { match: /tfjs-core|tfjs-layers|tfjs/, kb: 67 },
  // Lazy feature chunks, each opened on demand.
  // 74 → 80 (2026-12-13): the pro panes (#260) and the CVD / volume-profile
  // / whale upgrade (#262) each added a few KB to this shared chart chunk;
  // then 80 → 86 for the order book work (feature/orderbook-pro: deep local
  // book, large-order walls layer + panel, reworked depth heatmap); measured
  // 83 KB gz with all three merged. 86 → 90 for the chart Liquidations
  // layer (feature/liq-whale-ml: forceOrder buffer, overlay, panel):
  // measured 85 KB gz on master 3765000, 88 KB gz with it. 90 → 95
  // (feature/cvd-spot-perp-dpoc: spot + perp CVD feed and pane, developing
  // POC, +3.2 KB on its own): 92 KB gz with both, plus headroom.
  { match: /companionCharts/, kb: 95 },
  { match: /^content-/, kb: 53 },
  // 49 → 54 (2026-12-23, feature/pine-library-imports): the Pine runtime it
  // carries learned TradingView library imports (linker, overloads by type,
  // enums, chart.point, polyline): 52 KB gz measured.
  // 54 → 62 (2026-12-24, feature/pine-lang-parity): matrix.*, the array gaps,
  // timestamp()/timezones, plot/plotshape arguments, logs, indicator(timeframe=)
  // alignment: 60 KB gz measured. 62 → 64 (2026-12-24,
  // feature/data-window-sources): Pine input.source bound to indicator
  // outputs (graph refs, source binding, removal fallback + notices), plot
  // display / precision / format, status-line parts, Data Window rows.
  // 64 → 66 (2026-12-24, feature/pine-strategy-parity): the strategy broker
  // learned partial exits, OCA groups, stop-limit, FIFO/ANY, margin and risk
  // rules, and the closedtrades/opentrades functions (+4 KB gz on its own).
  // 66 → 74 (2026-12-25, feature/indicators-tv-parity): the indicator
  // catalogue this chunk carries grew by TradingView's remaining built-ins
  // (36 defs, mathExtra, candlePatterns, the open-interest feed): 71 KB gz
  // measured.
  { match: /^store-/, kb: 74 },
  // 41 → 42 (2026-12-25, fix/qa-followups): the launcher now checks what lies
  // under it once the page is still and lifts or parks (components/chat
  // AiAssistant) — 41.9 KB gz measured.
  { match: /AiAssistant/, kb: 42 },
  { match: /BubblesCanvas/, kb: 33 },
  // The Pine Script worker (its own thread, fetched when a script runs). It sat
  // at 28 KB; the v6 value casts (color(na), string(x)…) tipped it to 29.
  // 29 → 34 (2026-12-23): TradingView library imports (see store- above),
  // 32 KB gz measured.
  // 34 → 40 (2026-12-24, feature/pine-lang-parity): the same language additions
  // as store- above (matrix.*, timestamp, plot arguments, logs): 38 KB gz measured.
  // 40 → 43 (2026-12-24, feature/pine-strategy-parity): the strategy broker
  // (see store- above), +3 KB gz on its own.
  // 43 → 47 (2026-12-25, feature/pine-request-data): the request.* data
  // universe — the TradingView→app symbol alias table (constants/instruments),
  // the FRED field table (pine/economic), ticker.* derived bars through the
  // chart's own Renko / Line Break / Kagi / P&F builders, and the lower-TF
  // intrabar grouping: 46 KB gz measured.
  // 47 → 50 (2026-12-25, feature/pine-lib-robustness): what the real-library
  // corpus (scripts/fixtures/pine-libs) needed — module-scoped library
  // methods, pruning a library's example code at link time, named array.*
  // arguments, color.r/g/b/t, wrapped strings and comma statements in the
  // parser: 47.8 → 49.7 KB gz measured (+1.9 KB, all engine semantics).
  { match: /pine\.worker/, kb: 50 },
  // The indicator worker (features/charts/indicators/indicators.worker.ts):
  // the catalogue's maths on its own thread, fetched when a chart has
  // indicators. It sat under the 16 KB default until the TradingView
  // built-in parity round (feature/indicators-tv-parity: 36 new defs, the
  // mathExtra / candlePatterns maths): 23 KB gz measured 2026-12-25.
  { match: /indicators\.worker/, kb: 26 },
  // The owner's TradingView ports (twelve Pine sources, ~41 KB gz; the Candle
  // King toolkit alone is ~14 KB since its 2026-12-13 update): fetched only
  // when the Pine panel's example list mounts, never on first load.
  { match: /tvExamples/, kb: 46 },
  // The indicator renderer (features/charts/indicators/render.ts), on every
  // chart. The pro panes (feature/pro-panes: placement overrides, maximize /
  // restore, per-pane scale modes, the 40px minimum) took it just past the
  // 16 KB default, to 16.4 KB gz (2026-12-13). 18 → 20 (2026-12-24,
  // feature/data-window-sources + pine-lang): status-line title/args/value
  // parts, plot display / precision / format, Pine plotchar text and the
  // full shape set — 18.6 KB gz measured once the branches met.
  { match: /^render-/, kb: 20 },
  // The Pine editor tab (components/chart/PinePanel + pine/scripts), opened
  // on demand. It sat on the 16 KB default; the script favourites (star per
  // row, starred-first order) took it to 16.2 KB gz (2026-12-25,
  // feature/chart-econ-share).
  { match: /^PinePanel-/, kb: 18 },
  // Everything else (largest: NeuralDashboard 13, engine app 12).
  { match: /.*/, kb: 16 },
]

// The main stylesheet (index.css, 64 KB gz after the 2026-12-08 dedup) and the
// small per-chunk stylesheets (calendar, heat map, settings, signals, neural).
const CSS_KB = 71

const gzKb = (buf) => Math.ceil(gzipSync(buf).length / 1024)
let failed = false

for (const dir of ASSET_DIRS) {
  let checked = 0
  console.log(`\n${dir}`)
  for (const f of readdirSync(dir)) {
    if (!/\.(js|css)$/.test(f)) continue
    checked++
    const size = gzKb(readFileSync(join(dir, f))) // gzip, what goes over the wire
    const isCss = f.endsWith('.css')
    const budget = isCss ? CSS_KB : (BUDGETS.find((b) => b.match.test(f)) || BUDGETS.at(-1)).kb
    const ok = size <= budget
    if (!ok) failed = true
    console.log(`${ok ? '✓' : '✗'} ${f} ${size}KB / ${budget}KB gz`)
  }
  if (checked === 0) {
    console.error(`No .js/.css files found in ${dir} — nothing was checked.`)
    process.exit(1)
  }
}

if (failed) {
  console.error('\nBundle budget exceeded — trim the import or raise the budget consciously (with a comment saying why).')
  process.exit(1)
}
console.log('\nAll bundle budgets respected.')
