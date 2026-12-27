// Unit tests for the pure engines.
//
// No test framework and no new dependency: Node 24 strips TypeScript types on
// import, so these run the real modules the app ships. Keep every assertion
// here free of network, DOM and clock — anything that needs those belongs in
// the browser smoke gate (`npm run smoke`).
//
//   node scripts/test-engines.mjs
import { pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const src = (p) => pathToFileURL(resolve(__dirname, '..', 'src', p)).href

const { swings, structureEvents, classifyPriceOI, bookMetrics, liquidityScore, fmtUsd } =
  await import(src('features/charts/sidePanels/metrics.ts'))
const {
  bucketIndex,
  bucketEnd,
  resample,
  tfDef,
  normalizeTf,
  TIMEFRAMES,
  parseTimeframe,
  baseFor,
  fmtTf,
  customTfDef,
  isTf,
  createFolder,
  mergeOlderPage,
} = await import(src('services/timeframe.ts'))
const { buildRangeBars, atr, niceRange, autoRangeSize, minSafeRange, MAX_RANGE_BARS } =
  await import(src('features/charts/series/rangeBars.ts'))
const rangeAtr = atr
const { heikinAshi, heikinAshiNext, heikinAshiOf, heikinAshiBar } = await import(
  src('features/charts/series/heikinAshi.ts')
)
const { columnUp } = await import(src('features/charts/series/basicSeries.ts'))
const { buildRenko } = await import(src('features/charts/series/renko.ts'))
const { buildDerivedBars, derivedSize } = await import(src('features/charts/series/derivedBars.ts'))
const { buildLineBreak, clampLineBreak } = await import(src('features/charts/series/lineBreak.ts'))
const { buildKagi, kagiYangEnd } = await import(src('features/charts/series/kagi.ts'))
const { buildPointFigure, clampPnfReversal, pnfBoxes } = await import(
  src('features/charts/series/pointFigure.ts')
)
const { noteLimitResponse, cooldownLeft, isRateLimited, isBinanceUrl } = await import(
  src('api/rateLimit.ts')
)
const { pfmt, nfmt, cfmt, priceFormatFor } = await import(src('utils/format.ts'))
const { safeUrl } = await import(src('utils/url.ts'))
const { newsSimplify } = await import(src('features/news/newsItem.ts'))
const { mergeNewsFeeds, loadNewsProgressive, hedge, newsDedup } = await import(src('features/news/newsLoad.ts'))
const { VENUES, isUsdQuoted } = await import(src('features/advanced/venues.ts'))
const { groupAggTrades, autoThreshold, gapLabelSpot, whaleLegendCompact } = await import(
  src('features/whales/whaleMath.ts')
)
const { tierRadius, tierThresholds } = await import(src('features/whales/whaleDisplay.ts'))
const alerts = await import(src('features/alerts/rules.ts'))
const wls = await import(src('features/favorites/watchlists.ts'))
const { buildVolumeProfile, computeVolumeProfile, clampRows, clampValueArea } = await import(
  src('features/charts/volumeProfile.ts')
)

const { ProviderChain, klineFreshness, createPacer, toKlineRows } = await import(
  src('services/providerChain.ts')
)
const { KlineHub, MAX_HUB_STREAMS, StreamMux } = await import(src('services/streamMux.ts'))

let pass = 0
const fails = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
  } else {
    fails.push(name + (detail === undefined ? '' : ' — got ' + JSON.stringify(detail)))
  }
}
const eq = (name, a, b) => ok(name, Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b), a)
const near = (name, a, b, tol = 1e-6) => ok(name, Math.abs(a - b) <= tol, a)

const bar = (i, h, l, c) => ({ t: i * 60000, o: c, h, l, c, v: 1 })

// ---------------------------------------------------------------- structure
{
  const up = []
  for (let i = 0; i <= 6; i++) up.push(bar(i, 100 + i, 99 + i, 100 + i))
  for (let i = 1; i <= 6; i++) up.push(bar(6 + i, 106 - i, 105 - i, 106 - i))
  const sw = swings(up)
  eq('swings: one apex', sw.length, 1)
  eq('swings: apex is a high', sw[0].type, 'high')

  const flat = []
  for (let i = 0; i < 4; i++) flat.push(bar(i, 100 + i, 99 + i, 100 + i))
  for (let i = 0; i < 4; i++) flat.push(bar(4 + i, 110, 108, 109))
  for (let i = 0; i < 4; i++) flat.push(bar(8 + i, 105 - i, 104 - i, 105 - i))
  eq('swings: a flat top is one swing, not four', swings(flat).length, 1)

  const path = []
  let px = 100
  ;[20, -10, 25, -10, 25, -10].forEach((d) => {
    for (let j = 1; j <= 6; j++) {
      px += d / 6
      path.push(bar(path.length, px + 0.4, px - 0.4, px))
    }
  })
  const sw2 = swings(path)
  ok('swings: labels are HH/HL/LH/LL', sw2.some((s) => s.label === 'HH') && sw2.some((s) => s.label === 'HL'))
  const ev = structureEvents(path, sw2)
  ok('structure: fires events on a staircase', ev.length > 0, ev.length)
  ok(
    'structure: never dated before confirmation',
    ev.every((e) => {
      const s = sw2.find((x) => x.price === e.price)
      return !s || e.index >= s.index + 3
    }),
  )
  eq('structure: one event per swing', new Set(ev.map((e) => e.price)).size, ev.length)

  eq('swings: empty input is safe', swings([]).length, 0)
  eq('structure: empty input is safe', structureEvents([], []).length, 0)

  // Performance: the chart can hold thousands of bars.
  const big = []
  for (let i = 0; i < 6000; i++) {
    const p = 100 + Math.sin(i / 9) * 8 + Math.sin(i / 53) * 20
    big.push(bar(i, p + 0.6, p - 0.6, p))
  }
  const t0 = Date.now()
  structureEvents(big, swings(big))
  const ms = Date.now() - t0
  ok('structure: 6000 bars under 250ms', ms < 250, ms + 'ms')
}

// ------------------------------------------------------------------ regime
{
  eq('regime: price up, OI up', classifyPriceOI(2, 3).regime, 'LONGS_BUILDING')
  eq('regime: price down, OI up', classifyPriceOI(-2, 3).regime, 'SHORTS_BUILDING')
  eq('regime: price down, OI down', classifyPriceOI(-2, -3).regime, 'LONGS_CLOSING')
  eq('regime: price up, OI down', classifyPriceOI(2, -3).regime, 'SHORTS_CLOSING')
  eq('regime: inside the dead band is flat', classifyPriceOI(0.05, 0.02).regime, 'FLAT')
  ok('regime: every quadrant explains itself', classifyPriceOI(2, 3).meaning.length > 30)
}

// --------------------------------------------------------------- order book
{
  const bids = Array.from({ length: 40 }, (_, i) => ({ price: 100 - i * 0.1, size: i === 5 ? 500 : 10 }))
  const asks = Array.from({ length: 40 }, (_, i) => ({ price: 100.1 + i * 0.1, size: 10 }))
  const m = bookMetrics(bids, asks)
  ok('book: returns metrics', !!m)
  near('book: mid', m.mid, 100.05, 1e-9)
  ok('book: spread in bps is positive', m.spreadBps > 0, m.spreadBps)
  ok('book: depth counted in quote currency', m.bidDepth1 > 1000, m.bidDepth1)
  ok('book: finds the planted wall', m.walls.some((w) => w.side === 'bid' && w.size === 500))
  ok('book: slippage covers both sides', m.slippage.filter((s) => s.side === 'buy').length === 3)
  eq('book: empty side returns null', bookMetrics([], asks), null)

  const sc = liquidityScore(m, 2.4e9)
  eq('score: five components', sc.components.length, 5)
  ok('score: slippage is one of them', sc.components.some((c) => c.key === 'slippage'))
  ok('score: 0..100', sc.value >= 0 && sc.value <= 100, sc.value)
  ok('score: weights sum to 1', Math.abs(sc.components.reduce((s, c) => s + c.weight, 0) - 1) < 1e-9)
  ok('score: every component explains itself', sc.components.every((c) => c.reason.length > 3))
  const noVol = liquidityScore(m, undefined)
  ok('score: survives missing volume', noVol.value >= 0 && noVol.value <= 100, noVol.value)
}

// --------------------------------------------------------------- timeframes
{
  ok('tf: catalogue is populated', TIMEFRAMES.length > 10, TIMEFRAMES.length)
  eq('tf: 1M is a month, not a minute', normalizeTf('1M'), '1M')
  eq('tf: 1m stays a minute', normalizeTf('1m'), '1m')
  const d = tfDef('15m')
  eq('tf: 15m resolves', d.id, '15m')

  // Resampling only does work where factor > 1; feed it candles of the
  // definition's own base interval, which is what the app does.
  const def45 = tfDef('45m')
  eq('tf: 45m is built from 15m bars', def45.base + 'x' + def45.factor, '15mx3')
  const step = 15 * 60000
  const t0 = Date.UTC(2026, 0, 1)
  const base = []
  for (let i = 0; i < 120; i++) base.push({ t: t0 + i * step, o: i, h: i + 1, l: i - 1, c: i + 0.5, v: 1 })
  const out = resample(base, def45)
  eq('resample: folds three bars into one', out.length, 40)
  ok('resample: strictly increasing', out.every((c, i) => i === 0 || c.t > out[i - 1].t))
  ok('resample: bucket opens align to the interval', out.every((c) => (c.t - t0) % (step * 3) === 0))
  ok('resample: open is the first member', out[0].o === base[0].o)
  ok('resample: close is the last member', out[0].c === base[2].c)
  ok('resample: high is the max of its members', out[0].h === Math.max(base[0].h, base[1].h, base[2].h))
  ok('resample: low is the min of its members', out[0].l === Math.min(base[0].l, base[1].l, base[2].l))
  near('resample: volume sums', out[0].v, 3)
  eq('resample: empty input is safe', resample([], def45).length, 0)
  eq('resample: a native interval passes through', resample(base, tfDef('15m')).length, base.length)

  // Calendar-aware month ends, not a fixed 30 days.
  const jan = Date.UTC(2026, 0, 1)
  eq('bucketEnd: January rolls to February', bucketEnd(jan, tfDef('1M')), Date.UTC(2026, 1, 1))
  ok('bucketIndex: monotonic', bucketIndex(t0 + 1e6, d) > bucketIndex(t0, d))
  // 7m does not divide a day: buckets restart at 00:00 UTC, the last one short.
  const d7 = customTfDef('7m')
  const day0 = Date.UTC(2026, 9, 23)
  ok('bucket 7m: a new day starts a new bucket', bucketIndex(day0, d7) !== bucketIndex(day0 - 60000, d7))
  eq('bucket 7m: same bucket inside 7 minutes', bucketIndex(day0 + 6 * 60000, d7), bucketIndex(day0, d7))
  eq('bucket 7m: the last bucket ends at midnight', bucketEnd(day0 - 5 * 60000, d7), day0)
  eq('bucket 7m: a full bucket is 7 minutes', bucketEnd(day0, d7), day0 + 7 * 60000)
  eq('bucket 15m: dividing intervals are unchanged', bucketEnd(day0, tfDef('15m')), day0 + 900000)
}

// ------------------------------------------- older-history paging (resampled)
// The loaded series usually starts mid-bucket, and a resampled bucket is
// stamped with its first member's time — so the older page ends with the rest
// of that same bucket. It must fold into one candle, not draw twice.
{
  const def45 = tfDef('45m')
  const step = 15 * 60000
  const t0 = Date.UTC(2026, 0, 1)
  const all = []
  for (let i = 0; i < 300; i++) all.push({ t: t0 + i * step, o: i, h: i + 1, l: i - 1, c: i + 0.5, v: 1 })
  // First page from row 100: 100 % 3 = 1, so it opens one bar into a bucket.
  const shown = resample(all.slice(100), def45)
  const page = resample(all.filter((r) => r.t < shown[0].t), def45)
  const naive = page.concat(shown).map((c) => bucketIndex(c.t, def45))
  ok('paging: the naive prepend repeats a bucket (the bug)', naive.some((b, i) => i > 0 && b === naive[i - 1]))
  const { candles, added, merged } = mergeOlderPage(page, shown, def45)
  const ids = candles.map((c) => bucketIndex(c.t, def45))
  ok('paging: no bucket appears twice', ids.every((b, i) => i === 0 || b !== ids[i - 1]))
  ok('paging: times strictly ascending', candles.every((c, i) => i === 0 || c.t > candles[i - 1].t))
  ok('paging: the split bucket was merged', merged)
  eq('paging: added counts only new buckets', added, page.length - 1)
  eq('paging: one candle per bucket overall', candles.length, resample(all, def45).length)
  near('paging: volume preserved', candles.reduce((a, c) => a + c.v, 0), 300)
  const whole = resample(all, def45)
  eq('paging: merged bucket equals a clean resample', candles[added], whole[added])
  eq('paging: merged bucket keeps the shown close', candles[added].c, shown[0].c)
  eq('paging: newer candles untouched', candles.slice(added + 1), shown.slice(1))
  // Native interval: nothing to merge, everything older is added.
  const d15 = tfDef('15m')
  const n = mergeOlderPage(all.slice(0, 100), all.slice(100), d15)
  eq('paging: native interval prepends as-is', [n.added, n.merged, n.candles.length], [100, false, 300])
  // Room cap trims the oldest new candles, never the merge.
  const capped = mergeOlderPage(page, shown, def45, 5)
  eq('paging: room caps what is added', [capped.added, capped.merged], [5, true])
  ok('paging: capped result still ascending', capped.candles.every((c, i) => i === 0 || c.t > capped.candles[i - 1].t))
  // Overlap and disorder from a provider never leak into the series.
  const messy = mergeOlderPage([page[2], page[1], page[3], shown[0], shown[1]], shown, def45)
  ok('paging: overlapping or unsorted page stays strictly ascending', messy.candles.every((c, i) => i === 0 || c.t > messy.candles[i - 1].t))
  eq('paging: an empty page adds nothing', mergeOlderPage([], shown, def45), { candles: shown, added: 0, merged: false })
}

// ------------------------------------------------------- custom timeframes
// Ported from the Pro terminal's core/timeframes.test.ts, plus the main app's
// resolution rules (canonical ids, catalogue hits, limits).
{
  eq('ctf: parses 45m', parseTimeframe('45m'), 2700)
  eq('ctf: parses 7m', parseTimeframe('7m'), 420)
  eq('ctf: parses 3d', parseTimeframe('3d'), 259200)
  eq('ctf: parses 90s', parseTimeframe('90s'), 90)
  eq('ctf: rejects junk', parseTimeframe('x'), null)
  eq('ctf: rejects zero', parseTimeframe('0m'), null)
  eq('ctf: base for 45m', baseFor(2700), { base: '15m', factor: 3 })
  eq('ctf: base for 7m', baseFor(420), { base: '1m', factor: 7 })
  eq('ctf: base for 15s', baseFor(15), { base: '1s', factor: 15 })
  eq('ctf: base for 1h is native', baseFor(3600).base, '1h')
  eq('ctf: base for 16h is 8h', baseFor(57600), { base: '8h', factor: 2 })
  eq('ctf: formats 45m', fmtTf(2700), '45m')
  eq('ctf: formats 30s', fmtTf(30), '30s')
  eq('ctf: formats a day', fmtTf(86400), '1d')

  for (const id of ['6h', '8h', '12h']) {
    const d = tfDef(id)
    eq('tf: ' + id + ' is in the catalogue and native', [d.id, d.base, d.factor, !!d.custom], [id, id, 1, false])
  }
  const d7 = customTfDef('7m')
  eq('ctf: 7m folds seven 1m bars', [d7.id, d7.base, d7.factor, d7.custom, d7.group], ['7m', '1m', 7, true, 'Minutes'])
  const d90 = customTfDef('90s')
  eq('ctf: 90s folds 1s bars', [d90.base, d90.factor, d90.group, d90.long], ['1s', 90, 'Seconds', '90 Seconds'])
  const d2 = customTfDef('2d')
  eq('ctf: 2d folds 1d bars', [d2.id, d2.label, d2.base, d2.factor], ['2d', '2D', '1d', 2])
  eq('ctf: 60m is the catalogue hour', customTfDef('60m').id, '1h')
  eq('ctf: 45m is the catalogue entry', customTfDef('45m').custom, undefined)
  eq('ctf: uppercase H reads as hours', customTfDef('6H').id, '6h')
  eq('ctf: 2M is two calendar months', [customTfDef('2M').base, customTfDef('2M').factor], ['1M', 2])
  eq('ctf: 1M stays the month', customTfDef('1M').id, '1M')
  eq('ctf: too many base rows is refused', customTfDef('500s'), null)
  eq('ctf: junk is refused', customTfDef('abc'), null)
  eq('ctf: tfDef resolves a custom id', tfDef('7m').factor, 7)
  eq('ctf: tfDef falls back for junk', tfDef('nope').id, '15m')
  eq('ctf: normalizeTf canonicalises', normalizeTf('120m'), '2h')
  ok('ctf: isTf accepts a canonical custom id', isTf('7m'))
  ok('ctf: isTf refuses a non-canonical spelling', !isTf('420s'))
  eq('ctf: 1m is still the minute', normalizeTf('1m'), '1m')

  // Resampling a custom interval: 7m from 1m bars, bucketed on absolute time.
  const t0 = Date.UTC(2026, 0, 1)
  const start = Math.ceil(t0 / 420000) * 420000
  const base = []
  for (let i = 0; i < 70; i++) base.push({ t: start + i * 60000, o: i, h: i + 1, l: i - 1, c: i + 0.5, v: 1 })
  const out = resample(base, d7)
  eq('ctf: 70 × 1m make ten 7m bars', out.length, 10)
  ok('ctf: 7m bars open on 7-minute boundaries', out.every((c) => c.t % 420000 === 0))
  eq('ctf: 7m bar folds its members', [out[0].o, out[0].h, out[0].l, out[0].c, out[0].v], [0, 7, -1, 6.5, 7])
  // The live folder keeps the forming 7m bar current.
  const f = createFolder(d7)
  f.seed(base.slice(0, 66))
  const live = f.push({ t: start + 66 * 60000, o: 66, h: 99, l: 60, c: 70, v: 2 })
  eq('ctf: live fold spans the bucket so far', [live.t, live.h, live.l, live.c, live.v], [start + 63 * 60000, 99, 60, 70, 5])
  // 90s from 1s.
  const s0 = Math.ceil(t0 / 90000) * 90000
  const secs = []
  for (let i = 0; i < 270; i++) secs.push({ t: s0 + i * 1000, o: 1, h: 2, l: 0.5, c: 1.5, v: 1 })
  const o90 = resample(secs, d90)
  eq('ctf: 270 × 1s make three 90s bars', o90.length, 3)
  near('ctf: 90s volume sums', o90[1].v, 90)
}

// -------------------------------------------------------------- range bars
// Ported from the Pro terminal's core/chart/rangeBars.test.ts, on the main
// app's candle shape.
{
  const srcBars = Array.from({ length: 200 }, (_, i) => {
    const o = 100 + Math.sin(i / 5) * 10
    const c = o + ((i % 3) - 1) * 2
    return { t: 1_000_000 + i * 60000, o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c, v: 4 }
  })
  const rb = buildRangeBars(srcBars, 3)
  ok('range: builds plenty of bars', rb.length > 10, rb.length)
  ok('range: no bar exceeds the range', rb.every((b) => b.h - b.l <= 3 + 1e-9))
  ok('range: times strictly increase', rb.every((b, i) => i === 0 || b.t > rb[i - 1].t))
  ok('range: times step in whole seconds', rb.every((b, i) => i === 0 || (b.t - rb[i - 1].t) % 1000 === 0))
  ok('range: every closed bar spans exactly the range', rb.slice(0, -1).every((b) => Math.abs(b.h - b.l - 3) < 1e-9))
  ok('range: each bar opens where the last closed', rb.every((b, i) => i === 0 || Math.abs(b.o - rb[i - 1].c) < 1e-9))
  ok('range: bar times come from the source candles', rb[0].t === srcBars[0].t && rb[rb.length - 1].t >= srcBars[0].t)
  near('range: volume is conserved', rb.reduce((a, b) => a + b.v, 0), 200 * 4, 1e-6)
  eq('range: empty input', buildRangeBars([], 3).length, 0)
  eq('range: non-positive range', buildRangeBars(srcBars, 0).length, 0)
  // A single up candle 100 → 110 with range 2: walks O,L,H,C.
  const one = buildRangeBars([{ t: 60000, o: 100, h: 110, l: 100, c: 110, v: 8 }], 2)
  eq('range: one 10-point candle makes five 2-point bars', one.length, 5)
  eq('range: the first bar is 100 → 102', [one[0].o, one[0].c], [100, 102])
  eq('range: bars from one candle are a second apart', one.map((b) => b.t), [60000, 61000, 62000, 63000, 64000])
  // Deterministic prefix: a live tick only touches the tail.
  const a = buildRangeBars(srcBars.slice(0, 150), 3)
  const b = buildRangeBars(srcBars.slice(0, 151), 3)
  ok('range: adding a candle keeps the closed bars', a.slice(0, -1).every((x, i) => JSON.stringify(x) === JSON.stringify(b[i])))

  const flat = Array.from({ length: 30 }, (_, i) => ({ t: i * 60000, o: 100, h: 102, l: 98, c: 100, v: 1 }))
  near('atr: constant 4-point bars', atr(flat, 14), 4)
  eq('atr: needs more than len bars', atr(flat.slice(0, 14), 14), null)
  eq('nice: rounds up to two figures', niceRange(0.012345), 0.013)
  eq('nice: whole numbers', niceRange(123.4), 130)
  eq('auto: ATR of closed candles', autoRangeSize(flat), 4)
  ok('auto: the live candle does not move it', autoRangeSize(flat.concat([{ t: 31 * 60000, o: 100, h: 200, l: 1, c: 150, v: 1 }])) === 4)
  const floor = minSafeRange(srcBars)
  ok('floor: a tiny range is raised', floor > 0 && buildRangeBars(srcBars, floor).length <= MAX_RANGE_BARS * 1.1, floor)
}

// ------------------------------------------------------------------ renko
// Traditional renko on the close: a brick per full box, two boxes to reverse,
// and the last element may be the forming (partial) brick.
{
  // Candles from closes, one minute apart; each opens on the previous close.
  const fromCloses = (cs, v = 1) =>
    cs.map((c, i) => {
      const o = i ? cs[i - 1] : c
      return { t: i * 60000, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, v }
    })
  const oc = (bars) => bars.map((b) => [b.o, b.c])
  const noWicks = (bars) => bars.every((b) => b.h === Math.max(b.o, b.c) && b.l === Math.min(b.o, b.c))

  eq('renko: empty input', buildRenko([], 1).length, 0)
  eq('renko: non-positive box', buildRenko(fromCloses([100, 105]), 0).length, 0)
  eq('renko: non-finite box', buildRenko(fromCloses([100, 105]), Infinity).length, 0)

  // Trend: one box per brick, each opening where the last closed.
  const up = buildRenko(fromCloses([100, 101, 102, 103.5]), 1)
  eq('renko: trend lays one brick per box, plus the forming one', oc(up), [[100, 101], [101, 102], [102, 103], [103, 103.5]])
  ok('renko: bricks have no wicks', noWicks(up))
  ok('renko: times strictly increase', up.every((b, i) => i === 0 || b.t > up[i - 1].t))
  ok('renko: times are whole seconds', up.every((b) => b.t % 1000 === 0))
  // The first brick's move began in candle 0; each later one in the candle
  // after the previous brick; the forming one in the candle that just closed a brick.
  eq('renko: each brick takes the candle its move began in', up.map((b) => b.t), [0, 120000, 180000, 181000])
  eq('renko: exactly on the box edge is a whole brick, no forming one', buildRenko(fromCloses([100, 101, 102]), 1).length, 2)

  // Reversal needs two boxes from the top of the last brick.
  const pull = buildRenko(fromCloses([100, 101, 102, 103, 102.2, 101.01]), 1)
  eq('renko: a pullback short of two boxes lays no brick', oc(pull.slice(0, 3)), [[100, 101], [101, 102], [102, 103]])
  eq('renko: only a forming reversal brick follows it', [pull.length, pull[3].o, pull[3].c], [4, 102, 101.01])
  const rev = buildRenko(fromCloses([100, 101, 102, 103, 102.2, 101]), 1)
  eq('renko: two boxes down reverses, from the bottom of the last brick', oc(rev).slice(-1), [[102, 101]])
  ok('renko: the reversal brick is a down brick', rev[rev.length - 1].c < rev[rev.length - 1].o)
  const cont = buildRenko(fromCloses([100, 101, 102, 103, 101, 100]), 1)
  eq('renko: after a reversal one box continues the new trend', oc(cont).slice(-2), [[102, 101], [101, 100]])
  const back = buildRenko(fromCloses([100, 101, 102, 103, 101, 102.5]), 1)
  eq('renko: going back up needs two boxes again', oc(back).slice(-2), [[102, 101], [102, 102.5]])
  const back2 = buildRenko(fromCloses([100, 101, 102, 103, 101, 103]), 1)
  eq('renko: two boxes up reverses back from the top of the down brick', oc(back2).slice(-1), [[102, 103]])
  // First move from the start can go either way with one box.
  eq('renko: the first brick can be down', oc(buildRenko(fromCloses([100, 99]), 1)), [[100, 99]])

  // Gaps: one close several boxes away lays several bricks, a second apart.
  const gap = buildRenko(fromCloses([100, 104.7]), 1)
  eq('renko: a 4.7-box jump lays four bricks and a forming one', oc(gap), [[100, 101], [101, 102], [102, 103], [103, 104], [104, 104.7]])
  eq('renko: bricks from one candle are a second apart', gap.map((b) => b.t), [0, 60000, 61000, 62000, 63000])
  const gapDown = buildRenko(fromCloses([100, 101, 102, 103, 98.5]), 1)
  eq('renko: a gap down reverses through several boxes', oc(gapDown).slice(3), [[102, 101], [101, 100], [100, 99], [99, 98.5]])
  ok('renko: completed bricks span exactly one box', gapDown.slice(0, -1).every((b) => Math.abs(b.h - b.l - 1) < 1e-9))
  ok('renko: gap bricks have no wicks', noWicks(gapDown))
  // A gap candle after a long quiet stretch keeps strictly rising times.
  const late = buildRenko([{ t: 0, o: 100, h: 100, l: 100, c: 100, v: 1 }, { t: 60000, o: 100, h: 130, l: 100, c: 130, v: 1 }, { t: 61000, o: 130, h: 131, l: 130, c: 131, v: 1 }], 1)
  ok('renko: times stay strictly increasing past a big gap', late.every((b, i) => i === 0 || b.t > late[i - 1].t), late.map((b) => b.t))

  // Tiny moves: nothing completes; at most a forming brick from the start.
  const tiny = buildRenko(fromCloses([100, 100.3, 99.8, 100.2, 99.9, 100.4]), 1)
  eq('renko: sub-box noise lays no whole brick', oc(tiny), [[100, 100.4]])
  eq('renko: back at the start there is nothing to draw', buildRenko(fromCloses([100, 100.3, 100]), 1).length, 0)
  const inside = buildRenko(fromCloses([100, 101, 102, 101.5]), 1)
  eq('renko: inside the last brick there is no forming brick', oc(inside), [[100, 101], [101, 102]])

  // Floating point: 0.1 + 0.2 must still be two whole 0.1 boxes.
  const fl = buildRenko(fromCloses([0.1, 0.2, 0.30000000000000004]), 0.1)
  eq('renko: float noise does not lose a brick', fl.length, 2)

  // Volume is conserved across completed and forming bricks.
  const wave = Array.from({ length: 300 }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 12 + i * 0.02
    const c = o + Math.cos(i / 3) * 1.5
    return { t: 1_000_000 + i * 60000, o, h: Math.max(o, c) + 0.5, l: Math.min(o, c) - 0.5, c, v: 3 }
  })
  const wb = buildRenko(wave, 1.5)
  ok('renko: builds plenty of bricks', wb.length > 20, wb.length)
  ok('renko: volume is never invented', wb.reduce((a, b) => a + b.v, 0) <= 300 * 3 + 1e-6)
  near('renko: volume is conserved into the forming brick', buildRenko(fromCloses([100, 100.4, 101, 102.2, 104.5], 2), 1).reduce((a, b) => a + b.v, 0), 10, 1e-9)
  ok('renko: each brick opens on an edge of the last one', wb.every((b, i) => i === 0 || Math.abs(b.o - wb[i - 1].c) < 1e-9 || Math.abs(b.o - wb[i - 1].o) < 1e-9))
  ok('renko: completed bricks are all exactly one box', wb.slice(0, -1).every((b) => Math.abs(Math.abs(b.c - b.o) - 1.5) < 1e-9))
  ok('renko: wave times strictly increase', wb.every((b, i) => i === 0 || b.t > wb[i - 1].t))
  ok('renko: no wicks anywhere', noWicks(wb))

  // Live ticks: a new candle never rewrites the completed bricks, and a
  // forming brick keeps its time when it completes.
  const done = (bars) => {
    const lb = bars[bars.length - 1]
    return lb && Math.abs(Math.abs(lb.c - lb.o) - 1.5) > 1e-9 ? bars.slice(0, -1) : bars
  }
  const a = buildRenko(wave.slice(0, 200), 1.5)
  const b = buildRenko(wave.slice(0, 201), 1.5)
  const ad = done(a)
  ok('renko: adding a candle keeps the completed bricks', ad.every((x, i) => JSON.stringify(x) === JSON.stringify(b[i])))
  const tick = (c) => fromCloses([100, 101, c])
  const forming = buildRenko(tick(101.6), 1)
  const grown = buildRenko(tick(101.9), 1)
  const closed = buildRenko(tick(102.0), 1)
  eq('renko: a tick grows the forming brick in place', [forming.length, grown.length, grown[1].t === forming[1].t, grown[1].c], [2, 2, true, 101.9])
  eq('renko: the forming brick completes with the same time', [closed.length, closed[1].t === forming[1].t, closed[1].c], [2, true, 102])
  eq('renko: a tick back inside removes the forming brick', buildRenko(tick(100.5), 1).length, 1)

  // Shared plumbing: the derived-bar dispatcher and its sizing.
  eq('derived: renko builds bricks', JSON.stringify(buildDerivedBars('renko', wave, 1.5)), JSON.stringify(wb))
  eq('derived: range builds range bars', JSON.stringify(buildDerivedBars('range', wave, 1.5)), JSON.stringify(buildRangeBars(wave, 1.5)))
  const ds = derivedSize(wave, null)
  eq('derived: auto size is ATR(14)', ds.size, Math.max(autoRangeSize(wave), minSafeRange(wave)))
  eq('derived: a manual size is used as is', derivedSize(wave, 2).size, Math.max(2, ds.floor))
  eq('derived: a tiny manual size is raised to the floor', derivedSize(wave, 1e-9).size, ds.floor)
  ok('derived: the floor keeps renko bounded', buildRenko(wave, ds.floor).length <= MAX_RANGE_BARS * 1.1)
}

// ------------------------------------------------- line break / kagi / P&F
// Non-time-based styles built from candles, on the range-bar time scheme.
{
  // A candle closing at c (opening at o, else at c), one per minute.
  const cl = (i, c, o = c) => ({ t: 60000 * (i + 1), o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 })
  const series = (closes, first) => closes.map((c, i) => cl(i, c, i === 0 ? first : c))
  const oc = (bars) => bars.map((b) => [b.o, b.c])
  const sine = Array.from({ length: 400 }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 12 + Math.sin(i / 23) * 6
    const c = o + Math.sin(i * 1.7) * 1.5
    return { t: 1_000_000 + i * 60000, o, h: Math.max(o, c) + 0.8, l: Math.min(o, c) - 0.8, c, v: 2 }
  })
  const increasing = (bars) => bars.every((b, i) => i === 0 || b.t > bars[i - 1].t)
  const wholeSeconds = (bars) => bars.every((b, i) => i === 0 || (b.t - bars[i - 1].t) % 1000 === 0)
  const prefixKept = (a, b) => a.slice(0, -1).every((x, i) => JSON.stringify(x) === JSON.stringify(b[i]))
  const isUp = (b) => b.c > b.o

  // ---- line break
  const lbSrc = series([101, 102, 103, 102.5, 99, 104, 98], 100)
  const lb = buildLineBreak(lbSrc, 3)
  eq('linebreak: lines and reversals', oc(lb), [[100, 101], [101, 102], [102, 103], [102, 99], [102, 104], [102, 98]])
  ok('linebreak: no wicks (high/low are the body)', lb.every((b) => b.h === Math.max(b.o, b.c) && b.l === Math.min(b.o, b.c)))
  eq('linebreak: each line keeps its candle time', lb.map((b) => b.t), [1, 2, 3, 5, 6, 7].map((i) => i * 60000))
  eq('linebreak: a quiet close carries its volume to the next line', lb.map((b) => b.v), [1, 1, 1, 2, 1, 1])
  // 100.5 breaks the low of the last 2 lines (101) but not of the last 3 (100).
  const lbN = series([101, 102, 103, 100.5], 100)
  eq('linebreak: 2-line break reverses sooner', buildLineBreak(lbN, 2).length, 4)
  eq('linebreak: 3-line break holds', buildLineBreak(lbN, 3).length, 3)
  eq('linebreak: default is 3 lines', oc(buildLineBreak(lbN)), oc(buildLineBreak(lbN, 3)))
  eq('linebreak: a flat open makes no line', buildLineBreak(series([100, 100], 100)).length, 0)
  eq('linebreak: empty input', buildLineBreak([]).length, 0)
  const lbs = buildLineBreak(sine)
  ok('linebreak: builds lines from a real series', lbs.length > 20, lbs.length)
  ok('linebreak: times strictly increase', increasing(lbs) && wholeSeconds(lbs))
  ok(
    'linebreak: every line continues from the close or reverses from the open',
    lbs.every((b, i) => i === 0 || b.o === lbs[i - 1].c || b.o === lbs[i - 1].o),
  )
  ok(
    'linebreak: a reversal clears the last 3 lines',
    lbs.every((b, i) => {
      if (i === 0 || isUp(b) === isUp(lbs[i - 1])) return true
      const look = lbs.slice(Math.max(0, i - 3), i)
      return isUp(b) ? b.c > Math.max(...look.map((x) => x.h)) : b.c < Math.min(...look.map((x) => x.l))
    }),
  )
  ok(
    'linebreak: adding a candle keeps the earlier lines',
    prefixKept(buildLineBreak(sine.slice(0, 300)), buildLineBreak(sine.slice(0, 301))),
  )
  eq(
    'linebreak: line count is clamped',
    [clampLineBreak(0), clampLineBreak(99), clampLineBreak('x'), clampLineBreak(4.7)],
    [1, 10, 3, 4],
  )

  // ---- kagi
  const kgSrc = series([101, 103, 104, 102.5, 101, 100, 103, 105, 102, 99, 101.5, 106], 100)
  const kg = buildKagi(kgSrc, 2)
  eq('kagi: segments turn on a 2-point reversal', oc(kg), [[100, 104], [104, 100], [100, 105], [105, 99], [99, 106]])
  eq('kagi: thickness at each start', kg.map((b) => b.aux.yang0), [true, true, true, true, false])
  eq(
    'kagi: thin below the prior waist, thick above the prior shoulder',
    kg.map((b) => b.aux.flip),
    [null, null, null, 100, 105],
  )
  eq('kagi: thickness at each end', kg.map(kagiYangEnd), [true, true, true, false, true])
  eq('kagi: segment times are the turning candles', kg.map((b) => b.t), [2, 5, 7, 9, 11].map((i) => i * 60000))
  eq('kagi: volume follows the current segment', kg.map((b) => b.v), [4, 2, 2, 2, 2])
  ok('kagi: high/low span the segment', kg.every((b) => b.h === Math.max(b.o, b.c) && b.l === Math.min(b.o, b.c)))
  const kgDown = buildKagi(series([97], 100), 2)
  eq('kagi: a first move down starts thin', [oc(kgDown), kgDown[0].aux.yang0], [[[100, 97]], false])
  // Percent: 5% of the turning price. 106 -> 101 is 4.7%, 106 -> 100 is 5.7%.
  eq('kagi: percent reversal holds under the amount', oc(buildKagi(series([103, 106, 101], 100), 5, true)), [[100, 106]])
  eq('kagi: percent reversal', oc(buildKagi(series([103, 106, 101, 100], 100), 5, true)), [[100, 106], [106, 100]])
  eq('kagi: no reversal amount', buildKagi(kgSrc, 0).length, 0)
  eq('kagi: empty input', buildKagi([], 2).length, 0)
  const ks = buildKagi(sine, 2)
  ok('kagi: builds segments from a real series', ks.length > 20, ks.length)
  ok('kagi: times strictly increase', increasing(ks) && wholeSeconds(ks))
  ok('kagi: directions alternate', ks.every((b, i) => i === 0 || isUp(b) !== isUp(ks[i - 1])))
  ok('kagi: each segment starts where the last turned', ks.every((b, i) => i === 0 || b.o === ks[i - 1].c))
  ok(
    'kagi: every turn is at least the reversal',
    ks.every((b, i) => i === ks.length - 1 || Math.abs(b.c - b.o) >= 2 - 1e-9),
  )
  ok('kagi: thickness carries across turns', ks.every((b, i) => i === 0 || b.aux.yang0 === kagiYangEnd(ks[i - 1])))
  ok(
    'kagi: flips happen inside the segment',
    ks.every((b) => b.aux.flip == null || (b.aux.flip >= b.l && b.aux.flip <= b.h)),
  )
  ok(
    'kagi: some segments do change thickness',
    ks.some((b) => b.aux.flip != null),
  )
  ok(
    'kagi: adding a candle keeps the earlier segments',
    prefixKept(buildKagi(sine.slice(0, 300), 2), buildKagi(sine.slice(0, 301), 2)),
  )
  near('kagi: volume is conserved', ks.reduce((a, b) => a + b.v, 0), sine.length * 2)

  // ---- point & figure
  const pfSrc = series([100.5, 102.2, 104, 102, 101, 100.9, 100, 98.5, 101.9, 102, 103], 100.5)
  const pf = buildPointFigure(pfSrc, 1, 3)
  eq('pnf: X, O, X columns on a 3-box reversal', oc(pf), [[100, 104], [103, 99], [100, 103]])
  eq('pnf: boxes per column', pf.map(pnfBoxes), [4, 4, 3])
  ok('pnf: the box size travels with each column', pf.every((b) => b.aux.box === 1))
  eq('pnf: column times are the candles they began in', pf.map((b) => b.t), [2, 7, 11].map((i) => i * 60000))
  near('pnf: volume is conserved', pf.reduce((a, b) => a + b.v, 0), pfSrc.length)
  // A single candle 100 -> 95 -> 110 -> 108 walks low first: an O column then an X column.
  const walk = buildPointFigure([{ t: 60000, o: 100, h: 110, l: 95, c: 108, v: 8 }], 1, 3)
  eq('pnf: one candle walked O-L-H-C', oc(walk), [[100, 95], [96, 110]])
  eq('pnf: columns from one candle are a second apart', walk.map((b) => b.t), [60000, 61000])
  near('pnf: one candle keeps its volume', walk.reduce((a, b) => a + b.v, 0), 8)
  ok('pnf: 1-box reversal turns sooner', buildPointFigure(sine, 0.5, 1).length > buildPointFigure(sine, 0.5, 3).length)
  eq('pnf: default is a 3-box reversal', oc(buildPointFigure(pfSrc, 1)), oc(pf))
  eq('pnf: no box size', buildPointFigure(pfSrc, 0).length, 0)
  eq('pnf: empty input', buildPointFigure([], 1).length, 0)
  const ps = buildPointFigure(sine, 0.5, 3)
  ok('pnf: builds columns from a real series', ps.length > 20, ps.length)
  ok('pnf: times strictly increase', increasing(ps) && wholeSeconds(ps))
  ok('pnf: X and O alternate', ps.every((b, i) => i === 0 || isUp(b) !== isUp(ps[i - 1])))
  ok(
    'pnf: prices sit on the box grid',
    ps.every((b) => [b.h, b.l].every((x) => Math.abs(x / 0.5 - Math.round(x / 0.5)) < 1e-6)),
  )
  ok('pnf: every reversal column has at least 3 boxes', ps.every((b, i) => i === 0 || pnfBoxes(b) >= 3))
  ok(
    'pnf: a new column starts one box from the old extreme',
    ps.every(
      (b, i) =>
        i === 0 ||
        (isUp(b)
          ? Math.abs(b.l - (ps[i - 1].l + 0.5)) < 1e-9
          : Math.abs(b.h - (ps[i - 1].h - 0.5)) < 1e-9),
    ),
  )
  ok(
    'pnf: adding a candle keeps the earlier columns',
    prefixKept(buildPointFigure(sine.slice(0, 300), 0.5), buildPointFigure(sine.slice(0, 301), 0.5)),
  )
  const tiny = buildPointFigure(
    sine.map((k) => ({ ...k, o: k.o / 1000, h: k.h / 1000, l: k.l / 1000, c: k.c / 1000 })),
    0.001,
  )
  ok(
    'pnf: a decimal box stays on the grid',
    tiny.length > 10 && tiny.every((b) => Math.abs((b.h - b.l) / 0.001 - pnfBoxes(b)) < 1e-6),
    tiny.length,
  )
  eq(
    'pnf: reversal is clamped',
    [clampPnfReversal(0), clampPnfReversal(20), clampPnfReversal('x'), clampPnfReversal(2)],
    [1, 10, 3, 2],
  )
}

// -------------------------------------------------------------- rate limits
{
  const future = Date.now() + 45_000
  noteLimitResponse(418, null, JSON.stringify({ code: -1003, msg: 'IP banned until ' + future }))
  ok('ratelimit: a ban sets a cooldown', isRateLimited())
  ok('ratelimit: cooldown is roughly the ban', Math.abs(cooldownLeft() - 45_000) < 2000, cooldownLeft())
  const before = cooldownLeft()
  noteLimitResponse(429, '5', '')
  ok('ratelimit: a shorter notice cannot shorten a longer ban', cooldownLeft() >= before - 50)
  noteLimitResponse(200, null, '')
  ok('ratelimit: a healthy response changes nothing', isRateLimited())
  noteLimitResponse(418, null, 'IP banned until 1000000000000') // long past
  ok('ratelimit: an expired ban is ignored', cooldownLeft() > 0)
  // Only Binance's own 429/418 may freeze Binance REST (api/client rawFetch).
  for (const u of [
    'https://api.binance.com/api/v3/klines?symbol=BTCUSDT',
    'https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT',
    'https://data-api.binance.vision/api/v3/aggTrades?symbol=BTCUSDT',
  ]) ok('ratelimit: Binance host trips the guard — ' + new URL(u).host, isBinanceUrl(u))
  for (const u of [
    'https://api.coingecko.com/api/v3/global',
    'https://api.bybit.com/v5/market/kline',
    'https://www.okx.com/api/v5/market/candles',
    'https://query1.finance.yahoo.com/v8/finance/chart/GC=F',
    'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
    'https://testnet.binancefuture.com/fapi/v1/klines',
    'https://evil.example/?u=https://api.binance.com',
    'https://notbinance.com/api',
    'not a url',
  ]) ok('ratelimit: non-Binance host never trips the guard — ' + u, !isBinanceUrl(u))
}
{
  // A fresh copy of the module, with no ban recorded yet. A local clock ahead
  // of Binance's reads a live ban's expiry as past; the 418 itself still means
  // "stop", so Retry-After (or the default) must set the cooldown.
  const rl = await import(src('api/rateLimit.ts') + '?skew')
  rl.noteLimitResponse(418, '30', 'IP banned until ' + (Date.now() - 5_000))
  ok('ratelimit: a ban expiry behind our clock still sets a cooldown', rl.isRateLimited())
  ok(
    'ratelimit: that cooldown comes from Retry-After',
    Math.abs(rl.cooldownLeft() - 30_000) < 2000,
    rl.cooldownLeft(),
  )
}

// ----------------------------------------------------------------- format
{
  eq('fmt: price keeps cents above 100', pfmt(80123.456), '80,123.46')
  // Pinned outputs that were already right must not move.
  eq('fmt: pfmt pins', [0, 0.5, 1, 99.99, 1234.5, 65000, 0.00012345, 0.00000401].map(pfmt),
    ['0.00000000', '0.50000', '1.0000', '99.9900', '1,234.50', '65,000.00', '0.000123', '0.00000401'])
  // Below a millionth, about four significant digits instead of zeros.
  eq('fmt: nano prices are not zero', pfmt(3.2e-9), '0.000000003200')
  eq('fmt: sub-millionth keeps 4 significant digits', pfmt(7.123e-7), '0.0000007123')
  // Negatives take their decimals from the magnitude.
  eq('fmt: negative thousands keep cents', pfmt(-1234.5), '-1,234.50')
  eq('fmt: negative fractions match positives', pfmt(-0.5), '-0.50000')
  eq('fmt: negative small price', pfmt(-0.00012345), '-0.000123')
  ok('fmt: sub-cent prices keep precision', pfmt(0.00000401).length > 6, pfmt(0.00000401))
  eq('fmt: compact millions', nfmt(2_400_000), '2.40M')
  eq('fmt: money compacts with a symbol', cfmt(2_400_000_000), '$2.40B')
  eq('fmt: market-wide totals compact to trillions', cfmt(2_882_240_000_000), '$2.88T')
  eq('fmt: non-finite is a dash, never NaN', pfmt(NaN), '—')
  eq('fmt: infinity is a dash', nfmt(Infinity), '—')
  eq('fmtUsd: thousands', fmtUsd(1500), '1.5K')
}

// ------------------------------------------- news feeds: one registry, two consumers
{
  const F = await import(src('features/news/feeds.ts'))
  const P = await import(src('features/news/pro/rss.ts'))
  eq('feeds: every publisher is listed once', new Set(F.NEWS_FEEDS.map((f) => f.url)).size, F.NEWS_FEEDS.length)
  eq('feeds: the News tab keeps its twelve sources in order', F.NEWS_TAB_FEEDS.map((f) => f.name), [
    'CoinDesk', 'Cointelegraph', 'CryptoSlate', 'Decrypt', 'The Block', 'CoinGape',
    'BeInCrypto', 'Bitcoin Magazine', 'U.Today', 'AMBCrypto', 'The Crypto Times', 'Bitcoinist',
  ])
  eq('feeds: the pro module keeps its eleven sources in order', P.NEWS_SOURCES.map((s) => s.id), [
    'coindesk', 'cointelegraph', 'theblock', 'decrypt', 'blockworks', 'bitcoinmag', 'cnbc', 'fed', 'sec', 'cftc', 'gnews-btc',
  ])
  eq('feeds: pro sources carry their categories', P.NEWS_SOURCES.filter((s) => s.category !== 'crypto').map((s) => s.category), ['markets', 'macro', 'regulatory', 'regulatory'])
  const cd = P.NEWS_SOURCES[0]
  const raw = Array.from({ length: 45 }, (_, i) => ({
    title: ' <b>Story ' + i + '</b> &amp; more ',
    link: 'https://x/' + i,
    pubDate: 'Fri, 24 Oct 2026 10:00:00 +0000',
    summary: '<p>' + 'a'.repeat(300) + '</p>',
  }))
  raw[1].title = '  '
  const items = P.newsItemsFrom(raw, cd)
  eq('pro items: first 40 entries, untitled dropped', items.length, 39)
  eq('pro items: HTML stripped, entities decoded', items[0].title, 'Story 0 & more')
  eq('pro items: id, source and category from the feed', [items[0].id, items[0].source, items[0].category], ['coindesk:https://x/0', 'CoinDesk', 'crypto'])
  eq('pro items: RFC 822 date parsed', items[0].ts, Date.UTC(2026, 9, 24, 10))
  eq('pro items: summary capped at 240', items[0].summary.length, 240)
  eq('pro items: an rss2json description serves as the summary', P.newsItemsFrom([{ title: 'T', description: '<i>d</i>', pubDate: '2026-01-01T00:00:00Z' }], cd)[0].summary, 'd')
  eq('pro items: untitled-only feed yields nothing', P.newsItemsFrom([{ title: 7 }], cd), [])
}

// --------------------------------------------------------- news links (XSS)
// Feed links land in href/src via innerHTML and in the lr_news_cache copy, so
// only absolute http(s) may survive; everything else collapses to '#'.
{
  eq('safeUrl: https kept', safeUrl('https://example.com/a?b=1#c'), 'https://example.com/a?b=1#c')
  eq('safeUrl: http kept', safeUrl('http://example.com/x'), 'http://example.com/x')
  eq('safeUrl: javascript blocked', safeUrl('javascript:alert(1)'), '#')
  eq('safeUrl: upper-case scheme blocked', safeUrl('JAVASCRIPT:alert(1)'), '#')
  eq('safeUrl: leading space + control chars blocked', safeUrl(' \u0001\tJaVaScRiPt:alert(1)'), '#')
  eq('safeUrl: newline/tab inside scheme blocked', safeUrl('java\nscr\tipt:alert(1)'), '#')
  eq('safeUrl: data blocked', safeUrl('data:text/html,<script>alert(1)</script>'), '#')
  eq('safeUrl: vbscript blocked', safeUrl('vbscript:msgbox(1)'), '#')
  eq('safeUrl: relative rejected', safeUrl('/news/1'), '#')
  eq('safeUrl: protocol-relative rejected', safeUrl('//evil.example/x'), '#')
  eq('safeUrl: empty', safeUrl(''), '#')
  eq('safeUrl: whitespace only', safeUrl('   '), '#')
  eq('safeUrl: non-string', safeUrl(undefined), '#')
  eq('safeUrl: malformed', safeUrl('http://'), '#')
  eq('safeUrl: garbage', safeUrl('not a url'), '#')
  eq('safeUrl: attribute breakout is encoded', safeUrl('https://a.example/"><x>').includes('"'), false)

  const simp = newsSimplify('Src', '#fff')
  const good = simp({ title: ' Bitcoin surges ', link: 'https://news.example/btc', pubDate: '2026-01-01 00:00:00', thumbnail: 'https://img.example/t.jpg' })
  eq('newsSimplify: https link kept', good.url, 'https://news.example/btc')
  eq('newsSimplify: https thumbnail kept', good.img, 'https://img.example/t.jpg')
  eq('newsSimplify: title trimmed + tagged', [good.title, good.coins.includes('BTC'), good.sent], ['Bitcoin surges', true, 'pos'])
  const bad = simp({ title: 'x', link: ' JavaScript:alert(document.cookie)', thumbnail: 'javascript:alert(1)' })
  eq('newsSimplify: javascript link becomes #', bad.url, '#')
  eq('newsSimplify: javascript thumbnail dropped', bad.img, null)
  eq('newsSimplify: missing link becomes #', simp({ title: 'x' }).url, '#')
  eq('newsSimplify: data: enclosure dropped', simp({ title: 'x', enclosure: { link: 'data:image/svg+xml,<svg onload=alert(1)>' } }).img, null)
  eq('newsSimplify: RFC 822 pubDate parsed', simp({ title: 'x', pubDate: 'Fri, 24 Oct 2026 10:00:00 +0000' }).time, Date.UTC(2026, 9, 24, 10))
  eq('newsSimplify: unparseable pubDate is 0, not NaN', simp({ title: 'x', pubDate: 'garbage' }).time, 0)
  eq('newsSimplify: empty title skipped', simp({ title: '  ', link: 'https://a.example' }), null)
}

// ------------------------------------------------- news progressive loading
// The wire renders as feeds land rather than after the slowest one, shows the
// lr_news_cache copy first, and ends the loading state at a deadline.
{
  const item = (title, time, src = 'A') => ({ title, url: '#', time, src, color: '#fff', img: null, coins: [], sent: 'neu' })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const later = (ms, v) => sleep(ms).then(() => v)
  const fail = (ms) => sleep(ms).then(() => { throw new Error('down') })
  const titles = (u) => u.items.map((n) => n.title)

  eq('newsDedup: same words reordered', newsDedup('Bitcoin price hits record high today', 'Today bitcoin price hits record high'), true)
  eq('newsDedup: different stories', newsDedup('Bitcoin hits record', 'Solana network outage'), false)
  const m = mergeNewsFeeds([
    [item('Old story', 1), item('Bitcoin price hits record high today', 5)],
    null,
    [item('Bitcoin price hits record high, today!', 9, 'B'), item('Fresh one', 10, 'B')],
  ])
  eq('merge: newest first, near-dupes dropped, first feed wins', m.map((n) => [n.title, n.src]), [['Fresh one', 'B'], ['Bitcoin price hits record high today', 'A'], ['Old story', 'A']])
  eq('merge: order of arrival does not matter', mergeNewsFeeds([[item('x one', 1)], [item('y two', 2)]]).map((n) => n.title), ['y two', 'x one'])
  eq('merge: empty titles skipped', mergeNewsFeeds([[item('', 1), item('!!!', 2)]]).length, 0)

  // Partial results before the deadline: one feed hangs, the others land.
  {
    const ups = []
    const t0 = Date.now()
    const feeds = [() => later(10, [item('Alpha story', 3)]), () => new Promise(() => {}), () => later(20, [item('Beta story', 4)])]
    loadNewsProgressive({ total: 3, fetchFeed: (i) => feeds[i](), onUpdate: (u) => ups.push({ ...u, at: Date.now() - t0 }), deadlineMs: 400 })
    await sleep(450)
    const ready = ups.filter((u) => u.phase === 'ready')
    eq('progressive: first feed shown before the others', titles(ready[0]), ['Alpha story'])
    ok('progressive: shown well before the deadline', ready[0].at < 300, ready[0].at)
    eq('progressive: second feed merges in', titles(ready[ready.length - 1]), ['Beta story', 'Alpha story'])
    ok('progressive: a hung feed never puts it back to loading', !ups.slice(1).some((u) => u.phase !== 'ready'), ups.map((u) => u.phase))
  }

  // Cache first: on screen at once, kept until the deadline, then live.
  {
    const ups = []
    const cached = [item('Cached story', 1)]
    const feeds = [() => later(10, [item('Live story', 5)]), () => new Promise(() => {})]
    loadNewsProgressive({ total: 2, fetchFeed: (i) => feeds[i](), onUpdate: (u) => ups.push(u), cached, deadlineMs: 250 })
    eq('cache-first: cached wire published synchronously', [ups.length, ups[0] && ups[0].cached, ups[0] && titles(ups[0])], [1, true, ['Cached story']])
    await sleep(60)
    eq('cache-first: one feed does not replace the cached list before the deadline', ups.length, 1)
    await sleep(300)
    const lastU = ups[ups.length - 1]
    eq('cache-first: live wire takes over at the deadline', [lastU.cached, titles(lastU)], [false, ['Live story']])
  }

  // All feeds fail: error, not an endless spinner; with a cache the cache stays.
  {
    const ups = []
    const fin = await loadNewsProgressive({ total: 3, fetchFeed: () => fail(5), onUpdate: (u) => ups.push(u), deadlineMs: 1000 })
    eq('all-fail: error phase', [fin.phase, fin.items.length, fin.ok], ['error', 0, 0])
    eq('all-fail: loading then error', ups.map((u) => u.phase), ['loading', 'error'])
    const withCache = await loadNewsProgressive({ total: 2, fetchFeed: () => fail(5), onUpdate: () => {}, cached: [item('Kept', 1)], deadlineMs: 1000 })
    eq('all-fail: a cached wire stays up', [withCache.phase, withCache.cached, titles(withCache)], ['ready', true, ['Kept']])
    const empty = await loadNewsProgressive({ total: 2, fetchFeed: () => later(5, []), onUpdate: () => {}, deadlineMs: 1000 })
    eq('empty: feeds answered with no stories', empty.phase, 'empty')
    const ups2 = []
    loadNewsProgressive({ total: 2, fetchFeed: () => new Promise(() => {}), onUpdate: (u) => ups2.push(u.phase), deadlineMs: 20 })
    await sleep(40)
    eq('deadline: nothing arrived means error, not loading', ups2, ['loading', 'error'])
    const ups3 = []
    let current = true
    loadNewsProgressive({ total: 1, fetchFeed: () => later(20, [item('Stale run', 1)]), onUpdate: (u) => ups3.push(u.phase), deadlineMs: 1000, isCurrent: () => current })
    current = false
    await sleep(40)
    eq('superseded run publishes nothing more', ups3, ['loading'])
  }

  // Source hedging: fallback asked on failure or after the head start.
  {
    eq('hedge: primary wins', await hedge(() => later(5, 'p'), () => later(1, 'f'), 50), 'p')
    eq('hedge: failure goes straight to fallback', await hedge(() => fail(1), () => later(1, 'f'), 1000), 'f')
    const t0 = Date.now()
    const v = await hedge(() => new Promise(() => {}), () => later(1, 'f'), 20)
    ok('hedge: slow primary hedged after the head start', v === 'f' && Date.now() - t0 < 500, [v, Date.now() - t0])
    let err = null
    await hedge(() => fail(1), () => fail(2), 1000).catch((e) => (err = e))
    ok('hedge: rejects only when both fail', err instanceof Error)
  }
}

// ---------------------------------------------------- modal focus trap (utils/dom)
{
  const { nextFocusIndex } = await import(src('utils/dom.ts'))
  eq('focus trap: Tab moves forward', nextFocusIndex(0, 3, false), 1)
  eq('focus trap: Tab on the last wraps to the first', nextFocusIndex(2, 3, false), 0)
  eq('focus trap: Shift+Tab on the first wraps to the last', nextFocusIndex(0, 3, true), 2)
  eq('focus trap: Shift+Tab moves back', nextFocusIndex(2, 3, true), 1)
  eq('focus trap: focus outside, Tab goes to the first', nextFocusIndex(-1, 3, false), 0)
  eq('focus trap: focus outside, Shift+Tab goes to the last', nextFocusIndex(-1, 3, true), 2)
  eq('focus trap: a single element keeps focus', nextFocusIndex(0, 1, false), 0)
  eq('focus trap: nothing focusable', nextFocusIndex(-1, 0, false), -1)
}

// ------------------------------------------------------------- heikin ashi
{
  const cs = [
    { t: 0, o: 10, h: 14, l: 9, c: 13, v: 5 },
    { t: 60000, o: 13, h: 15, l: 12, c: 12, v: 6 },
    { t: 120000, o: 12, h: 12.5, l: 8, c: 9, v: 7 },
  ]
  const ha = heikinAshi(cs)
  eq('ha: one bar per candle, same times and volumes', ha.map((b) => [b.t, b.v]), cs.map((c) => [c.t, c.v]))
  near('ha: first open is (O + C) / 2', ha[0].o, 11.5)
  near('ha: close is (O + H + L + C) / 4', ha[0].c, 11.5)
  near('ha: next open averages the previous HA bar', ha[1].o, (ha[0].o + ha[0].c) / 2)
  near('ha: second close', ha[1].c, 13)
  near('ha: high takes the real high when above', ha[1].h, 15)
  near('ha: third open', ha[2].o, (ha[1].o + ha[1].c) / 2)
  near('ha: low takes the real low', ha[2].l, 8)
  // High/low must enclose the HA body even when the body pokes past the candle.
  const gap = heikinAshi([
    { t: 0, o: 100, h: 101, l: 99, c: 100, v: 1 },
    { t: 60000, o: 50, h: 51, l: 49, c: 50, v: 1 },
  ])
  near('ha: high is at least the HA open', gap[1].h, gap[1].o)
  ok('ha: low is at most the HA close', gap[1].l <= gap[1].c)
  eq('ha: empty input', heikinAshi([]).length, 0)
  eq('ha: next() matches the batch', heikinAshiNext(ha[1], cs[2]), ha[2])

  // Live ticks: the memo must equal a full rebuild after the last bar moves
  // and after a new bar is appended, with the source mutated in place.
  const live = Array.from({ length: 50 }, (_, i) => {
    const o = 100 + Math.sin(i / 4) * 5
    const c = o + ((i % 5) - 2)
    return { t: i * 60000, o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c, v: 1 }
  })
  heikinAshiOf(live, true)
  const last = live[live.length - 1]
  const tick = { ...last, c: last.c + 3, h: Math.max(last.h, last.c + 3) }
  live[live.length - 1] = tick
  eq('ha: live tick updates the last bar against the previous HA bar', heikinAshiBar(live, tick), heikinAshi(live)[49])
  eq('ha: memo equals a full rebuild after a tick', heikinAshiOf(live), heikinAshi(live))
  const next = { t: 50 * 60000, o: tick.c, h: tick.c + 2, l: tick.c - 1, c: tick.c + 1, v: 2 }
  live.push(next)
  eq('ha: a new bar opens from the previous HA bar', heikinAshiBar(live, next), heikinAshi(live)[50])
  eq('ha: memo equals a full rebuild after an append', heikinAshiOf(live), heikinAshi(live))
  live.shift()
  eq('ha: dropping the oldest bar rebuilds', heikinAshiOf(live), heikinAshi(live))
  const outside = { t: 99 * 60000, o: 1, h: 2, l: 0.5, c: 1.5, v: 1 }
  eq('ha: a candle past the array builds on the last HA bar', heikinAshiBar(live, outside), heikinAshiNext(heikinAshi(live)[live.length - 1], outside))
}

// ----------------------------------------------------------------- columns
{
  eq('columns: up when the close is above the previous close', columnUp(10, 12, 11), true)
  eq('columns: down when below, whatever the open', columnUp(10, 8, 9), false)
  eq('columns: an unchanged close counts as up', columnUp(10, 12, 10), true)
  eq('columns: the first bar compares with its own open', columnUp(null, 10, 9), false)
  eq('columns: a missing previous close falls back to the open', columnUp(undefined, 9, 10), true)
}

// ------------------------------------------------------------------ venues
{
  ok('venues: several are registered', VENUES.length >= 10, VENUES.length)
  const ids = VENUES.map((v) => v.id)
  eq('venues: ids are unique', ids.length, new Set(ids).size)
  ok('venues: every one maps BTC or says it cannot', VENUES.every((v) => {
    const s = v.symbol('BTC')
    return s === null || (typeof s === 'string' && s.length > 2)
  }))
  ok('venues: every one builds at least one https URL', VENUES.every((v) => {
    const s = v.symbol('BTC')
    if (!s) return true
    const u = v.urls(s)
    return u.length > 0 && u.every((x) => x.startsWith('https://'))
  }))
  ok('venues: parsers survive junk without throwing', VENUES.every((v) => {
    try {
      const q = v.parse([undefined, undefined])
      return q && (q.last === undefined || typeof q.last === 'number')
    } catch {
      return false
    }
  }))
  ok('venues: Kraken calls bitcoin XBT', VENUES.find((v) => v.id === 'kraken').symbol('BTC').startsWith('XBT'))
  ok('venues: Deribit has no market for an altcoin', VENUES.find((v) => v.id === 'deribit').symbol('PEPE') === null)
  ok('venues: USD-quoted ones are flagged', isUsdQuoted('gemini') && !isUsdQuoted('binance'))
}

// ------------------------------------------------- futures symbols + stale guard
// Funding/OI/books are fetched for "the current symbol": the 1000-unit
// memecoin perps must map, and a response for a coin the user has left must
// never land in the new coin's state.
{
  const S = await import(src('services/symbolScope.ts'))
  eq('futsym: BTC trades under its spot name', S.futuresSymbolOf('BTCUSDT'), { sym: 'BTCUSDT', mult: 1 })
  eq('futsym: PEPE is a 1000-unit contract', S.futuresSymbolOf('PEPEUSDT'), { sym: '1000PEPEUSDT', mult: 1000 })
  eq('futsym: SHIB too', S.futuresSymbolOf('SHIBUSDT').sym, '1000SHIBUSDT')
  eq('futsym: BONK / FLOKI', [S.futuresSymbolOf('BONKUSDT').sym, S.futuresSymbolOf('FLOKIUSDT').sym], ['1000BONKUSDT', '1000FLOKIUSDT'])
  eq('futsym: case-insensitive', S.futuresSymbolOf('pepeusdt').sym, '1000PEPEUSDT')
  eq('futsym: already-1000 base is not doubled', S.futuresSymbolOf('1000SATSUSDT').sym, '1000SATSUSDT')
  eq('futsym: gold goes through the instrument table', S.futuresSymbolOf('XAUUSD'), { sym: 'XAUUSDT', mult: 1 })
  eq('futsym: an instrument with no perp has none', S.futuresSymbolOf('EURUSD'), null)
  eq('futsym: empty has none', S.futuresSymbolOf(''), null)
  ok('futsym: the list stays small', S.FUTURES_1000X.size > 0 && S.FUTURES_1000X.size <= 12, S.FUTURES_1000X.size)

  const pr = S.perUnitPremium({ symbol: '1000PEPEUSDT', markPrice: '0.0125', indexPrice: '0.0124', lastFundingRate: '0.0001' }, 1000)
  near('futsym: mark price restated per token', +pr.markPrice, 0.0000125, 1e-12)
  near('futsym: index price restated per token', +pr.indexPrice, 0.0000124, 1e-12)
  eq('futsym: funding is a ratio, untouched', pr.lastFundingRate, '0.0001')
  eq('futsym: OI restated in tokens', +S.perUnitOi({ openInterest: '2.5' }, 1000).openInterest, 2500)
  const raw = { markPrice: '100' }
  ok('futsym: mult 1 is a no-op', S.perUnitPremium(raw, 1) === raw)

  // A mocked await whose symbol changes underneath it.
  let cur = 'BTCUSDT'
  const deferred = () => {
    let res, rej
    const p = new Promise((a, b) => ((res = a), (rej = b)))
    return { p, res, rej }
  }
  const store = { fr: 'BTC funding' }
  let d = deferred()
  let asked = ''
  let run = S.symbolScoped(() => cur, (sym) => ((asked = sym), d.p), (v) => (store.fr = v), () => (store.fr = null))
  cur = 'PEPEUSDT' // user switches while BTC's request is in flight
  d.res('BTC late')
  eq('stale guard: asked for the symbol current at call time', asked, 'BTCUSDT')
  eq('stale guard: late answer reports stale', await run, 'stale')
  eq('stale guard: late answer does not overwrite', store.fr, 'BTC funding')

  d = deferred()
  run = S.symbolScoped(() => cur, () => d.p, (v) => (store.fr = v), () => (store.fr = null))
  d.res('PEPE funding')
  eq('stale guard: current answer applies', [await run, store.fr], ['applied', 'PEPE funding'])

  d = deferred()
  run = S.symbolScoped(() => cur, () => d.p, (v) => (store.fr = v), () => (store.fr = null))
  d.rej(new Error('HTTP 400'))
  eq('stale guard: failure for current symbol clears', [await run, store.fr], ['failed', null])

  store.fr = 'PEPE funding'
  d = deferred()
  run = S.symbolScoped(() => cur, () => d.p, (v) => (store.fr = v), () => (store.fr = null))
  cur = 'ETHUSDT'
  d.rej(new Error('timeout'))
  eq('stale guard: failure for a left symbol is ignored', [await run, store.fr], ['stale', 'PEPE funding'])

  d = deferred()
  run = S.symbolScoped(() => cur, () => d.p, () => { throw new Error('bad shape') }, () => (store.fr = null))
  d.res({})
  eq('stale guard: a throwing apply counts as a failure', [await run, store.fr], ['failed', null])

  eq('candles tag: symbol|tf', S.candlesTag('BTCUSDT', '15m'), 'BTCUSDT|15m')
  ok('candles tag: matches its own market', S.candlesMatch('BTCUSDT|15m', 'BTCUSDT', '15m'))
  ok('candles tag: another symbol does not match', !S.candlesMatch('BTCUSDT|15m', 'PEPEUSDT', '15m'))
  ok('candles tag: another interval does not match', !S.candlesMatch('BTCUSDT|15m', 'BTCUSDT', '1h'))
  ok('candles tag: empty (loading) matches nothing', !S.candlesMatch('', 'BTCUSDT', '15m'))
}

// ---------------------------------------------------------------- whale orders
{
  const ag = (a, p, q, T, m) => ({ a, p: String(p), q: String(q), T, m })
  // One market buy sweeping three levels at the same instant, then an
  // unrelated sell at the same millisecond, then a later buy.
  const o = groupAggTrades([
    ag(10, 100, 1, 5000, false),
    ag(11, 101, 2, 5000, false),
    ag(12, 102, 1, 5000, false),
    ag(13, 101, 5, 5000, true),
    ag(14, 100, 1, 5001, false),
  ])
  eq('whales: fills of one taker order become one order', o.length, 3)
  eq('whales: order spans its aggTrade ids', [o[0].a0, o[0].a1, o[0].n], [10, 12, 3])
  near('whales: order notional is the sum of its fills', o[0].usd, 100 + 202 + 102)
  near('whales: order price is the volume-weighted average', o[0].p, 404 / 4)
  eq('whales: side change splits the order', o[1].side, 'sell')
  eq('whales: new timestamp starts a new order', o[2].a0, 14)
  eq('whales: an id gap is never bridged', groupAggTrades([ag(1, 1, 1, 9, false), ag(3, 1, 1, 9, false)]).length, 2)
  eq('whales: junk prints are skipped', groupAggTrades([ag(1, 0, 1, 9, false), ag(2, 5, 'x', 9, false)]).length, 0)

  eq('whales: BTC-sized turnover gets a $100k floor', autoThreshold(2e9), 100_000)
  eq('whales: threshold never drops under $10k', autoThreshold(1e6), 10_000)
  eq('whales: threshold never exceeds $1M', autoThreshold(1e12), 1_000_000)
  eq('whales: unknown volume falls back to $50k', autoThreshold(0), 50_000)

  near('whales: threshold order draws at the smallest tier radius', tierRadius(1e5, tierThresholds(1e5)), 3.5)
  near('whales: 5x the threshold steps up one tier', tierRadius(5e5, tierThresholds(1e5)), 6)
  eq('whales: radius is capped on desktop', tierRadius(1e12, tierThresholds(1e5), 2), 22)

  // The unscanned-gap label: never while the scan is running, never on the
  // centred watermark, against the scan boundary when it is in view.
  const gap = { left: 0, width: 400, edge: true, paneH: 400, loading: false }
  eq('whales: no gap label while the backfill is still scanning', gapLabelSpot({ ...gap, loading: true }), null)
  eq('whales: no gap label on a sliver of unscanned time', gapLabelSpot({ ...gap, width: 100 }), null)
  const spot = gapLabelSpot(gap)
  ok('whales: gap label clears the centred watermark band', spot && Math.abs(spot.y - 200) >= 30, spot)
  eq('whales: gap label hugs the scan boundary when it is in view', [spot?.x, spot?.align], [392, 'right'])
  eq('whales: gap label centres in a stretch that fills the pane', gapLabelSpot({ ...gap, edge: false })?.align, 'center')
  const short = gapLabelSpot({ ...gap, paneH: 280 })
  ok('whales: a short pane puts the label above the watermark', short && short.y < 140 &&short.y >= 64, short)
  eq('whales: no room clear of the watermark and legends: no label', gapLabelSpot({ ...gap, paneH: 200 }), null)
  eq('whales: legend collapses to a chip under 520px', [whaleLegendCompact(390), whaleLegendCompact(519)], [true, true])
  eq('whales: legend stays full width at 520px+ and before measuring', [whaleLegendCompact(520), whaleLegendCompact(0)], [false, false])
}

// ---------------------------------------------------------------- failover chain
{
  const up = (v) => async () => v
  const down = async () => {
    throw new Error('down')
  }
  let t = 0
  const now = () => t

  const c1 = new ProviderChain([
    { id: 'a', name: 'A', fn: up(1) },
    { id: 'b', name: 'B', fn: up(2) },
  ])
  const r1 = await c1.get('x')
  eq('chain: healthy primary answers', [r1.data, r1.provider, r1.freshness, r1.primary], [1, 'a', 'LIVE', true])

  const c2 = new ProviderChain([
    { id: 'a', name: 'A', fn: down },
    { id: 'b', name: 'B', fn: down },
    { id: 'c', name: 'C', fn: up(3) },
  ])
  const r2 = await c2.get('x')
  eq('chain: walks the order to the first healthy fallback', [r2.data, r2.name], [3, 'C'])
  eq('chain: fallback data is labelled DELAYED, not LIVE', [r2.freshness, r2.primary], ['DELAYED', false])

  const c3 = new ProviderChain(
    [
      { id: 'a', name: 'A', fn: async () => null },
      { id: 'b', name: 'B', fn: up(2) },
    ],
    { breakerFailures: 1 },
  )
  await c3.get('x')
  ok('chain: "not served here" (null) skips without opening the breaker', !c3.isOpen('a'))

  let ok1 = true
  const c4 = new ProviderChain(
    [
      {
        id: 'a',
        name: 'A',
        fn: async () => {
          if (!ok1) throw new Error('down')
          return 1
        },
      },
    ],
    { staleTtlMs: 100, now },
  )
  await c4.get('x')
  ok1 = false
  t = 50
  eq('chain: all down → last good copy is STALE', (await c4.get('x')).freshness, 'STALE')
  t = 500
  const r4 = await c4.get('x')
  eq('chain: an old last good copy is OFFLINE but still returned', [r4.freshness, r4.data], ['OFFLINE', 1])
  ok('chain: STALE result carries the failure reason', /down/.test(r4.error))
  let threw = false
  try {
    await c4.get('never-cached')
  } catch (e) {
    threw = /All providers failed/.test(e.message)
  }
  ok('chain: nothing cached and all down → throws', threw)
  ok('chain: cache is per argument list', !!c4.cached('x') && !c4.cached('y'))

  // Circuit breaker: after N consecutive failures the provider is skipped for
  // the cooldown, then tried again.
  t = 0
  let calls = 0
  const c5 = new ProviderChain(
    [
      {
        id: 'a',
        name: 'A',
        fn: async () => {
          calls++
          throw new Error('x')
        },
      },
      { id: 'b', name: 'B', fn: up(2) },
    ],
    { breakerFailures: 2, breakerCooldownMs: 1000, now },
  )
  await c5.get()
  await c5.get()
  await c5.get()
  eq('breaker: opens after consecutive failures', calls, 2)
  ok('breaker: reports open', c5.isOpen('a'))
  eq('breaker: fallback keeps answering while open', (await c5.get()).data, 2)
  t = 1001
  await c5.get()
  eq('breaker: half-opens after the cooldown', calls, 3)

  let flaky = 0
  const c6 = new ProviderChain(
    [
      {
        id: 'a',
        name: 'A',
        fn: async () => {
          if (flaky++ % 2 === 0) throw new Error('x')
          return 1
        },
      },
      { id: 'b', name: 'B', fn: up(2) },
    ],
    { breakerFailures: 2, now },
  )
  for (let i = 0; i < 6; i++) await c6.get()
  ok('breaker: a success resets the failure count', !c6.isOpen('a'))

  // Badge freshness
  eq('fresh: recent live tick is LIVE', klineFreshness({ freshness: 'DELAYED', ts: 0 }, 1000, 5000), 'LIVE')
  eq('fresh: fresh primary snapshot before the first tick is LIVE', klineFreshness({ freshness: 'LIVE', ts: 0 }, 0, 10_000), 'LIVE')
  eq('fresh: fallback snapshot with no live tick is DELAYED', klineFreshness({ freshness: 'DELAYED', ts: 0 }, 0, 10_000), 'DELAYED')
  eq('fresh: stream gone quiet → DELAYED', klineFreshness({ freshness: 'LIVE', ts: 0 }, 1000, 40_000), 'DELAYED')
  eq('fresh: old snapshot, no stream → STALE', klineFreshness({ freshness: 'LIVE', ts: 0 }, 0, 6 * 60_000), 'STALE')
  eq('fresh: cached copy stays STALE', klineFreshness({ freshness: 'STALE', ts: 9000 }, 0, 10_000), 'STALE')
  eq('fresh: nothing at all is OFFLINE', klineFreshness(null, 0, 10_000), 'OFFLINE')
}

// ---------------------------------------------------------------- LRU caches
// md.candles and mdCache.data (services/market.ts) are capped this way — the
// same delete-and-reinsert order as memoryStore above.
{
  const { lruSet, lruTouch } = await import(src('utils/lru.ts'))
  const rec = {}
  for (let i = 0; i < 5; i++) lruSet(rec, 'S' + i + '|15m', i, 3)
  eq('lru: keeps the newest max entries', Object.keys(rec), ['S2|15m', 'S3|15m', 'S4|15m'])
  lruTouch(rec, 'S2|15m')
  lruSet(rec, 'S5|15m', 5, 3)
  eq('lru: a touched entry survives over an older one', Object.keys(rec), ['S4|15m', 'S2|15m', 'S5|15m'])
  lruSet(rec, 'S4|15m', 44, 3)
  eq('lru: re-setting a key refreshes it without growing', [Object.keys(rec).length, rec['S4|15m']], [3, 44])
  const keep = (k) => k === 'S2|15m'
  lruSet(rec, 'S6|15m', 6, 3, keep)
  lruSet(rec, 'S7|15m', 7, 3, keep)
  ok('lru: the protected (on-screen) key is never evicted', 'S2|15m' in rec, Object.keys(rec))
  eq('lru: still capped with a protected key', Object.keys(rec).length, 3)
  lruTouch(rec, 'missing')
  ok('lru: touching a missing key adds nothing', !('missing' in rec))
}

// ---------------------------------------------------------------- Binance slot queue
{
  const { createSlotQueue, StaleRequestError, isStaleRequest } = await import(src('api/slotQueue.ts'))
  // Fake clock + timers: advance() fires every timer that has come due.
  let clock = 1000
  let timers = []
  const setTimer = (fn, ms) => timers.push({ at: clock + ms, fn })
  const flush = () => new Promise((r) => setImmediate(r))
  async function advance(ms) {
    const end = clock + ms
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      const t = timers[0]
      if (!t || t.at > end) break
      timers.shift()
      clock = t.at
      t.fn()
      await flush()
    }
    clock = end
    await flush()
  }
  const track = (q, name, req, log) =>
    q.acquire(req).then(
      () => log.push([name, clock]),
      (e) => log.push([name, isStaleRequest(e) ? 'dropped' : 'error']),
    )

  // Ordering + spacing
  {
    const q = createSlotQueue(50, () => clock, setTimer)
    const log = []
    for (const n of ['a', 'b', 'c', 'd']) track(q, n, undefined, log)
    await flush()
    eq('queue: first request goes at once', log, [['a', 1000]])
    eq('queue: the rest wait', q.pending(), 3)
    await advance(200)
    eq('queue: FIFO, one slot every gap', log, [
      ['a', 1000],
      ['b', 1050],
      ['c', 1100],
      ['d', 1150],
    ])
    eq('queue: drained', q.pending(), 0)
    clock += 1000
    track(q, 'e', undefined, log)
    await flush()
    eq('queue: after a quiet spell a request is not held back', log.at(-1), ['e', clock])
  }

  // Priority
  {
    clock = 10_000
    timers = []
    const q = createSlotQueue(50, () => clock, setTimer)
    const log = []
    for (const n of ['bg1', 'bg2', 'bg3']) track(q, n, { priority: 'normal' }, log)
    await flush()
    track(q, 'chart', { priority: 'high' }, log)
    track(q, 'chart2', { priority: 'high' }, log)
    await advance(500)
    eq(
      'queue: high priority jumps queued background work, FIFO among themselves',
      log.map((x) => x[0]),
      ['bg1', 'chart', 'chart2', 'bg2', 'bg3'],
    )
    eq('queue: the high request waits only one gap', log[1], ['chart', 10_050])
  }

  // Stale drop
  {
    clock = 20_000
    timers = []
    const q = createSlotQueue(50, () => clock, setTimer)
    const log = []
    let wanted = 'BTC'
    track(q, 'first', undefined, log)
    for (const s of ['ETH', 'SOL', 'BTC'])
      track(q, s, { priority: 'high', isStale: () => wanted !== s }, log)
    track(q, 'bg', undefined, log)
    await flush()
    await advance(500)
    eq('queue: stale requests are dropped without spending a slot', log, [
      ['first', 20_000],
      ['ETH', 'dropped'],
      ['SOL', 'dropped'],
      ['BTC', 20_050],
      ['bg', 20_100],
    ])
    // Staleness is judged when the turn comes, not when queued.
    wanted = 'ETH'
    const log2 = []
    track(q, 'x', undefined, log2)
    track(q, 'ETH', { isStale: () => wanted !== 'ETH' }, log2)
    await flush()
    wanted = 'SOL'
    await advance(500)
    eq(
      'queue: a request that goes stale while waiting is dropped',
      log2.map((x) => x[0] + ':' + (x[1] === 'dropped' ? 'dropped' : 'ran')),
      ['x:ran', 'ETH:dropped'],
    )
    let err = null
    await q.acquire({ isStale: () => true }).catch((e) => (err = e))
    ok('queue: drop rejects with StaleRequestError', err instanceof StaleRequestError && isStaleRequest(err))
    ok('queue: a real error is not a stale drop', !isStaleRequest(new Error('HTTP 500')))
    const log3 = []
    track(q, 'guard', { isStale: () => { throw new Error('boom') } }, log3)
    await advance(100)
    eq('queue: a throwing guard does not drop the request', log3.map((x) => x[0] + ':' + typeof x[1]), ['guard:number'])
  }

  // Failover chains: a dropped request is not a provider failure
  {
    let calls = 0
    const chain = new ProviderChain(
      [
        { id: 'a', name: 'A', fn: async () => { calls++; throw new StaleRequestError() } },
        { id: 'b', name: 'B', fn: async () => { calls += 100; return [1] } },
      ],
      { breakerFailures: 1, keyOf: (args) => JSON.stringify(args.slice(0, 1)) },
    )
    let err = null
    await chain.get('X', { priority: 'high' }).catch((e) => (err = e))
    ok('chain: a stale drop is rethrown as is', isStaleRequest(err))
    eq('chain: and does not fall through to the fallback', calls, 1)
    ok('chain: nor trip the breaker', !chain.isOpen('a'))
    const c2 = new ProviderChain([{ id: 'a', name: 'A', fn: async () => [7] }], {
      keyOf: (args) => JSON.stringify(args.slice(0, 1)),
    })
    await c2.get('X', { priority: 'high', isStale: () => false })
    eq('chain: keyOf leaves request options out of the cache key', c2.cached('X')?.data, [7])
  }
}

// ---------------------------------------------------------------- pacer + kline rows
{
  let clock = 1000
  const waits = []
  const pace = createPacer(150, () => clock, async (ms) => {
    waits.push(ms)
  })
  await pace()
  await pace()
  await pace()
  eq('pacer: first call goes at once, the next wait one and two gaps', waits, [150, 300])
  clock = 5000
  waits.length = 0
  await pace()
  eq('pacer: after a quiet spell a call is not held back', waits, [])
  await pace()
  eq('pacer: and the one after it waits a single gap', waits, [150])

  const rows = toKlineRows([
    { t: 60000, o: 1, h: 3, l: 0.5, c: 2, v: 10 },
    { t: 120000, o: 2, h: 4, l: 1.5, c: 3, v: 20 },
  ])
  eq('kline rows: Binance REST row shape, oldest first', rows, [
    [60000, 1, 3, 0.5, 2, 10],
    [120000, 2, 4, 1.5, 3, 20],
  ])
  eq('kline rows: close is index 4, as callers read it', rows.map((k) => Number(k[4])), [2, 3])
  eq('kline rows: empty in, empty out', toKlineRows([]), [])
}

// ---------------------------------------------------------------- kline hub
{
  const sockets = []
  class FakeWS {
    constructor(url) {
      this.url = url
      this.sent = []
      this.onopen = this.onmessage = this.onclose = this.onerror = null
      sockets.push(this)
    }
    send(m) {
      this.sent.push(JSON.parse(m))
    }
    close() {
      if (this.onclose) this.onclose()
    }
    accept() {
      if (this.onopen) this.onopen()
    }
    push(stream, k) {
      if (this.onmessage) this.onmessage({ data: JSON.stringify({ stream, data: { e: 'kline', k } }) })
    }
  }
  const prevWS = globalThis.WebSocket
  globalThis.WebSocket = FakeWS
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
  const params = (ws, method) => ws.sent.filter((m) => m.method === method).flatMap((m) => m.params)
  try {
    const hub = new KlineHub({ url: 'wss://test/stream', flushMs: 0, idleCloseMs: 0 })
    const got = []
    const offA = hub.subscribe('BTCUSDT', '1m', (d) => got.push(['a', d.k.c]))
    const offB = hub.subscribe('BTCUSDT', '1m', (d) => got.push(['b', d.k.c]))
    const offC = hub.subscribe('ETHUSDT', '15m', () => {})
    const offD = hub.subscribe('SOLUSDT', '1h', () => {})
    eq('hub: four charts, one socket', sockets.length, 1)
    eq('hub: connects to the bare endpoint and subscribes on open', sockets[0].url, 'wss://test/stream')
    eq('hub: ref-counts — two charts on one stream is one stream', hub.streamCount, 3)
    const ws = sockets[0]
    ws.accept()
    eq('hub: subscribes every wanted stream on open, once each', params(ws, 'SUBSCRIBE').sort(), [
      'btcusdt@kline_1m',
      'ethusdt@kline_15m',
      'solusdt@kline_1h',
    ])
    eq('hub: opening costs a single frame', ws.sent.length, 1)

    ws.push('btcusdt@kline_1m', { t: 60000, c: '1.5' })
    eq('hub: fans a kline out to every subscriber of its stream', got, [
      ['a', '1.5'],
      ['b', '1.5'],
    ])
    ws.push('dogeusdt@kline_1m', { t: 60000, c: '9' })
    eq('hub: ignores streams nobody wants', got.length, 2)

    offA()
    offA() // idempotent
    await tick()
    eq('hub: dropping one of two subscribers keeps the stream', params(ws, 'UNSUBSCRIBE'), [])
    ws.push('btcusdt@kline_1m', { t: 60000, c: '2' })
    eq('hub: the remaining subscriber still receives', got[got.length - 1], ['b', '2'])
    offB()
    await tick()
    eq('hub: last subscriber gone → UNSUBSCRIBE', params(ws, 'UNSUBSCRIBE'), ['btcusdt@kline_1m'])

    const offE = hub.subscribe('XRPUSDT', '5m', () => {})
    const offF = hub.subscribe('ADAUSDT', '5m', () => {})
    await tick()
    const lastSub = ws.sent.filter((m) => m.method === 'SUBSCRIBE').pop()
    eq('hub: a burst of subscriptions coalesces into one frame', lastSub.params.sort(), [
      'adausdt@kline_5m',
      'xrpusdt@kline_5m',
    ])
    eq('hub: live changes stay on the same socket', sockets.length, 1)

    // Reconnect: the hub opens a fresh socket and replays what is wanted.
    const rnd = Math.random
    Math.random = () => 0
    ws.close()
    eq('hub: reports disconnected', hub.connected, false)
    await tick(600) // first backoff step is 500ms
    Math.random = rnd
    eq('hub: reconnects after a drop', sockets.length, 2)
    const ws2 = sockets[1]
    ws2.accept()
    eq('hub: re-subscribes everything after reconnect', params(ws2, 'SUBSCRIBE').sort(), [
      'adausdt@kline_5m',
      'ethusdt@kline_15m',
      'solusdt@kline_1h',
      'xrpusdt@kline_5m',
    ])
    const before = got.length
    hub.subscribe('ETHUSDT', '15m', (d) => got.push(['e', d.k.c]))
    ws.push('ethusdt@kline_15m', { t: 1, c: '1' }) // the replaced socket must be inert
    eq('hub: a replaced socket can no longer deliver', got.length, before)

    offC()
    offD()
    offE()
    offF()
  } finally {
    globalThis.WebSocket = prevWS
  }

  globalThis.WebSocket = FakeWS
  try {
    const idle = new KlineHub({ url: 'wss://test/stream', flushMs: 0, idleCloseMs: 0 })
    const n0 = sockets.length
    const off = idle.subscribe('BTCUSDT', '1m', () => {})
    sockets[sockets.length - 1].accept()
    eq('hub: connected once accepted', idle.connected, true)
    off()
    await tick(10)
    eq('hub: idle hub closes its socket', idle.connected, false)
    await tick(600)
    eq('hub: and does not reconnect with nothing wanted', sockets.length, n0 + 1)

    const capHub = new KlineHub({ url: 'wss://test/stream', flushMs: 0 })
    for (let i = 0; i < MAX_HUB_STREAMS; i++) capHub.subscribe('S' + i + 'USDT', '1m', () => {})
    let capped = false
    try {
      capHub.subscribe('XUSDT', '1m', () => {})
    } catch (e) {
      capped = /limit/.test(e.message)
    }
    ok('hub: enforces the stream cap', capped)
    ok('hub: an existing stream can always gain a subscriber', !!capHub.subscribe('S0USDT', '1m', () => {}))
    const capWs = sockets[sockets.length - 1]
    capWs.accept()
    eq('hub: 200 streams go up as two 100-stream frames', capWs.sent.map((m) => m.params.length), [100, 100])
  } finally {
    globalThis.WebSocket = prevWS
  }
}

// ---------------------------------------------------------------- stream mux (main chart sockets)
{
  const sockets = []
  class FakeWS {
    constructor(url) {
      this.url = url
      this.sent = []
      this.closed = 0
      this.onopen = this.onmessage = this.onclose = this.onerror = null
      sockets.push(this)
    }
    send(m) {
      this.sent.push(JSON.parse(m))
    }
    close() {
      this.closed++
      if (this.onclose) this.onclose()
    }
    accept() {
      if (this.onopen) this.onopen()
    }
    drop() {
      if (this.onclose) this.onclose()
    }
    push(stream, data) {
      if (this.onmessage) this.onmessage({ data: JSON.stringify({ stream, data }) })
    }
  }
  const prevWS = globalThis.WebSocket
  globalThis.WebSocket = FakeWS
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
  const params = (ws, method) => ws.sent.filter((m) => m.method === method).flatMap((m) => m.params)
  try {
    const live = []
    let drops = 0
    const mux = new StreamMux({
      base: 'wss://test/stream',
      flushMs: 0,
      minGapMs: 0,
      idleCloseMs: 20,
      onLive: (k, up, dropped) => live.push([k, up, dropped]),
      onDrop: () => drops++,
    })
    const got = []
    const set = (sym, tag) => ({
      [sym + '@ticker']: (d) => got.push([tag, 'tk', d.c]),
      [sym + '@aggTrade']: () => {},
      [sym + '@kline_15m']: () => {},
      [sym + '@depth20@100ms']: () => {},
    })
    mux.want(set('btcusdt', 'btc'))
    eq('mux: one socket for the four streams', sockets.length, 1)
    const ws = sockets[0]
    eq(
      'mux: streams ride on the URL',
      ws.url,
      'wss://test/stream?streams=btcusdt@ticker/btcusdt@aggTrade/btcusdt@kline_15m/btcusdt@depth20@100ms',
    )
    eq('mux: not live while connecting', mux.liveCount, 0)
    ws.accept()
    eq('mux: four live streams once open', mux.liveCount, 4)
    eq('mux: opening sends no frame', ws.sent.length, 0)
    ws.push('btcusdt@ticker', { c: '1' })
    eq('mux: routes a frame to its stream', got, [['btc', 'tk', '1']])

    // Coin switch: the stop then the new set, as setSymbol does it.
    mux.want({})
    mux.want(set('ethusdt', 'eth'))
    await tick()
    eq('mux: a switch keeps the socket', [sockets.length, ws.closed], [1, 0])
    eq('mux: one UNSUBSCRIBE for the old coin', params(ws, 'UNSUBSCRIBE').sort(), [
      'btcusdt@aggTrade',
      'btcusdt@depth20@100ms',
      'btcusdt@kline_15m',
      'btcusdt@ticker',
    ])
    eq('mux: one SUBSCRIBE for the new coin', params(ws, 'SUBSCRIBE').length, 4)
    eq('mux: two frames for the whole switch', ws.sent.length, 2)
    ok('mux: unsubscribing is not reported as a drop', live.every(([, up, dropped]) => up || !dropped))
    ws.push('btcusdt@ticker', { c: '2' }) // old coin, still in flight
    eq('mux: frames for an unsubscribed stream go nowhere', got.length, 1)
    ws.push('ethusdt@ticker', { c: '3' })
    eq('mux: the new coin streams', got[got.length - 1], ['eth', 'tk', '3'])

    // Timeframe switch: only the kline stream changes; the rest keep flowing
    // to the new handlers.
    const n = ws.sent.length
    const tf1h = set('ethusdt', 'eth2')
    delete tf1h['ethusdt@kline_15m']
    tf1h['ethusdt@kline_1h'] = () => {}
    mux.want(tf1h)
    await tick()
    eq('mux: a timeframe switch swaps only the kline', [params(ws, 'SUBSCRIBE').pop(), ws.sent.length - n], [
      'ethusdt@kline_1h',
      2,
    ])
    ws.push('ethusdt@ticker', { c: '4' })
    eq('mux: an unchanged stream reaches the new handler', got[got.length - 1], ['eth2', 'tk', '4'])

    // An unexpected drop reconnects with what is wanted; a replaced socket is inert.
    const rnd = Math.random
    Math.random = () => 0
    const d0 = drops
    ws.drop()
    eq('mux: a lost socket is reported once', drops - d0, 1)
    ok('mux: and its streams as dropped', live.some(([k, up, dropped]) => k === 'ethusdt@ticker' && !up && dropped))
    await tick(1300) // first backoff step is 1.2s
    Math.random = rnd
    eq('mux: reconnects after a drop', sockets.length, 2)
    sockets[1].accept()
    eq('mux: back to four live streams', mux.liveCount, 4)
    const before = got.length
    ws.push('ethusdt@ticker', { c: '5' })
    eq('mux: the old socket can no longer deliver', got.length, before)

    // Nothing wanted: the socket closes after the idle delay, handlers first,
    // and no reconnect follows.
    const ws2 = sockets[1]
    mux.want({})
    await tick(60)
    eq('mux: idle socket closes once', ws2.closed, 1)
    ok('mux: closed with its handlers detached', !ws2.onclose && !ws2.onmessage && !ws2.onopen)
    await tick(1300)
    eq('mux: and does not reconnect', sockets.length, 2)
    eq('mux: no live streams', mux.liveCount, 0)

    // A switch while the socket is still connecting neither closes it nor
    // opens a second one; the change is sent once it opens.
    mux.want(set('solusdt', 'sol'))
    mux.want({})
    mux.want(set('adausdt', 'ada'))
    eq('mux: no second socket while connecting', sockets.length, 3)
    const ws3 = sockets[2]
    eq('mux: the connecting socket is not closed', ws3.closed, 0)
    ws3.accept()
    await tick()
    eq('mux: the change is flushed on open', params(ws3, 'SUBSCRIBE').length, 4)
    eq('mux: live set is the latest coin', mux.liveCount, 4)

    // A stall replaces the socket; dispose stops everything for good.
    const stall = new StreamMux({ base: 'wss://test/stream', flushMs: 0, minGapMs: 0, stallMs: () => 10 })
    stall.want({ 'x@ticker': () => {} })
    const sw = sockets[sockets.length - 1]
    sw.accept()
    ok('mux: fresh stream is not stalled', !stall.check(Date.now()))
    ok('mux: silent stream is stalled', stall.check(Date.now() + 50))
    eq('mux: the stalled socket is closed, handlers detached', [sw.closed, sw.onclose], [1, null])
    stall.dispose()

    // Back in view: revive() replaces a socket that has been quiet longer than
    // the given silence, well inside the stall limit; a fresh one is kept.
    let revDrops = []
    const rev = new StreamMux({ base: 'wss://test/stream', flushMs: 0, minGapMs: 0, stallMs: () => 45_000, onDrop: (r) => revDrops.push(r) })
    rev.want({ 'x@ticker': () => {} })
    const rw = sockets[sockets.length - 1]
    rw.accept()
    const t0 = Date.now()
    ok('mux: revive keeps a socket heard from recently', !rev.revive(6000, t0 + 1000))
    eq('mux: … and does not close it', rw.closed, 0)
    ok('mux: revive replaces a socket silent past the limit', rev.revive(6000, t0 + 20_000))
    eq('mux: the quiet socket is closed, drop reason says why', [rw.closed, revDrops], [1, ['silent on return']])
    await tick()
    ok('mux: a new socket is opened at once (backoff reset)', sockets.length > sockets.indexOf(rw) + 1 && sockets[sockets.length - 1] !== rw)
    rev.dispose()

    // ageOf: how long a live stream has been silent (the REST fallback poller
    // in services/streams starts when the charted kline stream goes quiet).
    const age = new StreamMux({ base: 'wss://test/stream', flushMs: 0, minGapMs: 0 })
    let agePayload = null
    age.want({ 'x@kline_1m': (d) => (agePayload = d) })
    eq('mux: ageOf is Infinity before the socket opens', age.ageOf('x@kline_1m'), Infinity)
    const aw = sockets[sockets.length - 1]
    aw.accept()
    const ta = Date.now()
    ok('mux: ageOf counts from the subscription once open', age.ageOf('x@kline_1m', ta + 3000) >= 3000 && age.ageOf('x@kline_1m', ta + 3000) < 4000)
    aw.push('x@kline_1m', { k: 1 })
    ok('mux: a message resets the age', age.ageOf('x@kline_1m') < 1000 && agePayload?.k === 1, { age: age.ageOf('x@kline_1m'), payload: agePayload })
    eq('mux: ageOf is Infinity for a stream not subscribed', age.ageOf('y@kline_1m'), Infinity)
    age.dispose()
    mux.dispose()
    const count = sockets.length
    await tick(1300)
    eq('mux: nothing reconnects after dispose', sockets.length, count)
  } finally {
    globalThis.WebSocket = prevWS
  }
}

// ---------------------------------------------------------------- alerts
// "Add alert at {price}" from the price axis, and the notification route.
{
  const { ruleForPriceClick, notifyVia, alertDecimals } = alerts
  eq('alerts: level decimals follow the axis, then 6 significant digits', [83653.16, 1.5, 0.5, 0.00001, 1e-8].map(alertDecimals), [2, 5, 6, 10, 13])
  eq('alerts: axis click above last crosses above', ruleForPriceClick(70500, 70000), { condition: 'crosses_above', value: 70500 })
  eq('alerts: axis click below last crosses below (cents kept)', ruleForPriceClick(69000.123456789, 70000), { condition: 'crosses_below', value: 69000.12 })
  eq('alerts: axis click at last price crosses below', ruleForPriceClick(70000, 70000).condition, 'crosses_below')
  eq('alerts: tiny coin keeps its precision', ruleForPriceClick(0.0000123456789, 0.0000120001), { condition: 'crosses_above', value: 0.0000123457 })
  eq('alerts: 1e-8 coin below', ruleForPriceClick(1.23456789e-8, 2e-8), { condition: 'crosses_below', value: 1.23457e-8 })
  ok('alerts: no last price, no rule', ruleForPriceClick(100, NaN) === null && ruleForPriceClick(100, 0) === null)
  ok('alerts: unusable click price, no rule', ruleForPriceClick(NaN, 100) === null && ruleForPriceClick(-1, 100) === null && ruleForPriceClick(0, 100) === null)
  eq('alerts: notify via the worker when there is one', notifyVia({ granted: true, worker: true, ctor: true }), 'worker')
  eq('alerts: notify via the constructor without a worker', notifyVia({ granted: true, worker: false, ctor: true }), 'ctor')
  eq('alerts: no permission, toast only', notifyVia({ granted: false, worker: true, ctor: true }), 'none')
  eq('alerts: no notification API at all', notifyVia({ granted: true, worker: false, ctor: false }), 'none')
}
{
  const { evalPrice, evalTechnical, evalWatchlist, stepRule, normalizeRules, rearm, ALERT_LIMITS } = alerts
  const r = (o) => ({ id: 'x', kind: 'price', sym: 'BTCUSDT', enabled: true, created: 0, condition: 'above', value: 0, once: false, triggerCount: 0, ...o })
  const kl = (closes) => closes.map((c, i) => ({ t: i * 60000, o: c, h: c + 1, l: c - 1, c, v: 1 }))
  const ramp = (n, f) => Array.from({ length: n }, (_, i) => f(i))

  eq('alerts: limits', ALERT_LIMITS, { price: 1000, technical: 1000, watchlist: 15, cond: 400, deriv: 100 })

  // The charted candles only stand in for a rule when they are that market's.
  {
    const { chartedCandlesFit, MIN_TECH_CANDLES } = alerts
    const view = { symbol: 'PEPEUSDT', tf: '15m', tfKey: '15m', candlesKey: 'PEPEUSDT|15m', bars: 500 }
    ok('alerts: charted candles fit their own market', chartedCandlesFit(view, 'PEPEUSDT', '15m'))
    ok("alerts: previous coin's candles (mismatched tag) are not used", !chartedCandlesFit({ ...view, candlesKey: 'BTCUSDT|15m' }, 'PEPEUSDT', '15m'))
    ok("alerts: previous interval's candles are not used", !chartedCandlesFit({ ...view, candlesKey: 'PEPEUSDT|1h' }, 'PEPEUSDT', '15m'))
    ok('alerts: untagged (loading) candles are not used', !chartedCandlesFit({ ...view, candlesKey: '' }, 'PEPEUSDT', '15m'))
    ok("alerts: another coin's rule never reads the chart", !chartedCandlesFit(view, 'BTCUSDT', '15m'))
    ok('alerts: too few bars are not used', !chartedCandlesFit({ ...view, bars: MIN_TECH_CANDLES - 1 }, 'PEPEUSDT', '15m'))
  }
  // crosses need a previous value on the other side (ported from Pro's engine.test.ts)
  ok('alerts: crosses above fires on the cross', evalPrice(r({ condition: 'crosses_above', value: 100 }), 101, 99, 0))
  ok('alerts: crosses above needs a previous price', !evalPrice(r({ condition: 'crosses_above', value: 100 }), 101, undefined, 0))
  ok('alerts: crosses above ignores a start above', !evalPrice(r({ condition: 'crosses_above', value: 100 }), 101, 100.5, 0))
  ok('alerts: crosses below', evalPrice(r({ condition: 'crosses_below', value: 100 }), 99, 100, 0))
  ok('alerts: above is a level (inclusive, as old alerts)', evalPrice(r({ condition: 'above', value: 100 }), 100, undefined, 0))
  ok('alerts: below is a level', evalPrice(r({ condition: 'below', value: 100 }), 90, 80, 0) && !evalPrice(r({ condition: 'below', value: 100 }), 110, 80, 0))
  ok('alerts: 24h % above', evalPrice(r({ condition: 'pct_change_24h_above', value: 5 }), 1, 1, 6.1))
  ok('alerts: 24h % below', evalPrice(r({ condition: 'pct_change_24h_below', value: -5 }), 1, 1, -7) && !evalPrice(r({ condition: 'pct_change_24h_below', value: -5 }), 1, 1, undefined))

  // technical (ported: a steady climb is overbought)
  const up = kl(ramp(100, (i) => 100 + i))
  ok('alerts: rsi above on a steady climb', evalTechnical(r({ kind: 'technical', condition: 'rsi_above', value: 70 }), up))
  ok('alerts: rsi below false on a climb', !evalTechnical(r({ kind: 'technical', condition: 'rsi_below', value: 30 }), up))
  ok('alerts: too few candles never fire', !evalTechnical(r({ kind: 'technical', condition: 'rsi_above', value: 70 }), up.slice(0, 30)))
  ok('alerts: close above sma on a climb', evalTechnical(r({ kind: 'technical', condition: 'close_above_sma', value: 20 }), up))
  ok('alerts: close below sma false on a climb', !evalTechnical(r({ kind: 'technical', condition: 'close_below_sma', value: 20 }), up))
  // A long fall then a sharp final jump: the fast EMA crosses the slow one on the last bar.
  const vee = kl([...ramp(99, (i) => 200 - i), 400])
  ok('alerts: ema cross up on the last bar', evalTechnical(r({ kind: 'technical', condition: 'ema_cross_up', value: 3, value2: 10 }), vee))
  ok('alerts: no ema cross down there', !evalTechnical(r({ kind: 'technical', condition: 'ema_cross_down', value: 3, value2: 10 }), vee))
  ok('alerts: macd cross up on the reversal bar', evalTechnical(r({ kind: 'technical', condition: 'macd_cross_up' }), vee))
  ok('alerts: no macd cross on a straight climb', !evalTechnical(r({ kind: 'technical', condition: 'macd_cross_up' }), up))
  const peak = kl([...ramp(99, (i) => 100 + i), 0])
  ok('alerts: macd cross down on a collapse', evalTechnical(r({ kind: 'technical', condition: 'macd_cross_down' }), peak))

  // watchlist
  eq(
    'alerts: watchlist any above',
    evalWatchlist(r({ kind: 'watchlist', condition: 'any_pct_24h_above', value: 5 }), [{ symbol: 'A', pct: 6 }, { symbol: 'B', pct: 1 }]),
    { hit: true, matched: ['A'], detail: 'A 6.00%' },
  )
  eq('alerts: watchlist any below', evalWatchlist(r({ kind: 'watchlist', condition: 'any_pct_24h_below', value: -3 }), [{ symbol: 'A', pct: -4 }, { symbol: 'B', pct: 1 }]).matched, ['A'])
  ok('alerts: watchlist count needs value2 symbols', !evalWatchlist(r({ kind: 'watchlist', condition: 'count_above_pct', value: 2, value2: 3 }), [{ symbol: 'A', pct: 3 }, { symbol: 'B', pct: 4 }]).hit)
  ok('alerts: watchlist count hit', evalWatchlist(r({ kind: 'watchlist', condition: 'count_above_pct', value: 2, value2: 2 }), [{ symbol: 'A', pct: 3 }, { symbol: 'B', pct: 4 }]).hit)

  // firing: edges, once, repeat + cooldown
  const t0 = 1_000_000
  const s1 = stepRule(r({ once: true }), true, t0)
  ok('alerts: once fires on the first true', s1.fire && s1.next.enabled === false && s1.next.triggerCount === 1)
  ok('alerts: a disabled rule never fires', !stepRule(s1.next, true, t0 + 1).fire)
  const s2 = stepRule(r({ once: false, cooldownMin: 5 }), true, t0)
  ok('alerts: repeat fires on the edge', s2.fire && s2.next.enabled)
  ok('alerts: holding true is not a new edge', !stepRule(s2.next, true, t0 + 10 * 60000).fire)
  const off = stepRule(s2.next, false, t0 + 60000).next
  const held = stepRule(off, true, t0 + 2 * 60000)
  ok('alerts: an edge inside the cooldown is held', !held.fire && held.next.lastState === false)
  ok('alerts: the held edge fires once the cooldown ends', stepRule(held.next, true, t0 + 6 * 60000).fire)
  const w1 = stepRule(r({ kind: 'watchlist', condition: 'any_pct_24h_above', value: 5, once: false, cooldownMin: 0 }), true, t0, ['A'])
  ok('alerts: watchlist fires for a new symbol', w1.fire)
  ok('alerts: same symbols do not refire', !stepRule(w1.next, true, t0 + 1, ['A']).fire)
  ok('alerts: another symbol joining refires', stepRule(w1.next, true, t0 + 2, ['A', 'B']).fire)
  ok('alerts: rearm clears the edge memory', rearm(s1.next).enabled && rearm(s1.next).lastState === undefined)

  // migration of the old saved price alerts
  const mig = normalizeRules([
    { sym: 'BTCUSDT', dir: 'above', price: 70000, fired: false, created: 5 },
    { sym: 'ethusdt', dir: 'below', price: '2500', fired: true, created: 6 },
    { sym: '', dir: 'above', price: 1 },
    null,
    { kind: 'technical', sym: 'SOLUSDT', condition: 'rsi_above', value: 70, once: false, enabled: true, id: 'k' },
    { kind: 'price', sym: 'X', condition: 'rsi_above', value: 1 },
  ])
  eq('alerts: migration keeps valid entries only', mig.length, 3)
  eq('alerts: old above becomes a once level rule', [mig[0].kind, mig[0].condition, mig[0].value, mig[0].once, mig[0].enabled], ['price', 'above', 70000, true, true])
  eq('alerts: old fired alert stays spent', [mig[1].sym, mig[1].condition, mig[1].enabled, mig[1].triggerCount], ['ETHUSDT', 'below', false, 1])
  eq('alerts: migrated ids are stable', normalizeRules([{ sym: 'BTCUSDT', dir: 'above', price: 1, created: 5 }])[0].id, mig[0].id)
  eq('alerts: new rules default their timeframe', mig[2].tf, '15m')
  eq('alerts: junk storage is empty', normalizeRules({ a: 1 }), [])
}

// ------------------------------------------------------- watchlists (favourites)
{
  const { FAV_ID, FAV_NAME, MAX_LISTS, MAX_SYMBOLS, normalizeWatchlists, initialWatchlists, createList, renameList,
    deleteList, setActive, addSymbol, addSymbolFirst, removeSymbol, moveSymbol, togglePin, orderedSymbols, activeList,
    getList } = wls
  const fav = (st) => getList(st, FAV_ID)

  // migration from the old single list (lr-favCoins) — nothing lost
  const m0 = normalizeWatchlists(null, ['BTC', 'ETH', 'SOL'])
  eq('watchlists: old favourites become the Favourites list', [m0.lists.length, m0.lists[0].id, m0.lists[0].name, m0.lists[0].symbols], [1, FAV_ID, FAV_NAME, ['BTC', 'ETH', 'SOL']])
  eq('watchlists: migrated state is active on Favourites', m0.active, FAV_ID)
  eq('watchlists: nothing saved at all is an empty Favourites', normalizeWatchlists(null, null), initialWatchlists())
  eq('watchlists: migration drops junk, keeps order', normalizeWatchlists(undefined, ['BTC', 7, null, '', ' ETH ', 'BTC']).lists[0].symbols, ['BTC', 'ETH'])
  eq('watchlists: migration caps at the old 50', normalizeWatchlists(null, Array.from({ length: 70 }, (_, i) => 'C' + i)).lists[0].symbols.length, MAX_SYMBOLS)
  // corrupt JSON in storage reads back as null (storageGet's fallback) or junk
  eq('watchlists: corrupt saved lists keep the old favourites', normalizeWatchlists('{not json', ['DOGE']).lists[0].symbols, ['DOGE'])
  eq('watchlists: corrupt lists and favourites is a fresh state', normalizeWatchlists(42, 'oops'), initialWatchlists())
  const saved = { active: 'b', lists: [{ id: FAV_ID, name: 'Mine', symbols: ['BTC'], pinned: ['BTC', 'XRP'] }, { id: 'b', name: '  Alts  ', symbols: ['SOL', 'SOL', 'ADA'], pinned: ['ADA'] }, { id: 'b', name: 'dupe' }, null, { name: 'no id' }] }
  const r0 = normalizeWatchlists(saved, null)
  eq('watchlists: saved lists survive, junk is dropped', r0.lists.map((l) => [l.id, l.name, l.symbols, l.pinned]), [[FAV_ID, 'Mine', ['BTC'], ['BTC']], ['b', 'Alts', ['SOL', 'ADA'], ['ADA']]])
  eq('watchlists: saved active list is kept', r0.active, 'b')
  eq('watchlists: the old key wins for the Favourites contents', fav(normalizeWatchlists(saved, ['ETH'])).symbols, ['ETH'])
  eq('watchlists: pins outside the list are dropped on read', fav(normalizeWatchlists(saved, ['ETH'])).pinned, [])
  eq('watchlists: an unknown active id falls back to Favourites', normalizeWatchlists({ ...saved, active: 'gone' }, null).active, FAV_ID)
  eq('watchlists: Favourites is restored first when missing', normalizeWatchlists({ lists: [{ id: 'x', name: 'X', symbols: [] }] }, ['BTC']).lists.map((l) => l.id), [FAV_ID, 'x'])

  // create / rename / delete / switch
  const s0 = initialWatchlists(['BTC'])
  const s1 = createList(s0, '  Swing   trades ', 'w1')
  eq('watchlists: create adds and activates', [s1.lists.length, s1.active, activeList(s1).name], [2, 'w1', 'Swing trades'])
  eq('watchlists: create with a blank name gets a default', createList(s0, '   ', 'w2').lists[1].name, 'Watchlist 2')
  ok('watchlists: create refuses a duplicate id', createList(s1, 'Again', 'w1') === s1)
  let full = s0
  for (let i = 0; i < MAX_LISTS + 3; i++) full = createList(full, 'L' + i, 'id' + i)
  eq('watchlists: list count is capped', full.lists.length, MAX_LISTS)
  eq('watchlists: rename', getList(renameList(s1, 'w1', 'Scalps'), 'w1').name, 'Scalps')
  ok('watchlists: rename to blank is a no-op', renameList(s1, 'w1', '  ') === s1)
  ok('watchlists: rename unknown list is a no-op', renameList(s1, 'nope', 'X') === s1)
  ok('watchlists: rename caps the length', getList(renameList(s1, 'w1', 'x'.repeat(80)), 'w1').name.length <= 32)
  const d1 = deleteList(s1, 'w1')
  eq('watchlists: delete removes and re-activates a neighbour', [d1.lists.length, d1.active], [1, FAV_ID])
  ok('watchlists: the last list is never deleted', deleteList(s0, FAV_ID) === s0)
  ok('watchlists: Favourites is never deleted', deleteList(s1, FAV_ID) === s1)
  const s3 = createList(createList(s1, 'B', 'w2'), 'C', 'w3')
  eq('watchlists: deleting a middle active list activates the next', deleteList(setActive(s3, 'w2'), 'w2').active, 'w3')
  eq('watchlists: deleting an inactive list keeps the active one', deleteList(s3, 'w1').active, 'w3')
  eq('watchlists: switch list', setActive(s3, 'w1').active, 'w1')
  ok('watchlists: switching to an unknown list is a no-op', setActive(s3, 'zzz') === s3)

  // symbols: add / remove / move / pin
  let a = addSymbol(addSymbol(addSymbol(s1, 'w1', 'BTC'), 'w1', 'ETH'), 'w1', 'SOL')
  eq('watchlists: add appends in order', getList(a, 'w1').symbols, ['BTC', 'ETH', 'SOL'])
  ok('watchlists: add is idempotent', addSymbol(a, 'w1', 'ETH') === a)
  ok('watchlists: add ignores blanks', addSymbol(a, 'w1', ' ') === a)
  eq('watchlists: add leaves other lists alone', fav(a).symbols, ['BTC'])
  eq('watchlists: addSymbolFirst puts it on top', getList(addSymbolFirst(a, 'w1', 'XRP'), 'w1').symbols, ['XRP', 'BTC', 'ETH', 'SOL'])
  eq('watchlists: move down', getList(moveSymbol(a, 'w1', 'BTC', 1), 'w1').symbols, ['ETH', 'BTC', 'SOL'])
  eq('watchlists: move up', getList(moveSymbol(a, 'w1', 'SOL', -1), 'w1').symbols, ['BTC', 'SOL', 'ETH'])
  ok('watchlists: move past the top is a no-op', moveSymbol(a, 'w1', 'BTC', -1) === a)
  ok('watchlists: move past the end is a no-op', moveSymbol(a, 'w1', 'SOL', 1) === a)
  const p = togglePin(a, 'w1', 'SOL')
  eq('watchlists: pin puts the symbol on top', orderedSymbols(getList(p, 'w1')), ['SOL', 'BTC', 'ETH'])
  ok('watchlists: pinning a symbol not in the list is a no-op', togglePin(a, 'w1', 'DOGE') === a)
  eq('watchlists: unpin', getList(togglePin(p, 'w1', 'SOL'), 'w1').pinned, [])
  eq('watchlists: unpinned moves skip the pinned row', orderedSymbols(getList(moveSymbol(p, 'w1', 'BTC', 1), 'w1')), ['SOL', 'ETH', 'BTC'])
  ok('watchlists: the first unpinned row cannot move into the pins', moveSymbol(p, 'w1', 'BTC', -1) === p)
  const pp = togglePin(p, 'w1', 'BTC')
  eq('watchlists: pinned rows reorder among themselves', orderedSymbols(getList(moveSymbol(pp, 'w1', 'BTC', -1), 'w1')), ['BTC', 'SOL', 'ETH'])
  const rm = removeSymbol(p, 'w1', 'SOL')
  eq('watchlists: remove drops the symbol and its pin', [getList(rm, 'w1').symbols, getList(rm, 'w1').pinned], [['BTC', 'ETH'], []])
  ok('watchlists: removing a missing symbol is a no-op', removeSymbol(a, 'w1', 'DOGE') === a)
  for (let i = 0; i < MAX_SYMBOLS + 5; i++) a = addSymbol(a, 'w1', 'Z' + i)
  eq('watchlists: symbols per list are capped', getList(a, 'w1').symbols.length, MAX_SYMBOLS)
  // round trip through JSON, as storage does
  eq('watchlists: a saved state reads back unchanged', normalizeWatchlists(JSON.parse(JSON.stringify(pp)), fav(pp).symbols), pp)
}

// ---------------------------------------------------------- volume profile
{
  const k = (i, o, h, l, c, v) => ({ t: i * 60000, o, h, l, c, v })
  // One up bar spanning 100..110 in 10 rows: its volume lands evenly across
  // the whole range, not in the single row holding its close.
  const one = buildVolumeProfile([k(0, 100, 110, 100, 109, 100)], 10, 0.7)
  eq('vp: rows honoured', one.buckets.length, 10)
  near('vp: range low', one.lo, 100)
  near('vp: row size', one.binSize, 1)
  ok('vp: volume spread over high–low', one.buckets.every((x) => Math.abs(x - 10) < 1e-9), one.buckets)
  near('vp: volume conserved', one.totalVol, 100)
  near('vp: up bar is all buy', one.buy.reduce((a, b) => a + b, 0), 100)
  near('vp: up bar has no sell', one.sell.reduce((a, b) => a + b, 0), 0)

  // A heavy down bar parked in one middle row, light up bars covering the range.
  const bars = [
    k(0, 100, 110, 100, 101, 10),
    k(1, 105.5, 105.9, 105.1, 105.2, 500),
    k(2, 101, 110, 100, 109, 10),
  ]
  const vp = buildVolumeProfile(bars, 10, 0.7)
  eq('vp: POC is the heavy row', vp.pocIdx, 5)
  near('vp: heavy down bar counted as sell', vp.sell[5], 500)
  near('vp: light up bars counted as buy', vp.buy[5], 2)
  near('vp: buy + sell = total per row', vp.buy[5] + vp.sell[5], vp.buckets[5])
  ok('vp: value area brackets POC', vp.valIdx <= vp.pocIdx && vp.vahIdx >= vp.pocIdx, [vp.valIdx, vp.vahIdx])
  const inVa = vp.buckets.slice(vp.valIdx, vp.vahIdx + 1).reduce((a, b) => a + b, 0)
  ok('vp: value area holds >= 70%', inVa >= vp.totalVol * 0.7 - 1e-9, inVa / vp.totalVol)
  const wider = buildVolumeProfile(bars, 10, 0.99)
  ok('vp: bigger VA% widens the area', wider.vahIdx - wider.valIdx > vp.vahIdx - vp.valIdx, [wider.valIdx, wider.vahIdx])

  // Close-binning (the old behaviour) would put the POC in the close's row;
  // high–low distribution keeps it where the volume actually traded.
  const skew = buildVolumeProfile([k(0, 100, 110, 100, 110, 100), k(1, 102, 104, 102, 103, 20)], 10, 0.7)
  ok('vp: POC not dragged to the close row', skew.pocIdx >= 2 && skew.pocIdx <= 3, skew.pocIdx)

  eq('vp: empty input gives no profile', buildVolumeProfile([], 10, 0.7), null)
  near('vp: flat range still profiles its volume', buildVolumeProfile([k(0, 5, 5, 5, 5, 3)], 12, 0.7).totalVol, 3)
  eq('vp: rows clamp low', clampRows(2), 8)
  eq('vp: rows clamp high', clampRows(999), 200)
  eq('vp: rows fall back on junk', clampRows(NaN), 48)
  eq('vp: VA% clamp', clampValueArea(150), 99)
  eq('vp: default rows', buildVolumeProfile(bars).buckets.length, 48)
  const many = []
  for (let i = 0; i < 3000; i++) many.push(k(i, 100, 101, 99, 100.5, 1))
  near('vp: default lookback is the last 24h', computeVolumeProfile(many, 20, 0.7).totalVol, 1441, 1e-6)
  near('vp: lookback capped at 1500 bars', computeVolumeProfile(many, 20, 0.7, Infinity).totalVol, 1500, 1e-6)
}

// -------------------------------------------------------------- indicators
{
  const M = await import(src('features/charts/indicators/math.ts'))
  const { computeAll, createsCycle } = await import(src('features/charts/indicators/graph.ts'))
  // A clean staircase: low = i, high = i + 2, close = i + 1.
  const stair = (n) => Array.from({ length: n }, (_, i) => ({ t: i * 60000, o: i + 1, h: i + 2, l: i, c: i + 1, v: 1 }))
  const k = (h, l, c, i = 0) => ({ t: i * 60000, o: c, h, l, c, v: 1 })

  // ZigZag: a leg whose extreme is closer than `depth` to the last pivot must
  // not freeze the indicator (audit 2026-12-10: an 8% drop over 3 bars then a
  // 40% rally never confirmed the low, so nothing drew for the rest of the
  // series and Auto Fib / Patterns / Auto Trendlines died with it).
  {
    const bars = []
    let p = 100
    const push = (price) => bars.push(k(price * 1.002, price * 0.998, price, bars.length))
    push(p)
    for (let i = 0; i < 3; i++) push((p *= 0.973)) // ~8% down in 3 bars
    for (let i = 0; i < 200; i++) push((p *= 1.00169)) // ~40% up over 200 bars
    for (let i = 0; i < 20; i++) push((p *= 0.9947)) // ~10% down over 20 bars (bar 223)
    for (let i = 0; i < 30; i++) push((p *= 1.0026)) // ~8% up over 30 bars
    // The bar-0 high is the first pivot; the 3-bar low never confirms (too
    // close), so the high must travel with the rally to its top, and the
    // pullback low then confirms once the next rally reverses from it.
    const z = M.zigzag(bars, 5, 10)
    ok('zigzag: the first pivot is the rally top (bar ~203), not the stale bar-0 high', z.pivots.length >= 2 && z.pivots[0].high && Math.abs(z.pivots[0].i - 203) <= 1)
    ok('zigzag: the pullback low confirms (bar ~223)', !z.pivots[1].high && Math.abs(z.pivots[1].i - 223) <= 1)
    ok('zigzag: the live leg runs up to the last bar', z.last != null && z.last.high && z.last.i === bars.length - 1)
    const z1 = M.zigzag(bars, 1, 5)
    ok('zigzag 1/5: alive too, last confirmed pivot after bar 200', z1.pivots.length >= 2 && z1.pivots[z1.pivots.length - 1].i > 200)
    const line = M.zigzagLine(bars, 5, 10)
    ok('zigzagLine: a point at every pivot and the live extreme', z.pivots.every((q) => line[q.i] === q.price) && line[bars.length - 1] != null)
    const up = M.zigzag(stair(50), 5, 10)
    ok('zigzag: a straight staircase confirms nothing, live leg to the last bar', up.pivots.length <= 1 && up.last != null && up.last.i === 49)
  }
  // Bollinger Bandwidth is a percent of the basis, as TradingView and the
  // Radar's Quick Stats show it (it was the bare ratio: "0.02" next to "2.02%").
  {
    const alt = Array.from({ length: 10 }, (_, i) => (i % 2 ? 110 : 100))
    const w = M.bollingerWidth(alt, 2, 2)
    near('bbw: 100/110 alternating with length 2 = 19.05%', w[9], (20 / 105) * 100, 0.05)
    ok('bbw: flat series = 0', M.bollingerWidth(Array(10).fill(50), 5, 2)[9] === 0)
  }

  // ADX / DMI. Every bar makes +DM 1 and -DM 0 against a true range of 2,
  // so +DI = 50, -DI = 0, DX = ADX = 100.
  const d = M.dmi(stair(60), 14, 14)
  near('adx: +DI on a staircase', d.plus[59], 50)
  near('adx: -DI on a staircase', d.minus[59], 0)
  near('adx: ADX on a staircase', d.adx[59], 100)
  eq('adx: +DI warms up after 14 moves', [d.plus[13], d.plus[14] != null], [null, true])
  eq('adx: ADX warms up after 14 more', [d.adx[26], d.adx[27] != null], [null, true])
  // By hand, length 1: bar 1 has +DM 2 over TR 3; bar 2 has -DM 2 over TR 6.
  const d1 = M.dmi([k(10, 8, 9, 0), k(12, 9, 11, 1), k(13, 7, 8, 2)], 1, 2)
  near('adx: hand-checked +DI', d1.plus[1], 200 / 3)
  near('adx: hand-checked -DI', d1.minus[2], 100 / 3)
  near('adx: hand-checked ADX (mean of two 100 DX)', d1.adx[2], 100)

  // Ichimoku on the staircase: conversion(9) = i - 3, base(26) = i - 11.5,
  // span A = (i - 7.25) and span B = (i - 24.5) shifted forward 25 bars,
  // lagging = close 25 bars ahead.
  const ich = M.ichimoku(stair(100), 9, 26, 52, 26)
  near('ichimoku: conversion line', ich.conversion[90], 87)
  near('ichimoku: base line', ich.base[90], 78.5)
  near('ichimoku: span A is displaced', ich.spanA[90], 57.75)
  near('ichimoku: span B is displaced', ich.spanB[90], 40.5)
  near('ichimoku: lagging span looks back', ich.lagging[50], 76)
  eq('ichimoku: span A waits for base + displacement', [ich.spanA[49], ich.spanA[50] != null], [null, true])
  eq('ichimoku: span B waits for 52 + displacement', [ich.spanB[75], ich.spanB[76] != null], [null, true])
  eq('ichimoku: no lagging span for the last bars', ich.lagging[80], null)
  near('ichimoku: displacement 1 is the unshifted Pro plot', M.ichimoku(stair(100), 9, 26, 52, 1).spanA[90], 82.75)

  // Stoch RSI. A one-way series pins RSI at 100: flat range, so 50.
  const up = Array.from({ length: 60 }, (_, i) => 100 + i)
  const s1 = M.stochRsi(up, 14, 14, 3, 3)
  near('stochrsi: flat RSI reads 50', s1.k[59], 50)
  near('stochrsi: D of a flat K', s1.d[59], 50)
  // Falling then rising: RSI climbs every bar of the rise, so each bar is the
  // top of its range and K = D = 100.
  const vee = [...Array.from({ length: 30 }, (_, i) => 200 - i), ...Array.from({ length: 30 }, (_, i) => 171 + i * 2)]
  const s2 = M.stochRsi(vee, 14, 14, 3, 3)
  near('stochrsi: rising RSI tops out at 100', s2.k[59], 100)
  near('stochrsi: D follows', s2.d[59], 100)
  eq('stochrsi: warm-up is rsi + stoch + smoothing', [s1.k[28], s1.k[29] != null, s1.d[30], s1.d[31] != null], [null, true, null, true])

  // Parabolic SAR, stepped by hand on the staircase (start/inc 0.02, max 0.2):
  // bar 1 seeds at low[0] = 0 with EP 3. Bar 2: 0 + .02·3 = 0.06, but SAR may
  // not sit above the last two lows, so it clamps to low[0] = 0; EP 4, AF .04.
  // Bar 3: 0 + .04·4 = 0.16, under lows 1 and 2, so it stands.
  const sar = M.psar(stair(12), 0.02, 0.02, 0.2)
  eq('psar: nothing on the first bar', sar[0], null)
  near('psar: seeds at the prior low', sar[1], 0)
  near('psar: clamped to the two-bar low', sar[2], 0)
  near('psar: accelerates', sar[3], 0.16)
  ok('psar: stays under an uptrend', sar.slice(1).every((v, i) => v < i + 1), sar)
  const flip = M.psar([...stair(10), k(5, 1, 2, 10)], 0.02, 0.02, 0.2)
  near('psar: a break flips it to the extreme point', flip[10], 11)
  const capped = M.psar(stair(80), 0.02, 0.02, 0.2)
  ok('psar: acceleration is capped', capped[79] - capped[78] < 2, capped[79] - capped[78])

  // Donchian by hand.
  const dc = M.donchian(
    [k(3, 1, 2), k(5, 2, 3), k(4, 0, 2), k(6, 3, 4), k(2, 1, 1)].map((x, i) => ({ ...x, t: i })),
    3,
  )
  eq('donchian: warm-up', dc.upper[1], null)
  eq('donchian: bar 2', [dc.upper[2], dc.lower[2], dc.mid[2]], [5, 0, 2.5])
  eq('donchian: bar 4', [dc.upper[4], dc.lower[4], dc.mid[4]], [6, 0, 3])

  // A few more against their definitions.
  // On a line, WMA(n) lags (n − 1)/3 bars: 2·WMA(8) − WMA(16) leads by 1/3,
  // then WMA(4) lags 1, so HMA 16 sits 2/3 of a bar behind.
  near('hma: lag on a straight line is 2/3 bar', M.hma(up, 16)[59], 159 - 2 / 3)
  near('linreg: fits a straight line exactly', M.linreg(up, 20)[59], 159)
  near('zscore: last of 1..5 over 5', M.zscore([1, 2, 3, 4, 5], 5)[4], 2 / Math.sqrt(2))
  near('cmo: all gains is +100', M.cmo(up, 9)[59], 100)
  const ar = M.aroon(stair(30), 14)
  eq('aroon: new highs every bar', [ar.up[29], ar.down[29]], [100, 0])
  near('momentum: 10 bars of +1', M.momentum(up, 10)[59], 10)
  const pv = M.pivots([1, 2, 3, 9, 3, 2, 1, 2].map((h, i) => ({ t: i, o: h, h, l: h - 1, c: h, v: 1 })), 2, 2)
  eq('pivots: marks the pivot bar', pv.high[3], 9)
  eq('pivots: last high steps in on confirmation', [pv.lastHigh[4], pv.lastHigh[5]], [null, 9])

  // ---- indicator-on-indicator
  const smaDef = {
    id: 'sma', name: 'SMA', params: [{ key: 'length', default: 3 }], outputs: [{ key: 'v' }],
    placement: 'overlay', sourced: true, compute: (s, _c, p) => ({ v: M.sma(s, p.length) }),
  }
  const rsiDef = {
    id: 'rsi', name: 'RSI', params: [{ key: 'length', default: 5 }], outputs: [{ key: 'v' }],
    placement: 'pane', sourced: true, compute: (s, _c, p) => ({ v: M.rsi(s, p.length) }),
  }
  const defs = { sma: smaDef, rsi: rsiDef }
  const defOf = (i) => defs[i.type] || null
  const base = (key, c) => c.map((x) => (key === 'volume' ? x.v : x.c))
  const inst = (uid, type, source, visible = true) => ({ uid, type, params: {}, source, visible })
  const candles = vee.map((c, i) => ({ t: i * 60000, o: c, h: c + 1, l: c - 1, c, v: i + 1 }))

  const loop = [inst('a', 'sma', 'b.v'), inst('b', 'sma', 'a.v'), inst('c', 'sma', 'close')]
  eq('graph: a two-instance loop is detected', createsCycle(loop, 'a', 'b.v'), true)
  eq('graph: a self reference is a cycle', createsCycle(loop, 'c', 'c.v'), true)
  eq('graph: a longer loop is detected', createsCycle([inst('x', 'sma', 'y.v'), inst('y', 'sma', 'z.v'), inst('z', 'sma', 'close')], 'z', 'x.v'), true)
  eq('graph: a plain chain is not a cycle', createsCycle(loop, 'c', 'close'), false)
  let res
  try {
    res = computeAll(loop, candles, defOf, base)
  } catch (e) {
    res = String(e)
  }
  ok('graph: a loop never throws or recurses forever', Array.isArray(res), res)
  eq('graph: looped instances are skipped, the rest still draws', Array.isArray(res) && res.map((r) => r.inst.uid), ['c'])

  // RSI (hidden) → SMA of it (overlay: draws in the RSI pane) → RSI of that (own pane).
  const chain = [inst('r', 'rsi', 'close', false), inst('s', 'sma', 'r.v'), inst('t', 'rsi', 's.v'), inst('u', 'sma', 'volume')]
  const out = computeAll(chain, candles, defOf, base)
  const by = Object.fromEntries(out.map((r) => [r.inst.uid, r]))
  eq('graph: hidden sources are computed but not drawn', Object.keys(by), ['s', 't', 'u'])
  const rsiSeries = M.rsi(candles.map((c) => c.c), 5)
  const expect = M.onDefined(rsiSeries, (v) => M.sma(v, 3))
  near('graph: SMA of RSI matches by hand', by.s.outputs.v[59], expect[59])
  eq('graph: SMA of RSI waits for both warm-ups', [by.s.outputs.v[6], by.s.outputs.v[7] != null], [null, true])
  eq('graph: an overlay on a pane indicator shares its pane', by.s.host, 'r')
  eq('graph: a pane indicator on an overlay gets its own pane', by.t.host, 't')
  eq('graph: an overlay on volume gets its own pane', by.u.host, 'u')
  near('graph: volume is a source', by.u.outputs.v[59], 59)
  eq('graph: outputs keep candle alignment', by.t.outputs.v.length, candles.length)
  eq('graph: a dangling reference is skipped', computeAll([inst('q', 'sma', 'gone.v')], candles, defOf, base).length, 0)

  // Performance: 50 indicators over 5000 bars on one redraw.
  const long = Array.from({ length: 5000 }, (_, i) => {
    const p = 100 + Math.sin(i / 20) * 10
    return { t: i * 60000, o: p, h: p + 1, l: p - 1, c: p, v: 1 + (i % 7) }
  })
  const many = Array.from({ length: 50 }, (_, i) => inst('m' + i, i % 2 ? 'rsi' : 'sma', i ? 'm' + (i - 1) + '.v' : 'close'))
  // A busy CPU slows every run, so a fixed wall-clock budget flakes. Warm up,
  // keep the best of 5, and judge it against a calibration loop timed the same
  // way in this process (load slows both alike). Idle it runs at ~1–4× the
  // calibration; 8× leaves headroom while a 10× regression still fails. The
  // absolute ceiling catches a pathological case the ratio could hide.
  const bestMs = (fn) => {
    fn()
    let best = Infinity
    for (let i = 0; i < 5; i++) {
      const t = performance.now()
      fn()
      best = Math.min(best, performance.now() - t)
    }
    return best
  }
  const calib = () => {
    let s = 0
    for (let i = 0; i < 2e6; i++) s += Math.sqrt(i) % 7
    return s
  }
  const ms = bestMs(() => computeAll(many, long, defOf, base))
  const ref = bestMs(calib)
  ok('graph: a 50-deep chain over 5000 bars within its time budget', ms < ref * 8 && ms < 5000, {
    ms: Math.round(ms),
    calibMs: Math.round(ref),
  })
}

// ---------------------------------------------------------------- pine
{
  const { runPine } = await import(src('features/charts/pine/runtime.ts'))
  const { parse, PineError } = await import(src('features/charts/pine/parser.ts'))
  const { PINE_EXAMPLES, PINE_TEMPLATE } = await import(src('features/charts/pine/examples.ts'))
  const { TV_EXAMPLES } = await import(src('features/charts/pine/tvExamples.ts'))
  const P = await import(src('features/charts/pine/indicator.ts'))
  const M = await import(src('features/charts/indicators/math.ts'))
  // The Pro terminal's fixture: a drifting sine, 15-minute bars.
  const mk = (len) =>
    Array.from({ length: len }, (_, i) => {
      const o = 100 + Math.sin(i / 7) * 10 + i * 0.05
      const cl = o + Math.cos(i / 3) * 2
      return { t: 1_700_000_000_000 + i * 900_000, o, h: Math.max(o, cl) + 1, l: Math.min(o, cl) - 1, c: cl, v: 100 + (i % 9) }
    })
  const c = mk(300)
  const close = c.map((k) => k.c)
  const last = (a) => a[a.length - 1]
  const throws = (fn) => {
    try {
      fn()
      return null
    } catch (e) {
      return e
    }
  }

  // Ported from pro-terminal/src/core/pine/runtime.test.ts
  const r1 = runPine(`//@version=5
indicator("RSI", overlay=false)
len = input.int(14, "Length", minval=1)
src = input.source(close, "Source")
up = ta.rma(math.max(ta.change(src), 0), len)
down = ta.rma(-math.min(ta.change(src), 0), len)
rsi = down == 0 ? 100 : up == 0 ? 0 : 100 - (100 / (1 + up / down))
plot(rsi, "RSI", color=color.purple)
hline(70)
hline(30)
plot(ta.rsi(src, len), "RSI builtin")`, c)
  eq('pine: overlay=false', r1.overlay, false)
  eq('pine: inputs are listed in order', r1.inputs.map((i) => i.title), ['Length', 'Source'])
  eq('pine: input.int keeps minval', r1.inputs[0].min, 1)
  eq('pine: two hlines', r1.hlines.map((h) => h.price), [70, 30])
  near('pine: hand-written RSI matches the app RSI', last(r1.plots[0].values), last(M.rsi(close, 14)), 1e-6)
  near('pine: ta.rsi matches the hand-written one', last(r1.plots[1].values), last(r1.plots[0].values), 1e-9)

  const r2 = runPine(`indicator("t", overlay=true)
f = input(12, "Fast")
myema(s, l) => ta.ema(s, l)
var int count = 0
count := count + 1
[m, sg, h] = ta.macd(close, f, 26, 9)
plot(myema(close, 20), "e20")
plot(close[1], "prev")
plot(count, "count")
plot(h, "hist", style=plot.style_histogram)`, c, { Fast: 10 })
  eq('pine: overlay=true', r2.overlay, true)
  near('pine: user function wrapping ta.ema', last(r2.plots[0].values), last(M.ema(close, 20)), 1e-6)
  near('pine: history operator', last(r2.plots[1].values), close[close.length - 2], 1e-9)
  eq('pine: var persists across bars', last(r2.plots[2].values), 300)
  near('pine: tuple from ta.macd with an input override', last(r2.plots[3].values), last(M.macd(close, 10, 26, 9).hist), 1e-6)
  // ta.highest / ta.lowest: the deque path matches the naive window, with NaN
  // gaps and a changing length, and when the call skipped bars.
  const rx = runPine(`indicator("x")
plot(ta.highest(close, 14), "hh")
plot(ta.lowest(close, 14), "ll")
src = bar_index % 37 == 5 ? na : close
plot(ta.highest(src, 9), "hhna")
n = bar_index % 50 < 25 ? 5 : 20
plot(ta.lowest(close, n), "llvar")
v = 0.0
if bar_index % 3 == 0
    v := ta.highest(close, 10)
plot(v, "skip")`, c)
  const naive = (arr, len, i, f) => (i - len + 1 < 0 ? null : f(...arr.slice(i - len + 1, i + 1)))
  const hhOk = rx.plots[0].values.every((v, i) => (v == null ? naive(close, 14, i, Math.max) == null : Math.abs(v - naive(close, 14, i, Math.max)) < 1e-9))
  ok('pine: ta.highest matches a naive window on every bar', hhOk)
  const llOk = rx.plots[1].values.every((v, i) => (v == null ? naive(close, 14, i, Math.min) == null : Math.abs(v - naive(close, 14, i, Math.min)) < 1e-9))
  ok('pine: ta.lowest matches a naive window on every bar', llOk)
  const naOk = rx.plots[2].values.every((v, i) => {
    const gap = [...Array(9).keys()].some((k) => i - k >= 0 && (i - k) % 37 === 5)
    return i < 8 || gap ? v == null : Math.abs(v - naive(close, 9, i, Math.max)) < 1e-9
  })
  ok('pine: ta.highest is na while a na sits in the window', naOk)
  const varOk = rx.plots[3].values.every((v, i) => { const len = i % 50 < 25 ? 5 : 20; const w = naive(close, len, i, Math.min); return w == null ? v == null : Math.abs(v - w) < 1e-9 })
  ok('pine: ta.lowest follows a changing length', varOk)
  const skipOk = rx.plots[4].values.every((v, i) => (i % 3 !== 0 ? true : i < 9 ? true : Math.abs(v - naive(close, 10, i, Math.max)) < 1e-9))
  ok('pine: ta.highest inside a branch that skips bars still reads the full window', skipOk)
  // plotcandle(): the script's own bars come back as a candle output.
  const rpc = runPine(`indicator("ha", overlay=true)
o = ta.ema(open, 3)
c2 = ta.ema(close, 3)
plotcandle(o, math.max(o, c2) + 1, math.min(o, c2) - 1, c2, title="HA", color=o > c2 ? color.red : color.lime)`, c)
  eq('pine: plotcandle makes one candle output', rpc.candles?.length, 1)
  eq('pine: plotcandle title', rpc.candles?.[0].title, 'HA')
  ok('pine: plotcandle has a bar per chart bar once the EMA has values', rpc.candles[0].values.filter(Boolean).length >= c.length - 3)
  const lastBar = rpc.candles[0].values[c.length - 1]
  ok('pine: plotcandle bar keeps o/h/l/c order', lastBar.h >= Math.max(lastBar.o, lastBar.c) && lastBar.l <= Math.min(lastBar.o, lastBar.c))
  ok('pine: plotcandle per-bar colours are kept', Array.isArray(rpc.candles[0].colors) && rpc.candles[0].colors.some(Boolean))
  eq('pine: plotcandle no longer warns as ignored', rpc.warnings.filter((w) => /plotcandle/.test(w)).length, 0)
  eq('pine: histogram style kept', r2.plots[3].style, 'histogram')

  const r3 = runPine(`indicator("x")
fast = ta.sma(close, 5)
slow = ta.sma(close, 20)
col = fast > slow ? color.green : color.red
sum = 0.0
for i = 0 to 4
    sum := sum + close[i]
avg5 = sum / 5
sig = 0
if ta.crossover(fast, slow)
    sig := 1
else if ta.crossunder(fast, slow)
    sig := -1
plot(fast, "fast", color=col)
plot(avg5, "avg5")
plotshape(sig == 1, style=shape.triangleup, location=location.belowbar, color=color.green)`, c)
  near('pine: ta.sma matches the app SMA', last(r3.plots[0].values), last(M.sma(close, 5)), 1e-6)
  near('pine: for loop over history', last(r3.plots[1].values), last(M.sma(close, 5)), 1e-6)
  ok('pine: plotshape fires on crossovers', r3.shapes.length > 2, r3.shapes.length)
  ok('pine: shapes sit below the bar as up arrows', r3.shapes.every((s) => s.position === 'below' && s.shape === 'arrowUp'))
  ok('pine: per-bar colours recorded', !!r3.plots[0].colors && r3.plots[0].colors.some(Boolean))

  const r4 = runPine(`indicator("st", overlay=true)
[st, dir] = ta.supertrend(3, 10)
[dp, dm, adx] = ta.dmi(14, 14)
k = ta.stoch(close, high, low, 14)
plot(st)
plot(adx)
plot(k)`, c)
  eq('pine: supertrend/dmi/stoch tuples', r4.plots.length, 3)
  ok('pine: tuple outputs finite', r4.plots.every((p) => Number.isFinite(last(p.values))))

  const e1 = throws(() => runPine('indicator("e")\nplot(ta.sma(close, 14)', c))
  ok('pine: syntax error names the line', e1 instanceof PineError && /Line 2/.test(e1.message), e1 && e1.message)
  const e2 = throws(() => runPine('indicator("e")\nplot(foo)', c))
  ok('pine: unknown identifier with line and column', e2 && /Line 2, col 6: Undeclared identifier 'foo'/.test(e2.message), e2 && e2.message)
  const e3 = throws(() => parse('x = 1 @ 2'))
  eq('pine: bad character located', e3 && [e3.line, e3.col], [1, 7])
  const e4 = throws(() => runPine('plot(ta.nope(close))', c))
  ok('pine: unsupported function reported', e4 && /Unsupported function 'ta.nope'/.test(e4.message), e4 && e4.message)
  const e5 = throws(() => runPine('x := 1', c))
  ok('pine: := on an undeclared name is an error', e5 && /undeclared/.test(e5.message), e5 && e5.message)
  const e6 = throws(() => runPine('i = 0\nwhile true\n    i := i + 1', c, {}, { maxMs: 200 }))
  ok('pine: runaway loop stops with an error', e6 && /Loop|too long/.test(e6.message), e6 && e6.message)

  // Extensions over the Pro engine.
  const r5 = runPine(`indicator("ext", overlay=true)
s = 0.0
s += close
s *= 2
long = ta.sma(close,
  10)
plot(s, "s", color=#ff000080)
plot(long, "l", offset=2)
plot(ta.tr, "tr")
plot(ta.alma(close, 9, 0.85, 6), "alma")
plotchar(bar_index == 5, "c", "x", location.abovebar)`, c)
  near('pine: += and *=', last(r5.plots[0].values), 2 * last(close), 1e-9)
  eq('pine: #RRGGBBAA colour literal', r5.plots[0].color, 'rgba(255,0,0,0.50)')
  near('pine: wrapped line + offset shifts right', last(r5.plots[1].values), M.sma(close, 10)[close.length - 3], 1e-9)
  eq('pine: offset leaves the first bars empty', r5.plots[1].values[10], null)
  const tr = Math.max(c[299].h - c[299].l, Math.abs(c[299].h - c[298].c), Math.abs(c[299].l - c[298].c))
  near('pine: ta.tr as a variable', last(r5.plots[2].values), tr, 1e-9)
  ok('pine: ta.alma is finite', Number.isFinite(last(r5.plots[3].values)))
  eq('pine: plotchar marks one bar with its char', r5.shapes.map((s) => [s.bar, s.text]), [[5, 'x']])
  const r6 = runPine('indicator("w")\nplot(close)\nfill(1, 2)\nlabel.new(bar_index, high, "x")', c)
  eq('pine: a bad fill() warns; label.new now draws', [r6.warnings, r6.drawings.labels.length], [['fill'], 50])
  const r7 = runPine('indicator("wrap")\nx = close +\n     open\nplot(x)', c)
  near('pine: continuation after a trailing operator', last(r7.plots[0].values), last(c).c + last(c).o, 1e-9)
  const r8 = runPine(`indicator("cast")
k = color(na)
s = string("a")
plot(na(k) and s == "a" ? 1 : 0)`, c)
  eq('pine: color(na) / string() casts retag the value', last(r8.plots[0].values), 1)

  // Every built-in example (ported library tests) compiles and plots.
  const long = mk(400)
  ;[...PINE_EXAMPLES, ...TV_EXAMPLES, { name: 'template', script: PINE_TEMPLATE }].forEach((ex) => {
    let r = null
    const err = throws(() => (r = runPine(ex.script, long)))
    ok('pine example runs: ' + ex.name, !err, err && err.message)
    // A script may draw candles (plotcandle) or lines/boxes/labels instead of plots.
    const finitePlot = !!r && r.plots.some((p) => p.values.slice(-50).some((v) => v != null && Number.isFinite(v)))
    const candles = !!r && !!r.candles?.some((p) => p.values.slice(-50).some((v) => v && Number.isFinite(v.c)))
    const draws = !!r && !!r.drawings && (r.drawings.lines.length + r.drawings.boxes.length + r.drawings.labels.length + (r.drawings.tables?.length || 0)) > 0
    ok('pine example plots finite values: ' + ex.name, finitePlot || candles || draws)
    // A longer script is cut when it is stored with the chart (and would no longer parse).
    ok('pine example fits the stored-script cap: ' + ex.name, ex.script.length <= P.MAX_SCRIPT, ex.script.length)
  })
  // Pine Screener: a bundled example through the screener evaluator for three fake symbols.
  {
    const S = await import(src('features/screener/pineScreen.ts'))
    const ma = PINE_EXAMPLES.find((x) => x.id === 'ex_ma_strategy')
    const cfg = { script: ma.script, inputs: { Fast: 5, Slow: 12 }, condition: { kind: 'strategy', dir: 'any', within: 400 }, columns: [], closedBar: true, maxMs: 4000, tf: '1h' }
    const fake = { AAAUSDT: mk(300), BBBUSDT: mk(300).map((k) => ({ ...k, o: k.o * 3, h: k.h * 3, l: k.l * 3, c: k.c * 3 })), CCCUSDT: mk(300).slice(0, 2) }
    const rows = Object.entries(fake).map(([sym, bars]) => S.screenSymbol(runPine, cfg, sym, bars, sym === 'AAAUSDT' ? { symbol: sym, last: 42, pct: 1.5, qvol: 1 } : null))
    eq('screener: one row per symbol, in order', rows.map((r) => r.symbol), Object.keys(fake))
    ok('screener: the strategy example signals on the sine fixture', rows[0].match && (rows[0].signal === 'long' || rows[0].signal === 'short'), rows[0])
    eq('screener: a ticker supplies price and 24h change', [rows[0].price, rows[0].pct], [42, 1.5])
    near('screener: without a ticker the closed bar close is the price', rows[1].price, fake.BBBUSDT[298].c, 1e-9)
    near('screener: 24h change from the candles (24 bars back at 1h)', rows[1].pct, ((fake.BBBUSDT[298].c - fake.BBBUSDT[274].c) / fake.BBBUSDT[274].c) * 100, 1e-9)
    ok('screener: scaled prices give the same signal', rows[1].match === rows[0].match && rows[1].barsSince === rows[0].barsSince, rows[1])
    ok('screener: a symbol with too few candles is an error row, not a throw', rows[2].error && !rows[2].match, rows[2])
    const plotCfg = { ...cfg, condition: { kind: 'plot', plot: 'nope', op: 'gt', rhs: { kind: 'value', value: 0 } } }
    const bad = S.screenSymbol(runPine, { ...plotCfg, script: 'indicator("b")\nplot(nope)' }, 'XUSDT', fake.AAAUSDT, null)
    ok('screener: a script error is captured per symbol', /Undeclared identifier/.test(bad.error || ''), bad.error)
    // Plot keys from the run itself feed the plot condition and the columns.
    const r = runPine(ma.script, fake.AAAUSDT, cfg.inputs, {})
    const [fast, slow] = r.plots.map((p) => p.key)
    const cross = S.screenSymbol(runPine, { ...cfg, condition: { kind: 'plot', plot: fast, op: 'gt', rhs: { kind: 'plot', plot: slow } }, columns: [fast, slow] }, 'AAAUSDT', fake.AAAUSDT, null)
    eq('screener: plot > plot matches the series on the closed bar', cross.match, r.plots[0].values[298] > r.plots[1].values[298])
    near('screener: plot columns carry the closed-bar values', cross.values[0], r.plots[0].values[298], 1e-9)
    const alert = S.screenSymbol(runPine, { ...cfg, condition: { kind: 'alert', index: 0 } }, 'AAAUSDT', fake.AAAUSDT, null)
    ok('screener: alertcondition bars-since is a number on the fixture', typeof alert.barsSince === 'number', alert)
  }
  // input.*() is evaluated once per call site; input() / input.source() stay per-bar series.
  {
    const memo = runPine('indicator("m")\nn = input.int(5, "N", group = "G1")\ns = input(close, "S")\nk = input.source(open, "K")\nplot(n)\nplot(s)\nplot(k)', long, { N: 7 })
    eq('pine: input.int stays its value on every bar', [...new Set(memo.plots[0].values)], [7])
    eq('pine: input(close) is still the per-bar close', memo.plots[1].values.slice(-3), long.slice(-3).map((k) => k.c))
    eq('pine: input.source(open) is still the per-bar open', memo.plots[2].values.slice(-3), long.slice(-3).map((k) => k.o))
    eq('pine: input group= is reported', memo.inputs.map((i) => i.group), ['G1', undefined, undefined])
  }
  // Mamona (owner's script): each module has an on/off switch and a "show on" timeframe filter.
  {
    const mam = TV_EXAMPLES.find((x) => x.id === 'tv_mamona_trendlines').script
    const OFF = {
      'Show Mamona candles': false,
      'Show Bollinger Bands': false,
      'Show UT Bot alerts': false,
      'Show trend lines': false,
      'Show Smart Money Concepts': false,
      'Show ICT Killzones': false,
    }
    const runM = (ov, period = '15') => runPine(mam, long, ov, { period })
    const drawn = (r) => r.drawings ? r.drawings.lines.length + r.drawings.boxes.length + r.drawings.labels.length : 0
    const livePlots = (r) => r.plots.filter((p) => p.values.some((v) => v != null)).map((p) => p.title)
    const painted = (r) => (r.barcolors || []).filter(Boolean).length
    const firing = (r) => (r.alertconditions || []).filter((a) => a.values.some(Boolean)).map((a) => a.title)
    const all = runM({})
    ok('mamona: every module draws by default', livePlots(all).length === 5 && all.shapes.length > 0 && painted(all) > 0 && drawn(all) > 0, livePlots(all))
    eq('mamona: inputs carry their settings group', [...new Set(all.inputs.map((i) => i.group))], ['Mamona candles', 'Bollinger Bands', 'UT Bot alerts', 'Trend lines', 'Smart Money Concepts', 'ICT Killzones'])
    ok('mamona: SMC BOS alert fires', firing(all).includes('SMC Bullish BOS'), firing(all))
    const none = runM(OFF)
    eq('mamona: every module off draws nothing', [livePlots(none), none.shapes.length, painted(none), drawn(none), firing(none)], [[], 0, 0, 0, []])
    const bb = runM({ ...OFF, 'Show Bollinger Bands': true })
    eq('mamona: Bollinger only -> BB plots, no candle marks / colours / drawings', [livePlots(bb), bb.shapes.length, painted(bb), drawn(bb)], [['Basis', 'Upper', 'Lower'], 0, 0, 0])
    const noCandles = runM({ 'Show Mamona candles': false })
    ok('mamona: candles off removes only the pattern marks', noCandles.shapes.length < all.shapes.length && livePlots(noCandles).length === 5 && painted(noCandles) === painted(all))
    const tlOnly = { ...OFF, 'Show trend lines': true, 'Trend lines: show on': 'Only these' }
    const tlD = runM({ ...tlOnly, 'Trend lines: only these': '1D' })
    eq('mamona: trend lines limited to 1D draw nothing on 15m', [livePlots(tlD), tlD.shapes.length, drawn(tlD)], [[], 0, 0])
    const tl15 = runM({ ...tlOnly, 'Trend lines: only these': '5m, 15m' })
    ok('mamona: trend lines listed for 15m draw on 15m', livePlots(tl15).length === 2 && drawn(tl15) > 0, livePlots(tl15))
    const upTo = (tf, period) => livePlots(runM({ ...OFF, 'Show Bollinger Bands': true, 'Bollinger Bands: show on': 'Up to', 'Bollinger Bands: up to / from': tf }, period)).length
    eq('mamona: "Up to 1h" shows on 15m / 1h, hides on 4h', [upTo('1h', '15'), upTo('1h', '60'), upTo('1h', '240')], [3, 3, 0])
    const from = livePlots(runM({ ...OFF, 'Show Bollinger Bands': true, 'Bollinger Bands: show on': 'From', 'Bollinger Bands: up to / from': '4h' }, '15')).length
    eq('mamona: "From 4h" hides on 15m', from, 0)
    // Only killzones on: every plot is na, so the chart gets the invisible carrier the boxes hang off.
    const kzDef = P.pineLive({ uid: 'mam-kz', type: 'pine', script: mam, pineInputs: { ...OFF, 'Show ICT Killzones': true } }, long)
    ok('mamona: drawings-only settings still get a carrier series', kzDef.outputs.some((o) => o.key === 'draw'), kzDef.outputs.map((o) => o.key))
    const bbDef = P.pineLive({ uid: 'mam-bb', type: 'pine', script: mam, pineInputs: { ...OFF, 'Show Bollinger Bands': true, 'Show ICT Killzones': true } }, long)
    ok('mamona: no carrier while a plot has values', !bbDef.outputs.some((o) => o.key === 'draw'))
    const kzD = runM({ ...OFF, 'Show ICT Killzones': true }, 'D')
    eq('mamona: killzones default to intraday only (nothing on 1D)', drawn(kzD), 0)
    // Killzone boxes cover only bars inside their session, in New York time (EST in Nov 2023: UTC-5).
    const tIdx = new Map(long.map((k, i) => [k.t, i]))
    const L = (b) => tIdx.get(b.t1)
    const R = (b) => tIdx.get(b.t2)
    const nyMin = (t) => (((new Date(t).getUTCHours() * 60 + new Date(t).getUTCMinutes() - 300) % 1440) + 1440) % 1440
    const kzRun = (zone, session) => {
      const ov = { ...OFF, 'Show ICT Killzones': true, Asia: false, 'London open': false, 'New York AM': false, 'New York PM': false, 'London close': false, [zone]: true }
      if (session) ov[zone + ' session'] = session
      return runM(ov)
    }
    const checkZone = (zone, a0, a1) => {
      const r = kzRun(zone)
      const inS = (i) => { const m = nyMin(long[i].t); return a0 < a1 ? m >= a0 && m < a1 : m >= a0 || m < a1 }
      const boxes = r.drawings?.boxes || []
      const inside = boxes.every((b) => { for (let i = L(b); i <= R(b); i++) if (!inS(i)) return false; return true })
      const starts = boxes.every((b) => L(b) === 0 || !inS(L(b) - 1))
      ok(`mamona: ${zone} boxes sit inside ${a0}-${a1} NY minutes only`, boxes.length > 0 && inside && starts, boxes.map((b) => [L(b), R(b)]))
      return boxes
    }
    checkZone('London open', 120, 300)
    checkZone('New York AM', 570, 660)
    checkZone('Asia', 1200, 0)
    const amBox = kzRun('New York AM').drawings.boxes[0]
    eq('mamona: killzone box spans the session high / low', [amBox.top, amBox.bottom], [Math.max(...long.slice(L(amBox), R(amBox) + 1).map((k) => k.h)), Math.min(...long.slice(L(amBox), R(amBox) + 1).map((k) => k.l))])
    const moved = kzRun('New York AM', '1000-1200').drawings.boxes
    ok('mamona: an edited session time moves the boxes', moved.length > 0 && moved.every((b) => nyMin(long[L(b)].t) >= 600 && nyMin(long[R(b)].t) < 720))
    // US daylight saving: 2024-03-10 (second Sunday) 07:00 UTC flips New York from UTC-5 to UTC-4.
    const dstBars = Array.from({ length: 96 * 4 }, (_, i) => {
      const t = Date.UTC(2024, 2, 8) + i * 900_000
      const o = 100 + Math.sin(i / 5)
      return { t, o, h: o + 1, l: o - 1, c: o + 0.2, v: 1 }
    })
    const am = runPine(mam, dstBars, { ...OFF, 'Show ICT Killzones': true, Asia: false, 'London open': false, 'New York PM': false }, { period: '15' })
    eq('mamona: NY AM killzone follows daylight saving (14:30 UTC in EST, 13:30 UTC in EDT)', am.drawings.boxes.map((b) => new Date(b.t1).toISOString().slice(5, 16)), ['03-08T14:30', '03-09T14:30', '03-10T13:30', '03-11T13:30'])
  }
  const ichi = runPine(PINE_EXAMPLES.find((x) => x.id === 'ex_ichimoku').script, long)
  const dc = M.donchian(long, 9)
  near('pine: Ichimoku conversion line = Donchian mid', last(ichi.plots[0].values), last(dc.mid), 1e-9)

  // As an indicator: plots -> outputs, hlines, shapes -> markers, overlay -> placement.
  const inst = { uid: 'p1', type: 'pine', script: PINE_EXAMPLES.find((x) => x.id === 'ex_rsi_signals').script, pineInputs: {} }
  const def = P.pineLive(inst, long)
  eq('pine def: pane placement from overlay=false', def.placement, 'pane')
  eq('pine def: one output per plot + a marker output', def.outputs.map((o) => o.kind), ['line', 'signal'])
  eq('pine def: hlines carried', def.hlines.map((h) => [h.price, h.style]), [[70, 'dashed'], [50, 'dotted'], [30, 'dashed']])
  const outs = def.compute([], long, {})
  near('pine def: RSI output matches the app RSI', last(outs[def.outputs[0].key]), last(M.rsi(long.map((k) => k.c), 14)), 1e-6)
  ok('pine def: markers sit on the RSI line in its pane', def.outputs[1].markers.length > 0 && def.outputs[1].markers.every((m) => outs.shapes[m.i] === outs[def.outputs[0].key][m.i]))
  ok('pine def: per-bar colours pass through', def.outputs[0].colors.some(Boolean))
  eq('pine def: same candles hit the cache', P.pineLive(inst, long) === def, true)
  const tick = long.slice()
  tick[tick.length - 1] = { ...tick[tick.length - 1], c: tick[tick.length - 1].c + 1 }
  eq('pine def: a tick on the forming bar is throttled', P.pineLive(inst, tick) === def, true)
  const next = long.concat([{ ...long[long.length - 1], t: long[long.length - 1].t + 900_000 }])
  ok('pine def: a new bar recomputes at once', P.pineLive(inst, next) !== def)
  const inst2 = { ...inst, pineInputs: { Length: 5 } }
  const d2 = P.pineLive(inst2, next)
  near('pine def: input override changes the run', last(d2.compute([], next, {})[d2.outputs[0].key]), last(M.rsi(next.map((k) => k.c), 5)), 1e-6)
  const bad = { uid: 'p2', type: 'pine', script: 'indicator("b")\nplot(nope)' }
  const bd = P.pineLive(bad, long)
  eq('pine def: a failing script draws nothing', bd.outputs.length, 0)
  ok('pine def: and reports its error', /Undeclared identifier 'nope'/.test(P.pineStatus(bad).error || ''), P.pineStatus(bad))
  const ov = P.pineLive({ uid: 'p3', type: 'pine', script: PINE_EXAMPLES[0].script }, long)
  eq('pine def: overlay placement', ov.placement, 'overlay')
  const ovOut = ov.compute([], long, {})
  ok('pine def: overlay markers sit on the bar high/low', ov.outputs.at(-1).markers.every((m) => ovOut.shapes[m.i] === (m.position === 'aboveBar' ? long[m.i].h : long[m.i].l)))
  eq('pine meta: inputs without a chart', P.pineMeta(inst).status.inputs.map((i) => i.title), ['Length', 'Source', 'Overbought', 'Oversold'])
  eq('pine: title read from the source', P.scriptTitle('indicator("A <b>" , overlay=true)'), 'A b')

  // Pine plots feed the indicator graph like any other output.
  const { computeAll } = await import(src('features/charts/indicators/graph.ts'))
  const smaDef = {
    id: 'sma', name: 'SMA', params: [{ key: 'length', default: 3 }], outputs: [{ key: 'v' }],
    placement: 'overlay', sourced: true, compute: (s, _c, p) => ({ v: M.sma(s, p.length) }),
  }
  const k0 = def.outputs[0].key
  const items = [
    { uid: 'g1', type: 'pine', params: {}, source: 'close', visible: true, script: inst.script, pineInputs: {} },
    { uid: 's1', type: 'sma', params: {}, source: 'g1.' + k0, visible: true },
  ]
  const res = computeAll(items, long, (i, cc) => (i.type === 'pine' ? P.pineLive(i, cc) : smaDef), (k, cc) => cc.map((x) => x.c))
  const rs = res.find((x) => x.inst.uid === 'g1').outputs[k0]
  const sm = res.find((x) => x.inst.uid === 's1')
  near('pine graph: SMA of a Pine plot', last(sm.outputs.v), (rs.at(-1) + rs.at(-2) + rs.at(-3)) / 3, 1e-9)
  eq('pine graph: an overlay on a Pine pane shares it', sm.host, 'g1')

  // A script's input.source may read another indicator's output: indicator.ts
  // binds the series (RunOptions.sources); a reference nothing resolves falls
  // back to the source the script declares.
  const srcScript = 'indicator("S")\nsrc = input.source(close, "Source")\nplot(ta.sma(src, 3), "S3")'
  const ext = long.map((k) => k.v)
  const pInst = { uid: 'g2', type: 'pine', params: {}, source: 'close', visible: true, script: srcScript, pineInputs: { Source: 's9.v' } }
  const bound = P.pineLive(pInst, long, { 's9.v': ext })
  const bo = bound.compute([], long, {})
  near('pine sources: input.source reads the bound series', last(bo[bound.outputs[0].key]), (ext.at(-1) + ext.at(-2) + ext.at(-3)) / 3, 1e-9)
  const unbound = P.pineLive({ ...pInst, uid: 'g3' }, long)
  near('pine sources: an unbound reference falls back to the script default', last(unbound.compute([], long, {})[unbound.outputs[0].key]), last(M.sma(long.map((k) => k.c), 3)), 1e-9)
  eq('pine sources: bindInputs drops a dangling reference only', P.bindInputs({ uid: 'x', type: 'pine', pineInputs: { Source: 's9.v', Length: 4 } }), { Length: 4 })
  eq('pine sources: bindInputs keeps a bound one', P.bindInputs({ uid: 'x', type: 'pine', pineInputs: { Source: 's9.v' } }, { 's9.v': ext }), { Source: 's9.v' })
  // The probe run (settings UI, legend before the first live result) has no indicator series: a bound input falls back rather than failing.
  const metaBound = P.pineMeta({ uid: 'g2m', type: 'pine', script: srcScript, pineInputs: { Source: 's9.v' } })
  eq('pine sources: pineMeta with a bound source keeps the inputs and plots, no error', [metaBound.status.error, metaBound.status.inputs.map((i) => i.key), metaBound.def.outputs.map((o) => o.label)], [undefined, ['Source'], ['S3']])
  const tick2 = long.slice()
  tick2[tick2.length - 1] = { ...tick2[tick2.length - 1], c: tick2[tick2.length - 1].c + 1 }
  eq('pine sources: a tick with unchanged sources is throttled', P.pineLive(pInst, tick2, { 's9.v': ext }) === bound, true)
  const ext2 = ext.slice()
  ext2[ext2.length - 2] = ext2[ext2.length - 2] + 1000
  ok('pine sources: a change in the bound series re-runs the script', P.pineLive(pInst, long, { 's9.v': ext2 }) !== bound)
  // Through the graph: the SMA is computed first (defOf's dep) and handed to the script.
  const gItems = [
    { uid: 'g4', type: 'pine', params: {}, source: 'close', visible: true, script: srcScript, pineInputs: { Source: 's2.v' } },
    { uid: 's2', type: 'sma', params: {}, source: 'close', visible: true },
  ]
  const gRes = computeAll(gItems, long, (i, cc, dep) => {
    if (i.type !== 'pine') return smaDef
    const d = dep('s2')
    return P.pineLive(i, cc, d ? { 's2.v': d.outputs.v } : undefined)
  }, (k, cc) => cc.map((x) => x.c))
  const smaV = gRes.find((x) => x.inst.uid === 's2').outputs.v
  const g4 = gRes.find((x) => x.inst.uid === 'g4')
  near('pine graph: a script reading an SMA gets its values', last(g4.outputs[g4.def.outputs[0].key]), (smaV.at(-1) + smaV.at(-2) + smaV.at(-3)) / 3, 1e-9)
  const CMP = await import(src('features/charts/indicators/compute.ts'))
  eq('pine graph: a script reading an indicator keeps the set on the page', [CMP.readsPine(gItems), CMP.readsPine([gItems[1]])], [true, false])
  // Plot display and the argument summary (registry).
  const REG = await import(src('features/charts/indicators/registry.ts'))
  eq('display: where each plot shows', [REG.showsIn({ display: 'pane' }, 'pane'), REG.showsIn({ display: 'pane' }, 'status_line'), REG.showsIn({ display: 'data_window' }, 'data_window'), REG.showsIn({ display: 'data_window' }, 'pane'), REG.showsIn({}, 'price_scale'), REG.showsIn({ display: 'none' }, 'pane'), REG.showsIn({ display: 'status_line' }, 'status_line'), REG.showsIn({ display: 'status_line' }, 'data_window')], [true, false, true, false, true, false, true, false])
  eq('display: argument summary names params then the source', REG.instanceArgs(smaDef, { length: 5 }, 'close'), '5, close')
  // indicator(precision=, format=) reach the def (read off the header; the run's values win when reported).
  eq('format: precision and format off the header', P.scriptFormat('//@version=5\nindicator("P", overlay=true, precision=1, format=format.volume)\nplot(close)'), { precision: 1, format: 'volume' })
  eq('format: strategy() header too, none when absent', [P.scriptFormat('strategy("S", precision=3)'), P.scriptFormat('indicator("X")\nx = 1 // precision=9')], [{ precision: 3 }, {}])
  const fmtDef = P.pineLive({ uid: 'g5', type: 'pine', params: {}, source: 'close', visible: true, script: 'indicator("P", precision=2, format=format.percent)\nplot(close)' }, long)
  eq('format: the live def carries them', [fmtDef.precision, fmtDef.format], [2, 'percent'])

  // Performance: a typical script over 5000 bars.
  const big = mk(5000)
  // Same scheme as the graph budget above: best of 5 after a warm-up, judged
  // against a calibration loop so a busy CPU does not fail it. Idle it runs at
  // ~5–12× the calibration; 35× leaves headroom while a 10× regression fails.
  const bestMs = (fn) => {
    fn()
    let best = Infinity
    for (let i = 0; i < 5; i++) {
      const t = performance.now()
      fn()
      best = Math.min(best, performance.now() - t)
    }
    return best
  }
  const calib = () => {
    let s = 0
    for (let i = 0; i < 2e6; i++) s += Math.sqrt(i) % 7
    return s
  }
  const macd = PINE_EXAMPLES.find((x) => x.id === 'ex_macd').script
  // The runtime's own 2.5s deadline would throw under load and abort the suite:
  // lift it to the ceiling, and report a throw as a failed assertion.
  let ms = Infinity
  let err
  try {
    ms = bestMs(() => runPine(macd, big, {}, { maxMs: 10000 }))
  } catch (e) {
    err = String(e && e.message)
  }
  const ref = bestMs(calib)
  ok('pine: MACD script over 5000 bars within its time budget', ms < ref * 35 && ms < 10000, {
    ms: Math.round(ms),
    calibMs: Math.round(ref),
    err,
  })
}

// ---------------------------------------------------------------- pine: TradingView parity
// Scripts as published on TradingView: the built-in MACD / Bollinger Bands
// sources, UDT methods chained on results, maps, `float[]`, sessions,
// anchored VWAP bands, linefill and ta.* inside `if barstate.islast`.
{
  const { runPine, inSession } = await import(src('features/charts/pine/runtime.ts'))
  const c = Array.from({ length: 300 }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 10 + i * 0.05
    const cl = o + Math.cos(i / 3) * 2
    return {
      t: 1_700_000_000_000 + i * 900_000,
      o,
      h: Math.max(o, cl) + 1,
      l: Math.min(o, cl) - 1,
      c: cl,
      v: 100 + (i % 9),
    }
  })
  const run = (s, o = {}) => runPine('//@version=5\n' + s, c, {}, { period: '15', ...o })
  const lastOf = (r, i = 0) => r.plots[i].values[r.plots[i].values.length - 1]

  // display.* constants (TradingView's own MACD / BB use display.data_window).
  const rd = run(
    'indicator("d")\nx = input.int(9, "S", display = display.data_window)\nplot(close, display = display.status_line)',
  )
  eq('pine parity: display.data_window parses', rd.plots.length, 1)

  // `float[]` is array<float>.
  const ra = run(
    'indicator("a")\nvar float[] b = array.new_float(0)\narray.push(b, close)\nint[] k = array.from(1, 2, 3)\nplot(array.size(b) + array.sum(k))',
  )
  eq('pine parity: float[] / int[] declarations', lastOf(ra), 300 + 6)

  // Methods and fields chained on call results.
  const ru = run(`indicator("u")
type Zone
    float top
    float bottom
method width(Zone z) =>
    z.top - z.bottom
var zs = array.new<Zone>()
zs.push(Zone.new(close + 2, close))
plot(zs.last().width())
plot(zs.get(0).top - zs.first().bottom)`)
  near('pine parity: method on a call result', lastOf(ru), 2)
  ok('pine parity: field of a call result', Number.isFinite(lastOf(ru, 1)), lastOf(ru, 1))

  // Maps.
  const rm = run(`indicator("m")
var m = map.new<string, float>()
m.put("c", close)
m.put("o", open)
map.put(m, "x", 1)
plot(m.get("c") - m.get("o"))
plot(m.size())
plot(m.contains("x") ? 1 : 0)
plot(na(m.get("missing")) ? 1 : 0)
plot(m.keys().size())`)
  near('pine parity: map get', lastOf(rm), c[299].c - c[299].o)
  eq(
    'pine parity: map size / contains / missing / keys',
    [1, 2, 3, 4].map((i) => lastOf(rm, i)),
    [3, 1, 1, 3],
  )

  // ta.* inside `if barstate.islast` reads the source's history, as on TradingView.
  const rl = run(`indicator("l")
x = 0.0
if barstate.islast
    x := ta.sma(close, 20) + ta.highest(high, 10)
plot(x)
plot(ta.sma(close, 20) + ta.highest(high, 10))`)
  near('pine parity: ta.sma/highest inside if barstate.islast', lastOf(rl), lastOf(rl, 1), 1e-9)

  // time(tf, session) and inSession.
  eq('pine parity: inSession day range', inSession(Date.UTC(2024, 0, 2, 10, 0), '0930-1600'), true)
  eq('pine parity: inSession outside', inSession(Date.UTC(2024, 0, 2, 17, 0), '0930-1600'), false)
  eq('pine parity: inSession overnight', inSession(Date.UTC(2024, 0, 2, 23, 0), '2200-0400'), true)
  eq(
    'pine parity: inSession day filter (Tue=3)',
    inSession(Date.UTC(2024, 0, 2, 10, 0), '0930-1600:1'),
    false,
  )
  const rt = run('indicator("t")\nplot(na(time(timeframe.period, "0000-0100")) ? 0 : 1)')
  ok(
    'pine parity: time() session filter',
    rt.plots[0].values.some((v) => v === 1) && rt.plots[0].values.some((v) => v === 0),
  )

  // timeframe.change / in_seconds / flags.
  const rtf = run(
    'indicator("tf")\nplot(timeframe.change("D") ? 1 : 0)\nplot(timeframe.in_seconds())\nplot(timeframe.isintraday ? 1 : 0)',
  )
  const days = new Set(c.map((k) => Math.floor(k.t / 86400000))).size
  eq(
    'pine parity: timeframe.change("D") once per new day',
    rtf.plots[0].values.filter((v) => v === 1).length,
    days - 1,
  )
  eq('pine parity: timeframe.in_seconds() / isintraday', [lastOf(rtf, 1), lastOf(rtf, 2)], [900, 1])

  // Anchored VWAP with bands.
  const rv = run(
    'indicator("v")\n[m, u, l] = ta.vwap(hlc3, timeframe.change("D"), 1)\nplot(m)\nplot(u)\nplot(l)',
  )
  ok(
    'pine parity: vwap bands straddle the vwap',
    lastOf(rv, 1) >= lastOf(rv) && lastOf(rv, 2) <= lastOf(rv),
    [lastOf(rv), lastOf(rv, 1), lastOf(rv, 2)],
  )

  // str.* extras.
  const rs = run(`indicator("s")
a = str.replace_all("a-b-c", "-", "+")
p = str.split("1,2,3", ",")
plot(str.length(a) + array.size(p) + str.tonumber("2.5") + (str.startswith(a, "a+") ? 100 : 0))
plot(str.pos("hello", "l"))
plot(str.length(str.substring("abcdef", 1, 3)))`)
  eq('pine parity: str.replace_all/split/tonumber/startswith', lastOf(rs), 5 + 3 + 2.5 + 100)
  eq('pine parity: str.pos / substring', [lastOf(rs, 1), lastOf(rs, 2)], [2, 2])

  // linefill between two lines.
  const rf = run(`indicator("f", overlay = true)
if barstate.islast
    a = line.new(bar_index - 10, high, bar_index, high)
    b = line.new(bar_index - 10, low, bar_index, low)
    linefill.new(a, b, color.new(color.teal, 80))`)
  eq(
    'pine parity: linefill.new is drawn, not ignored',
    [rf.drawings?.linefills?.length, rf.warnings.length],
    [1, 0],
  )
}

// ------------------------------------------------- pine: drawings round 2 + str formats
// table.merge_cells spans, polyline curved/filled, text font family / wrap /
// formatting setters, chart.point setters, and str.tostring / str.format
// number patterns (grouping, zero padding, negative sub-pattern, currency).
{
  const { runPine } = await import(src('features/charts/pine/runtime.ts'))
  const { catmullRom } = await import(src('features/charts/pine/drawings.ts'))
  const c = Array.from({ length: 120 }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 10
    const cl = o + Math.cos(i / 3) * 2
    return { t: 1_700_000_000_000 + i * 900_000, o, h: Math.max(o, cl) + 1, l: Math.min(o, cl) - 1, c: cl, v: 100 }
  })
  const run = (s) => runPine('//@version=5\n' + s, c, {}, { period: '15' })
  const lastOf = (r, i = 0) => r.plots[i].values[r.plots[i].values.length - 1]
  const throws = (fn) => {
    try {
      fn()
      return null
    } catch (e) {
      return e
    }
  }

  // merge_cells: a header spanning three columns above two data rows, plus a 2-row span.
  const rt = run(`indicator("t")
var t = table.new(position.top_right, 3, 3)
if barstate.islast
    table.cell(t, 0, 0, "Header", text_formatting = text.format_bold, text_font_family = font.family_monospace)
    table.merge_cells(t, 0, 0, 2, 0)
    table.cell(t, 0, 1, "a")
    table.cell(t, 1, 1, "b")
    table.cell(t, 2, 1, "c")
    table.cell(t, 0, 2, "d", text_formatting = text.format_bold + text.format_italic)
    table.merge_cells(t, 1, 1, 2, 2)
plot(close)`)
  const tb = rt.drawings.tables[0]
  eq('pine draw2: merged header spans the three columns', [tb.rows, tb.columns, tb.cells[0][0].colspan, tb.cells[0][0].rowspan, tb.cells[0][0].text], [3, 3, 3, 1, 'Header'])
  eq('pine draw2: covered cells are marked, not rendered', [tb.cells[0][1].covered, tb.cells[0][2].covered, tb.cells[1][2].covered, tb.cells[2][1].covered, tb.cells[2][2].covered], [true, true, true, true, true])
  eq('pine draw2: a 2×2 span keeps its own text and size', [tb.cells[1][1].text, tb.cells[1][1].colspan, tb.cells[1][1].rowspan, tb.cells[1][0].covered, tb.cells[1][0].text], ['b', 2, 2, undefined, 'a'])
  eq('pine draw2: cell font family and formatting flags', [tb.cells[0][0].font, tb.cells[0][0].formatting, tb.cells[2][0].formatting], ['monospace', 'bold', 'bolditalic'])
  eq('pine draw2: merge ranges may not overlap', /overlap/.test(throws(() => run('indicator("o")\nvar t = table.new(position.top_right, 3, 3)\ntable.merge_cells(t, 0, 0, 1, 0)\ntable.merge_cells(t, 1, 0, 2, 0)'))?.message || ''), true)
  // A span over rows no cell was set in still keeps those rows (rowspan needs them).
  const rt2 = run('indicator("t2")\nvar t = table.new(position.top_right, 2, 3)\nif barstate.islast\n    table.cell(t, 0, 0, "x")\n    table.merge_cells(t, 0, 0, 0, 2)\n    table.cell(t, 1, 0, "y")\nplot(1)')
  eq('pine draw2: rowspan keeps otherwise-empty rows', [rt2.drawings.tables[0].rows, rt2.drawings.tables[0].cells[0][0].rowspan], [3, 3])

  // polyline: curved, closed and filled — the runtime hands the renderer the points.
  const rp = run(`indicator("p", overlay = true)
if barstate.islast
    pts = array.new<chart.point>()
    array.push(pts, chart.point.from_index(bar_index - 30, low))
    array.push(pts, chart.point.from_index(bar_index - 20, high + 5))
    array.push(pts, chart.point.from_index(bar_index - 10, low - 2))
    array.push(pts, chart.point.from_index(bar_index, high))
    polyline.new(pts, curved = true, closed = true, line_color = color.red, fill_color = color.new(color.red, 80), line_width = 2)
    polyline.new(pts, false, false, xloc.bar_index, color.blue)
plot(close)`)
  const pl = rp.drawings.polylines
  eq('pine draw2: polylines carry curved / closed / fill', [pl.length, pl[0].curved, pl[0].closed, pl[0].fill !== '', pl[0].pts.length, pl[0].width, pl[1].curved, pl[1].closed, pl[1].fill], [2, true, true, true, 4, 2, false, false, ''])
  eq('pine draw2: polyline points are times over the bars', pl[0].pts.map((p) => p.t), [c[89].t, c[99].t, c[109].t, c[119].t])
  eq('pine draw2: no stray line segments, no warnings', [rp.drawings.lines.length, rp.warnings], [0, []])
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
  const open = catmullRom(sq, 8, false)
  const closed = catmullRom(sq, 8, true)
  eq('pine draw2: open curve has (n-1)·steps+1 points through the controls', [open.length, open[0], open[8], open[16], open[24]], [25, sq[0], sq[1], sq[2], sq[3]])
  eq('pine draw2: closed curve wraps around and ends where it starts', [closed.length, closed[32], closed[24]], [33, sq[0], sq[3]])
  ok('pine draw2: the curve bulges between control points', open[4].y < 0 && open[4].x > 0 && open[4].x < 10, open[4])
  eq('pine draw2: two points are not curved', catmullRom(sq.slice(0, 2), 8, false), sq.slice(0, 2))

  // label / box text setters, chart.point setters, box corners, linefill colour.
  const rl = run(`indicator("l", overlay = true)
var label lb = na
var box bx = na
var line ln = na
var linefill lf = na
if barstate.isfirst
    lb := label.new(bar_index, close, "hi", text_font_family = font.family_monospace)
    bx := box.new(bar_index, high, bar_index + 5, low, text = "a long sentence that wraps")
    ln := line.new(bar_index, close, bar_index + 1, close)
    l2 = line.new(bar_index, close, bar_index + 1, close + 1)
    lf := linefill.new(ln, l2, color.red)
if barstate.islast
    label.set_text_formatting(lb, text.format_italic)
    label.set_textalign(lb, text.align_left)
    box.set_text_wrap(bx, text.wrap_auto)
    box.set_text_font_family(bx, font.family_monospace)
    box.set_text_formatting(bx, text.format_bold)
    box.set_lefttop(bx, bar_index - 10, high + 1)
    box.set_rightbottom(bx, bar_index, low - 1)
    line.set_first_point(ln, chart.point.from_index(bar_index - 5, 50))
    line.set_second_point(ln, chart.point.from_index(bar_index, 60))
    linefill.set_color(lf, color.rgb(0, 0, 255))
plot(close)`)
  const d = rl.drawings
  eq('pine draw2: label font / formatting / align setters', [d.labels[0].font, d.labels[0].formatting, d.labels[0].textalign], ['monospace', 'italic', 'left'])
  eq('pine draw2: box wrap / font / formatting setters', [d.boxes[0].text_wrap, d.boxes[0].font, d.boxes[0].formatting], ['auto', 'monospace', 'bold'])
  eq('pine draw2: box.set_lefttop / set_rightbottom move the corners', [d.boxes[0].t1, d.boxes[0].t2, d.boxes[0].top > d.boxes[0].bottom], [c[109].t, c[119].t, true])
  eq('pine draw2: line.set_first_point / set_second_point', [d.lines[0].t1, d.lines[0].y1, d.lines[0].t2, d.lines[0].y2], [c[114].t, 50, c[119].t, 60])
  eq('pine draw2: linefill.set_color updates the fill', [d.linefills.length, /0, ?0, ?255|#0000ff/i.test(d.linefills[0].color)], [1, true])
  eq('pine draw2: no warnings for the new setters', rl.warnings, [])

  // str.tostring / str.format number patterns.
  const rs = run(`indicator("s")
s1 = str.tostring(1234567.891, "#,###.##")
s2 = str.tostring(5, "0.00")
s3 = str.tostring(7.5, "00.0")
s4 = str.tostring(-3.14159, "#.##;(#.##)")
s5 = str.tostring(3.14159, "#.##;(#.##)")
s6 = str.tostring(0.256, "#.#%")
s7 = str.format("{0,number,currency}|{1,number,percent}", 1234.5, 0.256)
s8 = str.tostring(-1234.5, "#,##0.0")
s9 = str.tostring(-0.001, "#.##")
s10 = str.tostring(0.5, "#.##")
s11 = str.tostring(1234, "#,###")
s12 = str.tostring(12.3456, format.percent)
s13 = str.tostring(42, "$#.00")
plot(s1 == "1,234,567.89" ? 1 : 0)
plot(s2 == "5.00" and s3 == "07.5" ? 1 : 0)
plot(s4 == "(3.14)" and s5 == "3.14" ? 1 : 0)
plot(s6 == "25.6%" ? 1 : 0)
plot(s7 == "1,234.50|26%" ? 1 : 0)
plot(s8 == "-1,234.5" and s9 == "0" and s10 == "0.5" ? 1 : 0)
plot(s11 == "1,234" and s12 == "12.35%" and s13 == "$42.00" ? 1 : 0)`)
  eq('pine fmt: "#,###.##" groups thousands', lastOf(rs, 0), 1)
  eq('pine fmt: "0.00" / "00.0" zero-pad', lastOf(rs, 1), 1)
  eq('pine fmt: "#.##;(#.##)" negative sub-pattern', lastOf(rs, 2), 1)
  eq('pine fmt: "#.#%" scales by 100', lastOf(rs, 3), 1)
  eq('pine fmt: str.format currency / percent styles', lastOf(rs, 4), 1)
  eq('pine fmt: grouping keeps the sign; a rounded zero has none', lastOf(rs, 5), 1)
  eq('pine fmt: integer grouping, format.percent, literal prefix', lastOf(rs, 6), 1)
}

// ------------------------------------------------- pine: TradingView libraries
// `import Author/Library/N as alias`: library sources come from the page
// (stubbed here), are linked in front of the script, and their functions,
// types, enums and methods work through the alias.
{
  const { runPine } = await import(src('features/charts/pine/runtime.ts'))
  const { parse } = await import(src('features/charts/pine/parser.ts'))
  const L = await import(src('features/charts/pine/link.ts'))
  const c = Array.from({ length: 120 }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 10 + i * 0.05
    const cl = o + Math.cos(i / 3) * 2
    return { t: 1_700_000_000_000 + i * 900_000, o, h: Math.max(o, cl) + 1, l: Math.min(o, cl) - 1, c: cl, v: 100 }
  })
  const lastOf = (r, i = 0) => r.plots[i].values[r.plots[i].values.length - 1]
  const libs = {
    'Acme/base/2': `//@version=6
library('base', overlay = true)
export enum Theme
    DARK
    LIGHT = "Light theme"
export method colors(Theme t = Theme.DARK) =>
    t == Theme.DARK ? 1 : 2
export type Point
    float price = 0.0
    int bar = 0
export double(float x) => x * 2
helper(x) => x + 1
export method bump(Point p) =>
    p.price := helper(p.price)
    p
export method push(array<Point> arr, Point p, int maxItems) =>
    arr.push(p)
    while arr.size() > maxItems
        arr.shift()
    arr
export method push(array<float> arr, float v, int maxItems) =>
    arr.push(v * 10)
    arr
`,
    'Acme/geo/1': `//@version=6
library("geo")
import Acme/base/2 as b
export type Seg
    b.Point a
    b.Point z
export method len(Seg s) =>
    s.z.price - s.a.price
export make(float x, float y) =>
    Seg.new(b.Point.new(x), b.Point.new(y))
`,
  }

  // Parsing: import / export / enum.
  const st = parse(`import Acme/base/2 as b
import Acme/geo/1
export f(x) => x
enum Side
    up
    down = "Down"
`)
  eq(
    'pine lib: parse import (alias, default alias), export fn, enum',
    [st[0].k, st[0].path, st[0].alias, st[1].alias, st[2].k, st[3].k, st[3].members],
    ['import', 'Acme/base/2', 'b', 'geo', 'fn', 'enum', [{ key: 'up', title: 'up' }, { key: 'down', title: 'Down' }]],
  )
  eq('pine lib: importsOf', L.importsOf('import Acme/base/2 as b\n  import Acme/geo/1\n// import X/y/3'), ['Acme/base/2', 'Acme/geo/1'])
  eq(
    'pine lib: missingLibraries follows nested imports',
    L.missingLibraries('import Acme/geo/1 as g', { 'Acme/geo/1': libs['Acme/geo/1'] }),
    ['Acme/base/2'],
  )

  const r = runPine(
    `//@version=6
indicator("lib use", overlay = true)
import Acme/base/2 as b
import Acme/geo/1 as g
theme = input.enum(b.Theme.LIGHT, "Theme")
var pts = array.new<b.Point>()
pts.push(b.Point.new(close, bar_index), 3)
vals = array.new<float>()
vals.push(1.0, 5)
vals.push(2.0)
p = b.Point.new(5.0).bump()
s = g.make(1.0, 4.0)
plot(b.double(close))
plot(pts.size())
plot(theme.colors())
plot(p.price)
plot(s.len())
plot(vals.get(0) + vals.get(1))
plot(str.length(str.tostring(theme)))`,
    c,
    {},
    { libraries: libs },
  )
  eq('pine lib: exported function through the alias', lastOf(r, 0), c[c.length - 1].c * 2)
  eq('pine lib: overloaded method picked by element type (array<Point>)', lastOf(r, 1), 3)
  eq('pine lib: enum default + method on an enum', lastOf(r, 2), 2)
  eq('pine lib: private helper inside a library method', lastOf(r, 3), 6)
  eq('pine lib: nested import, type from another library', lastOf(r, 4), 3)
  eq('pine lib: overload for array<float>, builtin push still builtin', lastOf(r, 5), 12)
  eq('pine lib: str.tostring(enum) is its title', lastOf(r, 6), 'Light theme'.length)
  const th = r.inputs.find((i) => i.key === 'Theme')
  eq('pine lib: input.enum lists the members', [th?.type, th?.def, th?.options], ['string', 'Light theme', ['DARK', 'Light theme']])
  const r2 = runPine(
    `indicator("e")
import Acme/base/2 as b
theme = input.enum(b.Theme.LIGHT, "Theme")
plot(theme.colors())`,
    c,
    { Theme: 'DARK' },
    { libraries: libs },
  )
  eq('pine lib: input.enum override picks the member by title', lastOf(r2), 1)

  const miss = (() => {
    try {
      runPine('indicator("m")\nimport Acme/geo/1 as g\nplot(close)', c, {}, { libraries: {} })
    } catch (e) {
      return e
    }
  })()
  eq('pine lib: a missing library is a LibraryMissingError naming it', [miss?.name, miss?.paths], ['LibraryMissingError', ['Acme/geo/1']])

  // ---- robustness round: the failure modes real libraries exposed ----
  // Authors may start with a digit (0xjc/…): the import line, importsOf and the linker all take it.
  const digitLibs = { '0xjc/tools/3': 'library("tools")\nexport twice(float x) => x * 2\n' }
  eq('pine lib: digit-leading author parses', parse('import 0xjc/tools/3 as t')[0].path, '0xjc/tools/3')
  eq('pine lib: digit-leading author in importsOf', L.importsOf('import 0xjc/tools/3 as t\nimport 7up/x/1'), ['0xjc/tools/3', '7up/x/1'])
  eq(
    'pine lib: digit-leading author links and runs',
    lastOf(runPine('indicator("d")\nimport 0xjc/tools/3 as t\nplot(t.twice(close))', c, {}, { libraries: digitLibs })),
    c[c.length - 1].c * 2,
  )
  // Two libraries exporting the same method on the same built-in type: each
  // library's own code gets its own, the script gets the best fit (its first import on a tie).
  const twoLibs = {
    'A/arr/1': 'library("arr")\nexport method push(array<float> a, float v, int max) =>\n    a.push(v)\n    a\nexport viaA(array<float> a) =>\n    a.push(1.0, 3)\n    a.size() * 100\n',
    'B/arr/1': 'library("arr")\nexport method push(array<float> a, float v, int max) =>\n    a.push(v * 10)\n    a.unshift(-1)\n    a\nexport viaB(array<float> a) =>\n    a.push(1.0, 3)\n    a.size() * 1000\n',
  }
  const rm = runPine(
    `indicator("m")
import A/arr/1 as a
import B/arr/1 as b
x = array.new<float>()
y = array.new<float>()
z = array.new<float>()
plot(a.viaA(x))
plot(b.viaB(y))
plot(z.push(2.0, 5).size())
plot(b.push(array.new<float>(), 2.0, 5).size())`,
    c,
    {},
    { libraries: twoLibs },
  )
  eq('pine lib: same-named methods: library A calls its own push', lastOf(rm, 0), 100)
  eq('pine lib: same-named methods: library B calls its own push (adds two)', lastOf(rm, 1), 2000)
  eq('pine lib: same-named methods: the script gets its first import on a tie', lastOf(rm, 2), 1)
  eq('pine lib: alias.method(x) calls that library’s method as a function', lastOf(rm, 3), 2)
  // An alias spelt like a built-in namespace: the library wins only for names it exports, with a warning.
  const taLib = { 'TV/ta/7': 'library("ta")\nexport special(float x) => x + 1\n' }
  const rta = runPine('indicator("ta")\nimport TV/ta/7 as ta\nplot(ta.special(1))\nplot(ta.sma(close, 1))', c, {}, { libraries: taLib })
  eq('pine lib: alias shadowing a built-in namespace: library export + built-in both resolve', [lastOf(rta, 0), lastOf(rta, 1)], [2, c[c.length - 1].c])
  ok('pine lib: alias shadowing a built-in namespace warns', rta.warnings.some((w) => /alias 'ta'.*built-in namespace/.test(w)), rta.warnings)
  // One module importing two versions of the same library is an error; two versions through nested imports is a warning.
  const twoVer = { 'Acme/base/2': libs['Acme/base/2'], 'Acme/base/3': libs['Acme/base/2'], 'Acme/geo/1': libs['Acme/geo/1'] }
  const tv = (() => {
    try {
      runPine('indicator("v")\nimport Acme/base/2 as b2\nimport Acme/base/3 as b3\nplot(close)', c, {}, { libraries: twoVer })
    } catch (e) {
      return e.message
    }
  })()
  ok('pine lib: two versions of one library in one script is a clear error', /Acme\/base is imported twice, as version 2 \(line 2\) and version 3/.test(tv), tv)
  const rv = runPine('indicator("v")\nimport Acme/base/3 as b3\nimport Acme/geo/1 as g\nplot(g.make(1.0, 4.0).len())', c, {}, { libraries: twoVer })
  ok('pine lib: two versions through a nested import warn but run', lastOf(rv) === 3 && rv.warnings.some((w) => /Acme\/base is used in two versions: 3 \(your script\) and 2 \(library Acme\/geo\/1\)/.test(w)), rv.warnings)
  // A library's example code (plots, inputs, tables) does not run for the importer; the globals its functions read do.
  const exampleLib = {
    'Ex/demo/1': `library("demo")
float FACTOR = 2.5
string label = "demo"
export scaled(float x) => x * FACTOR
lengthInput = input.int(14, "Example length")
plot(scaled(close), "example")
if barstate.islast
    label.new(bar_index, close, label)
`,
  }
  const rex = runPine('indicator("e")\nimport Ex/demo/1 as d\nplot(d.scaled(2))', c, {}, { libraries: exampleLib })
  eq('pine lib: an imported library’s example plots/inputs/drawings are dropped, its constants kept', [rex.plots.length, rex.inputs.length, lastOf(rex), rex.shapes.length], [1, 0, 5, 0])
  // A function name used as a namespace is left alone (`display(show) => …` then `display.data_window`).
  const nsLib = { 'Ns/d/1': 'library("d")\nexport display(bool show) => show ? display.all : display.none\n' }
  eq('pine lib: a library function named like a namespace', lastOf(runPine('indicator("n")\nimport Ns/d/1 as d\nplot(d.display(true) == display.all ? 1 : 0)', c, {}, { libraries: nsLib })), 1)
  // Syntax the corpus taught the parser: `0.`, wrapped strings, comma-separated statements, `%=`, `[a, b] = …` after a switch block.
  const rsyn = runPine(
    `indicator("s")
f(x) =>
    float acc = 0.
    acc := x / 365.
    int k = 7, k %= 4
    s = "two words
         joined"
    [acc * 365, k, str.length(s)]
g(t) =>
    v = switch t
        1 => 10
        => 20
    [a, b] = [v, v * 2]
    a + b
[p, q, r] = f(close)
plot(p)
plot(q)
plot(r)
plot(g(1))
last(x) =>
    float result = x * 3
plot(last(2))`,
    c,
  )
  eq('pine parse: 0. / 365. / %= / comma statements / wrapped string / tuple after switch / declaration as return value', [lastOf(rsyn, 0), lastOf(rsyn, 1), lastOf(rsyn, 2), lastOf(rsyn, 3), lastOf(rsyn, 4)], [c[c.length - 1].c, 3, 16, 30, 6])
  const rarr = runPine('indicator("a")\na = array.new<float>()\narray.push(id = a, value = 5.0)\narray.push(a, value = 7.0)\nplot(array.get(id = a, index = 1))\nplot(array.size(id = a))\ncl = color.rgb(10.6, 20.2, 30, 25)\nplot(color.r(cl))\nplot(color.t(cl))\nplot(str.length(str.match("abc", "c\\\\z")))\nm = matrix.new<float>(2, 2, 1.0)\nn = 0\nfor [i, row] in m\n    n += row.size()\nplot(n)', c)
  eq('pine run: named array args, color.r/t with rounded color.rgb, Java \\\\z anchor, for-in over a matrix', [lastOf(rarr, 0), lastOf(rarr, 1), lastOf(rarr, 2), lastOf(rarr, 3), lastOf(rarr, 4), lastOf(rarr, 5)], [7, 2, 11, 25, 1, 4])

  // chart.point drawings and polyline.
  const rd = runPine(
    `indicator("pts", overlay = true)
if barstate.islast
    a = chart.point.from_index(bar_index - 10, low)
    z = chart.point.new(time, bar_index, high)
    line.new(a, z, color = color.red)
    label.new(z, "Z")
    polyline.new(array.from(a, z, chart.point.from_index(bar_index - 5, close)), line_color = color.blue)`,
    c,
  )
  // the polyline is its own drawing (3 points), not flattened into line segments
  eq(
    'pine lib: chart.point line/label and polyline points',
    [rd.drawings?.lines.length, rd.drawings?.polylines?.[0].pts.length, rd.drawings?.labels.length, rd.drawings?.labels[0].text, rd.warnings],
    [1, 3, 1, 'Z', []],
  )

  // Inline inputs titled '' each keep their own value.
  const ri = runPine(
    `indicator("i")
a = input.int(1, '')
b = input.int(2, '')
plot(a * 10 + b)`,
    c,
  )
  eq('pine lib: repeated empty input titles stay separate', [lastOf(ri), ri.inputs.length], [12, 2])
}

// ------------------------------------------------- pine: real-library corpus
// scripts/fixtures/pine-libs/ holds real open-source TradingView libraries
// (captured by scripts/refresh-pine-libs.mjs; see docs/PINE-LIBRARIES.md).
// Every one must parse, link behind a one-line consumer, and run a small
// consumer that exercises an export or two over 300 synthetic bars without
// throwing and with finite plotted values. Fixtures absent → skipped loudly.
{
  const { readFileSync, readdirSync, existsSync } = await import('node:fs')
  const { runPine } = await import(src('features/charts/pine/runtime.ts'))
  const { parse } = await import(src('features/charts/pine/parser.ts'))
  const L = await import(src('features/charts/pine/link.ts'))
  const DIR = resolve(__dirname, 'fixtures', 'pine-libs')
  const INDEX = resolve(DIR, 'index.json')
  if (!existsSync(INDEX)) {
    console.log('\n  SKIP  pine lib corpus: no fixtures in scripts/fixtures/pine-libs (run node scripts/refresh-pine-libs.mjs)\n')
  } else {
    const index = JSON.parse(readFileSync(INDEX, 'utf8'))
    const libs = {}
    for (const e of index) libs[e.path] = readFileSync(resolve(DIR, e.file), 'utf8')
    eq('pine corpus: every .pine fixture is listed in index.json', readdirSync(DIR).filter((f) => f.endsWith('.pine')).sort(), index.map((e) => e.file).sort())
    ok('pine corpus: at least 15 libraries captured', index.length >= 15, index.length)
    const c = Array.from({ length: 300 }, (_, i) => {
      const o = 100 + Math.sin(i / 7) * 10 + i * 0.05
      const cl = o + Math.cos(i / 3) * 2
      return { t: 1_700_000_000_000 + i * 900_000, o, h: Math.max(o, cl) + 1, l: Math.min(o, cl) - 1, c: cl, v: 100 + (i % 7) * 10 }
    })
    /** Per-library consumer bodies (the import line is `import <path> as lib`); every plot must end finite. */
    const CONSUMERS = {
      'TradingView/ta/14': 'plot(lib.ao())\nplot(lib.dema(close, 10))\n[st, dir] = lib.supertrend(3, 10)\nplot(st)',
      'TradingView/ZigZag/9': 'var zz = lib.newInstance()\nzz.update()\nplot(zz.pivots.size())\nplot(zz.sumVol)',
      'TradingView/Strategy/5': 'plot(lib.percentToCurrency(close, 2))\nplot(lib.priceToTicks(close))\nplot(lib.ticksToCurrency(10))',
      'TradingView/Color/2': 'a = lib.gradientPalette(color.red, color.blue, 3, 1.0, "RGB")\nplot(color.r(a.get(1)))\nplot(str.length(lib.getHexString(color.red)))',
      'TradingView/RelativeValue/4': 'plot(lib.calcCumulativeSeries(volume, bar_index % 10 == 0))',
      'TradingView/RelativeValue/3': 'plot(lib.calcCumulativeSeries(volume, bar_index % 10 == 0))',
      'TradingView/RiskMetrics/3': 'r = lib.getPeriodicReturns(nz(ta.change(close) / close[1] * 100), 100)\nplot(r.size())',
      'PineCoders/VisibleChart/5': 'plot(lib.barIsVisible() ? 1 : 0)\nplot(lib.bars())\nplot(nz(lib.avg(close)))',
      'PineCoders/Time/5': 'plot(lib.timeFrom(1, "days") - time)\nplot(lib.secondsSince(close > open, barstate.isnew))',
      'PineCoders/Strings/2': 'plot(str.length(lib.leftOf("a,b,c", ",")))\nplot(str.length(lib.rightOf("a,b,c", ",", 1)))',
      'PineCoders/ConditionalAverages/2': 'plot(lib.avgWhen(close, close > open))\nplot(nz(lib.avgWhenLast(close, close > open, 5)))',
      'Trendoscope/utils/6': 'plot(str.length(lib.timer(time - 60000, time)))\nlbl = lib.getConsolidatedLabel(array.from(true, false), array.from("a", "b"))\nplot(str.length(lbl))',
      'Trendoscope/ZigzagLite/4': 'var zz = lib.Zigzag.new(5, 20, 0)\nzz.calculate()\nplot(zz.zigzagPivots.size())\nplot(zz.length)',
      'Trendoscope/ZigzagTypes/5': 'p = lib.Pivot.new(dr.Point.new(close, bar_index, time), 1)\nplot(p.point.price)\nplot(p.dir)',
      'Trendoscope/enhanced_ta/14': 'plot(lib.ma(close, "ema", 10))\n[o, ob, os] = lib.oscillator("rsi", 14)\nplot(o)',
      'Trendoscope/arrays/2': 'var a = array.new<float>()\na.push(close, 10)\nplot(a.size())\nplot(a.isEmpty() ? 0 : 1)',
      'Trendoscope/Zigzag/11': 'var zz = lib.Zigzag.new(5, 20, 0)\nzz.calculate()\nplot(zz.zigzagPivots.size())',
      'jdehorty/MLExtensions/3': 'plot(lib.n_rsi(close, 14, 1))\nplot(lib.tanh(close / 100))\nplot(lib.normalize(close, 90, 130))',
      'jdehorty/KernelFunctions/2': 'plot(lib.rationalQuadratic(close, 8, 8., 25))\nplot(lib.gaussian(close, 16, 25))',
      'loxx/loxxexpandedsourcetypes/4': 'plot(lib.rclose())\nplot(lib.haclose(close))\nplot(lib.rtypical())',
      'RicardoSantos/MathOperator/2': 'plot(lib.add(close, 1.0))\nplot(close.multiply(2.0))',
      'RicardoSantos/ArrayExtension/3': 'var a = array.from(3.0, 1.0, 2.0)\n[idx, sorted] = lib.sort_indices(a)\nplot(idx.get(0))\nplot(sorted.get(0))',
      'RicardoSantos/ArrayGenerate/1': 'plot(lib.sequence_int(0, 5).size())\nplot(lib.sequence_float(0, 1, 0.25).size())',
      'RicardoSantos/MathConstants/1': 'plot(lib.Pi())\nplot(lib.GoldenRatio())',
      'RicardoSantos/DebugConsole/1': 'var [tbl, cons] = lib.init(5)\nlib.queue(cons, "line " + str.tostring(bar_index))\nplot(cons.size())',
      'ZenAndTheArtOfTrading/ZenLibrary/12': 'plot(lib.truncate(close, 2))\nplot(lib.getPctChange(close, close[10], 10))\nplot(lib.bullFib(low, high))',
      'HeWhoMustNotBeNamed/arrayutils/17': 'var a = array.new<float>()\nlib.push(a, close, 5)\nplot(a.size())\nplot(lib.sma(a))',
      'HeWhoMustNotBeNamed/DrawingTypes/2': 'p = lib.Point.new(close, bar_index, time)\nplot(p.price)\nplot(p.bar)',
    }
    const fails = []
    let n = 0
    for (const e of index) {
      let step = 'parse'
      try {
        parse(libs[e.path])
        step = 'link'
        const one = `indicator("c")\nimport ${e.path} as lib\nplot(close)`
        L.linkProgram(parse(one), libs)
        step = 'consume'
        const body = CONSUMERS[e.path]
        if (!body) {
          fails.push(e.path + ': no consumer snippet in test-engines.mjs')
          continue
        }
        // Nested imports a consumer may lean on (ZigzagTypes builds on DrawingTypes' Point).
        const extra = e.path === 'Trendoscope/ZigzagTypes/5' ? 'import HeWhoMustNotBeNamed/DrawingTypes/2 as dr\n' : ''
        const r = runPine(`//@version=5\nindicator("c")\n${extra}import ${e.path} as lib\n${body}`, c, {}, { libraries: libs, maxMs: 20_000 })
        if (!r.plots.length) fails.push(e.path + ': consumer plotted nothing')
        for (const p of r.plots) {
          const last = p.values[p.values.length - 1]
          if (!Number.isFinite(last)) fails.push(`${e.path}: plot '${p.title}' ends na`)
        }
        n++
      } catch (err) {
        fails.push(`${e.path} [${step}] ${err && err.message ? err.message : err}`)
      }
    }
    ok('pine corpus: every library parses, links and runs its consumer (' + n + '/' + index.length + ')', fails.length === 0, fails)
  }
}

// ------------------------------------------------- pine: language parity
// timestamp()/time series, syminfo.*, session.*, input.price/time/text_area,
// indicator() arguments (precision, format, timeframe=), plot/plotshape/
// plotchar/hline/fill arguments, matrix.*, array gaps, alert()/log.*/
// runtime.error → logs, str.format patterns, varip across re-runs.
{
  const { runPine, resetVarip, splitSymbol, tzOffsetMs, PineError } = await import(src('features/charts/pine/runtime.ts'))
  const P = await import(src('features/charts/pine/indicator.ts'))
  const T0 = 1_700_000_000_000 // 2023-11-14T22:13:20Z, a Tuesday
  const c = Array.from({ length: 300 }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 10 + i * 0.05
    const cl = o + Math.cos(i / 3) * 2
    return { t: T0 + i * 900_000, o, h: Math.max(o, cl) + 1, l: Math.min(o, cl) - 1, c: cl, v: 100 + (i % 9) }
  })
  const run = (s, o = {}, inputs = {}) =>
    runPine('//@version=5\n' + s, c, inputs, { period: '15', ticker: 'BINANCE:BTCUSDT', ...o })
  const lastOf = (r, i = 0) => r.plots[i].values[r.plots[i].values.length - 1]
  const throws = (fn) => {
    try {
      fn()
      return null
    } catch (e) {
      return e
    }
  }
  const DAY = 86400000

  // ---- a) time ----
  const rt = run(`indicator("t")
plot(timestamp(2024, 1, 15))
plot(timestamp(2024, 1, 15, 9, 30))
plot(timestamp("UTC-5", 2024, 1, 15, 9, 30))
plot(timestamp("America/New_York", 2024, 1, 15, 9, 30))
plot(timestamp("2024-01-15T09:30:00+0000"))
plot(timestamp("2024-01-15"))
plot(timestamp(year = 2024, month = 1, day = 15, hour = 1))
plot(timestamp("2024-07-15T09:30:00-04:00"))`)
  eq(
    'pine time: timestamp() overloads',
    rt.plots.map((p) => p.values[0]),
    [
      Date.UTC(2024, 0, 15),
      Date.UTC(2024, 0, 15, 9, 30),
      Date.UTC(2024, 0, 15, 14, 30),
      Date.UTC(2024, 0, 15, 14, 30),
      Date.UTC(2024, 0, 15, 9, 30),
      Date.UTC(2024, 0, 15),
      Date.UTC(2024, 0, 15, 1),
      Date.UTC(2024, 6, 15, 13, 30),
    ],
  )
  eq('pine time: tzOffsetMs reads UTC±h and IANA zones', [tzOffsetMs('UTC+3', 0), tzOffsetMs('GMT-5:30', 0), tzOffsetMs('Asia/Tokyo', 0), tzOffsetMs('Nope/Zone', 0)], [3 * 3600000, -5.5 * 3600000, 9 * 3600000, 0])
  const before = Date.now()
  const rs = run(`indicator("s")
plot(timenow)
plot(last_bar_time)
plot(last_bar_index)
plot(bar_index)
plot(time_tradingday)
plot(second)
plot(weekofyear)
plot(dayofweek == dayofweek.tuesday ? 1 : 0)
plot(session.ismarket ? 1 : 0)
plot(session.ispremarket or session.ispostmarket ? 1 : 0)
plot(session.isfirstbar ? 1 : 0)
plot(session.islastbar ? 1 : 0)
plot(year(timestamp(2024, 1, 15)) * 100 + month(timestamp(2024, 1, 15)))
plot(hour(timestamp(2024, 1, 15), "UTC+3"))
plot(dayofweek(timestamp(2024, 1, 15)))
plot(na(chart.left_visible_bar_time) ? 1 : 0)`)
  ok('pine time: timenow is the run time', lastOf(rs) >= before && lastOf(rs) <= Date.now() + 1000, lastOf(rs))
  eq('pine time: last_bar_time / last_bar_index / bar_index', [lastOf(rs, 1), lastOf(rs, 2), lastOf(rs, 3)], [c[299].t, 299, 299])
  eq('pine time: time_tradingday is the UTC day start', rs.plots[4].values[0], Math.floor(T0 / DAY) * DAY)
  eq('pine time: second / weekofyear on bar 0', [rs.plots[5].values[0], rs.plots[6].values[0]], [20, 46])
  eq('pine time: dayofweek.tuesday on a Tuesday', rs.plots[7].values[0], 1)
  eq('pine time: crypto session is market, never pre/post', [lastOf(rs, 8), lastOf(rs, 9)], [1, 0])
  const dayChanges = c.filter((k, i) => i > 0 && Math.floor(k.t / DAY) !== Math.floor(c[i - 1].t / DAY)).length
  eq('pine time: session.isfirstbar once per UTC day (+ bar 0)', rs.plots[10].values.filter((v) => v === 1).length, dayChanges + 1)
  eq('pine time: session.islastbar on the bar before each new day', rs.plots[11].values.filter((v) => v === 1).length, c.filter((k) => Math.floor((k.t + 900000) / DAY) !== Math.floor(k.t / DAY)).length)
  eq('pine time: year()/month()/hour(tz)/dayofweek() function forms', [lastOf(rs, 12), lastOf(rs, 13), lastOf(rs, 14)], [202401, 3, 2])
  eq('pine time: chart.left_visible_bar_time is na without a range', lastOf(rs, 15), 1)
  const rv = run('indicator("v")\nplot(chart.left_visible_bar_time)\nplot(chart.right_visible_bar_time)', { visible: { left: 5, right: 9 } })
  eq('pine time: chart.*_visible_bar_time from the run options', [lastOf(rv), lastOf(rv, 1)], [5, 9])
  const ry = run(`indicator("y")
plot(syminfo.type == "crypto" ? 1 : 0)
plot(syminfo.basecurrency == "BTC" and syminfo.currency == "USDT" ? 1 : 0)
plot(syminfo.prefix == "BINANCE" and syminfo.description == "BTC / USDT" ? 1 : 0)
plot(syminfo.timezone == "UTC" and syminfo.session == "24x7" and syminfo.volumetype == "base" ? 1 : 0)
plot(syminfo.pointvalue)
plot(str.length(syminfo.root))`)
  eq('pine time: syminfo.* crypto values', ry.plots.map((p) => lastOf(ry, ry.plots.indexOf(p))), [1, 1, 1, 1, 1, 7])
  eq('pine time: splitSymbol', [splitSymbol('BINANCE:ETHUSDT.P'), splitSymbol('SOLBTC'), splitSymbol('XYZ')], [{ base: 'ETH', quote: 'USDT' }, { base: 'SOL', quote: 'BTC' }, { base: 'XYZ', quote: '' }])

  // ---- b) inputs ----
  const ri = run(`indicator("i")
lvl = input.price(100.5, "Level", inline = "a", tooltip = "tip", confirm = true, display = display.none)
start = input.time(timestamp("2024-01-01"), "Start", confirm = true, tooltip = "t")
notes = input.text_area("hello world", "Notes", tooltip = "x", display = display.all)
len = input.int(5, "Len", minval = 1, maxval = 10, step = 2, inline = "b", tooltip = "t", display = display.none)
f = input.float(1.5, "F", step = 0.5, minval = 0, maxval = 3)
plot(lvl + len + f)
plot(start)
plot(str.length(notes))`)
  eq('pine input: input.price / time / text_area kinds', ri.inputs.map((i) => i.type), ['float', 'int', 'string', 'int', 'float'])
  eq('pine input: defaults', [ri.inputs[0].def, ri.inputs[1].def, ri.inputs[2].def], [100.5, Date.UTC(2024, 0, 1), 'hello world'])
  eq('pine input: int/float keep minval/maxval/step', [ri.inputs[3].min, ri.inputs[3].max, ri.inputs[3].step, ri.inputs[4].step], [1, 10, 2, 0.5])
  eq('pine input: values flow with inline/tooltip/confirm/display accepted', [lastOf(ri), lastOf(ri, 1), lastOf(ri, 2), ri.warnings], [107, Date.UTC(2024, 0, 1), 11, []])
  const ro = run('indicator("o")\nplot(input.price(1, "L") + input.time(0, "T"))', {}, { L: 7, T: 3 })
  eq('pine input: overrides reach input.price / input.time', lastOf(ro), 10)

  // ---- c) indicator() / library() arguments, timeframe= ----
  const rc = run(
    'indicator("c", "C", overlay = false, format = format.volume, precision = 3, scale = scale.right, timeframe = "", timeframe_gaps = true, max_bars_back = 500, explicit_plot_zorder = true, calc_bars_count = 100)\nplot(close)',
  )
  eq('pine indicator(): precision/format stored, other arguments accepted', [rc.precision, rc.format, rc.warnings], [3, 'volume', []])
  const rl = run('library("Lib", overlay = true)\nexport double(float x) => x * 2\nexport type P\n    float v\nplot(double(2))')
  eq('pine library(): a standalone library compiles', [rl.library, rl.title, rl.overlay, lastOf(rl)], [true, 'Lib', true, 4])
  const rtfNeed = run('indicator("h", timeframe = "60")\nplot(close)')
  eq('pine timeframe=: asks for the bars and runs on the chart interval meanwhile', [rtfNeed.securityNeeds?.map((s) => s.key), rtfNeed.warnings.some((w) => /loading its bars/.test(w)), lastOf(rtfNeed)], [['BTCUSDT|60'], true, c[299].c])
  // Hourly bars aggregated from the 15-minute fixture (4 per hour, aligned to the hour).
  const hourly = []
  for (const k of c) {
    const h = Math.floor(k.t / 3600000) * 3600000
    const last = hourly[hourly.length - 1]
    if (!last || last.t !== h) hourly.push({ t: h, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v })
    else {
      last.h = Math.max(last.h, k.h)
      last.l = Math.min(last.l, k.l)
      last.c = k.c
      last.v += k.v
    }
  }
  const sec = { 'BTCUSDT|60': hourly }
  const rtf = run('indicator("h", timeframe = "60")\nplot(ta.sma(close, 2))\nplotshape(bar_index % 2 == 0, style = shape.circle)\nbgcolor(color.red)', { security: sec })
  const smaH = hourly.map((k, i) => (i ? (k.c + hourly[i - 1].c) / 2 : null))
  // Chart bar i closes at c[i].t + 15m; the hourly bar whose close is at or before that.
  const hourIdx = (i) => hourly.findLastIndex((k) => k.t + 3600000 <= c[i].t + 900000)
  const firstFull = c.findIndex((k, i) => hourIdx(i) === 1)
  // The last chart bar shows the still-forming hourly bar (as request.security does).
  eq('pine timeframe=: the run is marked and plots align by time (gaps on by default)', [rtf.timeframe, lastOf(rtf), rtf.plots[0].values[firstFull], rtf.plots[0].values[firstFull + 1]], ['60', smaH[hourly.length - 1], smaH[1], null])
  ok('pine timeframe=: shapes land on the first chart bar of their hourly bar', rtf.shapes.length > 10 && rtf.shapes.every((s) => rtf.plots[0].values[s.bar] !== null || hourIdx(s.bar) === 0), rtf.shapes.length)
  ok('pine timeframe=: bgcolor aligned per chart bar', rtf.bgcolors && rtf.bgcolors[firstFull] !== undefined)
  const rtfNoGaps = run('indicator("h", timeframe = "60", timeframe_gaps = false)\nplot(ta.sma(close, 2))', { security: sec })
  eq('pine timeframe=: timeframe_gaps=false repeats the value until the next closes', rtfNoGaps.plots[0].values[firstFull + 1], smaH[1])
  const rtfLow = run('indicator("h", timeframe = "5")\nplot(close)')
  ok('pine timeframe=: a lower interval is not applied and says so', rtfLow.warnings.some((w) => /not applied/.test(w)))

  // ---- d) plot / plotshape / plotchar / plotarrow / hline / fill arguments ----
  const rp = run(`indicator("p")
a = plot(close, "a", display = display.none, trackprice = true, show_last = 10, histbase = 50, join = true, editable = false, force_overlay = false)
b = plot(open, "b", color.red, 2, plot.style_line, false, 0, 1, true, true, 0, display.all)
plotshape(close, "abs", shape.xcross, location.absolute, color.red, 0, "hi", color.white, true, size.small)
plotshape(bar_index == 5, "d", style = shape.diamond, location = location.top)
plotshape(bar_index == 6, "c", style = shape.cross, location = location.bottom)
plotshape(bar_index == 7, "f", style = shape.flag)
plotshape(bar_index == 8, "l", style = shape.labelup, location = location.belowbar, text = "L")
plotchar(bar_index == 9, "x", "X", location.top, color.blue)
plotchar(bar_index == 10, "y", char = "▲", text = "T", textcolor = color.red)
plotarrow(bar_index == 11 ? 1 : bar_index == 12 ? -1 : 0, "ar", offset = 1, minheight = 5, maxheight = 100)
plotshape(bar_index == 13, "none", display = display.none)
hline(50, "h", color.gray, hline.style_solid, 3, editable = false)
hline(60, "hidden", display = display.none)
fill(a, b, 110, 90, color.green, color.red, "grad", fillgaps = true)
fill(a, b, color.blue, display = display.none)`)
  const pa = rp.plots[0]
  eq('pine plot: display/trackprice/show_last/histbase stored', [pa.display, pa.trackprice, pa.showLast, pa.histbase, rp.plots[1].display], ['none', true, 10, 50, 'all'])
  eq('pine plot: show_last keeps only the newest bars', pa.values.filter((v) => v !== null).length, 10)
  eq('pine plot: positional offset (8th argument) shifts the series', rp.plots[1].values[299], c[298].o)
  const sAbs = rp.shapes.filter((s) => s.pineShape === 'xcross')
  eq('pine plotshape: location.absolute carries the value, size/text/textcolor kept', [sAbs.length, sAbs[0].price, sAbs[0].size, sAbs[0].text, sAbs[0].textColor, sAbs[0].shape], [300, c[0].c, 'small', 'hi', '#ffffff', 'circle'])
  const by = (bar) => rp.shapes.find((s) => s.bar === bar && s.pineShape !== 'xcross')
  eq('pine plotshape: diamond / cross / flag / labelup map to markers with glyphs', [by(5).shape, by(5).text, by(5).position, by(6).shape, by(6).text, by(6).position, by(7).shape, by(7).text, by(8).shape, by(8).text], ['square', '◆', 'above', 'circle', '+', 'below', 'square', '⚑', 'arrowUp', 'L'])
  eq('pine plotchar: the char shows as the marker text', [by(9).char, by(9).text, by(9).position, by(10).char, by(10).text, by(10).textColor], ['X', 'X', 'above', '▲', 'T', '#f23645'])
  eq('pine plotarrow: up/down with offset', [by(12)?.shape, by(12)?.pineShape, by(13)?.shape], ['arrowUp', 'arrowup', 'arrowDown'])
  eq('pine plotshape: display=none draws nothing', rp.shapes.some((s) => s.bar === 13 && s.pineShape !== 'xcross' && s.shape !== 'arrowDown'), false)
  eq('pine hline: linewidth and display', [rp.hlines[0].linewidth, rp.hlines[0].style, rp.hlines[1].display], [3, 'solid', 'none'])
  ok('pine fill: gradient form shades per bar between the two colours', rp.fills[0].colors && rp.fills[0].colors.filter(Boolean).length > 250 && /^rgba\(/.test(rp.fills[0].colors.find(Boolean)), rp.fills[0].colors?.[5])
  eq('pine fill: title and display=none', [rp.fills[0].title, rp.fills[1].display, rp.warnings], ['grad', 'none', []])
  // The page side: hidden plots/fills/hlines leave the pane; trackprice adds a dotted line.
  const built = P.pineMeta({ uid: 'u-disp', type: 'pine', script: '//@version=5\n' + `indicator("p")
a = plot(close, "a", display = display.none, trackprice = true)
b = plot(open, "b")
hline(60, "hidden", display = display.none)
hline(50, "shown")
fill(a, b, color.blue, display = display.none)` })
  eq('pine page: display=none hides plot/fill/hline, trackprice draws a dotted guide', [built.def.outputs.map((o) => o.label), built.def.hlines.map((h) => [h.title, h.style])], [['b'], [['shown', 'dashed'], ['', 'dotted']]])
  const absBuilt = P.pineMeta({ uid: 'u-abs', type: 'pine', script: '//@version=5\nindicator("q", overlay = true)\nplotshape(close * 2, "s", shape.circle, location.absolute)' })
  const mk = absBuilt.def.outputs.find((o) => o.key === 'shapes')
  ok('pine page: an absolute shape sits at its value, not the bar high', mk && mk.markers.length > 0 && mk.markers.every((m) => m.i >= 0), mk?.markers.length)

  // ---- e) matrix.* and the array gaps ----
  const rm = run(`indicator("m")
var m = matrix.new<float>(2, 3, 0)
if bar_index == 0
    matrix.set(m, 0, 0, 1)
    m.set(0, 1, 2)
    m.set(0, 2, 3)
    m.set(1, 0, 4)
    m.set(1, 1, 5)
    m.set(1, 2, 6)
plot(matrix.rows(m) * 10 + matrix.columns(m))
plot(matrix.get(m, 1, 2) + m.get(0, 0))
plot(array.sum(matrix.row(m, 1)) * 100 + array.sum(matrix.col(m, 2)))
plot(matrix.sum(m) * 1000 + matrix.avg(m) * 100 + matrix.min(m) * 10 + matrix.max(m))
t = matrix.transpose(m)
plot(matrix.rows(t) * 10 + matrix.columns(t))
sq = matrix.new<float>(2, 2, 0)
sq.set(0, 0, 1)
sq.set(0, 1, 2)
sq.set(1, 0, 3)
sq.set(1, 1, 4)
plot(matrix.det(sq))
plot(matrix.is_square(sq) and not matrix.is_square(m) ? 1 : 0)
plot(matrix.elements_count(m))
cp = matrix.copy(m)
matrix.add_row(cp, 2, array.from(7, 8, 9))
matrix.add_col(cp)
plot(matrix.rows(cp) * 10 + matrix.columns(cp))
removed = matrix.remove_row(cp, 0)
plot(array.get(removed, 2) * 10 + matrix.rows(cp))
rc = matrix.copy(m)
matrix.reshape(rc, 3, 2)
plot(matrix.rows(rc) * 10 + matrix.columns(rc) + matrix.get(rc, 2, 1) * 100)
cc = matrix.copy(m)
matrix.concat(cc, m)
plot(matrix.rows(cc))
so = matrix.copy(m)
matrix.sort(so, 0, order.descending)
plot(matrix.get(so, 0, 0))
rv = matrix.copy(m)
matrix.reverse(rv)
plot(matrix.get(rv, 0, 0))
fl = matrix.new<float>(2, 2, 0)
matrix.fill(fl, 7)
plot(matrix.sum(fl))
mm = matrix.mult(sq, sq)
plot(matrix.get(mm, 1, 1))
sw = matrix.copy(sq)
matrix.swap_rows(sw, 0, 1)
plot(matrix.get(sw, 0, 0) + matrix.trace(sq))`)
  eq(
    'pine matrix: new/get/set/rows/columns/row/col/sum/avg/min/max/transpose/det/is_square/elements_count',
    rm.plots.slice(0, 8).map((p) => lastOf(rm, rm.plots.indexOf(p))),
    [23, 7, 1500 + 9, 21000 + 350 + 10 + 6, 32, -2, 1, 6],
  )
  eq(
    'pine matrix: add_row/add_col/remove_row/reshape/concat/sort/reverse/fill/mult/swap_rows/trace',
    rm.plots.slice(8).map((p) => lastOf(rm, rm.plots.indexOf(p))),
    [34, 32, 32 + 600, 4, 4, 6, 28, 22, 3 + 5],
  )
  const bad = throws(() => run('indicator("m")\nm = matrix.new<float>(2, 2, 0)\nplot(matrix.get(m, 2, 0))'))
  ok('pine matrix: out-of-range row is a Pine error', bad instanceof PineError && /Row index 2/.test(bad.message), bad?.message)
  const ra = run(`indicator("a")
s = array.from(1, 3, 5, 7)
plot(array.binary_search(s, 5) * 100 + (array.binary_search(s, 4) + 1) * 10 + array.binary_search_leftmost(s, 4))
plot(array.binary_search_rightmost(s, 8) * 10 + array.binary_search_rightmost(array.from(1, 3, 3, 5), 3))
plot(array.variance(array.from(1, 2, 3, 4)))
plot(array.mode(array.from(1, 2, 2, 3)))
plot(array.covariance(array.from(1, 2, 3), array.from(2, 4, 6)))
plot(array.percentile_nearest_rank(array.from(1, 2, 3, 4, 5, 6, 7, 8, 9, 10), 50) * 10 + array.percentile_linear_interpolation(array.from(1, 2, 3, 4), 50))
plot(array.sum(array.abs(array.from(-1, -2, 3))))
plot((array.every(array.from(true, true)) ? 1 : 0) + (array.some(array.from(false, true)) ? 10 : 0))
plot(array.range(array.from(1, 9, 4)))
plot(array.get(array.sort_indices(array.from(3, 1, 2)), 0) * 100 + array.get(array.sort_indices(array.from(3, 1, 2)), 1) * 10 + array.get(array.sort_indices(array.from(3, 1, 2)), 2))
plot(array.percentrank(array.from(1, 2, 3, 4), 1))
z = array.standardize(array.from(1, 2, 3))
plot(array.get(z, 0) * 100 + array.get(z, 1) * 10 + array.get(z, 2))`)
  eq(
    'pine array: binary_search*/variance/mode/covariance/percentile*/abs/every/some/range/sort_indices/percentrank/standardize',
    ra.plots.map((p) => Math.round(lastOf(ra, ra.plots.indexOf(p)) * 1000) / 1000),
    [201, 32, 1.25, 2, 1.333, 52.5, 6, 11, 8, 120, 50, -121.25],
  )

  // ---- f) alert() / log.* → logs, runtime.error, str.format ----
  const rg = run(`indicator("logs")
alert("price " + str.tostring(close, "#.##"), alert.freq_once_per_bar)
log.info("bar {0} close {1,number,#.#}", bar_index, close)
if bar_index == 3
    log.warning("w")
if bar_index == 4
    log.error("e")
plot(close)`)
  const alerts = rg.logs.filter((l) => l.level === 'alert')
  eq('pine logs: alert() fires once, on the last bar, with the script title', [alerts.length, alerts[0].bar, alerts[0].t, alerts[0].script, alerts[0].msg.startsWith('price ')], [1, 299, c[299].t, 'logs', true])
  // "#.#": one decimal, dropped when it is 0.
  const f1 = (v) => v.toFixed(1).replace(/\.0$/, '')
  eq('pine logs: log.info on every bar, formatted', [rg.logs.length, rg.logs.filter((l) => l.level === 'info').length, rg.logs.find((l) => l.bar === 7 && l.level === 'info').msg], [303, 300, 'bar 7 close ' + f1(c[7].c)])
  eq('pine logs: warning / error levels', [rg.logs.find((l) => l.level === 'warn')?.bar, rg.logs.find((l) => l.level === 'error')?.bar], [3, 4])
  eq('pine logs: no ignored-function warnings for alert/log', rg.warnings, [])
  const big = run('indicator("big")\nlog.info("x")\nlog.info("y")\nplot(close)')
  eq('pine logs: ring buffer of 500 per run keeps the newest', [big.logs.length, big.logs[499].bar, big.logs[0].bar], [500, 299, 50])
  const re = throws(() => run('indicator("re")\nif bar_index == 10\n    runtime.error("boom at " + str.tostring(bar_index))\nplot(close)'))
  eq('pine logs: runtime.error is a Pine error at its line', [re instanceof PineError, /boom at 10$/.test(re?.message), re?.line], [true, true, 4])
  const rf = run(`indicator("fmt")
t = timestamp(2024, 3, 5, 14, 7, 9)
plot(str.length(str.format("{0,number,#.##}|{1,date}|{1,date,dd MMM yyyy}|{1,time}|{2,number,percent}|{3,number,integer}|'{'x'}'|it''s|{4}", 3.14159, t, 0.256, 2.7, "s")))
s = str.format("{0,number,#.##}|{1,date}|{1,date,dd MMM yyyy}|{1,time}|{2,number,percent}|{3,number,integer}|'{'x'}'|it''s|{4}", 3.14159, t, 0.256, 2.7, "s")
plot(s == "3.14|2024-03-05|05 Mar 2024|14:07:09|26%|3|{x}|it's|s" ? 1 : 0)
plot(str.format_time(t, "yyyy-MM-dd HH:mm", "UTC+2") == "2024-03-05 16:07" ? 1 : 0)
plot(str.format_time(t, "EEE d MMMM h:mm a") == "Tue 5 March 2:07 PM" ? 1 : 0)`)
  eq('pine str.format: number/date/time patterns and quoting', [lastOf(rf, 1), lastOf(rf, 2), lastOf(rf, 3)], [1, 1, 1])
  // The page pushes a run's logs into the shared buffer, replacing the script's older ones.
  const L = await import(src('features/charts/pine/logs.ts'))
  L.clearPineLogs()
  let seen = 0
  const off = L.onPineLog(() => seen++)
  L.pushPineLog({ t: 1, bar: 0, level: 'info', msg: 'a', script: 'S' })
  L.pushPineLogs([{ t: 2, bar: 1, level: 'warn', msg: 'b', script: 'S' }, { t: 3, bar: 1, level: 'error', msg: 'c', script: 'Other' }])
  L.clearPineLogs('S')
  eq('pine logs: buffer push / clear by script / listeners', [L.getPineLogs().map((l) => l.msg), seen], [['c'], 3])
  for (let i = 0; i < 600; i++) L.pushPineLog({ t: i, bar: i, level: 'info', msg: String(i), script: 'R' })
  eq('pine logs: the shared buffer holds the newest 500', [L.getPineLogs().length, L.getPineLogs()[499].msg], [500, '599'])
  off()
  L.clearPineLogs()

  // ---- g) varip: persists across re-runs of the same last bar ----
  resetVarip()
  const vs = 'indicator("vp")\nvarip int ticks = 0\nvar int bars = 0\nticks += 1\nbars += 1\nplot(ticks)\nplot(bars)'
  const v1 = run(vs)
  const v2 = run(vs)
  const v3 = run(vs)
  eq('pine varip: history behaves like var; the live bar resumes from the previous run', [lastOf(v1), lastOf(v2), lastOf(v3), lastOf(v3, 1)], [300, 301, 302, 300])
  const c2 = c.concat([{ ...c[299], t: c[299].t + 900000 }])
  const v4 = runPine('//@version=5\n' + vs, c2, {}, { period: '15', ticker: 'BINANCE:BTCUSDT' })
  eq('pine varip: a new bar starts from the committed value again', lastOf(v4), 301)
  const v5 = run(vs, { ticker: 'ETHUSDT' })
  eq('pine varip: another chart has its own store', lastOf(v5), 300)
  eq('pine varip: two instances of one script (own uid) keep separate stores', [lastOf(run(vs, { uid: 'i1' })), lastOf(run(vs, { uid: 'i1' })), lastOf(run(vs, { uid: 'i2' }))], [300, 301, 300])
  resetVarip()
  eq('pine varip: resetVarip forgets', lastOf(run(vs)), 300)
}

// ------------------------------------------------- per-panel indicator stores
{
  // A Map-backed localStorage, seeded with a main-chart set saved before
  // panels had indicators: it must load, and stay byte-for-byte untouched.
  const mem = new Map()
  const prevLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    },
  })
  const mainSaved = JSON.stringify([
    { uid: 'iabc1', type: 'ema', params: { length: 21 }, source: 'close', visible: true },
    { uid: 'iabc2', type: 'rsi', params: { length: 14 }, source: 'close', visible: false },
  ])
  mem.set('lr-chartIndicators', mainSaved)

  const S = await import(src('features/charts/indicators/store.ts'))
  const P = await import(src('features/charts/indicators/panelStore.ts'))
  const types = (st) => st.getIndicators().map((i) => i.type)

  eq('panel ind: main chart loads its saved set', S.getIndicators().map((i) => [i.uid, i.type, i.visible]), [['iabc1', 'ema', true], ['iabc2', 'rsi', false]])
  eq('panel ind: main keeps its cap', S.maxIndicators(), 50)

  const c2 = P.panelIndicatorStore('c2')
  const c3 = P.panelIndicatorStore('c3')
  ok('panel ind: one store per slot', P.panelIndicatorStore('c2') === c2 && c2 !== c3)
  eq('panel ind: a new panel starts empty', c2.indicatorCount(), 0)
  c2.addIndicator('rsi')
  c3.addIndicator('bb')
  eq('panel ind: RSI only on panel 2', types(c2), ['rsi'])
  eq('panel ind: Bollinger only on panel 3', types(c3), ['bb'])
  eq('panel ind: other slots untouched', P.panelIndicatorStore('c1').indicatorCount(), 0)
  eq('panel ind: main chart set unchanged', S.getIndicators().map((i) => i.type), ['ema', 'rsi'])
  eq('panel ind: main storage untouched', mem.get('lr-chartIndicators'), mainSaved)
  ok('panel ind: panel uids are not main-chart uids', c2.getIndicators().every((i) => i.uid[0] === 'p'))

  // Changes on one panel stay there, and only its listeners hear them.
  let heard2 = 0, heard3 = 0, heardMain = 0
  const off2 = c2.subscribe(() => heard2++)
  const off3 = c3.subscribe(() => heard3++)
  const offM = S.subscribeIndicators(() => heardMain++)
  const rsiUid = c2.getIndicators()[0].uid
  c2.setParam(rsiUid, 'length', 7)
  c2.toggleIndicator(rsiUid)
  eq('panel ind: param change on panel 2', c2.getIndicators()[0].params.length, 7)
  eq('panel ind: only panel 2 listeners fire', [heard2, heard3, heardMain], [2, 0, 0])
  off2(); off3(); offM()

  // Indicator-on-indicator works per panel, and cannot reach another chart.
  c2.addIndicator('sma')
  const sma = c2.getIndicators()[1]
  const rsiSrc = c2.sourceOptions(sma.uid).find((o) => o.key.startsWith(rsiUid + '.'))
  ok('panel ind: panel sources list its own outputs', !!rsiSrc)
  ok('panel ind: panel sources skip other charts', !c2.sourceOptions(sma.uid).some((o) => o.key.startsWith('iabc')))
  c2.setSource(sma.uid, rsiSrc.key)
  eq('panel ind: SMA of RSI on panel 2', c2.getIndicators()[1].source, rsiSrc.key)
  c2.setSource(sma.uid, 'iabc1.v')
  eq('panel ind: a main-chart source is refused', c2.getIndicators()[1].source, rsiSrc.key)

  // Persistence round-trip: one key, slots by name, same shape as the main chart.
  const saved = JSON.parse(mem.get('lr-panelIndicators-v1'))
  eq('panel ind: saved slots', Object.keys(saved).sort(), ['c2', 'c3'])
  eq('panel ind: saved panel 2', saved.c2.map((i) => [i.type, i.visible]), [['rsi', false], ['sma', true]])
  const before2 = JSON.stringify(c2.getIndicators())
  const before3 = JSON.stringify(c3.getIndicators())
  P.reloadPanelIndicators()
  eq('panel ind: panel 2 survives a reload', JSON.stringify(c2.getIndicators()), before2)
  eq('panel ind: panel 3 survives a reload', JSON.stringify(c3.getIndicators()), before3)
  eq('panel ind: serialize/sanitize round-trip', JSON.stringify(S.sanitizeIndicators(S.serializeIndicators(c2.getIndicators()), 10)), before2)

  // Pine scripts go onto a panel too.
  const pineUid = c3.addPineIndicator('//@version=5\nindicator("Mid", overlay=true)\nplot(hl2)', 'Mid')
  ok('panel ind: Pine script added to a panel', !!pineUid && types(c3).join() === 'bb,pine')
  eq('panel ind: Pine not on the main chart', S.getIndicators().length, 2)
  c3.removeIndicator(pineUid)

  // Cap per panel: Market workspace panels keep the tight cap; layout cells
  // ('c*') hold as many as the main chart, since they swap sets with it.
  const c5 = P.panelIndicatorStore('mc5')
  for (let i = 0; i < 14; i++) c5.addIndicator('ema')
  eq('panel ind: capped at 10 per workspace panel', c5.indicatorCount(), P.PANEL_MAX_INDICATORS)
  eq('panel ind: cap reported', c5.maxIndicators(), 10)
  c5.resetIndicators()
  eq('panel ind: reset clears only that panel', [c5.indicatorCount(), c2.indicatorCount()], [0, 2])
  ok('panel ind: empty slots are not stored', !('mc5' in JSON.parse(mem.get('lr-panelIndicators-v1'))))

  // Market workspace: removing a panel moves the later panels' sets up.
  const mc = [0, 1, 2].map((i) => P.panelIndicatorStore('mc' + i))
  mc[0].addIndicator('ema')
  mc[1].addIndicator('rsi')
  mc[2].addIndicator('macd')
  P.shiftPanelSlots('mc', 1, 3)
  eq('panel ind: shift keeps panels before the removed one', types(mc[0]), ['ema'])
  eq('panel ind: shift moves the next panel up', types(mc[1]), ['macd'])
  eq('panel ind: shift frees the last slot', mc[2].indicatorCount(), 0)
  P.panelIndicatorStore('mc3').addIndicator('cci')
  P.prunePanelSlots('mc', 2)
  eq('panel ind: prune drops panels past the end', P.panelIndicatorStore('mc3').indicatorCount(), 0)
  eq('panel ind: prune keeps panels before it', types(mc[1]), ['macd'])
  eq('panel ind: companions unaffected by workspace changes', types(c3), ['bb'])

  // Bad input.
  let threw = false
  try { P.panelIndicatorStore('main') } catch (e) { threw = true }
  ok('panel ind: unknown slot name refused', threw)
  mem.set('lr-panelIndicators-v1', JSON.stringify({ c2: [{ type: 'nope' }, { type: 'rsi', params: { length: 1e9 } }], x9: [{ type: 'ema' }], c4: 'junk' }))
  P.reloadPanelIndicators()
  eq('panel ind: junk in storage sanitized', types(c2), ['rsi'])
  eq('panel ind: out-of-range param reset to default', c2.getIndicators()[0].params.length, 14)
  mem.set('lr-panelIndicators-v1', '[1,2]')
  P.reloadPanelIndicators()
  eq('panel ind: a non-object store loads empty', c2.indicatorCount(), 0)
  eq('panel ind: main storage still untouched', mem.get('lr-chartIndicators'), mainSaved)

  if (prevLS) Object.defineProperty(globalThis, 'localStorage', prevLS)
  else delete globalThis.localStorage
}

// ------------------------------- indicator sets moving between charts (replace)
{
  const mem = new Map()
  const prevLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    },
  })
  const S = await import(src('features/charts/indicators/store.ts'))
  const P = await import(src('features/charts/indicators/panelStore.ts'))
  P.reloadPanelIndicators()
  const snap = (st) => JSON.stringify(st.getIndicators())
  const uids = (st) => st.getIndicators().map((i) => i.uid)

  // A source chart with every kind of state worth carrying over.
  let srcSaved = null
  const from = S.createIndicatorStore({ id: 't-from', max: 50, prefix: 'p', load: () => null, save: (d) => (srcSaved = d) })
  from.addIndicator('ema')
  from.addIndicator('rsi')
  from.addIndicator('sma')
  const [ema, rsi, sma] = from.getIndicators()
  from.setParam(ema.uid, 'length', 34)
  from.toggleIndicator(rsi.uid)
  const rsiKey = from.sourceOptions(sma.uid).find((o) => o.key.startsWith(rsi.uid + '.')).key
  from.setSource(sma.uid, rsiKey)
  const pineUid = from.addPineIndicator('//@version=5\nindicator("Len", overlay=false)\nlen = input.int(14, "Length")\nplot(ta.sma(close, len))', 'Len')
  from.setPineInput(pineUid, 'Length', 7)
  const setA = S.serializeIndicators(from.getIndicators())
  eq('replace: source fixture saved its set', JSON.stringify(srcSaved), JSON.stringify(setA))

  let saved = null
  let heard = 0
  let commits = 0
  let order = ''
  const to = S.createIndicatorStore({
    id: 't-to',
    max: 50,
    load: () => null,
    save: (d) => (saved = d),
    onCommit: () => {
      commits++
      order += 'c'
    },
  })
  const offTo = to.subscribe(() => {
    heard++
    order += 'l'
  })
  to.addIndicator('macd') // something to be replaced
  heard = 0
  commits = 0
  order = ''
  to.replace(setA)
  eq('replace: every instance carried over, uids included', snap(to), snap(from))
  eq('replace: types and order kept', to.getIndicators().map((i) => i.type), ['ema', 'rsi', 'sma', 'pine'])
  eq('replace: params kept', to.getIndicators()[0].params.length, 34)
  eq('replace: visibility kept', to.getIndicators().map((i) => i.visible), [true, false, true, true])
  eq('replace: source reference survives the move', to.getIndicators()[2].source, rsiKey)
  ok('replace: referenced instance exists in the new store', to.getIndicators().some((i) => i.uid === rsi.uid))
  const pine = to.getIndicators()[3]
  eq('replace: pine script, title and inputs kept', [pine.uid, pine.script, pine.title, pine.pineInputs], [pineUid, from.getIndicators()[3].script, 'Len', { Length: 7 }])
  eq('replace: the new set is persisted', JSON.stringify(saved), JSON.stringify(setA))
  eq('replace: listeners told once', heard, 1)
  eq('replace: onCommit fires once', commits, 1)
  eq('replace: listeners before onCommit', order, 'lc')
  eq('replace: the source chart is left as it was', JSON.stringify(S.serializeIndicators(from.getIndicators())), JSON.stringify(setA))

  // Garbage in, empty set out — and still a commit (the old set is gone).
  for (const junk of [null, undefined, 'junk', 42, { a: 1 }, [null, 7, 'x', { type: 'nope' }, { notype: true }]]) {
    to.replace(setA)
    to.replace(junk)
    eq('replace: garbage ' + JSON.stringify(junk) + ' gives an empty set', to.indicatorCount(), 0)
  }
  eq('replace: empty set persisted as []', JSON.stringify(saved), '[]')
  to.replace([{ uid: 'dup1', type: 'ema' }, { uid: 'dup1', type: 'rsi' }])
  const dupUids = uids(to)
  ok('replace: duplicate uids are made unique', dupUids.length === 2 && dupUids[0] === 'dup1' && dupUids[1] !== 'dup1', dupUids)
  offTo()

  // Capped at the target's max: the first `max` kept, in order; a reference to
  // a dropped instance falls back to close.
  const small = S.createIndicatorStore({ id: 't-small', max: 3, load: () => null, save: () => {} })
  const five = [
    { uid: 'k1', type: 'ema' },
    { uid: 'k2', type: 'rsi' },
    { uid: 'k3', type: 'sma', source: 'k5.v' },
    { uid: 'k4', type: 'bb' },
    { uid: 'k5', type: 'ema' },
  ]
  small.replace(five)
  eq('replace: capped at the store max', uids(small), ['k1', 'k2', 'k3'])
  eq('replace: a source past the cap resets to close', small.getIndicators()[2].source, 'close')

  // ---- the activateCell swap: main <-> companion cell (c0 <- main, main <- c2)
  const main = S.mainIndicatorStore
  const c0 = P.panelIndicatorStore('c0')
  const c2 = P.panelIndicatorStore('c2')
  main.replace(setA)
  c2.replace([
    { uid: 'pq1', type: 'rsi', params: { length: 9 }, visible: true },
    { uid: 'pq2', type: 'macd', visible: false },
  ])
  c0.replace([])
  const before = { main: snap(main), c2: snap(c2) }
  const all0 = [...uids(main), ...uids(c2)].sort()

  let mainCommits = 0
  S.onIndicatorsChange(() => mainCommits++)
  const A = S.serializeIndicators(main.getIndicators())
  const B = S.serializeIndicators(c2.getIndicators())
  c2.replace([])
  c0.replace(A)
  main.replace(B)
  eq('swap: the cell left holds nothing', c2.indicatorCount(), 0)
  eq('swap: main set moved to the cell main vacated', snap(c0), before.main)
  eq('swap: cell set now on the main chart', snap(main), before.c2)
  const all1 = [...uids(main), ...uids(c0), ...uids(c2)].sort()
  eq('swap: no instance lost or duplicated', all1, all0)
  eq('swap: uids unique across charts', new Set(all1).size, all1.length)
  eq('swap: main redraw hook fired once', mainCommits, 1)
  eq('swap: main storage holds the cell set', mem.get('lr-chartIndicators'), JSON.stringify(B))
  const stored = JSON.parse(mem.get('lr-panelIndicators-v1'))
  eq('swap: panel storage holds the moved main set in c0 only', [JSON.stringify(stored.c0), 'c2' in stored], [JSON.stringify(A), false])
  // Reload from storage: the swap survives a page reload.
  P.reloadPanelIndicators()
  eq('swap: c0 survives a reload', snap(c0), before.main)
  eq('swap: c2 stays empty after a reload', c2.indicatorCount(), 0)

  // Swap back (activate cell 2 again from 0): everything returns home.
  const A2 = S.serializeIndicators(main.getIndicators())
  const B2 = S.serializeIndicators(c0.getIndicators())
  c0.replace([])
  c2.replace(A2)
  main.replace(B2)
  eq('swap back: main set restored', snap(main), before.main)
  eq('swap back: cell set restored', snap(c2), before.c2)
  eq('swap back: c0 empty', c0.indicatorCount(), 0)
  S.onIndicatorsChange(() => {})

  // ---- caps: layout cells match the main chart, workspace panels stay small.
  eq('cap: companion cell c3 holds as many as main', P.panelIndicatorStore('c3').maxIndicators(), 50)
  eq('cap: c-slot cap equals MAIN_MAX_INDICATORS', P.panelIndicatorStore('c3').maxIndicators(), S.MAIN_MAX_INDICATORS)
  eq('cap: workspace panel mc1 keeps the panel cap', P.panelIndicatorStore('mc1').maxIndicators(), 10)
  eq('cap: mc-slot cap equals PANEL_MAX_INDICATORS', P.panelIndicatorStore('mc1').maxIndicators(), P.PANEL_MAX_INDICATORS)
  // A full main chart swaps into a cell without losing anything.
  const full = Array.from({ length: 50 }, (_, i) => ({ uid: 'f' + i, type: 'ema', params: { length: 2 + i } }))
  main.replace(full)
  eq('cap: main holds a full 50', main.indicatorCount(), 50)
  const c3 = P.panelIndicatorStore('c3')
  c3.replace(S.serializeIndicators(main.getIndicators()))
  eq('cap: a full main set fits in a cell', c3.indicatorCount(), 50)
  const mc1 = P.panelIndicatorStore('mc1')
  mc1.replace(S.serializeIndicators(main.getIndicators()))
  eq('cap: a workspace panel still caps at 10', mc1.indicatorCount(), 10)

  // Leave the shared stores clean for anything after this block.
  main.replace([])
  c3.replace([])
  mc1.replace([])
  if (prevLS) Object.defineProperty(globalThis, 'localStorage', prevLS)
  else delete globalThis.localStorage
}

// ---- signal analysis: only the newest request may paint ---------------------------
{
  const { createLatest } = await import(src('utils/latest.ts'))
  const run = createLatest()
  const btc = run.start()
  const eth = run.start()
  ok('latest: a superseded run is stale', !run.isCurrent(btc))
  ok('latest: the newest run is current', run.isCurrent(eth))
  // BTC resolving after ETH must be dropped.
  let painted = null
  const paint = (token, sym) => { if (run.isCurrent(token)) painted = sym }
  paint(eth, 'ETH')
  paint(btc, 'BTC')
  eq('latest: a late answer for an old run does not overwrite', painted, 'ETH')
  ok('latest: runs are independent', createLatest().isCurrent(1) === false)
}

// ---- signal scanner: per-timeframe scoring ------------------------------------------
{
  const { scoreTimeframe, closedOnly } = await import(src('features/signals/scoring.ts'))
  const { macdSeries, forecastFrom } = await import(src('utils/indicators.ts'))
  const { rsiDivergence } = await import(src('features/signals/strategies/rsiDiv.ts'))
  const W = { rsi: 25, macdCross: 30, macdTrend: 10, ema: 12, bb: 18, vol: 5, diverge: 20 }
  let seed = 11
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const bars = []
  let px = 100
  for (let i = 0; i < 520; i++) {
    const o = px
    px = Math.max(1, px * (1 + Math.sin(i / 37) * 0.004 + (rnd() - 0.5) * 0.02))
    bars.push({ t: i * 3_600_000, o, h: Math.max(o, px) * 1.002, l: Math.min(o, px) * 0.998, c: px, v: 50 + rnd() * 100 })
  }
  let rsiOk = true, crossOk = true, sumOk = true, divOk = true, divFired = 0, crossFired = 0
  for (let end = 120; end <= bars.length; end++) {
    const win = bars.slice(end - 100, end)
    const closes = win.map((b) => b.c)
    const r = scoreTimeframe(win, '1h', W)
    const rsi = r.ai.rsi
    if (rsi > 55 && rsi <= 70 && !(r.parts.rsi > 0)) rsiOk = false
    if (rsi >= 30 && rsi < 45 && !(r.parts.rsi < 0)) rsiOk = false
    const h = macdSeries(closes).hist
    const crossed = (h.at(-1) > 0 && h.at(-2) <= 0) || (h.at(-1) < 0 && h.at(-2) >= 0)
    if (crossed !== (r.parts.macdCross !== undefined)) crossOk = false
    if (crossed) crossFired++
    const sum = Object.values(r.parts).reduce((a, b) => a + b, 0)
    if (r.score !== Math.max(-100, Math.min(100, sum))) sumOk = false
    // Divergence is read off confirmed price pivots (strategies/rsiDiv.ts): the
    // term appears exactly when the detector reports one, with its sign.
    const div = rsiDivergence(win, { left: 5, right: 2, within: 3 })
    if (r.parts.diverge !== undefined) {
      divFired++
      if (!div || (div.kind === 'bearish' ? !(r.parts.diverge < 0) : !(r.parts.diverge > 0))) divOk = false
    } else if (div) divOk = false
  }
  ok('scoring: RSI 55-70 adds to BUY, 30-45 to SELL (signs match the labels)', rsiOk)
  ok('scoring: "MACD cross" fires exactly when the histogram changes sign', crossOk && crossFired > 0, crossFired)
  ok('scoring: RSI divergence fires (it never could before) and only under its rule', divOk && divFired > 0, divFired)
  ok('scoring: score is the clamped sum of its parts', sumOk)
  // Forming candle is dropped; closed ones kept.
  const hourly = [{ t: 0 }, { t: 3_600_000 }]
  eq('scoring: forming candle dropped', closedOnly(hourly, '1h', 3_600_000 + 60_000).length, 1)
  eq('scoring: closed candle kept', closedOnly(hourly, '1h', 7_200_000).length, 2)
  // Forecast horizons follow the candle size.
  const cl = bars.slice(0, 60).map((b) => b.c)
  const f15 = forecastFrom(cl), f60 = forecastFrom(cl, 60)
  ok('forecast: 1H on 1h candles is one bar ahead (a quarter of the 15m step count)',
    Math.abs((f60.rows[0].pred - cl.at(-1)) * 4 - (f15.rows[0].pred - cl.at(-1))) < 1e-9)
  // On daily candles 1H is 1/24 of a bar, not 4 bars (4 days) ahead.
  const f1d = forecastFrom(cl, 1440)
  ok('forecast: 1H on 1D candles is a 24th of the 24H move',
    Math.abs((f1d.rows[0].pred - cl.at(-1)) * 24 - (f1d.rows[3].pred - cl.at(-1))) < 1e-9)
  ok('forecast: 24H on 1D candles is one bar ahead (same drift as 1H on 1h)',
    Math.abs((f1d.rows[3].pred - cl.at(-1)) - (f60.rows[0].pred - cl.at(-1))) < 1e-9)
  ok('forecast: a sub-bar horizon has a narrower band than a whole bar',
    f1d.rows[0].hi - f1d.rows[0].lo < f1d.rows[3].hi - f1d.rows[3].lo)
  const bad = forecastFrom(cl, 0)
  ok('forecast: a bad bar size falls back to 15m, never NaN', bad.rows.every((r) => Number.isFinite(r.pred)) &&
    bad.rows[0].pred === f15.rows[0].pred)
}

// ---- utils/indicators: RSI edge case, daily volatility by timeframe -----------------
{
  const { calcRSI, dailyVolPct } = await import(src('utils/indicators.ts'))
  eq('rsi: a perfectly flat series is neutral (50), not overbought', calcRSI(Array(30).fill(100)), 50)
  eq('rsi: only gains is still 100', calcRSI(Array.from({ length: 30 }, (_, i) => 100 + i)), 100)
  eq('rsi: only losses is still 0', calcRSI(Array.from({ length: 30 }, (_, i) => 100 - i)), 0)
  // Alternating +1% / -1%: per-bar sd is 1%, whatever the timeframe.
  const alt = Array.from({ length: 41 }, (_, i) => (i % 2 ? 101 : 100))
  const sd15 = dailyVolPct(alt) / Math.sqrt(96)
  near('vol: 15m default keeps the 96-bar day', dailyVolPct(alt, 15), sd15 * Math.sqrt(96), 1e-9)
  near('vol: 1h candles scale by sqrt(24)', dailyVolPct(alt, 60), sd15 * Math.sqrt(24), 1e-9)
  near('vol: 1D candles are already daily', dailyVolPct(alt, 1440), sd15, 1e-9)
  near('vol: 1W candles scale down by sqrt(7)', dailyVolPct(alt, 10080), sd15 / Math.sqrt(7), 1e-9)
  eq('vol: no returns is zero, not NaN', dailyVolPct([100]), 0)
}

// ---- signal scanner: market-wide sentiment word (Neural Net ring) ------------------
{
  const { avgScore100, sentimentWord, toScale100, SIGNAL_CUTOFF } = await import(src('features/signals/sentiment.ts'))
  eq('sentiment: no markets is no average', avgScore100([]), null)
  eq('sentiment: no average reads Scanning', sentimentWord(null), 'Scanning')
  eq('sentiment: -100..100 maps onto 0..100', avgScore100([-100, 100, 0]), 50)
  // The audit case: an average of 45 while no market is a SELL must not read Bearish.
  const flat = [-10, -10, -10]
  ok('sentiment: scores inside the dead zone are all WAIT', flat.every((v) => Math.abs(v) <= SIGNAL_CUTOFF))
  eq('sentiment: average 45 of WAIT calls reads Neutral', sentimentWord(avgScore100(flat)), 'Neutral')
  eq('sentiment: just past the BUY cut-off reads Bullish', sentimentWord(toScale100(SIGNAL_CUTOFF + 1)), 'Bullish')
  eq('sentiment: just past the SELL cut-off reads Bearish', sentimentWord(toScale100(-SIGNAL_CUTOFF - 1)), 'Bearish')
  eq('sentiment: exactly on the cut-off is still Neutral', sentimentWord(toScale100(SIGNAL_CUTOFF)), 'Neutral')
}

// ---- assistant: actions it can take in the app --------------------------------------
{
  const { parseActions, localCommand, isCommand, hideTagsWhileStreaming, appGuide } = await import(src('features/chat/actions.ts'))
  const markets = new Set(['sol', 'btc', 'eth', 'gold', 'pepe', 'xauusd'])
  const isMarket = (s) => markets.has(s.toLowerCase())
  const p = parseActions('SOL looks strong.\n\n[[open:SOL]]\n[[learn:rsi]]\n[[tab:signals]]\n[[tab:nowhere]]\n[[open:SOL]]')
  eq('assistant: tags stripped from the text', p.text, 'SOL looks strong.')
  eq('assistant: actions parsed in order, duplicates and unknown tabs dropped',
    JSON.stringify(p.actions), JSON.stringify([{ kind: 'open', arg: 'SOL' }, { kind: 'learn', arg: 'rsi' }, { kind: 'tab', arg: 'signals' }]))
  eq('assistant: a half-written tag is hidden while streaming', hideTagsWhileStreaming('Opening SOL.\n[[op'), 'Opening SOL.\n')
  eq('assistant: "open SOL" opens the market', JSON.stringify(localCommand('open SOL', isMarket)), JSON.stringify({ kind: 'open', arg: 'sol' }))
  eq('assistant: "take me to the signals" opens the tab', JSON.stringify(localCommand('take me to the signals', isMarket)), JSON.stringify({ kind: 'tab', arg: 'signals' }))
  eq('assistant: "show me the BTC chart" opens BTC', JSON.stringify(localCommand('show me the BTC chart', isMarket)), JSON.stringify({ kind: 'open', arg: 'btc' }))
  eq('assistant: "open the learning guide for fvg" opens that guide', JSON.stringify(localCommand('open the learning guide for fvg', isMarket)), JSON.stringify({ kind: 'learn', arg: 'fvg' }))
  eq('assistant: "go to settings" opens Settings', localCommand('please go to settings', isMarket)?.arg, 'settings')
  eq('assistant: a question is not a command ("show me why BTC dropped")', localCommand('show me why BTC dropped', isMarket), null)
  eq('assistant: an unknown thing is not a command', localCommand('open the pod bay doors', isMarket), null)
  ok('assistant: isCommand recognises commands only', isCommand('take me to signals') && !isCommand('what is RSI?'))
  const g = appGuide(['rsi', 'fvg'])
  ok('assistant: the guide lists every tab and the topic ids', ['home', 'radar', 'signals', 'settings'].every((t) => g.includes('- ' + t + ' (')) && g.includes('rsi, fvg'))
}

// ---- self-learning: "edge proven" needs more than luck ------------------------------
{
  const { edgeProven, STRATS } = await import(src('features/selflearn/strategy.ts'))
  const st = STRATS.scalp
  ok('proven: fewer than 15 trades is never proven', !edgeProven({ n: 10, winRate: 0.6, avgR: 0.5 }, [], st).proven)
  ok('proven: 15 test trades at +0.1R (the old rule passed this) is not proven',
    !edgeProven({ n: 15, winRate: 0.45, avgR: 0.1 }, [], st).proven)
  ok('proven: 60 test trades at +0.5R is proven', edgeProven({ n: 60, winRate: 0.5, avgR: 0.5 }, [], st).proven)
  const strong = { n: 40, winRate: 0.5, avgR: 0.45 }
  ok('proven: a borderline test record passes on its own', edgeProven(strong, [], st).proven)
  ok('proven: live losses can take it away', !edgeProven(strong, Array(30).fill(-1.05), st).proven)
  ok('proven: live wins can earn it', edgeProven({ n: 15, winRate: 0.45, avgR: 0.1 }, Array(30).fill(2.2), st).proven)
}

// ---- server bot: "is it on track?" ---------------------------------------------------
{
  const { onTrack, phi, calibration, clustered, CAL_NEED } = await import(src('features/selflearn/onTrack.ts'))
  near('ontrack: phi(0) = 0.5', phi(0), 0.5)
  near('ontrack: phi(1.96) ≈ 0.975', phi(1.96), 0.975, 1e-3)
  near('ontrack: phi is symmetric', phi(-1.2) + phi(1.2), 1, 1e-9)
  const day = 86_400_000
  const H4 = 4 * 3_600_000
  const mk = (p, r, exit, bar = 0) => ({ p, r, t: bar * H4, exit })
  eq('ontrack: nothing yet is "early"', onTrack([], [], 0, day).verdict, 'early')
  // Honest 55% calls, 1:1.5 bracket: 55 wins of +1.5R, 45 losses of −1R per 100, one per candle.
  const honest = (k, off = 0) => Array.from({ length: k }, (_, i) => mk(0.55, i % 20 < 11 ? 1.5 : -1, i % 20 < 11 ? 'tp' : 'sl', off + i))
  const good = onTrack(honest(200), honest(200, 200), 0, 20 * day)
  eq('ontrack: honest probabilities and a real edge are on track', good.verdict, 'on-track')
  near('ontrack: calibration gap of honest 55% calls is 0', good.cal.gap, 0, 1e-9)
  ok('ontrack: edge interval clears zero', good.edge.lo > 0, good.edge.lo)
  eq('ontrack: calibration reached needs no more days', good.days.cal, 0)
  // The 5m explore record: predicted ~53%, won ~20%, stops at −1.65R.
  const bad = Array.from({ length: 100 }, (_, i) => (i % 5 === 0 ? mk(0.53, 1.8, 'tp', i) : mk(0.53, -1.65, 'sl', i)))
  const b = onTrack(bad, [], 0, 25 * day)
  eq('ontrack: the old 5m record is off track', b.verdict, 'off-track')
  ok('ontrack: it names the oversized stops', b.reasons.some((r) => r.includes('stop-outs')), b.reasons)
  ok('ontrack: it names the dishonest probabilities', b.reasons.some((r) => r.includes('off by 33')), b.reasons)
  // Pace: 40 outcomes in 2 days → (385 − 40) / 20 per day = 18 days.
  eq('ontrack: days left at the pace so far', onTrack([], honest(40), 0, 2 * day).days.cal, Math.ceil((CAL_NEED - 40) / 20))
  eq('ontrack: no pace before a day has passed', onTrack([], honest(40), 0, day / 2).days.cal, null)
  eq('ontrack: buckets split on 0.5', calibration([mk(0.48, 1), mk(0.52, -1)]).map((x) => x.n), [1, 1])
  // Correlated candles: on each of 8 candles all 20 markets win or all lose together.
  const herd = Array.from({ length: 160 }, (_, i) => { const c = Math.floor(i / 20); return mk(0.47, c % 2 ? 1.5 : -1, c % 2 ? 'tp' : 'sl', c) })
  const cw = clustered(herd, (x) => (x.r > 0 ? 1 : 0))
  eq('ontrack: 160 outcomes moving together on 8 candles are worth 8', [cw.n, cw.bars, cw.eff], [160, 8, 8])
  eq('ontrack: unrelated outcomes keep their full count', clustered(honest(100), (x) => (x.r > 0 ? 1 : 0)).eff, 100)
  eq('ontrack: no range from fewer than 10 candles', cw.se, null)
  const hr = onTrack([], herd, 0, 2 * day)
  eq('ontrack: a herd of same-candle outcomes is still too early', [hr.verdict, hr.cal.eff, hr.cal.n], ['early', 8, 160])
  ok('ontrack: it says the outcomes moved together', hr.reasons.some((r) => r.includes('moved together')), hr.reasons)
  // One market-wide day: 40 real winners on one candle plus 30 ordinary losers do not prove an edge.
  const day1 = [...Array.from({ length: 40 }, () => mk(0.6, 1.5, 'tp', 0)), ...Array.from({ length: 30 }, (_, i) => mk(0.5, -0.4, 'signal', i + 1))]
  const d1 = onTrack(day1, [], 0, 6 * day)
  ok('ontrack: one big candle cannot make it on track', d1.verdict !== 'on-track' && d1.edge.lo < 0, [d1.verdict, d1.edge.lo, d1.edge.eff])
  ok('ontrack: the edge interval widens when trades cluster', d1.edge.hi - d1.edge.lo > 2 * 1.96 * Math.sqrt(day1.reduce((s, x) => s + (x.r - d1.edge.meanR) ** 2, 0) / 69 / 70), d1.edge)
}

// ---- server bot: strategy study and news study ------------------------------------------
{
  const S = await import(src('features/selflearn/study.ts'))
  eq('study: not a report', [S.normalizeStudy(null), S.normalizeStudy({ filters: {} }), S.normalizeStudy('x')], [null, null, null])
  const sum = (mean, n = 50, lo = mean - 0.1, hi = mean + 0.1) => ({ n, eff: n / 2, mean, lo, hi, win: 0.3, pf: 1.4, maxDdR: 10 })
  const raw = {
    generatedAt: 5, data: { markets: 24, from: 1, to: 2 },
    filters: { covered: 100, from: 3, variants: [
      { id: 'f1', label: 'F1 alone', all: { taken: sum(0.15), rejected: { n: 0, mean: null }, falsePositives: 70, missed: 0, helps: false }, holdout: { taken: sum(0.1, 10) } },
      { id: 'f1+c6', label: 'F1 + C6 model', all: { taken: sum(0.19), rejected: sum(0.12), falsePositives: 30, missed: 15, helps: false }, holdout: { taken: sum(0.35, 5) } },
      { label: 'no id' },
    ] },
    exits: [
      { id: 'A', kind: 'f1', n: 3610, all: sum(0.155), vsA: null, giveback: { avgMfeR: 1.44, avgGivebackR: 1.23, reached1R: 1371, reached1RLost: 321 }, exits: { trail: 1263, signal: 2114, sl: 233 } },
      { id: 'B-trail3', kind: 'trail', n: 3610, all: sum(0.056), vsA: { mean: -0.099, lo: -0.155, hi: -0.043, better: false, worse: true }, giveback: {}, exits: {} },
    ],
    regimes: { share: { 'weak-bear': 0.24, 'strong-bull': 0.13 }, strategies: [{ id: 'f1', regimes: { 'weak-bear': sum(0.01, 322), 'strong-bull': sum(0.19, 898) } }] },
    correlation: [{ symbol: 'ETHUSDT', windows: 663, median: 0.85, p10: 0.73, p90: 0.91, strongShare: 0.94, changedShare: 0.3, decoupledShare: 0.02, beta: 1.1, downBeta: 1.15 }, { nope: 1 }],
    live: { strategies: [{ strategy: 'ml', n: 1087, candles: 59, days: 11, byTrade: sum(0.169), byCandle: sum(0.078, 59, -0.171, 0.327) }], real: [{ id: '113', symbol: 'INJUSDT', strategy: 'f1', exit_reason: 'signal', mfe_r: '1.37', mae_r: '-0.03', r: '0.16' }, { id: 1 }] },
  }
  const st = S.normalizeStudy(JSON.stringify(raw))
  eq('study: variants with an id; F1 + C6 rejected kept', [st.filters.variants.map((v) => v.id), st.filters.variants[1].rejected.mean, st.filters.variants[1].missed], [['f1', 'f1+c6'], 0.12, 15])
  eq('study: exits, worse flagged, exit reasons most first', [st.exits.length, st.exits[1].vsA.worse, st.exits[0].exits[0]], [2, true, ['signal', 2114]])
  eq('study: missing giveback is zeros, not a crash', st.exits[1].giveback, { avgMfeR: 0, avgGivebackR: 0, reached1R: 0, reached1RLost: 0 })
  eq('study: regimes in market order', [st.regimes.share.map(([k]) => k), st.regimes.strategies[0].cells.map(([k]) => k)], [['strong-bull', 'weak-bear'], ['strong-bull', 'weak-bear']])
  eq('study: correlation rows need a symbol', st.correlation.map((c) => [c.symbol, c.downBeta]), [['ETHUSDT', 1.15]])
  eq('study: real trades parsed from strings, junk dropped', st.live.real.map((t) => [t.id, t.mfeR, t.r]), [[113, 1.37, 0.16]])
  near('study: profit given back = best − result', S.givenBack(st.live.real[0]), 1.21)
  eq('study: given back is never negative', S.givenBack({ mfeR: 0.2, r: 0.5 }), 0)
  eq('study: no live part without the database', S.normalizeStudy({ ...raw, live: null }).live, null)

  eq('news study: not one', [S.normalizeNewsStudy(null), S.normalizeNewsStudy({ grid: 'x' })], [null, null])
  const ns = S.normalizeNewsStudy({
    generatedAt: 1, releases: 594, evaluated: 1251, rejected: 1056, chosen: 'continue', liveMode: 'continue', rule: { minZ: 2 },
    grid: [{ mode: 'continue', minZ: 2, design: sum(0.086, 127), test: sum(-0.227, 68) }, { mode: 'x' }],
    base: sum(-0.3, 1251), byCategory: { cpi: sum(-0.3, 60) }, byAsset: { BTCUSDT: sum(-0.19, 88) }, byRegime: {},
  })
  eq('news study: grid rows need a mode and z; groups flattened', [ns.grid.length, ns.groups.map((g) => g.group + ':' + g.key), ns.minZ], [1, ['category:cpi', 'asset:BTCUSDT'], 2])
  const sig = S.normalizeSignals([
    { event_time: '2026-11-12T13:30:00Z', asset: 'BTCUSDT', category: 'cpi', side: 1, reason: 'big move', z60: 2.4, net_pct: '0.5' },
    { event_time: '2026-11-13T13:30:00Z', asset: 'ETHUSDT', category: 'ppi', side: 0, reason: 'ordinary', z60: 0.4, net_pct: null },
    { event_time: 'never', side: 1 },
    { event_time: '2026-11-13T13:30:00Z', side: 2 },
  ])
  eq('news signals: newest first, traded or not, junk dropped', sig.map((x) => [x.asset, x.side, x.netPct]), [['ETHUSDT', 0, null], ['BTCUSDT', 1, 0.5]])
  eq('news signals: not an array', S.normalizeSignals({ x: 1 }), [])

  const M = await import(src('features/selflearn/marketContext.ts'))
  const mc = M.normalizeContext({ v: 1, t: 9, regime: { regime: 'weak-bear', why: 'below', volume: 'fading' }, btc: {}, corr: { SOLUSDT: { '4h': { r: 0.9, beta: 1.3, downBeta: 1.5, decoupled: true, group: 'strong' } } }, gold: {} })
  eq('context: volume note, downside beta and own move', [mc.volume, mc.coins[0].corr['4h'].downBeta, mc.coins[0].corr['4h'].decoupled], ['fading', 1.5, true])
  const old = M.normalizeContext({ v: 1, t: 9, regime: { regime: 'weak-bear', why: 'below' }, btc: {}, corr: { SOLUSDT: { '4h': { r: 0.9 } } }, gold: {} })
  eq('context: older snapshots have no volume / downside beta', [old.volume, old.coins[0].corr['4h'].downBeta, old.coins[0].corr['4h'].decoupled], [null, null, false])
}

// ---- server bot: strategy ledger ----------------------------------------------------
{
  const L = await import(src('features/selflearn/ledger.ts'))
  const H = 3_600_000
  // A long from 100, stop 98 (1R = 2), out at 104 by its exit rule after 24 h: +2R gross.
  const t = { strategy: 'f1', kind: 'shadow', symbol: 'BTCUSDT', side: 1, entry: 100, exit: 104, dist: 2, bar: 0, openedAt: 4 * H, closedAt: 28 * H, exitReason: 'signal', rRecorded: 1.93 }
  near('ledger: gross R', L.grossR(t), 2)
  // Moderate: (0.05% + 0.05%) × 100 / 2 = 0.05R fees, (0.02% + 0.02%) × 50 = 0.02R slippage.
  const fund = [{ t: 8 * H, rate: 0.0001 }, { t: 16 * H, rate: 0.0002 }, { t: 24 * H, rate: -0.0001 }, { t: 32 * H, rate: 0.0005 }]
  const c = L.tradeCost(t, L.PROFILES[0], fund)
  near('ledger: moderate fees in R', c.feeR, 0.05, 1e-12)
  near('ledger: moderate slippage in R', c.slipR, 0.02, 1e-12)
  // Settlements at 8, 16, 24 h are inside (4 h, 28 h]: 0.0002 × 50 = 0.01R paid by a long.
  near('ledger: real funding over the hold, paid by a long', c.fundingR, 0.01, 1e-12)
  eq('ledger: funding known when the history covers the trade', c.known, true)
  eq('ledger: history that stops before the exit is not trusted', L.fundingSum(fund.slice(0, 1), 4 * H, 28 * H).known, false)
  near('ledger: a short receives it', L.tradeCost({ ...t, side: -1, exit: 96 }, L.PROFILES[0], fund).fundingR, -0.01, 1e-12)
  const d = L.tradeCost(t, L.PROFILES[0], undefined)
  near('ledger: no history → 0.01% per 8 h (24 h = 0.03% × 50 = 0.015R)', d.fundingR, 0.015, 1e-12)
  eq('ledger: and it says so', d.known, false)
  const tp = L.tradeCost({ ...t, strategy: 'ml', exitReason: 'tp' }, L.PROFILES[0], fund)
  near('ledger: a model take-profit fills as maker under moderate', tp.feeR + tp.slipR, (0.0005 + 0.0002 + 0.0002) * 50, 1e-12)
  const st = L.tradeCost(t, L.PROFILES[2], fund)
  near('ledger: stress = 0.15% slippage both legs, double funding', [st.slipR, st.fundingR].reduce((a, x) => a + x), 0.0030 * 50 + 0.02, 1e-12)
  const p = L.perf([1, -1, -1, 2, -0.5])
  eq('ledger: perf', [p.n, p.win, p.totalR, p.maxDdR], [5, 0.4, 0.5, 2])
  near('ledger: profit factor', p.pf, 3 / 2.5)
  eq('ledger: all winners have no profit factor', L.perf([1, 2]).pf, null)
  // Two strategies; real F1 trade from an older row (mode 'trend'), junk dropped.
  const real = L.fromReal([
    { symbol: 'ETHUSDT', mode: 'trend', side: 1, entry: 10, exit: 9.4, initial_sl: 9.4, sl: 9.8, bar_time: '2026-11-01T00:00:00Z', opened_at: '2026-11-01T04:00:05Z', closed_at: '2026-11-02T04:00:00Z', exit_reason: 'sl', r_multiple: -1.04, fees_usd: 0.6, risk_usd: 30, slippage_bps: 3 },
    { symbol: 'X', side: 1, entry: null },
  ])
  eq('ledger: real rows parsed, junk dropped, old trend rows are F1', [real.length, real[0].strategy], [1, 'f1'])
  near('ledger: the initial stop is 1R', real[0].dist, 0.6, 1e-12)
  const sh = L.fromShadow([
    { symbol: 'BTCUSDT', strategy: null, side: -1, entry: 100, exit: 97, sl: 102, interval: '4h', bar_time: '2026-11-01T00:00:00Z', closed_at: '2026-11-01T12:00:00Z', exit_reason: 'tp', r_net: 1.4 },
    { symbol: 'BTCUSDT', strategy: 'c2', side: -1, entry: 100, exit: 102, sl: 102, interval: '4h', bar_time: '2026-11-01T04:00:00Z', closed_at: '2026-11-01T12:00:00Z', exit_reason: 'sl', r_net: -1.07 },
  ])
  eq('ledger: shadow without a strategy is the model; enters at the candle close', [sh[0].strategy, sh[0].openedAt], ['ml', Date.parse('2026-11-01T04:00:00Z')])
  const led = L.buildLedger([...real, ...sh], {})
  eq('ledger: one row per strategy, by id', led.map((x) => x.id), ['c2', 'f1', 'ml'])
  const f1 = led.find((x) => x.id === 'f1')
  eq('ledger: counts, long/short split', [f1.real, f1.shadow, f1.long.n, f1.short.n], [1, 0, 1, 0])
  near('ledger: real fees in R from the exchange', f1.actual.feeR, 0.02)
  near('ledger: real entry slippage in R', f1.actual.slipR, 0.0003 * 10 / 0.6, 1e-12)
  // A real trade's prices are its fills: no modelled slippage, so only stress's double funding costs more.
  near('ledger: no modelled slippage on a real trade', L.tradeCost(real[0], L.PROFILES[2], undefined).slipR, 0)
  ok('ledger: real trade — moderate = conservative > stress', Math.abs(f1.profiles.moderate.totalR - f1.profiles.conservative.totalR) < 1e-12 && f1.profiles.conservative.totalR > f1.profiles.stress.totalR, f1.profiles)
  const c2 = led.find((x) => x.id === 'c2')
  ok('ledger: shadow trade — each harsher profile costs more', c2.profiles.moderate.totalR > c2.profiles.conservative.totalR && c2.profiles.conservative.totalR > c2.profiles.stress.totalR, c2.profiles)
  near('ledger: portfolio dollars = R × $75', f1.profiles.moderate.usd, f1.profiles.moderate.totalR * 75, 1e-9)
  eq('ledger: no funding history counted as unknown', f1.fundingKnown, 0)
}

// ---- server bot: strategy audit ------------------------------------------------------
{
  const A = await import(src('features/selflearn/audit.ts'))
  eq('audit: not a report', [A.normalizeAudit(null), A.normalizeAudit({ x: 1 }), A.normalizeAudit('nope')], [null, null, null])
  const s = { n: 100, eff: 40, mean: 0.1, lo: -0.05, hi: 0.25, pf: 1.3, maxDdR: 9 }
  const rep = A.normalizeAudit(JSON.stringify({
    generatedAt: 5, data: { markets: 24, from: 1, to: 2 }, rules: ['r1', 3],
    strategies: [
      { id: 'f1', name: 'F1', verdict: 'watch', why: ['✓ a'], flags: ['b'], trades: 100, markets: 24, marketsPositive: 15, profiles: { moderate: s, conservative: s, stress: { ...s, mean: -0.02 } }, dev: s, holdout: s, holdoutSeen: false, live: { n: 2 }, years: { 2024: s }, regimes: { 'bull-calm': s, unknown: s }, neighbours: 0.7, costPerTrade: 0.05, replication: { matched: 3, backtestOnly: 0, liveOnly: 1 } },
      { id: 'zz', verdict: 'maybe' },
      { id: 'c2', verdict: 'retire', profiles: {} },
    ],
  }))
  eq('audit: strategies with a known verdict only', rep.strategies.map((x) => x.id), ['f1', 'c2'])
  eq('audit: header', [rep.generatedAt, rep.markets, rep.rules], [5, 24, ['r1']])
  const f1 = rep.strategies[0]
  eq('audit: summaries, regimes without unknown, holdout sealed', [f1.profiles.stress.mean, f1.regimes.map((x) => x[0]), f1.holdoutSeen, f1.live.n, f1.live.mean], [-0.02, ['bull-calm'], false, 2, null])
  eq('audit: missing parts are empty, holdout counts as seen', [rep.strategies[1].profiles.moderate.n, rep.strategies[1].holdoutSeen, rep.strategies[1].replication], [0, true, null])
}

// ---- server bot: market context -----------------------------------------------------
{
  const M = await import(src('features/selflearn/marketContext.ts'))
  eq('context: not a snapshot', [M.normalizeContext(null), M.normalizeContext({ regime: { regime: 'moon' } }), M.normalizeContext('x')], [null, null, null])
  const tf = (dir, close) => ({ dir, close, roc20: 1, rsi14: 55, er30: 0.3, atrPct: 1.2, atrRank: 0.6, volRatio: 1 })
  const c = M.normalizeContext(JSON.stringify({
    v: 1, t: 9, regime: { regime: 'weak-bear', why: 'below' },
    btc: { '15m': tf('flat', 1), '1h': tf('down', 1), '4h': { dir: 'sideways', close: 1 } },
    corr: {
      TRXUSDT: { '4h': { r: -0.1, prev: 0.2, beta: -0.1, changed: false, group: 'independent' } },
      ETHUSDT: { '4h': { r: 0.92, prev: 0.84, beta: 1.2, changed: true, group: 'strong' }, '1h': { r: 0.9, group: 'odd' } },
      XRPUSDT: {},
    },
    changes: [{ symbol: 'ETHUSDT', tf: '4h', from: 0.84, to: 0.92, z: 3 }, { symbol: 'X' }],
    gold: { h4: tf('up', 4082), h1: null, levels: { prevDayHigh: 4100, prevDayLow: 4050, high20d: 4200, low20d: 3900 }, dxy: { last: 102.3, change5: 0.4, change20: 0.1, dir: 'up' }, bill13w: null, yield10y: { last: 4.86, dir: 'sideways' }, goldDxyCorr: 0.19, btcGoldCorr: 'x' },
    btcVsGold: 'opposite', errors: ['^IRX: timeout', 3],
  }))
  eq('context: regime and timeframes; a broken one is dropped', [c.regime, c.why, Object.keys(c.btc)], ['weak-bear', 'below', ['15m', '1h']])
  eq('context: coins by 4h correlation, strongest first; no data last', c.coins.map((x) => x.symbol), ['ETHUSDT', 'TRXUSDT', 'XRPUSDT'])
  eq('context: an unknown group is null, the change kept', [c.coins[0].corr['1h'].group, c.coins[0].corr['4h'].changed], [null, true])
  eq('context: changes need a symbol and both values', c.changes.length, 1)
  eq('context: gold parts', [c.gold.h4.dir, c.gold.levels.high20d, c.gold.dxy.dir, c.gold.yield10y, c.gold.btcGoldCorr, c.btcVsGold, c.errors], ['up', 4200, 'up', null, null, 'opposite', ['^IRX: timeout']])
  eq('context: groups on 4h', M.corrGroups(c.coins, '4h'), { strong: 1, moderate: 0, independent: 1 })
}

// ---- server bot: news trading intelligence -------------------------------------------
{
  const N = await import(src('features/selflearn/newsIntel.ts'))
  const H = 3_600_000
  const ev = (time, category, o = {}) => ({ time, category, title: category.toUpperCase(), source: 'ff', impact: 'High', forecast: null, actual: null, previous: null, revisedPrevious: null, surprise: null, decision: null, unit: null, ...o })
  // NFP and the unemployment rate at one time are one event; the row with the surprise names it.
  const g = N.groupEvents([ev(10 * H, 'nfp', { title: 'Unemployment Rate' }), ev(10 * H, 'nfp', { title: 'Non-Farm', surprise: 100, forecast: 65, actual: 165 }), ev(20 * H, 'cpi')])
  eq('news: one event per category and time, the headline row kept', [g.length, g[0].title, g[0].surprise], [2, 'Non-Farm', 100])
  eq('news: reliability bands', [0, 3, 10, 30, 80].map(N.reliability), ['none', 'anecdotal', 'weak', 'moderate', 'usable'])
  const m = N.meanCI([1, 2, 3, 4].map((v, i) => ({ v, g: i })))
  eq('news: no interval under 5 events', [m.mean, m.lo], [2.5, null])
  ok('news: an interval with enough events', N.meanCI(Array.from({ length: 30 }, (_, i) => ({ v: i % 3, g: i }))).lo != null)
  // Reactions per category.
  const evs = Array.from({ length: 10 }, (_, i) => ev(i * 100 * H, 'cpi', { surprise: i % 2 ? 0.2 : -0.1 }))
  const re = evs.flatMap((e, i) => [
    { time: e.time, asset: 'BTCUSDT', horizon: 60, ret: i % 2 ? 1.2 : -0.8, z: i % 2 ? 3 : -2.5, range: 2 },
    { time: e.time, asset: 'XAUUSDT', horizon: 60, ret: 0.1, z: 0.5, range: 0.3 },
  ])
  const cr = N.categoryReactions(evs, re)[0]
  eq('news: reactions per release', [cr.events, cr.assets.BTCUSDT[60].n, cr.assets.BTCUSDT[60].bigShare, cr.assets.BTCUSDT[60].upShare], [10, 10, 1, 0.5])
  near('news: mean absolute move', cr.assets.BTCUSDT[60].absRet.mean, 1.0)
  near('news: surprise and BTC move line up', cr.surpriseCorr, 1, 1e-9)
  // Attribution needs evidence, not just timing.
  const t = (o) => ({ key: 'k', strategy: 'ml', kind: 'shadow', symbol: 'ETHUSDT', side: 1, entryTime: 100 * H + H, r: 1, ...o })
  const a1 = N.attribute(t(), evs, re, [])
  eq('news: with the 3σ rise, entered after → news-driven', [a1.kind, a1.event?.time], ['news', 100 * H])
  eq('news: against the move → not news', N.attribute(t({ side: -1 }), evs, re, []).kind, 'none')
  eq('news: after a quiet release → not news', N.attribute(t({ entryTime: 0 + H }), evs, re.map((r) => ({ ...r, z: 0.5 })), []).kind, 'none')
  ok('news: and it says why', /no evidence/.test(N.attribute(t({ entryTime: H }), evs, re.map((r) => ({ ...r, z: 0.5 })), []).why))
  const ctx = [{ time: 0, regime: 'strong-bull', btcDir4h: 'up' }]
  eq('news: a trend strategy with the regime and news → mixed', N.attribute(t({ strategy: 'f1' }), evs, re, ctx).kind, 'mixed')
  eq('news: trend strategy far from news → trend', N.attribute(t({ strategy: 'f1', entryTime: 50 * H }), evs, re, ctx).kind, 'trend')
  eq('news: an alt with BTC → btc', N.attribute(t({ entryTime: 50 * H }), evs, re, ctx).kind, 'btc')
  // Win chance is shrunk toward the base rate.
  const w = N.winChance(3, 3, 0.4)
  ok('news: 3 of 3 is not 100%', w.p < 0.6 && w.raw === 1 && w.lo < w.p && w.hi > w.p, w)
  // Performance per category: trades from the release to 24 h after.
  const trades = [t(), t({ key: 'b', entryTime: 100 * H + 30 * H, r: -1 }), t({ key: 'c', entryTime: 300 * H + 2 * H, r: -0.5, side: -1 })]
  const pf = N.categoryPerformance(evs, trades, re)[0]
  eq('news: trades within 24 h only, events with trades counted', [pf.trades, pf.eventsWithTrades, pf.wins, pf.losses, pf.long.n, pf.short.n, pf.reliability], [2, 2, 1, 1, 1, 1, 'anecdotal'])
  // Comparable events: same regime first.
  const next = ev(2000 * H, 'cpi', { surprise: 0.3 })
  const comps = N.comparables(next, [...evs, next], re, [{ time: 0, regime: 'weak-bear', btcDir4h: 'down' }, { time: 500 * H, regime: 'weak-bull', btcDir4h: 'up' }], 'weak-bull', 3)
  eq('news: comparables, same regime first, then same surprise sign', comps.map((c) => [c.event.time / H, c.sameRegime, c.sameSurprise]), [[900, true, true], [700, true, true], [500, true, true]])
}

// ---- server bot: model calibration study ---------------------------------------------
{
  const E = await import(src('features/selflearn/mlEval.ts'))
  eq('mleval: not a study', [E.normalizeMlEval(null), E.normalizeMlEval({ candidates: [] }), E.normalizeMlEval('x')], [null, null, null])
  const v = E.normalizeMlEval(JSON.stringify({ t: 5, n: 470, warmup: 50, better: null, verdict: 'No alternative…', candidates: [
    { id: 'cell', label: 'Live', all: { n: 420, logLoss: 0.669, ece: 0.093, auc: 0.62 }, long: { meanP: 0.48, winRate: 0.4 }, short: {}, vsLive: { mean: 0, lo: 0, hi: 0 }, taken: { n: 304, meanR: 0.12 } },
    { label: 'no id' },
    { id: 'raw', all: { logLoss: 'x' }, vsLive: { mean: 0.008, lo: -0.002, hi: 0.019 } },
  ] }))
  eq('mleval: candidates with an id, scores parsed', [v.candidates.map((c) => c.id), v.candidates[0].long.meanP, v.candidates[1].all.logLoss, v.candidates[1].label, v.candidates[1].taken.n], [['cell', 'raw'], 0.48, null, 'raw', 0])
  eq('mleval: header', [v.n, v.warmup, v.better, v.verdict], [470, 50, null, 'No alternative…'])
}

// ---- server bot: daily and weekly reports ---------------------------------------------
{
  const R = await import(src('features/selflearn/reports.ts'))
  const day = (d, o = {}) => ({ v: 1, day: d, events: [{ time: 1, category: 'nfp', title: 'NFP', surprise: 100, btc1h: { ret: -1.2, z: -3.4 }, gold1h: null }, { title: 'no time' }], regime: { start: 'weak-bull', end: 'weak-bear', changes: 1, snapshots: 6 }, btc: 'down', gold: 'up', corrChanges: [{}, {}], strategies: [{ strategy: 'c2', n: 5, real: 0, wins: 0, sumR: -7.5, avgR: -1.5 }, { n: 2 }], model: { n: 10, meanP: 0.5, winRate: 0.4, brier: 0.24 }, news: { trades: 1, sumR: 1.4, wins: 1 }, wins: 1, losses: 5, errors: { count: 2, top: [{ msg: 'x', n: 2 }] }, anomalies: ['a'], investigate: ['b', 3], ...o })
  const list = R.normalizeDaily({ latest: day('2026-11-07'), history: [day('2026-11-05'), day('2026-11-07', { wins: 9 }), { day: 'bad' }] })
  eq('reports: newest first, one per day, the latest wins, junk dropped', list.map((d) => [d.day, d.wins]), [['2026-11-07', 1], ['2026-11-05', 1]])
  const d = list[0]
  eq('reports: day parts', [d.events.length, d.events[0].btc1h.z, d.events[0].gold1h, d.corrChanges, d.strategies.length, d.investigate], [1, -3.4, null, 2, 1, ['b']])
  eq('reports: nothing stored', R.normalizeDaily(null), [])
  const w = R.normalizeWeekly({ v: 1, week: { from: '2026-11-01', to: '2026-11-07', days: 7 }, previous: null, strategies: [{ strategy: 'f1', n: 3, sumR: 1, avgR: 0.33, prevN: 0, prevSumR: 0, prevAvgR: null }], model: { n: 40, brier: 0.24, prevN: 0, prevBrier: null }, regimes: { 'weak-bear': 5, 'weak-bull': 2 }, events: 4, errors: 1, anomalies: 2 })
  eq('reports: week', [w.from, w.previous, w.strategies[0].prevAvgR, w.regimes, w.model.prevBrier], ['2026-11-01', null, null, [['weak-bear', 5], ['weak-bull', 2]], null])
  eq('reports: not a week', R.normalizeWeekly({}), null)
}

// ---- server bot: status bar ------------------------------------------------------------
{
  const B = await import(src('features/selflearn/botStatus.ts'))
  const now = 1_000_000_000
  const base = { now, positions: 2, strategies: [{ id: 'f1', state: 'live' }, { id: 'c6', state: 'shadow' }, { id: 'x1', state: 'probation' }], todayR: [0.5, -0.1] }
  const s = B.botStatus({ ...base, heartbeat: { t: now - 15_000, mode: 'hybrid' } })
  eq('status: ok, live / probation / paper, positions, today', [s.health, s.ageS, s.live, s.probation, s.shadow, s.positions, s.todayN], ['ok', 15, ['f1'], ['x1'], 1, 2, 2])
  near('status: today R', s.todayR, 0.4)
  eq('status: a hand-over gap is not down', B.botStatus({ ...base, heartbeat: { t: now - 6 * 60_000 } }).health, 'handover')
  eq('status: over 20 min or never is down', [B.botStatus({ ...base, heartbeat: { t: now - 30 * 60_000 } }).health, B.botStatus({ ...base, heartbeat: null }).health], ['down', 'down'])
  eq('status: age text', [B.ageText(12), B.ageText(240), B.ageText(3 * 3600)], ['12 s', '4 min', '3 h'])
}

// ---- signals: trust line -----------------------------------------------------------------
{
  const T = await import(src('features/signals/trust.ts'))
  eq('trust: no record', T.recordText(null, 'Scanner'), 'Scanner: no graded calls yet')
  eq('trust: too few', T.recordText({ rate: 0.6, wins: 3, losses: 2, expired: 1, n: 5 }, 'Scanner'), 'Scanner: 3 of 5 reached target (too few to judge)')
  eq('trust: enough', T.recordText({ rate: 0.55, wins: 22, losses: 18, expired: 3, n: 40 }, 'Strong calls'), 'Strong calls: 55% (22 of 40 reached target)')
  const now = 100 * 3_600_000
  const plans = [
    { symbol: 'BTCUSDT', t: now - 3_600_000, side: 'LONG', status: 'paper', strategy: 'trend', strategyId: 'f1' },
    { symbol: 'ETHUSDT', t: now - 3_600_000, side: 'SHORT', status: 'skipped', strategy: 'ml' },
    { symbol: 'SOLUSDT', t: now - 20 * 3_600_000, side: 'LONG', status: 'opened', strategy: 'ml' },
    { symbol: '1000PEPEUSDT', t: now, side: 'LONG', status: 'opened', strategy: 'ml' },
  ]
  eq('trust: the bot plan on the same coin, with its audit verdict', T.botViewFor('BTCUSDT', plans, { f1: 'keep' }, now), { strategy: 'f1', side: 'LONG', status: 'paper', verdict: 'keep' })
  eq('trust: skipped and stale plans are not signals', [T.botViewFor('ETHUSDT', plans, {}, now), T.botViewFor('SOLUSDT', plans, {}, now)], [null, null])
  eq('trust: 1000-unit contracts match the coin', T.botViewFor('PEPEUSDT', plans, {}, now)?.strategy, 'ml')
}

// ---- news: calendar evidence ----------------------------------------------------------
{
  const C = await import(src('features/news/calendarEvidence.ts'))
  eq('calendar: US releases the bot follows', [C.releaseCategory('Non-Farm Employment Change', 'USD'), C.releaseCategory('Core CPI m/m', 'USD'), C.releaseCategory('CPI m/m', 'EUR'), C.releaseCategory('Building Permits', 'USD')], ['nfp', 'cpi', null, null])
  const m = C.reactionMap([{ time: 1000 * 60_000, asset: 'BTCUSDT', ret: -1.2, z: -3.4 }, { time: 1000 * 60_000, asset: 'XAUUSDT', ret: 0.3, z: 1 }, { time: 2000 * 60_000, asset: 'ETHUSDT', ret: 1, z: 1 }])
  eq('calendar: reaction matched within 5 minutes', [C.reactionFor(m, 1002 * 60_000)?.btc.ret, C.reactionFor(m, 1010 * 60_000), C.reactionFor(m, 2000 * 60_000)], [-1.2, null, null])
  const H = 3_600_000
  const ev = [
    { time: 30 * H, title: 'NFP', surprise: null, decision: null }, { time: 30 * H, title: 'Non-Farm', surprise: 100, decision: null },
    { time: 10 * H, title: 'NFP', surprise: -20, decision: null }, { time: 90 * H, title: 'future', surprise: 1, decision: null },
  ]
  const rm = C.reactionMap([{ time: 30 * H, asset: 'BTCUSDT', ret: 0.8, z: 2.5 }, { time: 10 * H, asset: 'BTCUSDT', ret: -0.4, z: -1 }])
  const h = C.releaseHistory(ev, rm, [{ time: 0, regime: 'weak-bear' }, { time: 20 * H, regime: 'weak-bull' }], 50 * H)
  eq('calendar: history newest first, one per time, surprise row kept, regime then', h.map((x) => [x.time / H, x.surprise, x.btc?.ret, x.regime]), [[30, 100, 0.8, 'weak-bull'], [10, -20, -0.4, 'weak-bear']])
  eq('calendar: summary', C.historySummary(h), { n: 2, up: 1, avgAbs: 0.6000000000000001, big: 1 })
}

// ---- server bot: request cache -------------------------------------------------------
{
  const { cachedGet } = await import(src('features/selflearn/cachedGet.ts'))
  let t = 0
  const calls = []
  const answers = {}
  const fetcher = async (p) => {
    calls.push(p)
    const a = answers[p]?.shift() ?? { ok: true, status: 200, body: [3, 1, 2] }
    if (a === 'throw') throw new Error('network')
    return { ok: a.ok, status: a.status, json: async () => a.body }
  }
  const get = cachedGet(fetcher, { ttl: 10_000, now: () => t, sleep: async () => {} })
  const [a, b] = await Promise.all([get('x'), get('x')])
  eq('cache: two cards at once share one request', calls.length, 1)
  a.sort()
  eq('cache: each gets its own array', [a, b], [[1, 2, 3], [3, 1, 2]])
  t = 5_000
  await get('x')
  eq('cache: reused within the TTL', calls.length, 1)
  t = 20_000
  await get('x')
  eq('cache: fetched again after it', calls.length, 2)
  answers.y = [{ ok: false, status: 503 }, { ok: true, status: 200, body: { v: 1 } }]
  eq('cache: a 503 is retried once', [await get('y'), calls.filter((c) => c === 'y').length], [{ v: 1 }, 2])
  answers.z = ['throw', { ok: true, status: 200, body: [1] }]
  eq('cache: a network blip is retried once', await get('z'), [1])
  answers.w = [{ ok: false, status: 404 }]
  let err = ''
  try { await get('w') } catch (e) { err = e.message }
  eq('cache: a 404 is not retried, and the error says so', [err, calls.filter((c) => c === 'w').length], ['bot records: HTTP 404', 1])
  await new Promise((r) => setTimeout(r, 0))
  await get('w')
  eq('cache: a failure is not kept', calls.filter((c) => c === 'w').length, 2)
}

// ---- onboarding tour ---------------------------------------------------------------------
{
  const O = await import(src('features/onboarding/tour.ts'))
  const mem = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) } }
  const kv = mem()
  eq('tour: shown on a first visit', O.shouldShowTour(kv), true)
  O.markTourSeen(kv)
  eq('tour: not again after it was seen', O.shouldShowTour(kv), false)
  eq('tour: a storage that throws never nags', O.shouldShowTour({ get: () => { throw new Error('blocked') }, set: () => {} }), false)
  O.markTourSeen({ get: () => null, set: () => { throw new Error('blocked') } })
  ok('tour: five steps, each with a title and a body, tabs that exist', O.TOUR.length === 5 && O.TOUR.every((s) => s.title && s.body.length > 40 && (!s.tab || ['radar', 'signals', 'selflearn', 'settings'].includes(s.tab))), O.TOUR)
  ok('tour: says it is not advice and that the bot uses demo money', /does not advise/.test(O.TOUR[0].body) && /practice money/.test(O.TOUR[3].body))
}

// ---- server bot: track record -----------------------------------------------------------
{
  const R = await import(src('features/selflearn/trackRecord.ts'))
  const H = 3_600_000
  const eqRows = [5000, 5100, 4800, 4900, 4229].map((equity, i) => ({ t: (5 - i) * H, equity }))
  const e = R.equitySummary(eqRows)
  eq('track: oldest first whatever the order, start and now', [e.start, e.now, e.curve.length, e.curve[0]], [4229, 5000, 5, 1])
  const fwd = R.equitySummary([...eqRows].map((r, i) => ({ t: i * H, equity: r.equity })))
  near('track: change', fwd.changePct, (4229 / 5000 - 1) * 100)
  near('track: worst drawdown from a running peak', fwd.maxDdPct, ((5100 - 4229) / 5100) * 100)
  eq('track: downsampled, last point kept', R.equitySummary(Array.from({ length: 1000 }, (_, i) => ({ t: i, equity: 100 + i })), 100).curve.at(-1), 1099 / 100)
  eq('track: too little history', R.equitySummary([{ t: 1, equity: 1 }]), null)
  const lines = R.strategyLines(
    [{ id: 'f1', real: 3, shadow: 1, eff: 3, recorded: { avgR: -0.49, totalR: -1.96, win: 0 } }, { id: 'ml', real: 1, shadow: 469, eff: 80, recorded: { avgR: 0.03, totalR: 14, win: 0.44 } }],
    [{ id: 'f1', verdict: 'keep', profiles: { conservative: { mean: 0.155 } } }, { id: 'c2', verdict: 'watch', profiles: { conservative: { mean: 0.036 } } }],
  )
  eq('track: every strategy from the ledger or the audit, sorted', lines.map((l) => l.id), ['c2', 'f1', 'ml'])
  eq('track: honest notes by sample size', lines.map((l) => l.note), ['no trades since the current setup started', 'only ~3 independent decisions so far: too few to judge', 'a first read, not proof'])
  eq('track: live and tested side by side', [lines[1].avgR, lines[1].historyR, lines[1].verdict], [-0.49, 0.155, 'keep'])
}

// ---- server bot: trade journal ------------------------------------------------------
{
  const J = await import(src('features/selflearn/journal.ts'))
  // An old real row (no journal columns), a new one, a shadow, an open shadow and junk.
  const real = [
    { id: 1, symbol: 'BTCUSDT', side: 1, status: 'closed', opened_at: '2026-10-31T08:00:00Z', closed_at: '2026-10-31T12:00:00Z', entry: 100, sl: 98, tp: 103, exit: 103, exit_reason: 'tp', r_multiple: 1.4, pnl_usd: 14, p_win: 0.5, ev_r: 0.1, mode: 'gated', model_id: 9, features: '{"a":1,"b":"x"}' },
    { id: 2, symbol: 'ETHUSDT', side: -1, status: 'closed', opened_at: '2026-11-01T08:00:00Z', closed_at: '2026-11-01T09:00:00Z', entry: 10, planned_entry: 10.01, sl: 10.2, tp: 9.7, exit: 10.2, exit_reason: 'sl', r_multiple: -1.05, mae_r: -1.05, mfe_r: 0.3, bars_held: 1, slippage_bps: 10, model_version: 4, model_id: 12, decision: 'P(long) 40%', mode: 'explore' },
    { id: null, symbol: 'X' },
  ]
  const shadow = [
    { id: 5, symbol: 'BTCUSDT', side: -1, status: 'closed', bar_time: '2026-10-31T20:00:00Z', interval: '4h', entry: 100, sl: 102, tp: 97, exit: 102, exit_reason: 'sl', r_net: -1.03, p_cal: 0.45, model_id: 9, reject_reason: 'EV below the bar' },
    { id: 6, symbol: 'BTCUSDT', side: 1, status: 'open', bar_time: '2026-11-01T04:00:00Z', created_at: '2026-11-01T08:01:00Z', entry: 101, sl: 99, tp: 104 },
  ]
  const rows = J.buildJournal(real, shadow, [{ id: 9, version: 2 }])
  eq('journal: unusable rows dropped, both tables merged', rows.length, 4)
  eq('journal: newest first', rows.map((r) => r.key), ['s6', 'r2', 's5', 'r1'])
  const r1 = rows.find((r) => r.key === 'r1')
  eq('journal: old rows have null journal fields', [r1.maeR, r1.mfeR, r1.barsHeld, r1.decision, r1.plannedEntry], [null, null, null, null, null])
  eq('journal: model version from bot_models when the row has none', r1.modelVersion, 2)
  eq('journal: numeric features kept, junk dropped', r1.features, { a: 1 })
  eq('journal: a row model_version wins', rows.find((r) => r.key === 'r2').modelVersion, 4)
  const s5 = rows.find((r) => r.key === 's5')
  eq('journal: shadow enters at the decision bar close', s5.openedAt, Date.parse('2026-11-01T00:00:00Z'))
  eq('journal: shadow R is after costs, p is calibrated', [s5.r, s5.pWin, s5.kind, s5.reason], [-1.03, 0.45, 'shadow', 'EV below the bar'])
  eq('journal: shadow without an interval falls back to created_at', rows.find((r) => r.key === 's6').openedAt, Date.parse('2026-11-01T08:01:00Z'))
  eq('journal: filter real', J.filterJournal(rows, { ...J.ALL, kind: 'real' }).map((r) => r.key), ['r2', 'r1'])
  eq('journal: filter wins', J.filterJournal(rows, { ...J.ALL, outcome: 'win' }).map((r) => r.key), ['r1'])
  eq('journal: filter losses + market', J.filterJournal(rows, { ...J.ALL, outcome: 'loss', symbol: 'BTCUSDT' }).map((r) => r.key), ['s5'])
  eq('journal: filter open', J.filterJournal(rows, { ...J.ALL, outcome: 'open' }).map((r) => r.key), ['s6'])
  const st = J.journalStats(rows)
  eq('journal: stats count decided trades only', [st.count, st.n, st.open, st.wins], [4, 3, 1, 1])
  near('journal: win rate', st.winRate, 1 / 3)
  near('journal: total R', st.totalR, 1.4 - 1.05 - 1.03, 1e-9)
  near('journal: avg R', st.avgR, (1.4 - 1.05 - 1.03) / 3, 1e-9)
  eq('journal: by market, most trades first', st.bySymbol.map((g) => [g.symbol, g.n, g.wins]), [['BTCUSDT', 2, 1], ['ETHUSDT', 1, 0]])
  eq('journal: empty stats are zeros', [J.journalStats([]).n, J.journalStats([]).winRate, J.journalStats([]).avgR], [0, 0, 0])
  // A trend-strategy trade: no target, no model numbers.
  const [tr7] = J.buildJournal([{ id: 7, symbol: 'BTCUSDT', side: 1, status: 'closed', opened_at: '2026-11-01T08:00:00Z', closed_at: '2026-11-02T08:00:00Z', entry: 100, sl: 104, tp: null, exit: 104, exit_reason: 'trail', r_multiple: 0.9, p_win: null, ev_r: null, mode: 'trend', model_id: null }], [], [])
  eq('journal: trend trade keeps no target and no model numbers', [Number.isNaN(tr7.tp), tr7.pWin, tr7.evR, tr7.modelId, tr7.exitReason, tr7.mode], [true, null, null, null, 'trail', 'trend'])
  eq('journal: no strategy on older rows', [r1.strategy, s5.strategy], [null, null])
  // A rule strategy's shadow (008_bot_strategies.sql): strategy id, no target, no model numbers.
  const [sf] = J.buildJournal([], [{ id: 8, symbol: 'ETHUSDT', side: 1, status: 'closed', bar_time: '2026-11-01T04:00:00Z', interval: '4h', entry: 10, sl: 9.4, tp: null, exit: 10.9, exit_reason: 'signal', r_net: 1.4, p_cal: null, strategy: 'f1', reject_reason: 'strategy f1 is in shadow' }], [])
  eq('journal: a rule strategy shadow carries its strategy', [sf.strategy, sf.kind, Number.isNaN(sf.tp), sf.pWin, sf.exitReason, sf.r], ['f1', 'shadow', true, null, 'signal', 1.4])
}

// ---- server bot: strategies and their health ------------------------------------------
{
  const S = await import(src('features/selflearn/botStrategies.ts'))
  const rows = S.normalizeStrategies([
    { id: 'ml', name: 'Model (MLP, bracket)', priority: 2, state: 'shadow', configured: 'shadow', hasBands: false, stats: { real: 3, shadow: 120, roll30: 0.05, ddR: 1.5, maxDdR: 4 }, history: [] },
    {
      id: 'f1', name: 'F1 trend breakout (4h, long)', priority: 1, state: 'shadow', configured: 'live', since: 5, hasBands: true,
      stats: { real: 12, shadow: 31, roll30: -0.41, ddR: 9.2, maxDdR: 11, segN: 4 },
      history: [{ t: 1, from: 'live', to: 'probation', reason: 'p5' }, { t: 5, from: 'probation', to: 'shadow', reason: 'rolling 30-trade expectancy -0.41R < p1 -0.35R' }],
    },
    JSON.stringify({ id: 'x2', state: 'live', configured: 'live', stats: {} }),
    { id: 'bad', state: 'paused' },
    null,
    'not json',
  ])
  eq('strategies: in priority order, unusable rows dropped', rows.map((r) => r.id), ['f1', 'ml', 'x2'])
  const [f1, ml, x2] = rows
  eq('strategies: state, counts, rolling expectancy, drawdown', [f1.state, f1.real, f1.shadow, f1.roll30, f1.ddR, f1.maxDdR, f1.segN], ['shadow', 12, 31, -0.41, 9.2, 11, 4])
  eq('strategies: last transition', [f1.last.from, f1.last.to, f1.last.t], ['probation', 'shadow', 5])
  eq('strategies: no history, no transition; bands flag', [ml.last, ml.hasBands, f1.hasBands], [null, false, true])
  eq('strategies: no independence on older records', [f1.indep, ml.indep], [null, null])
  const [wi] = S.normalizeStrategies([{ id: 'f1', state: 'live', stats: { indep: { n: 40, candles: 12, days: 5, eff: 5, expR: 0.2, lo: -0.4, hi: 0.8 } } }])
  eq('strategies: independence carried through', wi.indep, { n: 40, candles: 12, days: 5, eff: 5, expR: 0.2, lo: -0.4, hi: 0.8 })
  eq('strategies: a broken independence record is dropped', S.normalizeStrategies([{ id: 'f1', state: 'live', stats: { indep: { n: 'x' } } }])[0].indep, null)
  eq('strategies: missing fields fall back', [x2.name, x2.real, x2.roll30, x2.priority], ['X2', 0, null, null])
  eq('strategies: eligible flag, absent in older records', [x2.eligible, x2.eligibleReason, f1.eligible], [false, null, false])
  const [c2] = S.normalizeStrategies([{ id: 'c2', state: 'shadow', configured: 'shadow', hasBands: true, eligible: true, eligibleReason: 'would qualify for live', stats: {} }])
  eq('strategies: eligible configured-shadow', [c2.state, c2.eligible, c2.eligibleReason], ['shadow', true, 'would qualify for live'])
}

// ---- server bot: model metrics ------------------------------------------------------
{
  const M = await import(src('features/selflearn/modelMetrics.ts'))
  eq('metrics: win label as learning.ts', [M.winLabel('tp', -1), M.winLabel('sl', 2), M.winLabel('time', 0.1), M.winLabel('time', 0)], [1, 0, 1, 0])
  // Confusion and its rates, by hand.
  const c = M.classify([1, 1, 0, 0, 1], [true, false, true, false, true])
  eq('metrics: confusion matrix', [c.tp, c.fp, c.tn, c.fn], [2, 1, 1, 1])
  near('metrics: accuracy', c.accuracy, 3 / 5)
  near('metrics: precision', c.precision, 2 / 3)
  near('metrics: recall', c.recall, 2 / 3)
  near('metrics: specificity', c.specificity, 1 / 2)
  near('metrics: F1', c.f1, 2 / 3)
  eq('metrics: no predicted positives: precision undefined', M.classify([1, 0], [false, false]).precision, null)
  // AUC: perfect, inverted, ties, one class.
  eq('metrics: AUC perfect ranking', M.rocAuc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1]), 1)
  eq('metrics: AUC inverted ranking', M.rocAuc([0.9, 0.8, 0.2, 0.1], [0, 0, 1, 1]), 0)
  eq('metrics: AUC all tied = 0.5', M.rocAuc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1]), 0.5)
  near('metrics: AUC by pair count', M.rocAuc([0.1, 0.4, 0.35, 0.8], [0, 0, 1, 1]), 0.75)
  eq('metrics: AUC needs both classes', M.rocAuc([0.1, 0.2], [1, 1]), null)
  // Average precision: ranks 1 (win), 2 (loss), 3 (win) -> (1 + 2/3) / 2.
  near('metrics: PR-AUC (average precision)', M.prAuc([0.9, 0.8, 0.7], [1, 0, 1]), (1 + 2 / 3) / 2)
  eq('metrics: PR-AUC perfect', M.prAuc([0.9, 0.8, 0.1], [1, 1, 0]), 1)
  near('metrics: Brier', M.brier([0.8, 0.3], [1, 0]), (0.04 + 0.09) / 2)
  near('metrics: log loss of a constant 0.5', M.logLoss([0.5, 0.5], [1, 0]), Math.log(2))
  const cal = M.calibration([0.05, 0.15, 0.12, 0.95], [0, 1, 0, 1])
  eq('metrics: calibration bins and counts', cal.bins.map((b) => b.n), [1, 2, 0, 0, 0, 0, 0, 0, 0, 1])
  near('metrics: calibration bin predicted / actual', cal.bins[1].predicted + cal.bins[1].actual, 0.135 + 0.5)
  eq('metrics: empty bin has no rates', cal.bins[5].predicted, null)
  near('metrics: ECE', cal.ece, (1 * 0.05 + 2 * Math.abs(0.135 - 0.5) + 1 * 0.05) / 4)
  // Rows: shadow label from r_gross, real from r_multiple; old rows without a strategy.
  const real = [
    { symbol: 'BTCUSDT', status: 'closed', mode: 'explore', strategy: null, closed_at: '2026-11-01T04:00:00Z', exit_reason: 'time', r_multiple: 0.4, p_win: 0.6, p_raw: 0.55, ev_r: 0.3 },
    { symbol: 'BTCUSDT', status: 'closed', mode: 'trend', strategy: null, closed_at: '2026-11-01T08:00:00Z', exit_reason: 'sl', r_multiple: -1, bars_held: 5, mae_r: -1, mfe_r: 0.5 },
    { symbol: 'ETHUSDT', status: 'open', strategy: 'f1', r_multiple: null },
  ]
  const shadow = [
    { symbol: 'ETHUSDT', status: 'closed', strategy: 'ml', closed_at: '2026-11-01T00:00:00Z', exit_reason: 'time', r_gross: 0.05, r_net: -0.03, p_cal: 0.3, p_raw: 0.35, ev_r: -0.2 },
    { symbol: 'ETHUSDT', status: 'closed', strategy: 'c6', closed_at: '2026-11-01T12:00:00Z', exit_reason: 'rule', r_net: 3, bars_held: 20, mae_r: -0.4, mfe_r: 4 },
    { symbol: 'ETHUSDT', status: 'expired', strategy: 'ml', p_cal: 0.5 },
  ]
  const sp = M.splitRows(real, shadow)
  eq('metrics: model rows, oldest first, label from gross R on paper', sp.ml.map((r) => [r.kind, r.symbol, r.y, r.p]), [['shadow', 'ETHUSDT', 1, 0.3], ['real', 'BTCUSDT', 1, 0.6]])
  eq('metrics: rule rows; an old trend trade is F1', sp.rule.map((r) => [r.strategy, r.r]), [['f1', -1], ['c6', 3]])
  const rep = M.mlReport(sp.ml)
  eq('metrics: decision threshold uses EV > 0.1R', [rep.atDecision.tp, rep.atDecision.fn], [1, 1])
  eq('metrics: at 0.5', [rep.at50.tp, rep.at50.fn], [1, 1])
  near('metrics: taken / skipped mean R', rep.takenR + rep.skippedR, 0.4 - 0.03)
  // Rule statistics.
  const rr = M.ruleReport([1, -1, 3, -1, -0.5, 2].map((r, i) => ({ kind: i % 2 ? 'real' : 'shadow', r, barsHeld: 10, maeR: -r / 2, mfeR: r })))
  eq('metrics: rule counts', [rr.trades, rr.real, rr.shadow], [6, 3, 3])
  near('metrics: rule win rate', rr.winRate, 0.5)
  near('metrics: rule avg win / loss', rr.avgWinR + rr.avgLossR, 2 - 2.5 / 3)
  near('metrics: payoff ratio', rr.payoff, 2 / (2.5 / 3))
  near('metrics: expectancy', rr.expectancy, 3.5 / 6)
  near('metrics: profit factor', rr.profitFactor, 6 / 2.5)
  eq('metrics: max drawdown in R (close order)', rr.maxDdR, 1.5)
  ok('metrics: Sharpe per trade positive', rr.sharpe > 0 && rr.sharpe < 1)
  eq('metrics: no losses, no profit factor', M.ruleReport([{ kind: 'real', r: 1, barsHeld: null, maeR: null, mfeR: null }]).profitFactor, null)
  eq('metrics: median', [M.median([3, 1, 2]), M.median([4, 1, 2, 3]), M.median([])], [2, 2.5, null])
  // Breakdown: per market and the rolling window.
  const many = Array.from({ length: 130 }, (_, i) => ({ kind: 'shadow', symbol: i % 2 ? 'BTCUSDT' : 'ETHUSDT', t: i, pRaw: null, p: i < 30 ? 0.9 : 0.4, evR: 0.2, y: i < 30 ? 0 : 1, r: 1 }))
  const mm = M.mlMetrics(many)
  eq('metrics: overall all-time vs last 100', [mm.overall.all.n, mm.overall.recent.n], [130, 100])
  eq('metrics: per market', mm.perMarket.map((m) => [m.symbol, m.all.n]), [['BTCUSDT', 65], ['ETHUSDT', 65]])
  near('metrics: recent window drops the old misses', mm.overall.recent.baseRate, 1)
  const sm = M.strategyMetrics([{ strategy: 'c2', symbol: 'A', kind: 'shadow', t: 1, r: 1 }, { strategy: 'f1', symbol: 'A', kind: 'real', t: 2, r: -1 }, { strategy: 'zz', symbol: 'B', kind: 'shadow', t: 3, r: 1 }])
  eq('metrics: strategies in research order', sm.map((s) => s.id), ['f1', 'c2', 'zz'])
  // Registry.
  const reg = M.modelRegistry([
    { id: 1, symbol: 'BTCUSDT', interval: '4h', version: 1, role: 'retired', created_at: '2026-10-30T00:00:00Z', promoted_at: '2026-10-30T00:00:00Z', gate_pass: false, holdout: { promoted: true, reason: 'no champion yet', trigger: 'initial training', challenger: { logLoss: 0.69 }, champion: null } },
    { id: 2, symbol: 'BTCUSDT', interval: '4h', version: 2, role: 'champion', created_at: '2026-10-31T00:00:00Z', promoted_at: '2026-10-31T01:00:00Z', gate_pass: true, holdout: JSON.stringify({ promoted: true, reason: 'better', challenger: { logLoss: 0.66 }, champion: { logLoss: 0.69 } }) },
    { id: 3, symbol: 'BTCUSDT', interval: '4h', version: 3, role: 'challenger', created_at: '2026-11-01T00:00:00Z', gate_pass: true, holdout: { promoted: false, reason: 'log loss not better', challenger: { logLoss: 0.67 }, champion: { logLoss: 0.66 } } },
  ])
  eq('metrics: registry champion, last promotion, counts', [reg[0].championVersion, reg[0].lastPromotion, reg[0].challengers, reg[0].promotions, reg[0].gatePass], [2, Date.parse('2026-10-31T01:00:00Z'), 3, 2, true])
  eq('metrics: latest challenger first', [reg[0].recent[0].version, reg[0].recent[0].promoted, reg[0].recent[0].challLogLoss, reg[0].recent[1].champLogLoss], [3, false, 0.67, 0.69])
}

// ---- server bot: go-live readiness --------------------------------------------------
{
  const R = await import(src('features/selflearn/readiness.ts'))
  const DAY = 86_400_000
  const H = 3_600_000
  const now = Date.parse('2027-03-01T12:30:00Z')
  near('readiness: t quantile 80% one-sided, large df ~ normal', R.tQuantile(0.8, 1e6), 0.8416, 1e-3)
  near('readiness: t quantile 80%, df 10', R.tQuantile(0.8, 10), 0.8791, 3e-3)
  near('readiness: t quantile 95%, df 30', R.tQuantile(0.95, 30), 1.6973, 3e-3)
  eq('readiness: lower bound needs 2 trades', R.meanLowerBound([1]), null)
  near('readiness: lower bound of a constant sample is its mean', R.meanLowerBound([0.5, 0.5, 0.5]), 0.5, 1e-12)
  ok('readiness: lower bound is under the mean', R.meanLowerBound([1, -1, 2, -0.5]) < 0.375)
  eq('readiness: max drawdown in R', R.maxDrawdownR([1, 1, -3, 1, -0.5]), 3)

  const hours = (n, from) => Array.from({ length: n }, (_, k) => from + k * H)
  const end = now - (now % H)
  const full = hours(15 * 24, end - 15 * 24 * H)
  eq('readiness: full hourly coverage', R.hourlyCoverage(full, now).share, 1)
  eq('readiness: under 14 days of record → unknown', R.hourlyCoverage(hours(24, end - 24 * H), now), null)
  const gappy = full.filter((t) => !(t >= end - 10 * H && t < end))
  eq('readiness: 10 missing hours of 336', R.hourlyCoverage(gappy, now).covered, 326)

  // A healthy F1 record: 9 weeks, 64 trades (winners 2R, losers -0.6R: 1 in 3 wins).
  const t0 = now - 63 * DAY
  const trades = Array.from({ length: 64 }, (_, k) => ({
    strategy: 'f1', status: 'closed', opened_at: new Date(t0 + k * DAY).toISOString(), closed_at: new Date(t0 + k * DAY + 8 * H).toISOString(),
    r_multiple: k % 3 === 0 ? 2 : -0.6, slippage_bps: 6, sl_algo_id: 100 + k,
  }))
  const base = {
    now, trades,
    errors: [{ t: new Date(now - DAY).toISOString(), level: 'error', symbol: 'XAUUSDT', msg: 'retrain failed: not enough history (120 bars)' }],
    stopEvents: [],
    equityTimes: full,
    heartbeat: now - 60_000,
    strategies: [
      { id: 'f1', state: 'live', configured: 'live', bands: { roll30P5: -0.33, ddP95: 22.1 } },
      { id: 'c6', state: 'shadow', configured: 'shadow', bands: null },
    ],
  }
  // An older row without a strategy (a different setup) never counts.
  const legacy = { strategy: null, status: 'closed', opened_at: new Date(t0 - 30 * DAY).toISOString(), closed_at: null, r_multiple: -5, slippage_bps: 90, sl_algo_id: null }
  const good = R.computeReadiness({ ...base, trades: [...trades, legacy] })
  const st = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c.status]))
  eq('readiness: a healthy record is READY (benign error ignored)', [good.ready, Object.values(st(good)).every((s) => s === 'pass')], [true, true])
  eq('readiness: only the live set counts', [good.closed, good.liveIds], [64, ['f1']])
  near('readiness: win rate shown (22 of 64)', good.winRate, 22 / 64, 1e-12)
  ok('readiness: expectancy row reports the 80% lower bound', /80% lower bound/.test(good.checks.find((c) => c.id === 'expectancy').value))
  eq('readiness: no days left once time and trades pass', good.daysLeft, 0)

  // Young record: 3 weeks, 21 trades → time, trades, expectancy pending, with estimates.
  const young = R.computeReadiness({ ...base, trades: trades.slice(43) })
  const ys = st(young)
  eq('readiness: young record pending', [young.ready, ys.weeks, ys.trades, ys.expectancy, ys.drawdown], [false, 'insufficient', 'insufficient', 'insufficient', 'insufficient'])
  const w = young.checks.find((c) => c.id === 'weeks')
  const tr = young.checks.find((c) => c.id === 'trades')
  near('readiness: weeks left estimated', w.daysLeft, 56 - (now - Date.parse(trades[43].opened_at)) / DAY, 1e-6)
  ok('readiness: trade-count days left from the rate so far', tr.daysLeft > 30 && tr.daysLeft < 50, tr.daysLeft)
  eq('readiness: overall days left is the later of the two', young.daysLeft, Math.max(w.daysLeft, tr.daysLeft))

  // Failures, one at a time.
  const losing = trades.map((t, k) => ({ ...t, r_multiple: k % 4 === 0 ? 1 : -0.5 }))
  eq('readiness: negative expectancy fails', st(R.computeReadiness({ ...base, trades: losing })).expectancy, 'fail')
  const lateSlump = trades.map((t, k) => ({ ...t, r_multiple: k < 34 ? 3 : k % 5 === 0 ? 1 : -1 }))
  eq('readiness: positive mean but last 30 under p5 fails', st(R.computeReadiness({ ...base, trades: lateSlump })).expectancy, 'fail')
  const deep = trades.map((t, k) => ({ ...t, r_multiple: k >= 20 && k < 45 ? -1 : 2 }))
  eq('readiness: drawdown over p95 fails', st(R.computeReadiness({ ...base, trades: deep })).drawdown, 'fail')
  eq(
    'readiness: no band → drawdown unknown',
    st(R.computeReadiness({ ...base, strategies: [{ id: 'zz', state: 'live', configured: 'live' }], trades: trades.map((t) => ({ ...t, strategy: 'zz' })) })).drawdown,
    'insufficient',
  )
  eq('readiness: fallback band for F1 when the record has none', st(R.computeReadiness({ ...base, strategies: [{ id: 'f1', state: 'live', configured: 'live' }] })).drawdown, 'pass')
  eq('readiness: uptime under 98% fails', st(R.computeReadiness({ ...base, equityTimes: gappy })).uptime, 'fail')
  eq('readiness: stale heartbeat fails uptime', st(R.computeReadiness({ ...base, heartbeat: now - 45 * 60_000 })).uptime, 'fail')
  eq('readiness: under 14 days of equity → uptime unknown', st(R.computeReadiness({ ...base, equityTimes: hours(48, end - 48 * H) })).uptime, 'insufficient')
  const err = (msg, ago = DAY) => ({ t: new Date(now - ago).toISOString(), level: 'error', symbol: 'BTCUSDT', msg })
  eq('readiness: a real error in 7 days fails', st(R.computeReadiness({ ...base, errors: [err('tick failed: timeout')] })).errors, 'fail')
  eq('readiness: an error older than 7 days does not count', st(R.computeReadiness({ ...base, errors: [err('tick failed: timeout', 8 * DAY)] })).errors, 'pass')
  eq('readiness: slippage over 15 bps fails', st(R.computeReadiness({ ...base, trades: trades.map((t) => ({ ...t, slippage_bps: 20 })) })).slippage, 'fail')
  eq('readiness: no slippage recorded → unknown', st(R.computeReadiness({ ...base, trades: trades.map((t) => ({ ...t, slippage_bps: null })) })).slippage, 'insufficient')
  eq('readiness: a failed stop since the start fails', st(R.computeReadiness({ ...base, stopEvents: [err('trade #9: stop could not be placed (x) — closing', 5 * DAY)] })).stops, 'fail')
  eq('readiness: a failed stop before the live record does not count', st(R.computeReadiness({ ...base, stopEvents: [err('trade #9: stop could not be placed (x) — closing', 90 * DAY)] })).stops, 'pass')
  const openNoStop = { strategy: 'f1', status: 'open', opened_at: new Date(now - H).toISOString(), closed_at: null, r_multiple: null, slippage_bps: 5, sl_algo_id: null }
  eq('readiness: an open trade without an exchange stop fails', st(R.computeReadiness({ ...base, trades: [...trades, openNoStop] })).stops, 'fail')
  eq('readiness: a just-opened trade gets a grace period', st(R.computeReadiness({ ...base, trades: [...trades, { ...openNoStop, opened_at: new Date(now - 60_000).toISOString() }] })).stops, 'pass')
  const prob = R.computeReadiness({ ...base, strategies: [{ ...base.strategies[0], state: 'probation' }] })
  eq('readiness: live strategy on probation fails, so NOT READY', [st(prob).state, prob.ready], ['fail', false])
  const none = R.computeReadiness({ ...base, trades: [], strategies: [] })
  eq('readiness: nothing yet → pending, not ready', [none.ready, st(none).weeks, st(none).state, none.winRate, none.daysLeft], [false, 'insufficient', 'insufficient', null, null])
}

// ---- assistant: the bot in its context, and the built-in analyst's bot answers ----
{
  const B = await import(src('features/chat/botContext.ts'))
  const { normalizeStrategies } = await import(src('features/selflearn/botStrategies.ts'))
  const { buildJournal } = await import(src('features/selflearn/journal.ts'))
  const { PROJECT_KNOWLEDGE, wantsProjectKnowledge } = await import(src('features/chat/projectKnowledge.ts'))
  const H = 3_600_000
  const DAY = 24 * H
  const now = Date.parse('2026-11-01T15:00:00Z')
  const iso = (t) => new Date(t).toISOString()
  const strategies = normalizeStrategies([
    { id: 'f1', name: 'F1 trend breakout', priority: 1, state: 'live', configured: 'live', hasBands: true, stats: { real: 14, shadow: 40, roll30: 0.12, expR: 0.2, ddR: 3.4, maxDdR: 6.1 }, history: [] },
    { id: 'ml', name: 'Model', priority: 5, state: 'shadow', configured: 'shadow', hasBands: false, stats: { real: 0, shadow: 300, roll30: -0.05 } },
  ])
  const closed = Array.from({ length: 14 }, (_, k) => ({
    id: 100 + k, symbol: k % 2 ? 'ETHUSDT' : 'BTCUSDT', side: 1, status: 'closed', strategy: 'f1', mode: 'trend',
    opened_at: iso(now - (k + 2) * DAY), closed_at: iso(now - k * DAY - H), entry: 100, sl: 97, tp: null, exit: 103, exit_reason: k % 3 ? 'trail' : 'signal', r_multiple: k % 3 ? 0.9 : -1.02,
  }))
  const open = { id: 200, symbol: 'SOLUSDT', side: 1, status: 'open', strategy: 'f1', mode: 'trend', opened_at: iso(now - 2 * H), closed_at: null, entry: 150, sl: 141, tp: null, exit: null, exit_reason: null, r_multiple: null }
  const shadow = [{ id: 9, symbol: 'BNBUSDT', side: -1, status: 'open', strategy: 'c2', bar_time: iso(now - 3 * H), interval: '4h', entry: 600, sl: 620, tp: null }]
  const journal = buildJournal([open, ...closed], shadow, [])
  const account = {
    account: { t: now - 30_000, venue: 'testnet', walletBalance: 5000, unrealizedPnl: 12.5, marginBalance: 5012.5, availableBalance: 4800, positions: [{ symbol: 'SOLUSDT', side: 'LONG', size: 2.5, entry: 150, mark: 151, unrealized: 2.5, leverage: 3, liquidation: 0, margin: 125, notional: 377 }], orders: [], fills: [] },
    heartbeat: { t: now - 60_000, mode: 'trend', venue: 'testnet' },
  }
  const readiness = {
    now, trades: closed.map((t) => ({ strategy: 'f1', status: 'closed', opened_at: t.opened_at, closed_at: t.closed_at, r_multiple: t.r_multiple, slippage_bps: 5, sl_algo_id: 1 })),
    errors: [], stopEvents: [], equityTimes: [], heartbeat: now - 60_000,
    strategies: [{ id: 'f1', state: 'live', configured: 'live', bands: { roll30P5: -0.33, ddP95: 22.1 } }],
  }
  const plans = [{ symbol: 'BTCUSDT', t: now - H, barClose: 1, interval: '4h', strategy: 'trend', strategyId: 'f1', side: 'LONG', entry: 70000, sl: 66000, tp: null, costR: 0.02, status: 'skipped', reasons: ['no breakout'] }]
  const events = [{ id: 1, t: iso(now - H), symbol: 'BTCUSDT', level: 'error', msg: 'tick failed: timeout' }]
  const snap = { now, account, strategies, plans, journal, events, readiness }
  const s = B.summarizeBot(snap)
  ok('botctx: heartbeat fresh and equity shown', s.includes('HEARTBEAT: 1 min ago (running') && s.includes('equity $5,012.5'), s.slice(0, 400))
  ok('botctx: strategies with state, counts, rolling expectancy and bands', s.includes('- f1 F1 trend breakout: LIVE | real 14, shadow 40 | rolling30 +0.12R') && s.includes('p5 -0.33R'))
  ok('botctx: a band-less strategy says it never moves on its own', s.includes('- ml Model: SHADOW') && s.includes('never auto-promoted'))
  ok('botctx: readiness verdict and checks', s.includes('GO-LIVE READINESS') && s.includes('NOT READY') && s.includes('Closed real trades: INSUFFICIENT'))
  ok('botctx: open trade with entry and the stop in force', s.includes('- SOLUSDT LONG [f1] entry 150 | stop in force 141 | no target (trailing stop)'))
  eq('botctx: last 10 closed real trades only', (s.match(/^- (BTC|ETH)USDT \[f1\] LONG/gm) || []).length, 10)
  ok('botctx: closed trade line has R and exit reason', s.includes('- BTCUSDT [f1] LONG -1.02R exit signal'))
  ok('botctx: open risk per side from size × distance to stop', s.includes('open risk at stops 0.45% long, 0.00% short'), s.match(/RISK:.*/)?.[0])
  ok('botctx: today counts (UTC)', s.includes('TODAY (UTC): 1 real opened, 1 real closed (-1.02R), 1 shadow trades, 1 error events'), s.match(/TODAY.*/)?.[0])
  ok('botctx: latest plan per market', s.includes('- BTCUSDT 4h LONG [f1] skipped | entry 70000 stop 66000 | no breakout'))
  ok('botctx: under the size budget', s.length <= B.BOT_CONTEXT_MAX, s.length)

  const stale = B.summarizeBot({ ...snap, account: { ...account, heartbeat: { ...account.heartbeat, t: now - 2 * H } } })
  ok('botctx: an old heartbeat reads STALE', stale.includes('STALE'))
  const noAcct = B.summarizeBot({ ...snap, account: { account: null, heartbeat: account.heartbeat, unavailable: 'not configured' } })
  ok('botctx: an unavailable account view says so and keeps the heartbeat', noAcct.includes('ACCOUNT: account view unavailable') && noAcct.includes('HEARTBEAT: 1 min ago'))
  const failed = B.summarizeBot({ now, account: null, strategies: null, plans: null, journal: null, events: null, readiness: null })
  ok('botctx: failed loaders are marked unavailable, not thrown', ['ACCOUNT: unavailable', 'STRATEGIES: unavailable', 'GO-LIVE READINESS: unavailable', 'TRADES: unavailable', 'LATEST PLANS: unavailable'].every((x) => failed.includes(x)), failed)

  // A busy day: 24 plans with long reasons and 150 trades still fit, plans cut first.
  const manyPlans = Array.from({ length: 24 }, (_, k) => ({ ...plans[0], symbol: 'M' + k + 'USDT', reasons: ['x'.repeat(200)] }))
  const manyTrades = buildJournal(Array.from({ length: 150 }, (_, k) => ({ ...closed[0], id: 1000 + k, symbol: 'VERYLONGNAME' + k + 'USDT' })), [], [])
  const big = B.summarizeBot({ ...snap, plans: manyPlans, journal: manyTrades })
  ok('botctx: busy record stays under 5k chars', big.length <= 5000, big.length)
  ok('botctx: busy record keeps the readiness verdict', big.includes('GO-LIVE READINESS'))
  ok('botctx: a tiny budget is a hard cap', B.summarizeBot({ ...snap, plans: manyPlans }, 800).length <= 800)

  // Intent of a question.
  const intents = [
    ['how is the bot doing?', 'status'], ['Ready for real money?', 'ready'], ['is the bot ready to go live', 'ready'],
    ['open trades', 'open'], ['what positions does the bot hold', 'open'], ['which strategies is the bot running', 'strategies'],
    ['why is F1 on probation?', 'strategies'], ['take profit strategy', null], ['how do I open trades on binance', null], ['analyze solana', null],
  ]
  for (const [q, want] of intents) eq('botctx: intent of "' + q + '"', B.botIntent(q), want)

  // The built-in analyst's answers.
  const ready = B.botReply('ready', snap)
  ok('botreply: readiness verdict and each check', ready[0].startsWith('Not ready for real money') && ready.some((l) => l.includes('Closed real trades')), ready)
  const op = B.botReply('open', snap)
  ok('botreply: open trades list the position and the risk', op.some((l) => l.includes('SOLUSDT LONG [f1] entry 150')) && op.some((l) => l.startsWith('Risk:')), op)
  ok('botreply: open trades exclude closed ones', !op.some((l) => l.includes(' exit ')), op)
  const st = B.botReply('strategies', snap)
  ok('botreply: strategies show live state and the rules', st.some((l) => l.includes('f1 F1 trend breakout: LIVE')) && st.some((l) => l.startsWith('F1 (live)')), st)
  const status = B.botReply('status', snap)
  ok('botreply: status has heartbeat, today, strategies and readiness', ['Heartbeat:', 'Today (utc):', 'Strategies:', 'Go-live readiness: NOT READY'].every((w) => status.some((l) => l.startsWith(w))), status)
  const none = B.botReply('strategies', null)
  ok('botreply: no records → says so, still explains the strategies', none[0].includes('not connected') && none.some((l) => l.startsWith('C6')), none)

  // One load per minute, shared by concurrent callers; failures are retried.
  let t = 0
  let n = 0
  const c = B.createCache(async () => ++n, 60_000, () => t)
  const [a1, a2] = await Promise.all([c(), c()])
  eq('botcache: concurrent callers share one load', [a1, a2, n], [1, 1, 1])
  t = 59_000
  eq('botcache: fresh value reused', await c(), 1)
  t = 61_000
  eq('botcache: reloaded after the ttl', await c(), 2)
  let fail = true
  const cf = B.createCache(async () => { if (fail) throw new Error('x'); return 'ok' }, 60_000, () => 0)
  ok('botcache: a failed load rejects', await cf().then(() => false, () => true))
  fail = false
  eq('botcache: a failure is not cached', await cf(), 'ok')

  // Site/bot knowledge: small, and sent only for site/bot questions.
  ok('knowledge: within 6k chars', PROJECT_KNOWLEDGE.length <= 6000, PROJECT_KNOWLEDGE.length)
  ok('knowledge: research numbers and the honesty note', ['+0.376R', 'PF 2.12', '+0.179R', '+0.169R', 'PF 1.45', 'Sharpe 0.72', 'TESTNET', 'No strategy guarantees profit'].every((w) => PROJECT_KNOWLEDGE.includes(w)))
  ok('knowledge: bot and site questions want it', ['how does the bot work?', 'what is F1', 'which tab has the screener', 'is it ready for real money'].every((q) => wantsProjectKnowledge(q)))
  ok('knowledge: a follow-up after a bot question wants it', wantsProjectKnowledge('and why?', 'how is the bot doing'))
  ok('knowledge: a market question does not', !wantsProjectKnowledge('analyze solana', 'what is RSI on BTC?'))
}

// ---- server bot on the charts: symbols, markers, Entry / SL / TP --------------------
{
  const { botSymbol, sameMarket, barAt, botTradeMarkers, botLevels, botOverlayKey, BOT_COLORS } = await import(
    src('features/selflearn/botChart.ts')
  )
  eq('botchart: plain Binance symbol', botSymbol('BTCUSDT'), 'BTCUSDT')
  eq('botchart: slash pair, lower case', botSymbol('eth/usdt'), 'ETHUSDT')
  eq('botchart: exchange prefix and perp suffix', botSymbol('BINANCE:SOLUSDT.P'), 'SOLUSDT')
  eq('botchart: PERP suffix and dash', botSymbol('BTC-USDTPERP'), 'BTCUSDT')
  eq('botchart: bare base gets USDT', botSymbol('btc'), 'BTCUSDT')
  eq('botchart: other quotes kept', botSymbol('XAUUSD'), 'XAUUSD')
  ok('botchart: same market across spellings', sameMarket('BTC/USDT', 'BTCUSDT'))
  ok('botchart: different markets differ', !sameMarket('ETHUSDT', 'BTCUSDT'))
  ok('botchart: empty never matches', !sameMarket('', ''))
  const H = 3_600_000
  const bars = [0, 1, 2, 3, 4, 5].map((i) => i * H)
  eq('botchart: barAt snaps into its bar', barAt(bars, 2.5 * H), 2 * H)
  eq('botchart: barAt exact open', barAt(bars, 3 * H), 3 * H)
  eq('botchart: barAt before the first bar', barAt(bars, -1), -1)
  eq('botchart: barAt after the last bar is the last bar', barAt(bars, 99 * H), 5 * H)
  const iso = (t) => new Date(t).toISOString()
  const tr = (o) => ({
    id: 1, symbol: 'BTCUSDT', side: 1, status: 'closed', opened_at: iso(1.2 * H), closed_at: iso(3.7 * H),
    entry: 100, exit: 103, sl: 98, tp: 103, exit_reason: 'tp', pnl_usd: 30, r_multiple: 1.5, p_win: 0.55, mode: 'gated', ...o,
  })
  const win = tr({})
  const loss = tr({ id: 2, side: -1, opened_at: iso(0.5 * H), closed_at: iso(2 * H), r_multiple: -1, pnl_usd: -10, exit_reason: 'sl' })
  const open = tr({ id: 3, status: 'open', opened_at: iso(4.1 * H), closed_at: null, exit: null, r_multiple: null, pnl_usd: null, exit_reason: null, entry: 105, sl: 102, tp: 110 })
  const other = tr({ id: 4, symbol: 'ETHUSDT' })
  const err = tr({ id: 5, status: 'error' })
  const old = tr({ id: 6, opened_at: iso(-5 * H), closed_at: iso(-4 * H) })
  const m = botTradeMarkers([open, win, loss, other, err, old], 'BTC/USDT', bars)
  eq('botchart: entry + exit per closed trade, entry only for open, others dropped', m.length, 5)
  eq('botchart: markers sorted and snapped to bars', m.map((x) => x.t), [0, 1, 2, 3, 4].map((i) => i * H))
  const winEntry = m.find((x) => x.t === 1 * H)
  eq('botchart: long entry is an up arrow below the bar', [winEntry.shape, winEntry.position], ['arrowUp', 'belowBar'])
  eq('botchart: winning trade is green with its R', [winEntry.color, winEntry.text], [BOT_COLORS.win, 'Bot L +1.50R'])
  const winExit = m.find((x) => x.t === 3 * H)
  eq('botchart: long exit is a down arrow above the bar', [winExit.shape, winExit.position, winExit.text], ['arrowDown', 'aboveBar', 'Exit +1.50R'])
  const lossEntry = m.find((x) => x.t === 0)
  eq('botchart: losing short is a red down arrow', [lossEntry.shape, lossEntry.color, lossEntry.text], ['arrowDown', BOT_COLORS.loss, 'Bot S -1.00R'])
  eq('botchart: open trade is cyan, labelled open', [m[4].color, m[4].text], [BOT_COLORS.open, 'Bot L open'])
  eq('botchart: no bars, no markers', botTradeMarkers([win], 'BTCUSDT', []), [])
  const L = botLevels([open, win], null, 'BTCUSDT')
  eq('botchart: open trade gives Entry / SL / TP', L.map((l) => l.title + '@' + l.price), ['Bot L entry@105', 'Bot L SL@102', 'Bot L TP@110'])
  eq('botchart: SL red, TP green', [L[1].color, L[2].color], [BOT_COLORS.loss, BOT_COLORS.win])
  const plan = { symbol: 'BTCUSDT', t: 5 * H, status: 'paper', side: 'SHORT', entry: 106, sl: 108, tp: 103 }
  eq('botchart: paper plan adds its own lines', botLevels([win], plan, 'BTCUSDT').map((l) => l.title), ['Paper entry', 'Paper SL', 'Paper TP'])
  eq('botchart: plan of the open trade is not drawn twice', botLevels([open], { ...plan, status: 'opened', tradeId: 3 }, 'BTCUSDT').length, 3)
  eq('botchart: plan whose trade closed is stale', botLevels([win], { ...plan, status: 'opened', tradeId: 1 }, 'BTCUSDT'), [])
  eq('botchart: skipped plan draws nothing', botLevels([], { ...plan, status: 'skipped' }, 'BTCUSDT'), [])
  eq('botchart: plan for another market ignored', botLevels([], { ...plan, symbol: 'ETHUSDT' }, 'BTCUSDT'), [])
  // Trend strategy: no target (tp null) → entry and the trailed stop only.
  const trend = tr({ id: 7, status: 'open', closed_at: null, exit: null, r_multiple: null, pnl_usd: null, exit_reason: null, tp: null, p_win: null, mode: 'trend' })
  eq('botchart: a trade without a target draws no TP line', botLevels([trend], null, 'BTCUSDT').map((l) => l.title), ['Bot L entry', 'Bot L SL'])
  eq('botchart: nor does a plan without one', botLevels([], { ...plan, tp: null }, 'BTCUSDT').map((l) => l.title), ['Paper entry', 'Paper SL'])
  ok('botchart: key changes when the trail raises the stop', botOverlayKey([trend], null, 'BTCUSDT') !== botOverlayKey([{ ...trend, sl: 99 }], null, 'BTCUSDT'))
  const k1 = botOverlayKey([open, other], plan, 'BTCUSDT')
  eq('botchart: key ignores other markets', botOverlayKey([open], plan, 'BTCUSDT'), k1)
  ok('botchart: key changes when a trade closes', botOverlayKey([{ ...open, status: 'closed', closed_at: iso(5 * H) }], plan, 'BTCUSDT') !== k1)
  ok('botchart: key changes with the symbol', botOverlayKey([open], plan, 'ETHUSDT') !== k1)
}

// ---- direction models: is holdout accuracy an edge? ---------------------------------
{
  const { majorityBaseline, provenEdge } = await import(src('features/ml/edge.ts'))
  eq('edge: majority baseline of 65% up labels', majorityBaseline([...Array(65).fill(1), ...Array(35).fill(0)]), 0.65)
  eq('edge: majority baseline of 30% up labels', majorityBaseline([...Array(30).fill(1), ...Array(70).fill(0)]), 0.7)
  // "Always up" in a trending window matches the baseline exactly: no edge.
  ok('edge: always guessing the trend direction is not an edge', provenEdge(0.65, 0.65, 95) <= 0)
  // Zero-skill model on 95 balanced holdout bars: how often does each rule wrongly accept it?
  let seed = 3
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let oldPass = 0, newPass = 0
  const trials = 2000
  for (let t = 0; t < trials; t++) {
    let hits = 0
    for (let i = 0; i < 95; i++) if (rnd() < 0.5) hits++
    const acc = hits / 95
    if (acc > 0.52) oldPass++
    if (provenEdge(acc, 0.5, 95) > 0) newPass++
  }
  ok('edge: the old 52% bar accepted a zero-skill model ~1/3 of the time', oldPass / trials > 0.25, oldPass / trials)
  ok('edge: the new bar accepts it ~5% of the time (one-sided 95%)', newPass / trials < 0.08, newPass / trials)
  ok('edge: a real 10-point lead over the baseline is accepted', provenEdge(0.75, 0.6, 120) > 0)
}

// ---- direction model: Brier vs the base-rate control, no look-ahead, closed bars ------
{
  const E = await import(src('features/ml/edge.ts'))
  const F = await import(src('features/ml/features.ts'))
  eq('brier: perfect and coin-flip', [E.brierScore([1, 0], [1, 0]), E.brierScore([0.5, 0.5], [1, 0])], [0, 0.25])
  eq('brier: mismatched input', E.brierScore([0.5], []), null)
  ok('brier skill: better than control > 0, worse < 0', E.brierSkill(0.2, 0.25) > 0 && E.brierSkill(0.26, 0.25) < 0)
  eq('brier skill: missing control', E.brierSkill(0.2, null), null)
  const line = E.holdoutSummary({ accuracy: 0.56, baseline: 0.6, n: 95, brier: 0.252, baseRateBrier: 0.24 })
  ok('holdout summary: names the baseline and says when there is no edge', line.includes('vs 60.0% always-guessing') && line.includes('no edge') && line.includes('do not beat'), line)
  // Leakage check: a feature row must not change when future candles are added.
  let seed = 11
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const cs = []
  for (let i = 0, p = 100; i < 160; i++) {
    const o = p, c = o * (1 + (rnd() - 0.5) * 0.02)
    cs.push({ t: i * 3_600_000, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c, v: 50 + rnd() * 50 })
    p = c
  }
  const full = F.buildDataset(cs, 3)
  const part = F.buildDataset(cs.slice(0, 100), 3)
  const same = part.every((s, i) => JSON.stringify(s.x) === JSON.stringify(full[i].x))
  ok('features: no look-ahead — rows are identical whether or not later candles exist', same && part.length > 50, part.length)
  ok('features: the label is the only thing that looks forward', part.every((s, i) => s.y === full[i].y))
  eq('features: every row has one value per feature name', full.every((s) => s.x.length === F.FEATURE_NAMES.length && s.x.every(Number.isFinite)), true)
  const last = cs[cs.length - 1].t
  eq('closed bars: the forming 1h bar is dropped', F.closedBars(cs, '1h', last + 30 * 60_000).length, cs.length - 1)
  eq('closed bars: a closed bar is kept', F.closedBars(cs, '1h', last + 3_600_000).length, cs.length)
  eq('closed bars: 4h interval', F.closedBars(cs, '4h', last + 3_600_000).length, cs.length - 1)
}

// ---- signal scanner: grading calls on stop/target, learning per indicator ----------
{
  const { advanceCall, winRate, learnedWeights, termStats, HOUR, CALL_TTL } = await import(src('features/signals/outcomes.ts'))
  const T0 = 1_700_000_000_000 - (1_700_000_000_000 % HOUR) + 30 * 60_000 // a call made at hh:30
  const mk = (dir, extra = {}) => ({ id: 'x', sym: 'BTCUSDT', dir, entry: 100, stop: dir === 'BUY' ? 97 : 103, t1: dir === 'BUY' ? 103 : 97,
    openedAt: T0, expiresAt: T0 + CALL_TTL, checkedUntil: 0, terms: {}, ...extra })
  const H1 = T0 + 30 * 60_000 // first full hour after the call
  const c = (t, l, h) => ({ t, l, h })
  // A wick before the call (same hour, started earlier) must not decide it.
  eq('outcomes: pre-entry candle ignored, later target = win',
    advanceCall(mk('BUY'), [c(H1 - HOUR, 90, 110), c(H1, 99, 103.5)], H1 + 2 * HOUR), 'win')
  eq('outcomes: candle touching stop and target = loss', advanceCall(mk('BUY'), [c(H1, 96, 104)], H1 + 2 * HOUR), 'loss')
  eq('outcomes: SELL target below = win', advanceCall(mk('SELL'), [c(H1, 96.5, 101)], H1 + 2 * HOUR), 'win')
  eq('outcomes: SELL stop above = loss', advanceCall(mk('SELL'), [c(H1, 99, 103.2)], H1 + 2 * HOUR), 'loss')
  // The still-forming candle is never used.
  eq('outcomes: forming candle not used', advanceCall(mk('BUY'), [c(H1, 99, 104)], H1 + 30 * 60_000), null)
  // Incremental: nothing decided yet, then decided by a later candle.
  const inc = mk('BUY')
  eq('outcomes: still open while levels untouched', advanceCall(inc, [c(H1, 99, 101)], H1 + HOUR), null)
  eq('outcomes: checkedUntil advances', inc.checkedUntil, H1)
  eq('outcomes: decided on a later sweep', advanceCall(inc, [c(H1, 99, 101), c(H1 + HOUR, 98, 103.1)], H1 + 2 * HOUR), 'win')
  // A gap (app closed) means the levels may have been hit unseen: expired, not guessed.
  const gap = mk('BUY'); advanceCall(gap, [c(H1, 99, 101)], H1 + HOUR)
  eq('outcomes: gap in candles -> expired', advanceCall(gap, [c(H1 + 5 * HOUR, 99, 103.5)], H1 + 6 * HOUR), 'expired')
  eq('outcomes: time limit -> expired', advanceCall(mk('BUY'), [c(H1, 99, 101)], T0 + CALL_TTL + 1), 'expired')
  // Win rate counts wins and losses; expired calls are reported, not counted.
  const done = (r, terms = {}, dir = 'BUY') => ({ ...mk(dir), terms, result: r, closedAt: 0 })
  const w = winRate([done('win'), done('loss'), done('loss'), done('expired')])
  ok('outcomes: win rate = wins / (wins + losses)', w.n === 3 && Math.abs(w.rate - 1 / 3) < 1e-12 && w.expired === 1, w)
  // Per-indicator learning.
  const base = { rsi: 25, ema: 12, bb: 18 }
  eq('learning: weights stay at defaults with too few calls', learnedWeights(base, [done('win', { rsi: 5 })]), base)
  const hist = []
  for (let i = 0; i < 40; i++) hist.push(done(i % 5 === 0 ? 'loss' : 'win', { rsi: 5 }))   // rsi-agreeing: 80% win
  for (let i = 0; i < 40; i++) hist.push(done(i % 5 === 0 ? 'win' : 'loss', { ema: 3 }))   // ema-agreeing: 20% win
  for (let i = 0; i < 40; i++) hist.push(done(i % 2 ? 'win' : 'loss', { bb: -4 }))         // bb pointed against the call
  const lw = learnedWeights(base, hist)
  ok('learning: an indicator whose calls win more gets more weight', lw.rsi > base.rsi && lw.rsi <= base.rsi * 1.5, lw)
  ok('learning: one whose calls lose gets less, never below half', lw.ema < base.ema && lw.ema >= base.ema * 0.5, lw)
  eq('learning: an indicator that disagreed with the calls is not credited', lw.bb, base.bb)
  eq('learning: term stats count only agreeing calls', termStats(hist).bb, undefined)
  eq('learning: recomputed, not ratcheted (same input, same weights)', JSON.stringify(learnedWeights(base, hist)), JSON.stringify(lw))
}

// ---- signal scanner: cool-down, expectancy, Wilson interval ----------------------
{
  const O = await import(src('features/signals/outcomes.ts'))
  const now = 10 * O.HOUR
  eq('cooldown: a market with an open call gets no second one', O.canOpenCall('BTCUSDT', [{ sym: 'BTCUSDT' }], [], now), false)
  eq('cooldown: no new call on the sweep right after one closed', O.canOpenCall('BTCUSDT', [], [{ sym: 'BTCUSDT', closedAt: now - 120_000 }], now), false)
  eq('cooldown: allowed again one 4H bar later', O.canOpenCall('BTCUSDT', [], [{ sym: 'BTCUSDT', closedAt: now - O.CALL_COOLDOWN }], now), true)
  eq('cooldown: other markets unaffected', O.canOpenCall('ETHUSDT', [{ sym: 'BTCUSDT' }], [{ sym: 'BTCUSDT', closedAt: now }], now), true)
  eq('cooldown: the newest close on the market counts', O.canOpenCall('BTCUSDT', [], [{ sym: 'BTCUSDT', closedAt: now - 9 * O.HOUR }, { sym: 'BTCUSDT', closedAt: now - O.HOUR }], now), false)
  const g = (result, t1 = 103) => ({ entry: 100, stop: 97, t1, result })
  eq('expectancy: win = T1 distance in R, loss = -1R, expired left out', [O.callR(g('win')), O.callR(g('win', 106)), O.callR(g('loss')), O.callR(g('expired'))], [1, 2, -1, null])
  eq('expectancy: mean R over decided calls', O.expectancy([g('win'), g('win'), g('loss'), g('expired')]), { meanR: 1 / 3, n: 3 })
  eq('expectancy: none decided -> null', O.expectancy([g('expired')]), null)
  const wi = O.wilson(55, 100)
  ok('wilson: 55 of 100 is roughly 45-64%', Math.abs(wi.lo - 0.452) < 0.005 && Math.abs(wi.hi - 0.644) < 0.005, wi)
  ok('wilson: 3 of 5 is wide', O.wilson(3, 5).hi - O.wilson(3, 5).lo > 0.5)
  eq('wilson: n = 0 says nothing', O.wilson(0, 0), { lo: 0, hi: 1 })
}

// ---- signals board: why, regime, freshness, plan state, ordering ---------------------
{
  const B = await import(src('features/signals/board.ts'))
  const now = 1_000_000_000
  eq('board: a fresh sweep is not stale', B.isStale(now - 60_000, now), false)
  eq('board: three missed sweeps is stale', B.isStale(now - B.STALE_MS - 1, now), true)
  eq('board: no scan time is stale', B.isStale(undefined, now), true)
  eq('board: ages', [B.ago(now - 5_000, now), B.ago(now - 240_000, now), B.ago(now - 3 * 3_600_000, now)], ['just now', '4m ago', '3h ago'])
  eq('board: top factors loudest first, tiny ones dropped',
    B.topFactors({ rsi: 4, macdCross: -12.34, ema: 0.2, whale: 7 }, 3), [
      { key: 'macdCross', label: 'MACD cross', v: -12.3 }, { key: 'whale', label: 'Whale flow', v: 7 }, { key: 'rsi', label: 'RSI', v: 4 }])
  eq('board: agreement is the share of weight pointing the call\'s way', B.agreement({ a: 30, b: -10 }, 'BUY'), 0.75)
  eq('board: agreement for a sell', B.agreement({ a: 30, b: -10 }, 'SELL'), 0.25)
  eq('board: no terms, no agreement', B.agreement(undefined, 'BUY'), null)
  const days = (f) => Array.from({ length: 60 }, (_, i) => { const c = f(i); return { h: c * 1.01, l: c * 0.99, c } })
  const up = B.regimeOf(days((i) => 100 + i)), dn = B.regimeOf(days((i) => 200 - i))
  eq('board: rising closes = daily uptrend, falling = downtrend', [up.trend, dn.trend], ['up', 'down'])
  ok('board: daily vol is ATR as % of price', up.volPct > 1.5 && up.volPct < 3, up.volPct)
  eq('board: under 50 daily bars, no regime', B.regimeOf(days((i) => 100 + i).slice(0, 40)), null)
  eq('board: buy in an uptrend is with it, sell against it, range says nothing',
    [B.withTrend('BUY', up), B.withTrend('SELL', up), B.withTrend('BUY', { trend: 'range', volPct: 1 })], [true, false, null])
  const L = { entry: 100, stop: 97, t1: 103, t2: 106 }, S = { entry: 100, stop: 103, t1: 97, t2: 94 }
  eq('board: plan state long', [99, 101.6, 103.2, 106.5, 96.9].map((px) => B.planState(L, px)), ['live', 'late', 't1', 't2', 'stopped'])
  eq('board: plan state short', [101, 98.4, 96.8, 93, 103.1].map((px) => B.planState(S, px)), ['live', 'late', 't1', 't2', 'stopped'])
  eq('board: no live price -> live', B.planState(L, undefined), 'live')
  eq('board: risk fields from the levels', B.riskFields(L), { riskPct: 3, rr1: 1, rr2: 2 })
  const sig = (sym, type, score, tier, since, risk) => ({ sym, score, master: { type }, conv: { tier }, since, plan: risk ? { entry: 100, stop: 100 - risk, t1: 100 + risk, t2: 100 + 2 * risk } : null })
  const list = [sig('w', 'WAIT', 5, 'WEAK', 9), sig('a', 'BUY', 30, 'MODERATE', 1, 3), sig('b', 'SELL', -50, 'STRONG', 2, 5), sig('c', 'BUY', 60, 'WEAK', 3, 1)]
  const order = (k) => list.slice().sort(B.compareSignals(k)).map((x) => x.sym).join('')
  eq('board: conviction first, watch-only last', order('rank'), 'bacw')
  eq('board: by score', order('score'), 'cbaw')
  eq('board: newest side first', order('fresh'), 'cbaw')
  eq('board: tightest stop first', order('risk'), 'cabw')
  const m = new Map()
  const s1 = B.trackSince(m, 'BTC', 'BUY', 1000)
  const s2 = B.trackSince(m, 'BTC', 'BUY', 121_000)
  const s3 = B.trackSince(m, 'BTC', 'SELL', 241_000)
  const s4 = B.trackSince(m, 'BTC', 'SELL', 241_000 + B.STALE_MS + 1)
  eq('board: side start kept while it holds, reset on a flip or a long gap', [s1, s2, s3, s4], [1000, 1000, 241_000, 241_000 + B.STALE_MS + 1])
}

// ---- self-learning: does it actually learn? (controlled experiment) ----------------
{
  // Plant a pattern the engine can see from price (drift regimes that persist),
  // and check it profits on its unseen 30%; on pure noise it must not.
  const { trainCore } = await import(src('features/selflearn/train.ts'))
  let seed = 5
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const market = (drift0) => {
    const out = []
    let p = 100, drift = 0
    for (let i = 0; i < 3000; i++) {
      if (i % 60 === 0) drift = (rnd() < 0.5 ? -1 : 1) * drift0
      const o = p, c = o * (1 + drift + (rnd() - 0.5) * 0.02)
      out.push({ t: i * 14_400_000, o, h: Math.max(o, c) * (1 + rnd() * 0.004), l: Math.min(o, c) * (1 - rnd() * 0.004), c, v: 100 + rnd() * 50 })
      p = c
    }
    return out
  }
  const planted = trainCore(market(0.002), 'swing').holdout
  seed = 5
  const noise = trainCore(market(0), 'swing').holdout
  ok('self-learning: finds a planted pattern and profits on unseen data', planted.n >= 30 && planted.avgR > 0.3, planted)
  ok('self-learning: makes no profit on pure noise', noise.avgR < 0.05, noise)
}

// ---- self-learning: training core (runs in a Web Worker in the app) ----------------
{
  const { trainCore } = await import(src('features/selflearn/train.ts'))
  // A seeded random walk with a slow swing, so both sides produce labelled trades.
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const cs = []
  let px = 100
  for (let i = 0; i < 1200; i++) {
    const o = px
    px = Math.max(1, px * (1 + Math.sin(i / 90) * 0.0015 + (rnd() - 0.5) * 0.012))
    const hi = Math.max(o, px) * (1 + rnd() * 0.004)
    const lo = Math.min(o, px) * (1 - rnd() * 0.004)
    cs.push({ t: 1_700_000_000_000 + i * 300_000, o, h: hi, l: lo, c: px, v: 100 + rnd() * 50 })
  }
  const a = trainCore(cs, 'scalp')
  const b = trainCore(cs, 'scalp')
  ok('selflearn: training produces labelled rows', a.rows > 500, a.rows)
  ok(
    'selflearn: both models carry weights',
    a.pair.long.w.length > 0 && a.pair.long.w.length === a.pair.short.w.length,
    a.pair.long.w.length,
  )
  ok(
    'selflearn: holdout stats are finite',
    [a.holdout.n, a.holdout.winRate, a.holdout.avgR, a.holdout.pf].every(Number.isFinite),
    a.holdout,
  )
  // The worker and the main-thread fallback must agree, so training must be deterministic.
  eq('selflearn: training is deterministic (worker = fallback)', JSON.stringify(a), JSON.stringify(b))
  // What crosses to and from the worker must survive structured cloning unchanged.
  eq('selflearn: result survives structured clone', JSON.stringify(structuredClone(a)), JSON.stringify(a))
}

// ---- chart styles: the line family (line, markers, step, area, HLC area, baseline) ----
{
  const { isLineFamily, withAlpha, closeMidpoint, createLineFamilySeries, themeLineFamilySeries } =
    await import(src('features/charts/series/lineFamily.ts'))
  const { hlcAreaView } = await import(src('features/charts/series/hlcArea.ts'))

  const family = ['line', 'linemarkers', 'stepline', 'area', 'hlcarea', 'baseline']
  ok('line family: members', family.every(isLineFamily))
  ok('line family: candles are not in it', !['candle', 'bar', 'range', ''].some(isLineFamily))

  eq('withAlpha: #rrggbb', withAlpha('#2962FF', 0.28), 'rgba(41,98,255,0.28)')
  eq('withAlpha: #rgb', withAlpha('#0f0', 1), 'rgba(0,255,0,1)')
  eq('withAlpha: #rrggbbaa drops the old alpha', withAlpha('#00E676ff', 0), 'rgba(0,230,118,0)')
  eq('withAlpha: rgb()', withAlpha('rgb(255, 23, 68)', 0.05), 'rgba(255,23,68,0.05)')
  eq('withAlpha: space-separated rgb', withAlpha(' rgb(41 98 255) ', 0.5), 'rgba(41,98,255,0.5)')
  eq('withAlpha: unknown form passes through', withAlpha('var(--primary)', 0.3), 'var(--primary)')

  const closes = [10, 14, 12, 20, 16].map((c, i) => bar(i, c + 1, c - 1, c))
  eq('midpoint: whole range', closeMidpoint(closes, 0, 4), 15)
  eq('midpoint: fractional logical ends round outwards', closeMidpoint(closes, 0.4, 1.6), 12)
  eq('midpoint: range past the data is clamped', closeMidpoint(closes, 3, 40), 18)
  eq('midpoint: no bar in view falls back to the last close', closeMidpoint(closes, 9, 12), 16)
  eq('midpoint: no bars at all', closeMidpoint([], 0, 1), null)

  // A chart that records what it was asked to add, so the options can be checked.
  // lightweight-charts v5: addSeries(definition, options); the definition names its type.
  const chart = {
    addSeries: (def, o) => ({ kind: String(def.type).toLowerCase(), o }),
    addCustomSeries: (view, o) => ({ kind: 'custom', view, o }),
  }
  const k = { primary: '#2962FF', up: '#089981', dn: '#F23645', neutral: '#868993', pline: '#999' }
  const mk = (id) => createLineFamilySeries(chart, id, k, 123)
  eq('line family: candles are left to the caller', mk('candle'), null)

  const line = mk('line')
  eq('line: plain line series', line.kind, 'line')
  eq('line: width 2 (TradingView default)', line.o.lineWidth, 2)
  eq('line: no markers, no steps', [line.o.pointMarkersVisible, line.o.lineType], [false, 0])
  eq(
    'line: primary colour, dashed price line',
    [line.o.color, line.o.priceLineStyle],
    [k.primary, 2],
  )
  eq('line with markers: a dot per bar', mk('linemarkers').o.pointMarkersVisible, true)
  eq('step line: LineType.WithSteps', mk('stepline').o.lineType, 1)

  const area = mk('area')
  eq('area: area series', area.kind, 'area')
  eq('area: line colour', area.o.lineColor, k.primary)
  eq('area: gradient from the line colour…', area.o.topColor, 'rgba(41,98,255,0.28)')
  eq('area: …to transparent', area.o.bottomColor, 'rgba(41,98,255,0)')

  const base = mk('baseline')
  eq('baseline: starts on the given base', base.o.baseValue, { type: 'price', price: 123 })
  eq(
    'baseline: green above',
    [base.o.topLineColor, base.o.topFillColor1],
    [k.up, 'rgba(8,153,129,0.28)'],
  )
  eq(
    'baseline: red below',
    [base.o.bottomLineColor, base.o.bottomFillColor2],
    [k.dn, 'rgba(242,54,69,0.28)'],
  )

  const hlc = mk('hlcarea')
  eq('hlc area: one custom series', hlc.kind, 'custom')
  eq(
    'hlc area: high green, low red, close neutral',
    [hlc.o.highLineColor, hlc.o.lowLineColor, hlc.o.closeLineColor],
    [k.up, k.dn, k.neutral],
  )
  const d = { time: 1, open: 10, high: 12, low: 9, close: 11, volume: 1, session: 'x' }
  eq(
    'hlc area: scales over the full bar, close last for the price line',
    hlc.view.priceValueBuilder(d),
    [12, 9, 11],
  )
  eq(
    'hlc area: whitespace is a bar without a close',
    [hlc.view.isWhitespace({ time: 1 }), hlc.view.isWhitespace(d)],
    [true, false],
  )
  const v = hlcAreaView()
  v.update({ bars: [] }, { lineWidth: 3 })
  ok('hlc area: defaults are a fresh copy', v.defaultOptions() !== v.defaultOptions())
  eq('hlc area: default line width', v.defaultOptions().lineWidth, 2)

  // Re-theming only ever changes colours, never the shape options.
  const applied = []
  const series = { applyOptions: (o) => applied.push(o) }
  eq('theme: candles are not re-themed here', themeLineFamilySeries(series, 'candle', k), false)
  eq('theme: step line is', themeLineFamilySeries(series, 'stepline', k), true)
  eq('theme: colours only', applied, [{ color: k.primary, priceLineColor: k.pline }])
  themeLineFamilySeries(series, 'area', { ...k, primary: '#ff0000' })
  eq('theme: area follows the new palette', applied[1].topColor, 'rgba(255,0,0,0.28)')
}

// ---- screener: technical rating, filters, presets, sorting -------------------
{
  const S = await import(src('features/screener/logic.ts'))

  // Rating thresholds (TradingView's): > .5 strong buy, > .1 buy, ≥ -.1 neutral, ≥ -.5 sell.
  eq('screener: rating 0.6 is strong buy', S.ratingOf(0.6), 'strong_buy')
  eq('screener: rating 0.5 is buy (strict >)', S.ratingOf(0.5), 'buy')
  eq('screener: rating 0.1 is neutral', S.ratingOf(0.1), 'neutral')
  eq('screener: rating -0.1 is neutral', S.ratingOf(-0.1), 'neutral')
  eq('screener: rating -0.3 is sell', S.ratingOf(-0.3), 'sell')
  eq('screener: rating -0.51 is strong sell', S.ratingOf(-0.51), 'strong_sell')
  eq('screener: no score, no rating', S.ratingOf(null), null)
  eq('screener: group score (buy − sell) / votes', S.groupScore({ buy: 3, sell: 1, neutral: 4 }), 0.25)
  eq('screener: an empty group does not score', S.groupScore({ buy: 0, sell: 0, neutral: 0 }), null)

  const mk = (closes) =>
    closes.map((c, i) => ({ t: i * 86_400_000, o: c, h: c * 1.01, l: c * 0.99, c, v: 1000 }))
  const upTrend = mk(Array.from({ length: 220 }, (_, i) => 100 * Math.pow(1.01, i)))
  const downTrend = mk(Array.from({ length: 220 }, (_, i) => 100 * Math.pow(0.99, i)))
  const up = S.computeTech(upTrend)
  const dn = S.computeTech(downTrend)
  eq('screener: steady uptrend — every MA votes buy', up.maVotes, { buy: 12, sell: 0, neutral: 0 })
  eq('screener: steady downtrend — every MA votes sell', dn.maVotes, { buy: 0, sell: 12, neutral: 0 })
  ok('screener: uptrend rates buy or strong buy', up.rating === 'buy' || up.rating === 'strong_buy', up.rating)
  ok('screener: downtrend rates sell or strong sell', dn.rating === 'sell' || dn.rating === 'strong_sell', dn.rating)
  ok('screener: uptrend RSI is high', up.rsi > 70, up.rsi)
  eq('screener: uptrend price above EMA200', S.emaRelation(upTrend.at(-1).c, up.ema200), 'above')
  near('screener: 1W performance is 7 daily bars back', up.perf1W, (Math.pow(1.01, 7) - 1) * 100, 1e-6)
  near('screener: 1M performance is 30 daily bars back', dn.perf1M, (Math.pow(0.99, 30) - 1) * 100, 1e-6)
  ok('screener: ATR% is about the bar range', up.atrPct > 1.5 && up.atrPct < 3.5, up.atrPct)
  eq('screener: oscillator group has 8 voters', S.oscillatorVotes(upTrend).length, 8)
  // A new listing: too short for the 100/200 MAs, which then do not vote.
  const young = S.computeTech(upTrend.slice(-60))
  eq('screener: MAs without enough history do not vote', young.maVotes.buy + young.maVotes.sell + young.maVotes.neutral, 8)
  eq('screener: no EMA200 on 60 bars', young.ema200, null)
  eq('screener: no candles, no rating', S.computeTech([]).rating, null)

  near('screener: absolute change from last and %', S.absChange(110, 10), 10, 1e-9)
  near('screener: absolute change for a loss', S.absChange(90, -10), -10, 1e-9)

  const tech = (rsi, score) => ({ rsi, score, rating: S.ratingOf(score), macd: 1, macdSignal: 0, macdState: 'bull', ema20: null, ema50: null, ema200: null, atrPct: 2, perf1W: 1, perf1M: 2, maVotes: { buy: 0, sell: 0, neutral: 0 }, oscVotes: { buy: 0, sell: 0, neutral: 0 } })
  const row = (base, name, pct, vol, t = null, mcap = null) => ({ sym: base + 'USDT', base, name, price: 10, pct, chg: 0, vol, mcap, tech: t })
  const rows = [
    row('BTC', 'Bitcoin', 2, 5e9, tech(55, 0.7), 1e12),
    row('ETH', 'Ethereum', -3, 2e9, tech(25, -0.6)),
    row('SOL', 'Solana', 8, 9e8, tech(75, 0.3)),
    row('PEPE', 'Pepe', -12, 4e8, null),
    row('DOGE', 'Dogecoin', 0.5, 6e8, tech(45, 0)),
  ]
  const F = S.EMPTY_FILTERS
  const bases = (rs) => rs.map((r) => r.base).join(',')
  eq('screener: no filters keep everything', S.filterRows(rows, F).length, 5)
  eq('screener: search matches ticker or name', bases(S.filterRows(rows, { ...F, q: 'eth' })), 'ETH')
  eq('screener: search by name', bases(S.filterRows(rows, { ...F, q: 'doge' })), 'DOGE')
  eq('screener: min volume', bases(S.filterRows(rows, { ...F, minVol: 1e9 })), 'BTC,ETH')
  eq('screener: change % range', bases(S.filterRows(rows, { ...F, chgMin: 0, chgMax: 5 })), 'BTC,DOGE')
  eq('screener: RSI range drops rows still computing', bases(S.filterRows(rows, { ...F, rsiMin: 40, rsiMax: 60 })), 'BTC,DOGE')
  eq('screener: rating filter, exact', bases(S.filterRows(rows, { ...F, rating: 'strong_buy' })), 'BTC')
  eq('screener: rating filter, buy or better', bases(S.filterRows(rows, { ...F, rating: 'buy_up' })), 'BTC,SOL')
  eq('screener: rating filter, sell or worse', bases(S.filterRows(rows, { ...F, rating: 'sell_down' })), 'ETH')
  ok('screener: indicator filters need indicators', S.needsTech({ ...F, rsiMax: 30 }) && !S.needsTech({ ...F, minVol: 1 }))

  eq('screener: sort by change, descending', bases(S.sortRows(rows, { key: 'pct', dir: 'desc' })), 'SOL,BTC,DOGE,ETH,PEPE')
  eq('screener: sort by change, ascending', bases(S.sortRows(rows, { key: 'pct', dir: 'asc' })), 'PEPE,ETH,DOGE,BTC,SOL')
  eq('screener: missing RSI sorts last either way (desc)', bases(S.sortRows(rows, { key: 'rsi', dir: 'desc' })), 'SOL,BTC,DOGE,ETH,PEPE')
  eq('screener: missing RSI sorts last either way (asc)', bases(S.sortRows(rows, { key: 'rsi', dir: 'asc' })), 'ETH,DOGE,BTC,SOL,PEPE')
  eq('screener: missing market cap sorts last', S.sortRows(rows, { key: 'mcap', dir: 'asc' })[0].base, 'BTC')
  eq('screener: sort by symbol', bases(S.sortRows(rows, { key: 'sym', dir: 'asc' })), 'BTC,DOGE,ETH,PEPE,SOL')
  eq('screener: sort by rating', bases(S.sortRows(rows, { key: 'rating', dir: 'desc' })), 'BTC,SOL,DOGE,ETH,PEPE')
  eq('screener: sorting does not mutate its input', bases(rows), 'BTC,ETH,SOL,PEPE,DOGE')
  eq('screener: same header flips direction', S.nextSort({ key: 'vol', dir: 'desc' }, 'vol'), { key: 'vol', dir: 'asc' })
  eq('screener: a new numeric header starts descending', S.nextSort({ key: 'vol', dir: 'asc' }, 'rsi'), { key: 'rsi', dir: 'desc' })
  eq('screener: the symbol header starts ascending', S.nextSort({ key: 'vol', dir: 'desc' }, 'sym'), { key: 'sym', dir: 'asc' })

  const base = { filters: { ...F, q: 'so', minVol: 1e6 }, sort: S.DEFAULT_SORT, preset: null }
  const os = S.applyPreset(base, 'oversold')
  eq('screener: Oversold preset = RSI < 30, lowest first, search kept', [os.filters.rsiMax, os.filters.minVol, os.filters.q, os.sort.key, os.sort.dir, os.preset], [30, 0, 'so', 'rsi', 'asc', 'oversold'])
  const g = S.applyPreset(base, 'gainers')
  eq('screener: Top gainers preset sorts change % descending', [g.filters.chgMin, g.sort.key, g.sort.dir], [0, 'pct', 'desc'])
  const losers = S.applyPreset({ ...base, filters: F }, 'losers')
  eq('screener: Top losers lists the fallers, worst first', bases(S.sortRows(S.filterRows(rows, losers.filters), losers.sort)), 'PEPE,ETH')
  const sb = S.applyPreset({ ...base, filters: F }, 'strongbuy')
  eq('screener: Strong buy preset', bases(S.sortRows(S.filterRows(rows, sb.filters), sb.sort)), 'BTC')
  eq('screener: every preset id is distinct', new Set(S.PRESETS.map((p) => p.id)).size, 6)

  const clean = S.sanitizePrefs({ filters: { q: 42, minVol: -5, chgMin: '3', rsiMax: 30, rating: 'moon' }, sort: { key: 'nope', dir: 'up' }, preset: 'oversold' })
  eq('screener: stored prefs are sanitised', clean, { filters: { ...F, rsiMax: 30 }, sort: S.DEFAULT_SORT, preset: 'oversold' })
  eq('screener: garbage in storage falls back to defaults', S.sanitizePrefs('x'), { filters: F, sort: S.DEFAULT_SORT, preset: null })
  eq('screener: valid prefs survive a round trip', S.sanitizePrefs(JSON.parse(JSON.stringify(os))), os)
}

// ---- Price-scale / navigation helpers (features/charts/scaleNavMath) ----
{
  const sn = await import(src('features/charts/scaleNavMath.ts'))
  const { tfMs } = await import(src('services/timeframe.ts'))
  eq('scale: defaults for junk', sn.cleanScalePrefs(null), { mode: 'normal', invert: false, lock: false })
  eq('scale: keeps a valid mode', sn.cleanScalePrefs({ mode: 'log', invert: true }).mode, 'log')
  eq('scale: unknown mode falls back', sn.cleanScalePrefs({ mode: 'cubic' }).mode, 'normal')
  eq('scale: lock only on the regular scale', sn.cleanScalePrefs({ mode: 'percent', lock: true }).lock, false)
  eq('scale: lock kept on regular', sn.cleanScalePrefs({ mode: 'normal', lock: true }).lock, true)
  eq(
    'scale: lightweight-charts modes',
    ['normal', 'log', 'percent', 'indexed'].map((m) => sn.LWC_SCALE_MODE[m]),
    [0, 1, 2, 3],
  )
  eq('range: nine presets', sn.RANGE_PRESETS.map((p) => p.id).join(' '), '1D 5D 1M 3M 6M YTD 1Y 5Y All')
  ok('range: every preset names a catalogue interval', sn.RANGE_PRESETS.every((p) => normalizeTf(p.tf) === p.tf))
  // Each range fits in one load (~500 bars) on its interval.
  const now = Date.UTC(2026, 9, 14, 12)
  sn.RANGE_PRESETS.forEach((p) => {
    const start = sn.rangeStartMs(p.id, now)
    if (start == null) return
    const bars = (now - start) / tfMs(tfDef(p.tf))
    ok('range: ' + p.id + ' fits one load', bars > 20 && bars <= 500, Math.round(bars))
  })
  eq('range: 1D is a day', sn.rangeStartMs('1D', now), now - 86400000)
  eq('range: All has no start', sn.rangeStartMs('All', now), null)
  const ytd = new Date(sn.rangeStartMs('YTD', now))
  ok('range: YTD starts on 1 January', ytd.getMonth() === 0 && ytd.getDate() === 1 && ytd.getFullYear() === 2026)
  const m1 = (now - sn.rangeStartMs('1M', now)) / 86400000
  ok('range: 1M is a calendar month', m1 >= 28 && m1 <= 31.1, m1)
  eq('clock: UTC', sn.utcOffsetLabel(0), 'UTC')
  eq('clock: east', sn.utcOffsetLabel(120), 'UTC+2')
  eq('clock: west', sn.utcOffsetLabel(-180), 'UTC-3')
  eq('clock: half hours', sn.utcOffsetLabel(330), 'UTC+5:30')
  eq('zoom: in keeps the right edge', sn.zoomLogicalRange({ from: 0, to: 100 }, 2, true), { from: 50, to: 100 })
  eq('zoom: out about the centre', sn.zoomLogicalRange({ from: 40, to: 60 }, 0.5, false), { from: 30, to: 70 })
  eq('zoom: never below the minimum', sn.zoomLogicalRange({ from: 0, to: 6 }, 4, true), { from: 1, to: 6 })
}

// ---- Crosshair sync across layout cells (features/charts/crosshairSyncMath) ----
{
  const { barAtOrBefore } = await import(src('features/charts/crosshairSyncMath.ts'))
  // 1h bars from 10:00 UTC; times handed over by the charts are in seconds.
  const H = 3600
  const t0 = Date.UTC(2026, 9, 14, 10) / 1000
  const hourly = [0, 1, 2, 3].map((i) => ({ t: (t0 + i * H) * 1000, c: 100 + i }))
  eq('xsync: exact bar time', barAtOrBefore(hourly, t0 + 2 * H), 2)
  eq('xsync: inside a bar maps to the bar that opened before', barAtOrBefore(hourly, t0 + 2 * H + 59 * 60), 2)
  eq('xsync: after the last bar holds the last bar', barAtOrBefore(hourly, t0 + 10 * H), 3)
  eq('xsync: before the first bar has no bar', barAtOrBefore(hourly, t0 - 1), -1)
  eq('xsync: first bar', barAtOrBefore(hourly, t0), 0)
  eq('xsync: no bars', barAtOrBefore([], t0), -1)
  eq('xsync: junk time', barAtOrBefore(hourly, NaN), -1)
  // A 15m cell hovered at 11:45 lands on the 1h cell's 11:00 bar; a 1h cell
  // hovered at 11:00 lands on the 15m cell's 11:00 bar.
  const q = Array.from({ length: 16 }, (_, i) => ({ t: (t0 + i * 900) * 1000, c: 1 }))
  eq('xsync: lower timeframe to higher', barAtOrBefore(hourly, q[7].t / 1000), 1)
  eq('xsync: higher timeframe to lower', barAtOrBefore(q, hourly[1].t / 1000), 4)
  // Millisecond remainders (range bars spaced by the second) still match.
  eq('xsync: sub-second bar times', barAtOrBefore([{ t: t0 * 1000 + 500, c: 1 }], t0), 0)
}

// ---- Chart time zone: formatter-only (features/charts/timezone) ----
{
  const tz = await import(src('features/charts/timezone.ts'))
  const { TICK } = tz
  // 2026-10-23 09:30:05 UTC, a Friday.
  const t = Date.UTC(2026, 9, 23, 9, 30, 5)
  eq('tz: UTC time tick', tz.formatTick(t, TICK.Time, 'UTC'), '09:30')
  eq('tz: UTC time-with-seconds tick', tz.formatTick(t, TICK.TimeWithSeconds, 'UTC'), '09:30:05')
  eq('tz: UTC day tick', tz.formatTick(t, TICK.DayOfMonth, 'UTC'), '23')
  eq('tz: UTC month tick', tz.formatTick(t, TICK.Month, 'UTC'), 'Oct')
  eq('tz: UTC year tick', tz.formatTick(t, TICK.Year, 'UTC'), '2026')
  eq('tz: Karachi is UTC+5', tz.formatTick(t, TICK.Time, 'Asia/Karachi'), '14:30')
  eq('tz: Karachi offset', tz.tzOffsetLabel('Asia/Karachi', t), 'UTC+5')
  eq('tz: Kolkata half hour', tz.tzOffsetLabel('Asia/Kolkata', t), 'UTC+5:30')
  // Late UTC evening is already tomorrow in Karachi: day/month/year roll over.
  const nye = Date.UTC(2026, 11, 31, 20, 0)
  eq('tz: Karachi crosses midnight', tz.formatTick(nye, TICK.DayOfMonth, 'Asia/Karachi'), '1')
  eq('tz: Karachi crosses the month', tz.formatTick(nye, TICK.Month, 'Asia/Karachi'), 'Jan')
  eq('tz: Karachi crosses the year', tz.formatTick(nye, TICK.Year, 'Asia/Karachi'), '2027')
  eq('tz: New York on summer time (EDT)', tz.formatTick(t, TICK.Time, 'America/New_York'), '05:30')
  eq('tz: New York EDT offset', tz.tzOffsetLabel('America/New_York', t), 'UTC-4')
  // US DST ended 2026-11-01 at 02:00 EDT (06:00 UTC): one hour later is EST.
  const before = Date.UTC(2026, 10, 1, 5, 59)
  const after = Date.UTC(2026, 10, 1, 6, 0)
  eq('tz: NY just before the DST change', tz.formatTick(before, TICK.Time, 'America/New_York'), '01:59')
  eq('tz: NY just after the DST change', tz.formatTick(after, TICK.Time, 'America/New_York'), '01:00')
  eq('tz: NY offset before', tz.tzOffsetMinutes('America/New_York', before), -240)
  eq('tz: NY offset after', tz.tzOffsetMinutes('America/New_York', after), -300)
  // Spring forward: 2026-03-08 02:00 EST (07:00 UTC) jumps to 03:00 EDT.
  eq('tz: NY spring forward skips 02:00', tz.formatTick(Date.UTC(2026, 2, 8, 7, 0), TICK.Time, 'America/New_York'), '03:00')
  eq('tz: UTC never shifts', tz.formatTick(after, TICK.Time, 'UTC'), '06:00')
  // The cached-offset fast path agrees with Intl across a year, DST included.
  {
    const bad = []
    for (const z of ['America/New_York', 'Australia/Sydney', 'Asia/Kolkata', 'Europe/London']) {
      const ref = new Intl.DateTimeFormat('en-GB', { timeZone: z, hourCycle: 'h23', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      for (let i = 0; i < 400; i++) {
        const ms = Date.UTC(2026, 0, 1) + i * 79_013_000 // ~22h steps, odd seconds
        const got = tz.formatTick(ms, TICK.DayOfMonth, z) + ' ' + tz.formatTick(ms, TICK.TimeWithSeconds, z)
        const want = ref.format(ms).replace(',', '')
        if (got !== want) bad.push(z + ' ' + ms + ' ' + got + ' vs ' + want)
      }
    }
    eq('tz: fast path matches Intl', bad.slice(0, 3), [])
  }

  eq('tz: crosshair, UTC', tz.formatCrosshair(Date.UTC(2026, 9, 23, 9, 30), 'UTC'), "Fri 23 Oct '26  09:30")
  eq('tz: crosshair shows seconds when present', tz.formatCrosshair(t, 'UTC'), "Fri 23 Oct '26  09:30:05")
  eq('tz: crosshair, Karachi', tz.formatCrosshair(nye, 'Asia/Karachi'), "Fri 1 Jan '27  01:00")
  eq('tz: crosshair, date only', tz.formatCrosshair(Date.UTC(2026, 9, 23), 'America/New_York', true), "Fri 23 Oct '26")

  // The lightweight-charts formatters: UTC seconds in, zone text out.
  const ny = tz.chartTzOptions(() => false, 'America/New_York')
  const sec = Math.floor(t / 1000)
  eq('tz: timeFormatter takes UTC seconds', ny.localization.timeFormatter(sec), "Fri 23 Oct '26  05:30:05")
  eq('tz: tickMarkFormatter takes UTC seconds', ny.timeScale.tickMarkFormatter(sec, TICK.Time), '05:30')
  // Daily bars keep their UTC session date in any zone (no "22 Oct 20:00").
  const nyDaily = tz.chartTzOptions(() => true, 'America/New_York')
  const day = Date.UTC(2026, 9, 23) / 1000
  eq('tz: daily bar crosshair is the UTC date', nyDaily.localization.timeFormatter(day), "Fri 23 Oct '26")
  eq('tz: daily day tick is the UTC date', nyDaily.timeScale.tickMarkFormatter(day, TICK.DayOfMonth), '23')
  eq('tz: intraday day tick is the zone date', ny.timeScale.tickMarkFormatter(day, TICK.DayOfMonth), '22')
  eq('tz: business-day times are dates', ny.localization.timeFormatter({ year: 2026, month: 10, day: 23 }), "Fri 23 Oct '26")
  eq('tz: string times are dates', ny.timeScale.tickMarkFormatter('2026-10-23', TICK.DayOfMonth), '23')

  eq('tz: daily timeframes', ['1m', '4h', '1d', '1w', '1M'].map((x) => tz.isDailyTf(x)), [false, false, true, true, true])
  eq('tz: junk setting falls back to the browser zone', tz.cleanTzSetting('Mars/Olympus'), 'local')
  eq('tz: a valid zone is kept', tz.cleanTzSetting('Asia/Dubai'), 'Asia/Dubai')
  eq('tz: local resolves to the browser zone', tz.resolveZone('local'), Intl.DateTimeFormat().resolvedOptions().timeZone)
  ok('tz: every menu zone is valid', tz.TZ_OPTIONS.every((o) => o.id === 'local' || tz.isValidZone(o.id)))
  for (const z of ['America/New_York', 'Europe/London', 'Asia/Karachi', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'UTC'])
    ok('tz: menu offers ' + z, tz.TZ_OPTIONS.some((o) => o.id === z))
  // The change is announced; without localStorage it still holds in memory.
  let heard = 0
  const off = tz.subscribeChartTz(() => heard++)
  tz.setChartTz('Asia/Tokyo')
  eq('tz: set + notify', [tz.getChartTzSetting(), tz.chartZone(), heard], ['Asia/Tokyo', 'Asia/Tokyo', 1])
  tz.setChartTz('Asia/Tokyo')
  eq('tz: same zone does not notify', heard, 1)
  off()
  tz.setChartTz('local')
  eq('tz: unsubscribed', heard, 1)
}

// ---- Saved chart layouts + workspace panels (features/charts/savedLayoutsMath) ----
{
  const L = await import(src('features/charts/savedLayoutsMath.ts'))
  const NS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16]
  const snap4 = {
    n: 4,
    active: 1,
    cells: [
      { sym: 'BTCUSDT', tf: '15m', style: 'candle' },
      { sym: 'ETHUSDT', tf: '1h', style: 'line' },
      { sym: 'SOLUSDT', tf: '4h', style: 'bar' },
      { sym: 'XAUUSD', tf: '1d', style: 'candle' },
    ],
    mainIndicators: [{ uid: 'iabc', type: 'ema', params: { length: 21 }, source: 'close', visible: true }],
    panelIndicators: { c2: [{ uid: 'pabc', type: 'rsi', params: {}, source: 'close', visible: true }] },
    scale: { mode: 'log', invert: true, lock: false },
  }
  // names
  eq('saved: name trimmed and folded', L.cleanLayoutName('  My   setup \n'), 'My setup')
  eq('saved: name capped at 32', L.cleanLayoutName('x'.repeat(50)).length, 32)
  eq('saved: control chars dropped', L.cleanLayoutName('a\u0000b\u0007c'), 'abc')
  eq('saved: junk name is empty', L.cleanLayoutName(null), '')
  // validation
  ok('saved: USDT pair valid', L.validSymbol('BTCUSDT'))
  ok('saved: instrument valid', L.validSymbol('XAUUSD'))
  ok('saved: junk symbol invalid', !L.validSymbol('btc<script>') && !L.validSymbol('') && !L.validSymbol(42))
  ok('saved: catalogue tf valid', L.validTimeframe('4h') && L.validTimeframe('1M'))
  ok('saved: junk tf invalid', !L.validTimeframe('7x') && !L.validTimeframe(null))
  eq('saved: bad symbol drops the cell', L.cleanSnapCell({ sym: 'nope', tf: '1h' }), null)
  eq('saved: bad tf drops only the tf', L.cleanSnapCell({ sym: 'ETHUSDT', tf: 'bogus', style: 'line' }), { sym: 'ETHUSDT', style: 'line' })
  eq('saved: unknown cell fields ignored', L.cleanSnapCell({ sym: 'ETHUSDT', tf: '1h', extra: 1 }), { sym: 'ETHUSDT', tf: '1h' })
  // snapshot
  const cs = L.cleanSnapshot(snap4, NS)
  eq('saved: snapshot round-trips', cs, snap4)
  eq('saved: unknown layout count rejected', L.cleanSnapshot({ ...snap4, n: 11 }, NS), null)
  eq('saved: active outside the layout resets to 0', L.cleanSnapshot({ ...snap4, active: 9 }, NS).active, 0)
  eq('saved: bad scale mode falls back', L.cleanSnapshot({ ...snap4, scale: { mode: 'cubic' } }, NS).scale, { mode: 'normal', invert: false, lock: false })
  eq(
    'saved: panel slots only c0..c15',
    Object.keys(L.cleanSnapshot({ ...snap4, panelIndicators: { c2: [{}], mc1: [{}], c99: [{}], c3: 'x' } }, NS).panelIndicators),
    ['c2'],
  )
  eq('saved: missing indicators are empty', L.cleanSnapshot({ n: 2, active: 0, cells: [] }, NS).mainIndicators, [])
  // list: parse / migrate / serialize
  const entry = { id: 'a1', name: 'Test', savedAt: 5, snapshot: snap4 }
  eq('saved: corrupt storage is an empty list', L.parseSavedLayouts('{oops', NS), [])
  eq('saved: null storage is an empty list', L.parseSavedLayouts(null, NS), [])
  eq('saved: v1 shape parses', L.parseSavedLayouts({ v: 1, items: [entry] }, NS).map((e) => e.name), ['Test'])
  eq('saved: bare array (unversioned) migrates', L.parseSavedLayouts([entry], NS).map((e) => e.id), ['a1'])
  eq('saved: newer version keeps parseable items', L.parseSavedLayouts({ v: 9, items: [entry], future: true }, NS).length, 1)
  const mixed = L.parseSavedLayouts(
    [entry, { ...entry, id: 'a2', name: 'test' }, { id: 'a3', name: '', snapshot: snap4 }, { id: 'a4', name: 'X', snapshot: { n: 99 } }, 7, { ...entry, id: 'a1', name: 'Other' }],
    NS,
  )
  eq('saved: duplicate names, empty names, bad snapshots dropped', mixed.map((e) => e.name), ['Test', 'Other'])
  ok('saved: duplicate id replaced', mixed[1].id !== 'a1', mixed[1].id)
  eq('saved: at most 20 kept', L.parseSavedLayouts(Array.from({ length: 30 }, (_, i) => ({ ...entry, id: 'x' + i, name: 'n' + i })), NS).length, 20)
  const ser = L.serializeSavedLayouts([entry])
  eq('saved: serialized with version', ser.v, 1)
  eq('saved: serialize/parse round-trip', L.parseSavedLayouts(JSON.parse(JSON.stringify(ser)), NS), [entry])
  // list edits
  let r = L.addSavedLayout([], '  Test ', snap4, 10, 'id1')
  eq('saved: add', [r.error, r.list.map((e) => [e.id, e.name, e.savedAt])], [null, [['id1', 'Test', 10]]])
  r = L.addSavedLayout(r.list, 'Second', snap4, 11, 'id2')
  eq('saved: newest first', r.list.map((e) => e.name), ['Second', 'Test'])
  r = L.addSavedLayout(r.list, 'TEST', { ...snap4, n: 2 }, 12, 'id3')
  eq('saved: same name overwrites in place', r.list.map((e) => [e.id, e.name, e.snapshot.n]), [['id2', 'Second', 4], ['id1', 'TEST', 2]])
  eq('saved: add refuses an empty name', L.addSavedLayout(r.list, '   ', snap4, 1, 'z').error !== null, true)
  const full = Array.from({ length: 20 }, (_, i) => ({ ...entry, id: 'f' + i, name: 'n' + i }))
  const rf = L.addSavedLayout(full, 'one more', snap4, 1, 'z')
  ok('saved: full list refuses a new name', rf.error && rf.list === full, rf.error)
  ok('saved: full list still overwrites', !L.addSavedLayout(full, 'n3', snap4, 1, 'z').error)
  let rn = L.renameSavedLayout(r.list, 'id1', ' Renamed ')
  eq('saved: rename', rn.list.map((e) => e.name), ['Second', 'Renamed'])
  rn = L.renameSavedLayout(r.list, 'id1', 'second')
  ok('saved: rename refuses a taken name', rn.error && rn.list === r.list, rn.error)
  ok('saved: rename refuses empty', L.renameSavedLayout(r.list, 'id1', '').error)
  ok('saved: rename of a missing id refused', L.renameSavedLayout(r.list, 'nope', 'x').error)
  ok('saved: rename to own name in another case', !L.renameSavedLayout(r.list, 'id1', 'test').error)
  eq('saved: delete', L.deleteSavedLayout(r.list, 'id2').map((e) => e.id), ['id1'])
  eq('saved: delete of a missing id is a no-op', L.deleteSavedLayout(r.list, 'nope').length, 2)

  // Charts-tab workspace panels
  const DEF = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT'].map((sym) => ({ sym, interval: '1h' }))
  const IVS = ['1m', '5m', '15m', '1h', '4h', '1d']
  eq('mc panels: nothing stored gives the defaults', L.parseMcPanels(null, DEF, IVS, 8), DEF)
  eq('mc panels: empty list gives the defaults', L.parseMcPanels([], DEF, IVS, 8), DEF)
  eq('mc panels: junk gives the defaults', L.parseMcPanels('x', DEF, IVS, 8), DEF)
  eq(
    'mc panels: stored panels restored in order',
    L.parseMcPanels([{ sym: 'XRPUSDT', interval: '5m' }, { sym: 'ADAUSDT', interval: '1d' }], DEF, IVS, 8),
    [{ sym: 'XRPUSDT', interval: '5m' }, { sym: 'ADAUSDT', interval: '1d' }],
  )
  eq(
    'mc panels: bad parts fall back per position',
    L.parseMcPanels([{ sym: '???', interval: '5m' }, { sym: 'ADAUSDT', interval: '7h' }, null], DEF, IVS, 8),
    [{ sym: 'BTCUSDT', interval: '5m' }, { sym: 'ADAUSDT', interval: '1h' }, { sym: 'SOLUSDT', interval: '1h' }],
  )
  eq('mc panels: beyond the defaults falls back to the first', L.parseMcPanels(Array(6).fill({ sym: 1 }), DEF, IVS, 8)[5], DEF[0])
  eq('mc panels: capped', L.parseMcPanels(Array(12).fill({ sym: 'BTCUSDT', interval: '1h' }), DEF, IVS, 8).length, 8)
  ok('mc panels: defaults are copies', L.parseMcPanels(null, DEF, IVS, 8)[0] !== DEF[0])
}

// ---------------------------------------------------------------- chart style data
{
  const { sessionKey, toCandleData, hollowCandleData, compactVol } = await import(
    src('features/charts/series/customSeries.ts')
  )
  const H = 3_600_000
  const D = 24 * H
  const mon = Date.UTC(2024, 0, 1) // a Monday
  eq('session: intraday bars group by UTC day', sessionKey(mon + 5 * H, H), '2024-01-01')
  eq('session: 4h bars group by week', sessionKey(mon + 6 * D, 4 * H), sessionKey(mon, 4 * H))
  ok('session: a new week starts on Monday', sessionKey(mon - 1, 4 * H) !== sessionKey(mon, 4 * H))
  eq('session: daily bars group by month', sessionKey(mon + 20 * D, D), '2024-01')
  eq('session: weekly bars group by year', sessionKey(mon + 60 * D, 7 * D), '2024')

  const k = (t, o, c, v = 1) => ({ t, o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c, v })
  const days = [0, 1, 2].map((i) => k(mon + i * D, 10, 11))
  eq('toCandleData: daily bars share a month session', toCandleData(days).map((d) => d.session), [
    '2024-01',
    '2024-01',
    '2024-01',
  ])
  eq('toCandleData: keeps the bar ms', toCandleData(days)[1].ms, mon + D)
  // A live update is one bar: without the bar before it, it cannot know its interval.
  eq('toCandleData: a lone live bar takes its session from prev', toCandleData([days[2]], days[1])[0].session, '2024-01')

  const up = '#0f0'
  const dn = '#f00'
  const hc = hollowCandleData(
    [k(0, 10, 12), k(60e3, 12, 11), k(120e3, 9, 10.5), k(180e3, 12, 11)],
    up,
    dn,
  )
  eq('hollow: up bar is hollow', hc[0].color, 'rgba(0,0,0,0)')
  eq('hollow: first bar coloured against its open', hc[0].borderColor, up)
  eq('hollow: down bar (close<open) is filled', hc[1].color, hc[1].borderColor)
  eq('hollow: close below previous close is down-coloured', hc[1].borderColor, dn)
  eq('hollow: rising bar under prev close is hollow but down-coloured', [hc[2].color, hc[2].borderColor], ['rgba(0,0,0,0)', dn])
  eq('hollow: falling bar above prev close is filled and up-coloured', [hc[3].color, hc[3].borderColor], [up, up])
  eq('hollow: wick follows the colour', hc[3].wickColor, up)
  eq('hollow: live bar uses prev close', hollowCandleData([k(0, 12, 11)], up, dn, k(-60e3, 9, 10))[0].borderColor, up)

  eq('compactVol: small', compactVol(0.42), '0.4')
  eq('compactVol: thousands', compactVol(3400), '3.4K')
  eq('compactVol: millions', compactVol(1_234_567), '1.2M')
}

// ---------------------------------------------------------------- forex factory day grouping
{
  const { parseFF, groupByDay } = await import(src('features/news/pro/forexFactory.ts'))
  const ev = parseFF(
    JSON.stringify([
      { title: 'CPI', country: 'USD', date: '2026-09-15T08:30:00-04:00', impact: 'High' },
      { title: 'Bank Holiday', country: 'JPY', date: '2026-09-15T00:00:00-04:00', impact: 'Holiday' },
      { title: 'Trade Balance', country: 'AUD', date: '2026-09-15T01:00:00-04:00', impact: 'Low' },
    ]),
  )
  // Expectations follow the process zone, so this holds under any TZ.
  const ymd = (d) =>
    d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  const groups = groupByDay(ev)
  const where = (t) => groups.find((g) => g.events.some((e) => e.title === t))
  eq('ff: all-day holiday keeps its FF date in any zone', ymd(where('Bank Holiday').date), '2026-09-15')
  eq('ff: all-day row leads its day', where('Bank Holiday').events[0].title, 'Bank Holiday')
  for (const e of ev.filter((x) => !x.allDay))
    eq('ff: timed row under its local day (' + e.title + ')', ymd(where(e.title).date), ymd(new Date(e.ts)))
  const starts = groups.map((g) => g.date.getTime())
  eq('ff: day groups ascend', starts, [...starts].sort((a, b) => a - b))
  eq('ff: group key matches its date', groups.every((g) => g.day === g.date.toDateString()), true)
}

// ---- auth: the once-per-session sign-in invite flag --------------------------------
{
  const { INVITED, wasInvited, markInvited } = await import(src('features/auth/invite.ts'))
  const m = new Map()
  const s = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)) }
  eq('invite: a fresh session has not been invited', wasInvited(s), false)
  // A manual open of the dialog marks the same flag the auto popup checks.
  markInvited(s)
  eq('invite: marking sets the session flag', s.getItem(INVITED), '1')
  eq('invite: after a manual open the auto popup is suppressed', wasInvited(s), true)
  const blocked = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    },
  }
  eq('invite: blocked storage never nags', wasInvited(blocked), true)
  markInvited(blocked)
  eq('invite: no storage at all never nags', wasInvited(null), true)
}

// ---- drawings: select / move / handle maths ----------------------------------------
{
  const E = await import(src('features/charts/drawings/edit.ts'))
  const sh = {
    segs: [{ x1: 0, y1: 0, x2: 100, y2: 0 }],
    fills: [],
    arcs: [],
    labels: [{ x: 200, y: 50, text: 'Note', box: true }],
    handles: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  }
  eq('edit: a click on the line hits', E.hitShape(sh, 50, 5), true)
  eq('edit: a click well off the line misses', E.hitShape(sh, 50, 20), false)
  eq('edit: a click on a boxed label hits', E.hitShape(sh, 210, 48), true)
  eq('edit: handle under the cursor', E.handleAt(sh, 97, 3), 1)
  eq('edit: no handle away from the anchors', E.handleAt(sh, 50, 0), -1)
  eq('edit: segment distance past the end', E.pointToSegment(110, 0, 0, 0, 100, 0), 10)
  const times = [100, 200, 300, 400, 500]
  eq('edit: nearest bar exact', E.nearestBar(times, 300), 2)
  eq('edit: nearest bar between', E.nearestBar(times, 340), 2)
  eq('edit: nearest bar before data', E.nearestBar(times, 0), 0)
  eq('edit: nearest bar after data', E.nearestBar(times, 999), 4)
  const pts = [
    { time: 200, price: 10 },
    { time: 300, price: 20 },
  ]
  const up = (p) => p + 5
  eq('edit: move by bars and price', E.shiftPoints(pts, 1, times, up), [
    { time: 300, price: 15 },
    { time: 400, price: 25 },
  ])
  eq('edit: fractional bar shift rounds', E.shiftPoints(pts, 1.4, times, up)[0].time, 300)
  // Past the loaded bars the shift carries on in whole bars (a target in the
  // future, history not loaded yet), keeping the shape.
  eq('edit: past the right end, in whole bars', E.shiftPoints(pts, 9, times, up), [
    { time: 1100, price: 15 },
    { time: 1200, price: 25 },
  ])
  eq('edit: past the left end too', E.shiftPoints(pts, -9, times, up)[0].time, -700)
  eq('edit: an anchor already in the future can move right', E.shiftPoints([{ time: 700, price: 1 }], 1, times, up)[0].time, 800)
  eq('edit: vertical-only drag keeps off-bar times', E.shiftPoints([{ time: 250, price: 1 }], 0, times, up), [
    { time: 250, price: 6 },
  ])
  eq('edit: unmappable price stays put', E.shiftPoints(pts, 0, times, () => null)[1].price, 20)
  eq('edit: start points are not mutated', pts[0], { time: 200, price: 10 })
}

// ---- drawings: anchors that fall between, before or after the loaded bars ----------
{
  const M = await import(src('features/charts/drawings/timeMap.ts'))
  // 4h bars (14400s apart); anchors placed on 15m land between them.
  const times = [0, 14400, 28800, 43200]
  eq('timeMap: exact bar', M.timeToLogical(times, 28800), 2)
  eq('timeMap: 15m anchor between 4h bars', M.timeToLogical(times, 14400 + 3600), 1.25)
  eq('timeMap: older than the loaded history', M.timeToLogical(times, -28800), -2)
  eq('timeMap: right of the last bar', M.timeToLogical(times, 43200 + 14400 * 3), 6)
  eq('timeMap: nothing loaded', M.timeToLogical([], 5), null)
  eq('timeMap: one bar, other time', M.timeToLogical([100], 5), null)
  eq('timeMap: logical → bar time', M.logicalToTime(times, 1.4), 14400)
  eq('timeMap: future bar time', M.logicalToTime(times, 5), 43200 + 14400 * 2)
  eq('timeMap: past bar time', M.logicalToTime(times, -1), -14400)
  eq('timeMap: round trip off-bar', M.logicalToTime(times, M.timeToLogical(times, 57600)), 57600)
}

// ---- price axis precision: minMove follows the instrument's size ------------------
{
  eq('priceFormat: BTC', priceFormatFor(77000), { type: 'price', precision: 2, minMove: 0.01 })
  eq('priceFormat: PEPE', priceFormatFor(0.00001234), { type: 'price', precision: 8, minMove: 1e-8 })
  eq('priceFormat: capped at 12', priceFormatFor(1e-15).precision, 12)
}

// ---- drawings: undo / redo history ------------------------------------------------
{
  const { createDrawingHistory } = await import(src('features/charts/drawings/history.ts'))
  const h = createDrawingHistory(3)
  h.reset('[]')
  eq('history: nothing to undo at first', h.undo(), null)
  eq('history: unchanged save is no step', h.commit('[]'), false)
  h.commit('[a]')
  h.commit('[a,b]')
  eq('history: undo returns the previous state', h.undo(), '[a]')
  eq('history: redo returns the undone state', h.redo(), '[a,b]')
  h.undo()
  h.commit('[a,c]')
  eq('history: a new change drops the redo branch', h.canRedo(), false)
  h.commit('[1]')
  h.commit('[2]')
  h.commit('[3]')
  h.undo()
  h.undo()
  h.undo()
  eq('history: capped at the limit', h.undo(), null)
  h.reset('[x]')
  eq('history: a coin switch forgets the steps', [h.canUndo(), h.canRedo()], [false, false])
}

// ---- drawings: what a click hits --------------------------------------------------
{
  const E = await import(src('features/charts/drawings/edit.ts'))
  const base = { segs: [], fills: [], arcs: [], labels: [], handles: [] }
  eq('hit: soft decoration is not grabbed', E.hitShape({ ...base, segs: [{ x1: 0, y1: 0, x2: 100, y2: 0, soft: true }] }, 50, 0), false)
  eq('hit: a main line is', E.hitShape({ ...base, segs: [{ x1: 0, y1: 0, x2: 100, y2: 0 }] }, 50, 3), true)
  const box = { ...base, fills: [{ pts: [10, 10, 90, 10, 90, 60, 10, 60], color: '' }] }
  eq('hit: inside a filled rectangle', E.hitShape(box, 50, 30), true)
  eq('hit: outside it', E.hitShape(box, 95, 30), false)
  const ring = { ...base, arcs: [{ cx: 50, cy: 50, rx: 30, ry: 20 }] }
  eq('hit: on an ellipse outline', E.hitShape(ring, 80, 50), true)
  eq('hit: far from it', E.hitShape(ring, 50, 50), false)
  eq('label: left-aligned spans to the right', E.labelSpan({ x: 100, text: 'abcd', align: 'left' }), [100, 138])
  eq('label: right-aligned spans to the left', E.labelSpan({ x: 100, text: 'abcd', align: 'right' }), [62, 100])
  const lbl = { ...base, labels: [{ x: 100, y: 20, text: 'a long caption here', box: true, align: 'left' }] }
  eq('hit: right end of a long left-aligned label', E.hitShape(lbl, 200, 20), true)
  eq('hit: empty space left of it', E.hitShape(lbl, 60, 20), false)
}

// ---- indicator maths: supertrend flip, keltner ATR, gaps, anchored VWAP -----------
{
  const M = await import(src('features/charts/indicators/math.ts'))
  const bar = (t, o, h, l, c, v = 1) => ({ t, o, h, l, c, v })
  // Flat at 100, then a bar that closes far below the lower band.
  const flat = Array.from({ length: 15 }, (_, i) => bar(i * 60000, 100, 101, 99, 100))
  const drop = flat.concat([bar(15 * 60000, 100, 100, 80, 80)])
  const st = M.supertrend(drop, 3, 1)
  eq('supertrend: flips on the bar that breaks the band', st.dir[15], -1)
  // ATR length is its own input: a different ATR length changes the bands.
  const kA = M.keltner(drop, 5, 2, 3)
  const kB = M.keltner(drop, 5, 2, 10)
  ok('keltner: ATR length is separate from the EMA length', kA.upper[15] !== kB.upper[15])
  // An interior gap carries the last value forward instead of blanking the rest.
  const gapped = M.onDefined([null, 1, 2, null, 4, 5], (v) => v.map((x) => x * 2))
  eq('onDefined: a gap does not poison later values', gapped.slice(3), [4, 8, 10])
  // Weekly anchor: Monday 2026-10-26 restarts; within the week it accumulates.
  const mon = Date.UTC(2026, 9, 26)
  const wk = [bar(mon - 86400000, 0, 10, 10, 10), bar(mon, 0, 20, 20, 20), bar(mon + 86400000, 0, 40, 40, 40)]
  eq('vwap: weekly anchor restarts on Monday', M.vwapBands(wk, 2).v, [10, 20, 30])
  eq('vwap: daily anchor restarts each day', M.vwapBands(wk, 1).v, [10, 20, 40])
  const vb = M.vwapBands(wk, 2, 1)
  eq('vwap: 1σ bands around the weekly VWAP', [vb.u[2], vb.l[2]], [40, 20])
  eq('vwap: no bands at 0σ', M.vwapBands(wk, 2, 0).u[2], null)
}

// ---- time axis: day boundaries in the chart zone ---------------------------------
{
  const Z = await import(src('features/charts/zonedTimeScale.ts'))
  const H = 3600
  // Hourly bars across 2026-10-30 → 31 UTC.
  const base = Date.UTC(2026, 9, 30, 0) / 1000
  const pts = () => Array.from({ length: 30 }, (_, i) => ({ time: { t: base + i * H }, timeWeight: 0 }))
  const dayAt = (p) => p.filter((x) => x.timeWeight === Z.WEIGHT.Day).map((x) => new Date(x.time.t * 1000).toISOString().slice(11, 16))
  const utc = pts()
  Z.fillZonedWeights(utc, 0, 'UTC', false)
  // The first bar sits on midnight too, so the library's first-point guess marks it.
  eq('zoned ticks: UTC day boundaries at 00:00 UTC', dayAt(utc), ['00:00', '00:00'])
  // Los Angeles is UTC-7 on 30 Oct 2026: local midnight is 07:00 UTC.
  const la = pts()
  Z.fillZonedWeights(la, 0, 'America/Los_Angeles', false)
  eq('zoned ticks: LA day boundary at local midnight (07:00 UTC)', dayAt(la), ['07:00'])
  // Daily-and-longer bars keep UTC sessions whatever the zone.
  const d = pts()
  Z.fillZonedWeights(d, 0, 'America/Los_Angeles', true)
  eq('zoned ticks: daily bars keep the UTC day', dayAt(d), ['00:00', '00:00'])
  // Incremental fill from an index matches a full fill.
  const part = pts()
  Z.fillZonedWeights(part, 0, 'Asia/Karachi', false)
  const inc = pts()
  Z.fillZonedWeights(inc.slice(0, 10), 0, 'Asia/Karachi', false)
  Z.fillZonedWeights(inc, 10, 'Asia/Karachi', false)
  eq('zoned ticks: incremental fill equals a full fill', inc.slice(10).map((x) => x.timeWeight), part.slice(10).map((x) => x.timeWeight))
  eq('zoned ticks: year beats month beats day', [Z.weightBetween(Date.UTC(2027, 0, 1), Date.UTC(2026, 11, 31)), Z.weightBetween(Date.UTC(2026, 10, 1), Date.UTC(2026, 9, 31))], [70, 60])
}

// ---- round 2: reloads keep paged history; Pine results line up by time -----------
{
  const T = await import(src('services/timeframe.ts'))
  const k = (t, c = t) => ({ t, o: c, h: c, l: c, c, v: 1 })
  const current = [k(1), k(2), k(3), k(4), k(5)]
  const fresh = [k(4, 40), k(5, 50), k(6, 60)]
  eq('reload: older history kept, overlap replaced', T.mergeReload(current, fresh).map((c) => c.c), [1, 2, 3, 40, 50, 60])
  eq('reload: capped at max, oldest dropped', T.mergeReload(current, fresh, 4).map((c) => c.t), [3, 4, 5, 6])
  eq('reload: nothing on screen yet', T.mergeReload([], fresh).length, 3)
  const P = await import(src('features/charts/pine/indicator.ts'))
  const run = [k(10, 1), k(20, 2), k(30, 3)]
  const series = { a: [100, 200, 300] }
  eq('pine align: same candles as is', P.alignByTime(series, run, run).a, [100, 200, 300])
  const paged = [k(0, 9), k(10, 1), k(20, 2), k(30, 3)]
  eq('pine align: history paged in front', P.alignByTime(series, run, paged).a, [null, 100, 200, 300])
  const other = [k(10, 7), k(20, 8), k(30, 9)]
  eq('pine align: another coin draws nothing', P.alignByTime(series, run, other).a, [null, null, null])
}

// ---- round 2: intrabar alert crosses, on-close technicals, Pine context ----------
{
  const R = await import(src('features/alerts/rules.ts'))
  const up = { condition: 'crosses_above', value: 100 }
  eq('alert: a wick through the level between samples crosses', R.evalPrice(up, 99, 98, 0, { hi: 101, lo: 97 }), true)
  eq('alert: no wick, no cross', R.evalPrice(up, 99, 98, 0, { hi: 99.5, lo: 97 }), false)
  eq('alert: a plain cross still fires', R.evalPrice(up, 101, 99, 0), true)
  const flat = Array.from({ length: 70 }, () => ({ c: 100 }))
  const spike = flat.concat([{ c: 200 }])
  const sma = { condition: 'close_above_sma', value: 50 }
  eq('alert: forming bar judged by default', R.evalTechnical(sma, spike), true)
  eq('alert: on bar close ignores the forming bar', R.evalTechnical({ ...sma, onClose: true }, spike), false)
  const P = await import(src('features/charts/pine/indicator.ts'))
  eq('pine period: minutes, hours, day, week, month, seconds', ['15m', '4h', '1d', '1w', '1M', '30s'].map(P.pinePeriod), ['15', '240', 'D', 'W', 'M', '30S'])
  const RT = await import(src('features/charts/pine/runtime.ts'))
  eq('pine gradient: midpoint blends', RT.gradientColor(50, 0, 100, '#000000', '#ffffff'), 'rgba(128,128,128,1.00)')
  eq('pine gradient: clamped at the ends', RT.gradientColor(150, 0, 100, '#000000', '#ffffff'), 'rgba(255,255,255,1.00)')
}

// ---- instant start snapshot (services/snapshotMath) ----
{
  const S = await import(src('services/snapshotMath.ts'))
  const tk = { A: { last: 1, pct: 0, qvol: 5 }, B: { last: 2, pct: 1, qvol: 50 }, C: { last: 3, pct: 2, qvol: 20 }, D: { last: NaN, pct: 0, qvol: 999 } }
  eq('snap: busiest tickers kept', Object.keys(S.pickTickers(tk, 2)), ['B', 'C'])
  eq('snap: focused coin always kept', Object.keys(S.pickTickers(tk, 1, ['A'])).sort(), ['A', 'B'])
  const now = Date.UTC(2026, 11, 4)
  const bar = (t) => ({ t, o: 1, h: 2, l: 0.5, c: 1.5, v: 3 })
  const good = { v: 1, at: now - 60_000, tickers: { B: tk.B, X: { last: -1, pct: 0, qvol: 1 } }, chart: { sym: 'BTCUSDT', tf: '15m', bars: [bar(1), bar(2), { t: 3 }] }, fg: { value: 40 } }
  const p = S.parseSnapshot(good, now)
  eq('snap: parse keeps valid tickers only', Object.keys(p.tickers), ['B'])
  eq('snap: parse drops broken bars', p.chart.bars.length, 2)
  eq('snap: too old is ignored', S.parseSnapshot({ ...good, at: now - 4 * 24 * 3600_000 }, now), null)
  eq('snap: junk is ignored', [S.parseSnapshot(null, now), S.parseSnapshot({ v: 2, at: now }, now), S.parseSnapshot('x', now)], [null, null, null])
  eq('snap: empty snapshot is ignored', S.parseSnapshot({ v: 1, at: now, tickers: {}, chart: null }, now), null)
}

// ---- TSC outside-bar signal (services/tscMath) + its alert rules ----
{
  const T = await import(src('services/tscMath.ts'))
  const R = await import(src('features/alerts/rules.ts'))
  // N: o 10 h 12 l 8 c 11 (body 10–11, range 8–12)
  const N = { o: 10, h: 12, l: 8, c: 11 }
  eq('tsc: bull close above N high = 100% BUY', T.tscGrade(N, { o: 9, h: 13, l: 7, c: 12.5 }), { side: 'BUY', grade: 100 })
  eq('tsc: bull close above N body = 50% BUY', T.tscGrade(N, { o: 9, h: 13, l: 7, c: 11.5 }), { side: 'BUY', grade: 50 })
  eq('tsc: bull close inside N body = weak', T.tscGrade(N, { o: 9, h: 13, l: 7, c: 10.5 }), { side: 'BUY', grade: 1 })
  eq('tsc: bear close below N low = 100% SELL', T.tscGrade(N, { o: 11, h: 13, l: 7, c: 7.5 }), { side: 'SELL', grade: 100 })
  eq('tsc: bear close below N body = 50% SELL', T.tscGrade(N, { o: 11, h: 13, l: 7, c: 9 }), { side: 'SELL', grade: 50 })
  eq('tsc: not an outside bar = none', T.tscGrade(N, { o: 9, h: 12, l: 7, c: 12 }), null)
  eq('tsc: doji outside bar = none', T.tscGrade(N, { o: 10, h: 13, l: 7, c: 10 }), null)
  const flat = (k) => ({ o: 10, h: 12.5, l: 7.5, c: 10.2, t: k })
  const bars = [flat(0), flat(1), { ...N, t: 2 }, { o: 9, h: 13, l: 7, c: 12.5, t: 3 }, { o: 12, h: 12.6, l: 11.8, c: 12.2, t: 4 }]
  const hit = T.tscAt(bars, 3)
  eq('tsc: entry = N high, opp = N low on a buy', [hit.entry, hit.opp], [12, 8])
  eq('tsc: latest signal and its age', (({ side, grade, age }) => ({ side, grade, age }))(T.tscLatest(bars, 1)), { side: 'BUY', grade: 100, age: 1 })
  eq('tsc: grade filter', T.tscLatest(bars, 100)?.grade, 100)
  eq('tsc: title', T.tscTitle({ side: 'SELL', grade: 1 }), 'TSC WEAK SELL')
  // Alert rule: judged on the last CLOSED bar (the forming one is ignored).
  const formingAfter = [...bars.slice(0, 4), { o: 12.5, h: 12.7, l: 12.4, c: 12.6, t: 9 }]
  eq('tsc rule: long fires on closed 100% buy', !!R.tscRuleHit({ condition: 'tsc_long', value: 50 }, formingAfter), true)
  eq('tsc rule: short ignores a buy', R.tscRuleHit({ condition: 'tsc_short', value: 50 }, formingAfter), null)
  eq('tsc rule: forming bar is not judged', R.tscRuleHit({ condition: 'tsc_any', value: 1 }, bars.slice(0, 4)), null)
  // A signal whose bar closed between two engine checks is still found (lookback in closed bars).
  const late = [...bars.slice(0, 4), { o: 12.5, h: 12.7, l: 12.4, c: 12.6, t: 4 }, { o: 12.6, h: 12.8, l: 12.5, c: 12.7, t: 5 }, { o: 12.7, h: 12.9, l: 12.6, c: 12.8, t: 9 }]
  eq('tsc rule: two closed bars back is missed with lookback 1', R.tscRuleHit({ condition: 'tsc_long', value: 50 }, late), null)
  eq('tsc rule: lookback 3 catches it and reports its age', R.tscRuleHit({ condition: 'tsc_long', value: 50 }, late, 3)?.age, 2)
  eq('tsc rule: lookback keeps the side filter', R.tscRuleHit({ condition: 'tsc_short', value: 50 }, late, 3), null)
  eq('tsc rule: the newest closed signal has age 0', R.tscRuleHit({ condition: 'tsc_long', value: 50 }, formingAfter, 3)?.age, 0)
  const weak = [...bars.slice(0, 3), { o: 9, h: 13, l: 7, c: 10.5, t: 3 }, { o: 10, h: 10.2, l: 9.9, c: 10, t: 4 }]
  eq('tsc rule: weak below the grade does not fire', R.tscRuleHit({ condition: 'tsc_any', value: 50 }, weak), null)
  eq('tsc rule: weak fires when all grades allowed', R.tscRuleHit({ condition: 'tsc_any', value: 1 }, weak)?.grade, 1)
  eq('tsc rule: label', R.condLabel('tsc_long'), 'TSC long (buy)')
  // Candle lines: from the normal bar to len bars past the signal, per signal.
  const L = T.tscLines(10, [{ side: 'BUY', grade: 100, i: 3, entry: 12, opp: 8 }, { side: 'BUY', grade: 50, i: 6, entry: 14, opp: 9 }], 2, 2)
  eq('tsc lines: first signal in slot 0 from N bar', L.buyEntry[0], [null, null, 12, 12, 12, 12, null, null, null, null])
  eq('tsc lines: next signal takes slot 1', L.buyEntry[1], [null, null, null, null, null, 14, 14, 14, 14, null])
  eq('tsc lines: opposite end', L.buyOpp[0][2], 8)
  eq('tsc lines: length 0 draws none', T.tscLines(5, [{ side: 'SELL', grade: 1, i: 2, entry: 1, opp: 2 }], 0).sellEntry[0].every((v) => v == null), true)
}

// ---- Android app self-update (services/appUpdateMath) ----
{
  const U = await import(src('services/appUpdateMath.ts'))
  const D = 'a'.repeat(64)
  const rel = (native, web) => ({
    name: 'Liquidity Radar for Android 2.0.9 (build 90)' + (native ? ` (native ${native})` : ''),
    assets: [
      { name: 'LiquidityRadar.apk', browser_download_url: 'https://x/apk' },
      ...(web ? [{ name: `web-${web}.zip`, browser_download_url: 'https://x/web.zip', digest: 'sha256:' + D }] : []),
    ],
  })
  const run = (webVersion, versionName, build = 80) => ({ webVersion, versionName, build })
  eq('update: native fingerprint read from versionName', U.nativeOf('2.0.8-n0a1b2c3d'), '0a1b2c3d')
  eq('update: older APK has no fingerprint', U.nativeOf('2.0.7'), null)
  eq('update: same web build → nothing', U.planUpdate(rel('0a1b2c3d', 'abc1234def56'), run('abc1234def56', '2.0.8-n0a1b2c3d')), { kind: 'none' })
  eq(
    'update: new web build, same native → web update with checksum',
    U.planUpdate(rel('0a1b2c3d', 'fff1234def56'), run('abc1234def56', '2.0.8-n0a1b2c3d')),
    { kind: 'web', version: 'fff1234def56', url: 'https://x/web.zip', checksum: D },
  )
  eq('update: native changed → APK, not a web bundle', U.planUpdate(rel('99999999', 'fff1234def56'), run('abc1234def56', '2.0.8-n0a1b2c3d')), { kind: 'apk' })
  {
    const sum = 'a'.repeat(64)
    const r = { name: 'x', assets: [{ name: 'LiquidityRadar.apk', browser_download_url: 'u', digest: 'sha256:' + sum }] }
    eq('update: APK checksum read from the release asset', U.apkSha256(r), sum)
    eq('update: no digest → no checksum', U.apkSha256({ assets: [{ name: 'LiquidityRadar.apk', browser_download_url: 'u' }] }), undefined)
    eq('update: malformed digest ignored', U.apkSha256({ assets: [{ name: 'LiquidityRadar.apk', browser_download_url: 'u', digest: 'md5:zz' }] }), undefined)
  }
  eq('update: older APK without fingerprint → APK once', U.planUpdate(rel('0a1b2c3d', 'fff1234def56'), run('', '2.0.7')), { kind: 'apk' })
  eq('update: old-style release, newer build → APK', U.planUpdate(rel(null, null), run('x', '2.0.7', 70)), { kind: 'apk' })
  eq('update: old-style release, same build → nothing', U.planUpdate(rel(null, null), run('x', '2.0.9', 90)), { kind: 'none' })
  eq('update: no web asset → nothing', U.planUpdate(rel('0a1b2c3d', null), run('abc', '2.0.8-n0a1b2c3d')), { kind: 'none' })
  const noDigest = rel('0a1b2c3d', 'fff1234def56'); delete noDigest.assets[1].digest
  eq('update: no digest → no checksum', U.planUpdate(noDigest, run('abc', '2.0.8-n0a1b2c3d')), { kind: 'web', version: 'fff1234def56', url: 'https://x/web.zip' })
  eq('update: latest web build read from the release', U.latestWebVersion(rel('0a1b2c3d', 'fff1234def56')), 'fff1234def56')
  eq('update: no web asset → no latest', U.latestWebVersion(rel('0a1b2c3d', null)), undefined)
  const st = (phase, extra = {}) => ({ phase, checkedAt: 1, webVersion: 'abc1234def56', ...extra })
  eq('update: status idle', U.updateStatusText(st('idle')), 'Not checked yet')
  eq('update: status ready names the build', U.updateStatusText(st('ready', { latest: 'fff1234def56' })), 'Update fff1234 downloaded — restart to use it')
  eq('update: status none, same build', U.updateStatusText(st('none', { latest: 'abc1234def56' })), 'Up to date')
  eq('update: status none, newer build not taken', U.updateStatusText(st('none', { latest: 'fff1234def56' })), 'Release fff1234 is newer but was not taken')
  eq('update: status error carries the reason', U.updateStatusText(st('error', { error: 'GitHub answered 403' })), 'Last check failed: GitHub answered 403')
}

// ---- Live tape → screen (services/liveTickMath) ----
{
  const L = await import(src('services/liveTickMath.ts'))
  // A frame's prints fold to the last price plus the frame's extremes.
  const f1 = L.foldPending(null, { p: 100, q: 1, T: 1000 })
  eq('tape: first print opens the frame at its price', [f1.hi, f1.lo, f1.p], [100, 100, 100])
  const f2 = L.foldPending(L.foldPending(f1, { p: 103, q: 1, T: 1001 }), { p: 99, q: 2, T: 1002 })
  eq('tape: frame keeps its high and low, last price wins', [f2.p, f2.hi, f2.lo, f2.T], [99, 103, 99, 1002])
  // Applying to the bar still forming: the wick takes the frame's extremes.
  const bar = { t: 0, o: 100, h: 101, l: 99.5, c: 100.5, v: 1 }
  eq('tape: close, high and low follow the frame', L.applyTradeToBar(bar, f2, 60_000), { ...bar, c: 99, h: 103, l: 99 })
  eq('tape: a print of the next bar is left to the kline stream', L.applyTradeToBar(bar, { ...f2, T: 60_000 }, 60_000), null)
  eq('tape: a print before the bar opened is ignored', L.applyTradeToBar(bar, { ...f2, T: -1 }, 60_000), null)
  eq('tape: nothing to paint when the bar already shows it', L.applyTradeToBar({ ...bar, c: 99, h: 103, l: 99 }, f2, 60_000), null)
  // Kline frames older than the last print keep that price.
  const k = { t: 0, o: 100, h: 101, l: 99.5, c: 100.2, v: 5 }
  eq('tape: an older kline frame keeps the newer trade price', L.keepNewerTrade(k, { p: 102, q: 1, T: 5000 }, 4000, 60_000), { ...k, c: 102, h: 102 })
  eq('tape: a newer kline frame wins over the trade', L.keepNewerTrade(k, { p: 102, q: 1, T: 3000 }, 4000, 60_000), k)
  eq('tape: a trade of the next bar never touches this one', L.keepNewerTrade(k, { p: 102, q: 1, T: 70_000 }, 4000, 60_000), k)
  eq('tape: no trade yet → frame as is', L.keepNewerTrade(k, null, 4000, 60_000), k)
  // miniTicker → ticker row fields.
  const m = L.tickerFromMini({ c: '110', o: '100', h: '112', l: '98', q: '12345' })
  eq('tape: miniTicker change is computed from the 24h open', [m.last, m.open, m.pct, m.high, m.low, m.qvol], [110, 100, 10, 112, 98, 12345])
  eq('tape: miniTicker without a usable price is dropped', L.tickerFromMini({ c: '0', o: '1', h: '1', l: '1' }), null)
  eq('tape: miniTicker without an open has 0% change', L.tickerFromMini({ c: '5', o: '0', h: '5', l: '5' }).pct, 0)
  // Stats frames vs the tape.
  ok('tape: a stats frame older than the last print is stale', L.staleAgainstTape(2000, 1500))
  ok('tape: a stats frame after the last print is not', !L.staleAgainstTape(1000, 1500))
  ok('tape: no print yet → never stale', !L.staleAgainstTape(null, 1500))
}

// ---- Chart radial quick menu (features/charts/radialMenuMath) ----
{
  const R = await import(src('features/charts/radialMenuMath.ts'))
  // A roomy host: the ring sits where the tap was, full size.
  const a = R.ringLayout(800, 500, 400, 250)
  eq('radial: full size on a roomy host', [a.scale, a.rOut, a.btn], [1, 118, 42])
  eq('radial: centred on the tap', [a.cx, a.cy], [400, 250])
  // A tap near the corner: clamped so every button stays inside.
  const b = R.ringLayout(800, 500, 10, 490)
  const reach = 118 + 21 + 6
  eq('radial: clamped away from the edge', [b.cx, b.cy], [reach, 500 - reach])
  // A 230px workspace cell: scaled down, never under 55%.
  const c = R.ringLayout(300, 230, 150, 115)
  ok('radial: scales down to fit a small host', c.scale < 1 && c.rOut + c.btn / 2 + 6 * c.scale <= 115 + 0.001)
  ok('radial: scale floor is 55%', R.ringLayout(60, 60, 30, 30).scale === 0.55)
  // Ring points: first at 12 o'clock, quarter turn to 3 o'clock.
  const p0 = R.ringPoint(0, 4, 100)
  const p1 = R.ringPoint(1, 4, 100)
  ok('radial: item 0 sits at 12 o’clock', Math.abs(p0.dx) < 1e-9 && Math.abs(p0.dy + 100) < 1e-9)
  ok('radial: item 1 of 4 sits at 3 o’clock', Math.abs(p1.dx - 100) < 1e-9 && Math.abs(p1.dy) < 1e-9)
  const p45 = R.ringPoint(0, 4, 100, 45)
  ok('radial: a start offset rotates the ring', Math.abs(p45.dx - 70.7107) < 1e-3 && Math.abs(p45.dy + 70.7107) < 1e-3)
  // A tap: down and up in one place, quickly. Not a hold, not a pan.
  const t0 = { t: 1000, x: 100, y: 100 }
  ok('radial: down and up in 150ms / 4px = tap', R.isTap(t0, { t: 1150, x: 103, y: 102 }))
  ok('radial: lifting after 300ms is a hold, not a tap', !R.isTap(t0, { t: 1400, x: 100, y: 100 }))
  ok('radial: 300ms exactly still counts', R.isTap(t0, { t: 1300, x: 100, y: 100 }))
  ok('radial: 20px of travel is a pan, not a tap', !R.isTap(t0, { t: 1100, x: 120, y: 100 }))
  ok('radial: up before down is never a tap', !R.isTap(t0, { t: 900, x: 100, y: 100 }))
  ok('radial: no pointerdown seen = no tap', !R.isTap(null, t0))
  // Settings: saved timeframes filtered to known ones, catalogue order, bounds, gesture.
  const known = ['1s', '1m', '3m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']
  const d = R.sanitizeRadialSettings(null, known)
  ok('radial settings: nothing saved = default ring + one tap', d.tfs.join() === '1m,5m,15m,30m,1h,4h,1d,1w' && d.gesture === 'tap')
  const s1 = R.sanitizeRadialSettings({ tfs: ['4h', '1m', 'bogus', '1m'], gesture: 'double' }, known)
  ok('radial settings: unknown dropped, catalogue order, no dups', s1.tfs.join() === '1m,4h' && s1.gesture === 'double')
  ok('radial settings: fewer than two = default ring', R.sanitizeRadialSettings({ tfs: ['1h'] }, known).tfs.length === 8)
  ok('radial settings: capped at twelve', R.sanitizeRadialSettings({ tfs: known.concat(['2h', '3h']) }, known.concat(['2h', '3h'])).tfs.length === 12)
  ok('radial settings: bad gesture = one tap', R.sanitizeRadialSettings({ gesture: 'triple' }, known).gesture === 'tap')
  ok('radial settings: off is kept', R.sanitizeRadialSettings({ gesture: 'off' }, known).gesture === 'off')
}

// ---- Indicator pane moves and sizes (features/charts/indicators/paneMath) ----
{
  const P = await import(src('features/charts/indicators/paneMath.ts'))
  const L = [{ uid: 'a' }, { uid: 'b' }, { uid: 'c' }, { uid: 'd' }]
  const ids = (l) => l.map((i) => i.uid)
  // moveBefore: the store's reorder.
  eq('pane: move c before a', ids(P.moveBefore(L, 'c', 'a')), ['c', 'a', 'b', 'd'])
  eq('pane: move a before d', ids(P.moveBefore(L, 'a', 'd')), ['b', 'c', 'a', 'd'])
  eq('pane: move a to the end', ids(P.moveBefore(L, 'a', null)), ['b', 'c', 'd', 'a'])
  ok('pane: moving before itself is a no-op (same array)', P.moveBefore(L, 'b', 'b') === L)
  ok('pane: moving before the next item is a no-op', P.moveBefore(L, 'b', 'c') === L)
  ok('pane: unknown uid leaves the list alone', P.moveBefore(L, 'zz', 'a') === L)
  ok('pane: unknown target leaves the list alone', P.moveBefore(L, 'a', 'zz') === L)
  // reorderTarget: a drop at pane N, as a store move.
  const H = ['rsi', 'macd', 'obv']
  eq('pane: drag RSI down to MACD → before OBV', P.reorderTarget(H, 'rsi', 1), { uid: 'rsi', before: 'obv' })
  eq('pane: drag RSI to the bottom → before null', P.reorderTarget(H, 'rsi', 2), { uid: 'rsi', before: null })
  eq('pane: drag OBV to the top → before RSI', P.reorderTarget(H, 'obv', 0), { uid: 'obv', before: 'rsi' })
  eq('pane: drag MACD up one → before RSI', P.reorderTarget(H, 'macd', 0), { uid: 'macd', before: 'rsi' })
  eq('pane: drop on itself = nothing', P.reorderTarget(H, 'macd', 1), null)
  eq('pane: a drop past the end clamps to the last pane', P.reorderTarget(H, 'rsi', 9), { uid: 'rsi', before: null })
  eq('pane: a drop above the top clamps to the first pane', P.reorderTarget(H, 'obv', -3), { uid: 'obv', before: 'rsi' })
  eq('pane: unknown host = nothing', P.reorderTarget(H, 'x', 0), null)
  // The arrows.
  eq('pane: nudge MACD up', P.nudgeTarget(H, 'macd', -1), { uid: 'macd', before: 'rsi' })
  eq('pane: nudge MACD down', P.nudgeTarget(H, 'macd', 1), { uid: 'macd', before: null })
  eq('pane: nudge the top pane up = nothing', P.nudgeTarget(H, 'rsi', -1), null)
  eq('pane: nudge the bottom pane down = nothing', P.nudgeTarget(H, 'obv', 1), null)
  // Which pane a pointer is over; the drop line.
  const tops = [400, 501, 602]
  const hs = [100, 100, 100]
  eq('pane: pointer in the second pane', P.paneAt(tops, hs, 550), 1)
  eq('pane: pointer on a divider snaps to the nearest below', P.paneAt(tops, hs, 500.5), 1)
  eq('pane: pointer above every pane = first', P.paneAt(tops, hs, 10), 0)
  eq('pane: pointer below every pane = last', P.paneAt(tops, hs, 900), 2)
  eq('pane: no panes = -1', P.paneAt([], [], 50), -1)
  eq('pane: dropping lower draws the line under the target', P.dropLineY(tops, hs, 0, 2), 702)
  eq('pane: dropping higher draws the line over the target', P.dropLineY(tops, hs, 2, 0), 400)
  eq('pane: dropping in place draws nothing', P.dropLineY(tops, hs, 1, 1), null)
  // Persisted sizes: junk out, known shapes in.
  eq('pane sizes: nothing saved', P.sanitizePaneSizes(null), { main: null, panes: {}, collapsed: [], scales: {} })
  eq(
    'pane sizes: a saved record comes back',
    P.sanitizePaneSizes({ main: 2.4, panes: { iabc: 1.5, 'bad key!': 2, tiny: 0.001, huge: 999, nan: 'x' }, collapsed: ['iabc', 7, 'no spaces here'] }),
    { main: 2.4, panes: { iabc: 1.5 }, collapsed: ['iabc'], scales: {} },
  )
  eq('pane sizes: a bad main is dropped', P.sanitizePaneSizes({ main: -1 }).main, null)
  eq(
    'pane sizes: pruned to the panes that exist',
    P.prunePaneSizes({ main: 3, panes: { a: 1, b: 2 }, collapsed: ['a', 'b'], scales: { a: { mode: 1 }, b: { invert: true } } }, ['b']),
    { main: 3, panes: { b: 2 }, collapsed: ['b'], scales: { b: { invert: true } } },
  )
  eq(
    'pane sizes: an old record without scales prunes fine',
    P.prunePaneSizes({ main: null, panes: { a: 1 }, collapsed: [] }, ['a']),
    { main: null, panes: { a: 1 }, collapsed: [], scales: {} },
  )
  eq('pane: a folded pane is the library minimum, 30px', P.COLLAPSED_PX, 30)
  eq('pane: the divider is 1px, in one place', P.SEPARATOR_PX, 1)

  // Per-pane scale settings: sanitized, defaults left out.
  eq(
    'pane scales: stored settings come back cleaned',
    P.sanitizePaneSizes({ scales: { ia: { mode: 1, invert: true }, ib: { mode: 9, invert: 'yes' }, ic: { manual: true }, 'bad key': { mode: 2 } } }).scales,
    { ia: { mode: 1, invert: true }, ic: { manual: true } },
  )
  eq('pane scales: all defaults = nothing stored', P.cleanPaneScale({ mode: 0, invert: false }), null)
  eq('pane scales: junk = nothing', P.cleanPaneScale('log'), null)
  eq('pane scales: log on', P.nextPaneScale(undefined, 'scale-log', true), { mode: 1 })
  eq('pane scales: log again = regular', P.nextPaneScale({ mode: 1 }, 'scale-log', true), null)
  eq('pane scales: percent replaces log', P.nextPaneScale({ mode: 1, invert: true }, 'scale-pct', true), { mode: 2, invert: true })
  eq('pane scales: indexed', P.nextPaneScale(undefined, 'scale-idx', true), { mode: 3 })
  eq('pane scales: invert toggles', P.nextPaneScale({ invert: true }, 'scale-invert', true), null)
  eq('pane scales: auto off is remembered', P.nextPaneScale(undefined, 'scale-auto', true), { manual: true })
  eq('pane scales: auto back on clears it', P.nextPaneScale({ manual: true }, 'scale-auto', false), null)

  // Maximize / restore bookkeeping.
  eq('pane max: the target fills, the rest hide', P.maximizedFactors(4, 2), [P.HIDDEN_FACTOR, P.HIDDEN_FACTOR, 1, P.HIDDEN_FACTOR])
  ok('pane max: a hidden pane is under the library 2px floor on a 2000px chart', (P.HIDDEN_FACTOR / (1 + 3 * P.HIDDEN_FACTOR)) * 2000 < 2)
  eq('pane max: restore gives the saved factors back exactly', P.restoredFactors([1e-4, 1, 1e-4], [2.4, 0.7, 1.3]), [2.4, 0.7, 1.3])
  eq('pane max: a pane added while maximized keeps its own', P.restoredFactors([1e-4, 1, 0.5], [2.4, 1, undefined]), [2.4, 1, 0.5])
  eq('pane max: a bad saved factor is ignored', P.restoredFactors([3, 1], [NaN, -1]), [3, 1])

  // Our 40px minimum after a divider drag.
  eq('pane min: nothing too small = no change', P.clampMinHeights([300, 100, 100], [3, 1, 1]), null)
  {
    const f = P.clampMinHeights([400, 30, 70], [4, 0.3, 0.7])
    const hs = f.map((x) => (x * 500) / 5)
    ok('pane min: the 30px pane grows to 40px', Math.abs(hs[1] - 40) < 1e-9)
    ok('pane min: the height comes from the tallest pane', Math.abs(hs[0] - 390) < 1e-9 && Math.abs(hs[2] - 70) < 1e-9)
    ok('pane min: the total factor is kept', Math.abs(f.reduce((a, b) => a + b, 0) - 5) < 1e-9)
  }
  eq('pane min: a folded (exempt) pane stays at 30px', P.clampMinHeights([400, 30, 70], [4, 0.3, 0.7], 40, [false, true, false]), null)
  eq('pane min: no room for everyone = leave it', P.clampMinHeights([30, 30, 30], [1, 1, 1]), null)
  eq('pane min: a single pane = nothing to do', P.clampMinHeights([500], [1]), null)

  // The pane menu's entries.
  {
    const ids = (es) => es.filter((e) => e.id).map((e) => e.id)
    const byId = (es, id) => es.find((e) => e.id === id)
    const host = P.paneMenuEntries({ at: 1, panes: 2, host: true, auto: true, mode: 1, invert: false })
    eq('pane menu: the owner of pane 1 of 2', ids(host), [
      'move-up', 'move-down', 'new-above', 'new-below', 'move-main',
      'scale-auto', 'scale-log', 'scale-pct', 'scale-idx', 'scale-invert',
      'maximize', 'collapse', 'reset-height', 'reset-layout', 'settings', 'remove',
    ])
    ok('pane menu: top pane has no pane above', byId(host, 'move-up').disabled === true)
    ok('pane menu: top pane can merge below', !byId(host, 'move-down').disabled)
    ok('pane menu: the log scale is checked', byId(host, 'scale-log').checked === true && byId(host, 'scale-pct').checked === false)
    ok('pane menu: auto checked', byId(host, 'scale-auto').checked === true)
    eq('pane menu: headings', host.filter((e) => e.heading).map((e) => e.heading), ['Move to', 'Scale'])
    const maxed = P.paneMenuEntries({ at: 2, panes: 2, host: true, maximized: true })
    eq('pane menu: maximized reads Restore', byId(maxed, 'maximize').label, 'Restore pane')
    ok('pane menu: no collapsing a maximized pane', byId(maxed, 'collapse').disabled === true)
    ok('pane menu: bottom pane cannot merge below', byId(maxed, 'move-down').disabled === true)
    const onMain = P.paneMenuEntries({ at: 0, panes: 1, host: false })
    eq('pane menu: an overlay on the price pane', ids(onMain), ['move-up', 'move-down', 'new-below', 'move-main', 'settings', 'remove'])
    ok('pane menu: already on the main chart', byId(onMain, 'move-main').disabled === true)
    ok('pane menu: can join the first pane', !byId(onMain, 'move-down').disabled)
    const guest = P.paneMenuEntries({ at: 2, panes: 2, host: false })
    ok('pane menu: a guest has no scale items', !ids(guest).includes('scale-log'))
    ok('pane menu: a guest can split into a new pane', !byId(guest, 'new-above').disabled && !byId(guest, 'new-below').disabled)
  }

  // The store's moveIndicator keeps everything else about the instances.
  const S = await import(src('features/charts/indicators/store.ts'))
  let saved = null
  const st = S.createIndicatorStore({ id: 't-move', max: 10, load: () => null, save: (d) => (saved = d) })
  st.addIndicator('rsi')
  st.addIndicator('macd')
  st.addIndicator('ema')
  const [rsi, macd, ema] = st.getIndicators().map((i) => i.uid)
  st.moveIndicator(macd, rsi)
  eq('store: MACD moved before RSI', st.getIndicators().map((i) => i.type), ['macd', 'rsi', 'ema'])
  eq('store: the move is persisted in order', saved.map((i) => i.type), ['macd', 'rsi', 'ema'])
  st.moveIndicator(macd, null)
  eq('store: MACD moved to the end', st.getIndicators().map((i) => i.type), ['rsi', 'ema', 'macd'])
  const before = st.getIndicators()
  st.moveIndicator(ema, macd)
  ok('store: a no-op move does not commit', st.getIndicators() === before)
  st.moveIndicator('nope', rsi)
  ok('store: an unknown uid does not commit', st.getIndicators() === before)

  // Placement overrides (pane menu "Move to"), persisted and cleaned.
  st.setPlacement(rsi, { with: macd })
  eq('store: RSI placed in the MACD pane', st.getIndicators().find((i) => i.uid === rsi).pane, { with: macd })
  eq('store: the placement is persisted', saved.find((i) => i.uid === rsi).pane, { with: macd })
  st.setPlacement(ema, 'new', rsi)
  eq('store: placement + reorder in one commit', st.getIndicators().map((i) => i.type), ['ema', 'rsi', 'macd'])
  st.removeIndicator(macd)
  ok('store: removing the pane owner drops placements into it', st.getIndicators().find((i) => i.uid === rsi).pane === undefined)
  st.setPlacement(ema, null)
  ok('store: null clears a placement', !('pane' in st.getIndicators().find((i) => i.uid === ema)))
  ok('store: an instance without placement persists its old shape', !('pane' in saved.find((i) => i.uid === ema)))
  const back = S.sanitizeIndicators([
    { uid: 'ia', type: 'rsi', params: {}, source: 'close', visible: true, pane: { with: 'ib' } },
    { uid: 'ib', type: 'macd', params: {}, source: 'close', visible: true, pane: 'new' },
    { uid: 'ic', type: 'ema', params: {}, source: 'close', visible: true, pane: 'sideways' },
    { uid: 'id', type: 'sma', params: {}, source: 'close', visible: true, pane: { with: 'gone' } },
    { uid: 'ie', type: 'sma', params: {}, source: 'close', visible: true, pane: { with: 'ie' } },
  ])
  eq('store: stored placements come back cleaned', back.map((i) => i.pane ?? null), [{ with: 'ib' }, 'new', null, null, null])
  let fresh = 0
  const remapped = S.remapUids(
    [{ uid: 'ia', type: 'rsi', pane: { with: 'ib' } }, { uid: 'ib', type: 'macd' }, { uid: 'ic', type: 'sma', pane: { with: 'zz' } }],
    () => 'n' + fresh++,
  )
  eq('store: a template remaps placements with the uids', [remapped[0].pane, remapped[2].pane], [{ with: 'n1' }, undefined])
}

// ---- Placement overrides (features/charts/indicators/graph resolvePlacements) ----
{
  const G = await import(src('features/charts/indicators/graph.ts'))
  const PANE = { placement: 'pane', sourced: false }
  const OVER = { placement: 'overlay', sourced: true }
  const e = (uid, def, extra = {}) => ({ uid, def, source: 'close', ...extra })
  const at = (m, uid) => m.get(uid)
  const rsi = e('rsi', PANE)
  const macd = e('macd', PANE)
  const ema = e('ema', OVER)
  const smaOfRsi = e('sma', OVER, { source: 'rsi.rsi' })
  // Nothing placed: exactly the def's panes.
  let m = G.resolvePlacements([rsi, macd, ema, smaOfRsi])
  eq('place: RSI owns its pane', at(m, 'rsi'), { host: 'rsi', scale: 'right' })
  eq('place: EMA on the price scale', at(m, 'ema'), { host: null, scale: 'right' })
  eq('place: SMA of RSI follows RSI', at(m, 'sma'), { host: 'rsi', scale: 'right' })
  eq('place: an overlay fed volume gets a pane', at(G.resolvePlacements([e('vma', OVER, { source: 'volume' })]), 'vma'), { host: 'vma', scale: 'right' })
  // RSI into the MACD pane: its own overlay scale there; its SMA follows.
  m = G.resolvePlacements([{ ...rsi, pane: { with: 'macd' } }, macd, ema, smaOfRsi])
  eq('place: RSI merged into MACD', at(m, 'rsi'), { host: 'macd', scale: 'ov_rsi' })
  eq('place: MACD keeps its axis', at(m, 'macd'), { host: 'macd', scale: 'right' })
  eq('place: SMA of RSI goes along, on the RSI scale', at(m, 'sma'), { host: 'macd', scale: 'ov_rsi' })
  // RSI onto the price pane: never on the price scale itself.
  m = G.resolvePlacements([{ ...rsi, pane: 'main' }, macd, ema, smaOfRsi])
  eq('place: RSI on the main chart, own scale', at(m, 'rsi'), { host: null, scale: 'ov_rsi' })
  eq('place: SMA of RSI follows to the main chart', at(m, 'sma'), { host: null, scale: 'ov_rsi' })
  eq('place: EMA moved to main is just the price scale', at(G.resolvePlacements([{ ...ema, pane: 'main' }]), 'ema'), { host: null, scale: 'right' })
  // An overlay forced into a pane of its own.
  m = G.resolvePlacements([rsi, { ...ema, pane: 'new' }])
  eq('place: EMA in a new pane', at(m, 'ema'), { host: 'ema', scale: 'right' })
  // EMA into the RSI pane: an overlay scale (price values next to 0-100).
  m = G.resolvePlacements([rsi, { ...ema, pane: { with: 'rsi' } }])
  eq('place: EMA joins the RSI pane on its own scale', at(m, 'ema'), { host: 'rsi', scale: 'ov_ema' })
  // Into a pane that is not drawn: the def's placement.
  m = G.resolvePlacements([rsi, { ...ema, pane: { with: 'rsi' } }], new Set(['ema']))
  eq('place: target not drawn = def placement', at(m, 'ema'), { host: null, scale: 'right' })
  eq('place: unknown target = def placement', at(G.resolvePlacements([{ ...ema, pane: { with: 'nope' } }]), 'ema'), { host: null, scale: 'right' })
  // MACD into RSI's pane and RSI into MACD's: no loop, both resolve.
  m = G.resolvePlacements([{ ...rsi, pane: { with: 'macd' } }, { ...macd, pane: { with: 'rsi' } }])
  ok('place: a placement cycle resolves without looping', !!at(m, 'rsi') && !!at(m, 'macd'))
  // A pane owner moved: the guests placed with it follow.
  m = G.resolvePlacements([rsi, { ...macd, pane: { with: 'rsi' } }, { ...ema, pane: { with: 'macd' } }])
  eq('place: guest of a moved owner follows it', at(m, 'ema'), { host: 'rsi', scale: 'ov_ema' })
  // Normalization: a move back home stores nothing.
  const ents = [{ ...rsi, pane: { with: 'macd' } }, macd, ema, smaOfRsi]
  eq('place: RSI back to a new pane = cleared', G.normalizePlacement(ents, 'rsi', 'new'), null)
  eq('place: EMA to main = cleared', G.normalizePlacement(ents, 'ema', 'main'), null)
  eq('place: RSI to main is kept', G.normalizePlacement(ents, 'rsi', 'main'), 'main')
  eq('place: SMA of RSI with RSI = cleared (it follows anyway)', G.normalizePlacement([rsi, smaOfRsi], 'sma', { with: 'rsi' }), null)
  eq('place: stored junk = unset', [G.cleanPlacement('x'), G.cleanPlacement({ with: 'a b' }), G.cleanPlacement({ with: 'ok1' })], [undefined, undefined, { with: 'ok1' }])
}


// ---- r3-sync: link groups (features/charts/linkGroupsMath) ----
{
  const L = await import(src('features/charts/linkGroupsMath.ts'))
  // Stored state: junk falls back to defaults; bad keys and groups are dropped.
  const d = L.parseLinkState(null)
  eq('link: default opts', d.opts.layout, { symbol: false, interval: false, time: true, drawings: true })
  eq('link: default groups empty', d.groups, {})
  const p = L.parseLinkState({
    groups: { c1: 'B', mc0: null, mc2: 'Z', foo: 'A', c99x: 'A' },
    opts: { layout: { symbol: true, time: 'yes' }, mc: 7 },
  })
  eq('link: parsed groups', p.groups, { c1: 'B', mc0: null })
  eq('link: parsed opts keep good bools', p.opts.layout, { symbol: true, interval: false, time: true, drawings: true })
  eq('link: junk scope opts default', p.opts.mc, { symbol: false, interval: false, time: true, drawings: true })
  eq('link: unset key starts unlinked', L.groupOf(p.groups, 'c3'), null)
  eq('link: explicit none stays none', L.groupOf(p.groups, 'mc0'), null)
  // Removing grid panel 1 of 4: panels 2 and 3 move up with their groups.
  eq(
    'link: shift after removal',
    L.shiftGroups({ mc0: 'A', mc1: 'B', mc2: null, mc3: 'C' }, 'mc', 1, 4),
    { mc0: 'A', mc1: null, mc2: 'C' },
  )
  eq('link: shift keeps other prefixes', L.shiftGroups({ c1: 'B', mc0: 'C' }, 'mc', 0, 1), { c1: 'B' })
  // Time <-> index on hourly bars (seconds).
  const H = 3600
  const t0 = Date.UTC(2026, 9, 14, 0) / 1000
  const hourly = Array.from({ length: 10 }, (_, i) => t0 + i * H)
  eq('link: exact bar', L.timeToLogical(hourly, t0 + 3 * H), 3)
  eq('link: between bars', L.timeToLogical(hourly, t0 + 3.5 * H), 3.5)
  eq('link: past the live bar extrapolates', L.timeToLogical(hourly, t0 + 12 * H), 12)
  eq('link: before the first bar extrapolates', L.timeToLogical(hourly, t0 - 2 * H), -2)
  eq('link: no bars', L.timeToLogical([], t0), null)
  eq('link: inverse inside', L.logicalToTime(hourly, 4.25), t0 + 4.25 * H)
  eq('link: inverse right offset', L.logicalToTime(hourly, 11), t0 + 11 * H)
  // A 1h view of bars 2..8 (+ 2 bars of right offset) on a 15m chart.
  const q = Array.from({ length: 60 }, (_, i) => t0 + i * 900)
  const w = L.rangeToTimes(hourly, { from: 2, to: 11 })
  eq('link: window in time', w, { from: t0 + 2 * H, to: t0 + 11 * H })
  eq('link: window on the 15m chart', L.timesToRange(q, w), { from: 8, to: 44 })
  // A 15m window of one bar on the hourly chart widens to two bars.
  const narrow = L.timesToRange(hourly, { from: t0 + 3 * H, to: t0 + 3 * H + 900 })
  eq('link: narrow window widened', narrow, { from: 2.125, to: 4.125 })
  eq('link: empty window rejected', L.rangeToTimes(hourly, { from: 3, to: 3 }), null)
  // Round trip across a weekend gap stays on the same bars.
  const gap = [t0, t0 + H, t0 + 50 * H, t0 + 51 * H]
  eq('link: gap round trip', L.timeToLogical(gap, L.logicalToTime(gap, 1.5)), 1.5)
}

// ---- r3-compare: ratio / spread symbols, compare lines, volume-profile modes ----
{
  const S = await import(src('services/syntheticSymbol.ts'))
  eq('synth: ratio parses', S.parseSynthetic('btcusdt/ethusdt'), { expr: 'BTCUSDT/ETHUSDT', a: 'BTCUSDT', op: '/', b: 'ETHUSDT', k: 0 })
  eq('synth: spread with spaces', S.parseSynthetic(' BTCUSDT - ETHUSDT ')?.expr, 'BTCUSDT-ETHUSDT')
  eq('synth: bare tickers get USDT', S.parseSynthetic('BTC/ETH')?.expr, 'BTCUSDT/ETHUSDT')
  eq('synth: constant', S.parseSynthetic('BTCUSDT*2'), { expr: 'BTCUSDT*2', a: 'BTCUSDT', op: '*', b: null, k: 2 })
  eq('synth: a pair written BTC/USDT is not a ratio', S.parseSynthetic('BTC/USDT'), null)
  eq('synth: a pair written BTC-USDT is not a spread', S.parseSynthetic('BTC-USDT'), null)
  eq('synth: plain symbol', S.parseSynthetic('BTCUSDT'), null)
  eq('synth: divide by zero rejected', S.parseSynthetic('BTCUSDT/0'), null)
  eq('synth: two operators rejected', S.parseSynthetic('A1/B1/C1'), null)
  eq('synth: whole symbols kept', S.parseSynthetic('XAUUSD/BTC', (x) => x === 'XAUUSD')?.expr, 'XAUUSD/BTCUSDT')
  const bar = (t, o, h, l, c, v = 1) => ({ t, o, h, l, c, v })
  const A = [bar(3, 30, 33, 29, 32, 5), bar(1, 10, 12, 9, 11, 7), bar(2, 20, 22, 19, 21, 6)]
  const B = [bar(1, 5, 6, 4, 5), bar(3, 10, 10, 10, 8)]
  const r = S.combineSeries(A, B, '/')
  eq('synth: joined on time only, sorted', r.map((x) => x.t), [1, 3])
  eq('synth: ratio o/c per field', [r[0].o, r[0].c], [2, 2.2])
  eq('synth: high/low widened to contain o/c', [r[1].h, r[1].l, r[1].c], [4, 2.9, 4])
  eq('synth: volume is the first leg', r[1].v, 5)
  const d = S.combineSeries(A, B, '-')
  eq('synth: spread', [d[0].o, d[0].c, d[0].h, d[0].l], [5, 6, 6, 5])
  eq('synth: scalar', S.scaleSeries([bar(1, 1, 2, 0.5, 1.5)], '*', 2)[0], bar(1, 2, 4, 1, 3))
  eq('synth: zero denominator bar dropped', S.combineSeries([bar(1, 1, 1, 1, 1)], [bar(1, 0, 0, 0, 0)], '/'), [])

  const C = await import(src('features/charts/compareMath.ts'))
  const rows = [bar(100, 0, 0, 0, 10), bar(300, 0, 0, 0, 12)]
  eq('compare: as-of join', C.asOfJoin([50, 100, 200, 300, 400], rows), [{ t: 100, v: 10 }, { t: 200, v: 10 }, { t: 300, v: 12 }, { t: 400, v: 12 }])
  near('compare: pct from first visible', C.pctFrom([{ t: 1, v: 10 }, { t: 2, v: 20 }, { t: 3, v: 25 }], 2), 25)
  eq('compare: pct with no points', C.pctFrom([], 0), null)
  eq('compare: pct format', [C.fmtPct(1.234), C.fmtPct(-0.4), C.fmtPct(null)], ['+1.23%', '−0.40%', '—'])
  eq('compare: depth stepped', [C.compareDepth(10), C.compareDepth(501), C.compareDepth(99999)], [500, 1000, 5000])
  eq('compare: merge tail', C.mergeTail([bar(1, 0, 0, 0, 1), bar(2, 0, 0, 0, 2)], [bar(2, 0, 0, 0, 3), bar(3, 0, 0, 0, 4)]).map((x) => x.c), [1, 3, 4])

  const V = await import(src('features/charts/volumeProfile.ts'))
  const H = 3600_000
  const day = Date.UTC(2026, 9, 30)
  const cs = Array.from({ length: 48 }, (_, i) => bar(day - 24 * H + i * H, 1, 2, 0.5, 1.5, 1))
  eq('vp mode: session starts at the current UTC day', V.profileCandles('session', cs)[0].t, day)
  eq('vp mode: session bar count', V.profileCandles('session', cs).length, 24)
  eq('vp mode: visible range', V.profileCandles('visible', cs, { from: day, to: day + 2 * H }).length, 3)
  eq('vp mode: visible without a range falls back', V.profileCandles('visible', cs).length, V.profileWindow(cs).length)
  eq('vp mode: all is every loaded bar', V.profileCandles('all', cs).length, cs.length)
  eq('vp mode: fixed is the last 24h window', V.profileCandles('fixed', cs).length, V.profileWindow(cs).length)
  eq('vp mode: guard', [V.isVpMode('session'), V.isVpMode('x')], [true, false])
}

// ---- r3-drawings: angle constraint, stacking, position tool, anchored VWAP --------
{
  const O = await import(src('features/charts/drawings/ops.ts'))
  eq('constrain: nearly flat snaps to horizontal', O.constrainAngle(0, 0, 100, 8), [100, 0])
  eq('constrain: nearly vertical snaps to vertical', O.constrainAngle(0, 0, 6, -90), [0, -90])
  const [dx, dy] = O.constrainAngle(0, 0, 50, 46)
  ok('constrain: near 45 degrees snaps to the diagonal', Math.abs(dx - dy) < 1e-9 && dx > 45, [dx, dy])
  eq('constrain: no movement stays put', O.constrainAngle(5, 5, 5, 5), [5, 5])
  const L = ['a', 'b', 'c', 'd']
  eq('order: bring to front returns the new index', O.reorder(L, 1, 'front'), 3)
  eq('order: front moves it last (painted on top)', L, ['a', 'c', 'd', 'b'])
  eq('order: send to back', [O.reorder(L, 2, 'back'), L], [0, ['d', 'a', 'c', 'b']])
  eq('order: out of range is left alone', O.reorder(L, 9, 'front'), 9)
  const orig = { type: 'trend', color: '#fff', points: [{ time: 1, price: 2 }], locked: true, hidden: true }
  const copy = O.cloneDrawing(orig)
  copy.points[0].price = 9
  eq('clone: deep copy, never locked or hidden', [copy.locked, copy.hidden, orig.points[0].price, copy.type], [undefined, undefined, 2, 'trend'])
  const st = O.positionStats('long', 100, 95, 110, 104, 10000, 1)
  eq('position: quantity risks 1% at the stop', st.qty, 20)
  eq('position: amounts and R:R', [st.riskAmt, st.rewardAmt, st.rr], [100, 200, 2])
  eq('position: distances and % to target / stop', [st.targetDist, st.targetPct, st.stopDist, st.stopPct], [10, 10, -5, -5])
  eq('position: open P&L at the last price', [st.pnl, st.pnlPct], [80, 0.8])
  const sh = O.positionStats('short', 100, 105, 90, 104, 10000, 1)
  eq('position: a short loses as price rises', [sh.qty, sh.pnl], [20, -80])
  eq('position: no last price, no P&L', O.positionStats('long', 100, 95, 110, null).pnl, null)
  eq('position: stop on the entry sizes nothing', O.positionStats('long', 100, 100, 110, 101).qty, 0)
  const P = (e, s, t) => [{ time: 1, price: e }, { time: 2, price: s }, { time: 3, price: t }]
  eq('sides: a long with the stop above entry is mirrored', O.fixPositionSides('long', P(100, 104, 110)).map((p) => p.price), [100, 96, 110])
  eq('sides: a short with stop and target swapped', O.fixPositionSides('short', P(100, 95, 106)).map((p) => p.price), [100, 105, 94])
  eq('sides: a correct long is untouched', O.fixPositionSides('long', P(100, 95, 110)).map((p) => p.price), [100, 95, 110])
  eq('sides: dragging clamps just short of the entry', O.fixPositionSides('long', P(100, 104, 110), true)[1].price, 99.95)
  eq('sides: other tools pass through', O.fixPositionSides('trend', P(1, 2, 3)).map((p) => p.price), [1, 2, 3])
  const bars = [
    { h: 12, l: 9, c: 9, v: 2 },
    { h: 21, l: 18, c: 21, v: 0 },
    { h: 33, l: 27, c: 30, v: 1 },
  ]
  eq('avwap: cumulative typical price x volume', O.anchoredVwap(bars), [10, 10, 50 / 3])
  eq('avwap: no volume yet falls back to the typical price', O.anchoredVwap([{ h: 3, l: 1, c: 2, v: 0 }]), [2])
}

// ---- r3-replay: paper trading + replay position maths ----------------------------
{
  const PT = await import(src('features/charts/paperTrading.ts'))
  let b = PT.emptyBook()
  b = PT.buy(b, 2, 100, 1)
  eq('paper: buy opens a long', [b.pos, b.avg, b.openT], [2, 100, 1])
  b = PT.buy(b, 2, 110, 2)
  eq('paper: adding averages the entry', [b.pos, b.avg], [4, 105])
  near('paper: unrealised marks the position', PT.unrealized(b, 115), 40)
  b = PT.sell(b, 1, 125, 3)
  eq('paper: partial close books a trade', [b.pos, b.avg, b.trades.length, b.realized], [3, 105, 1, 20])
  b = PT.sell(b, 5, 95, 4)
  eq('paper: selling through flips short', [b.pos, b.avg, b.openT], [-2, 95, 4])
  near('paper: the covered slice is realised', b.realized, 20 - 30)
  near('paper: short gains as price falls', PT.unrealized(b, 90), 10)
  b = PT.flatten(b, 90, 5)
  eq('paper: flatten closes the short', [b.pos, b.avg, b.trades.length], [0, 0, 3])
  eq('paper: flatten when flat is a no-op', PT.flatten(b, 80, 6), b)
  eq('paper: a bad size is ignored', PT.buy(b, 0, 100, 7), b)
  eq('paper: a bad price is ignored', PT.sell(b, 1, NaN, 7), b)
  eq('paper: every fill is kept', b.fills.map((f) => f.side), ['buy', 'buy', 'sell', 'sell', 'buy'])
  const s = PT.summary(b, 90)
  eq('paper: summary counts round trips', [s.trades, s.wins, s.losses], [3, 2, 1])
  near('paper: win rate', s.winRate, 2 / 3)
  near('paper: net = realised when flat', s.net, 20 - 30 + 10)
  eq('paper: best and worst trade', [s.best, s.worst], [20, -30])
  const o = PT.buy(PT.emptyBook(), 0.3, 10, 1)
  const c = PT.sell(PT.sell(PT.sell(o, 0.1, 10, 2), 0.1, 10, 3), 0.1, 10, 4)
  eq('paper: float dust does not leave a position', [c.pos, c.avg], [0, 0])
  eq('paper: empty summary', PT.summary(PT.emptyBook(), 1).winRate, 0)

  const RM = await import(src('features/charts/replayMath.ts'))
  const bars = [{ t: 10 }, { t: 20 }, { t: 30 }, { t: 40 }]
  eq('replay: count at or before a time', [5, 10, 25, 40, 99].map((t) => RM.countAtOrBefore(bars, t)), [0, 1, 2, 4, 4])
  eq('replay: date lands on the bar at or after it', [5, 20, 25, 99].map((t) => RM.countFromDate(bars, t)), [1, 2, 3, 4])
  eq('replay: date on no bars', RM.countFromDate([], 5), 0)
  const rs = [0, 0.5, 0.999999].map((r) => RM.randomCount(100, () => r))
  eq('replay: random bar stays off the ends', rs, [10, 50, 90])
  eq('replay: random on one bar', RM.randomCount(1, () => 0.7), 1)
}

// ---- round 3: alerts — conditions (AND), drawings, Pine, frequency, webhook ----
{
  const C = await import(src('features/alerts/conditions.ts'))
  const X = await import(src('features/alerts/condExtras.ts'))
  const R = await import(src('features/alerts/rules.ts'))
  const k = (t, c, extra = {}) => ({ t, o: c, h: c, l: c, c, v: 1, ...extra })
  const bars = [k(0, 10), k(1, 11), k(2, 13)]
  const ctx = (outputs = {}, pine = {}) => ({ candles: bars, outputs, pine })
  const close = { t: 'price', field: 'close' }
  const val = (v) => ({ t: 'value', v })
  // Lines: a segment ends where it was drawn; a ray runs on; a level holds from its start.
  const seg = { t1: 0, p1: 10, t2: 2, p2: 14, span: 'segment' }
  eq('cond line: segment interpolates', C.linePriceAt(seg, 1), 12)
  eq('cond line: segment stops at its end', C.linePriceAt(seg, 3), null)
  eq('cond line: ray extends forward', C.linePriceAt({ ...seg, span: 'ray' }, 3), 16)
  eq('cond line: ray not before its start', C.linePriceAt({ ...seg, span: 'ray' }, -1), null)
  eq('cond line: extended both ways', C.linePriceAt({ ...seg, span: 'extended' }, -1), 8)
  eq('cond line: level', C.linePriceAt({ t1: 0, p1: 5, t2: 0, p2: 5, span: 'level' }, 99), 5)
  // Drawings: chart seconds become candle ms; a parallel channel gives both sides.
  const ch = X.drawingLines({ type: 'parallel', points: [{ time: 0, price: 10 }, { time: 2, price: 14 }, { time: 1, price: 15 }] })
  eq('cond drawing: channel has two sides', ch.map((x) => x.label), ['Channel bottom', 'Channel top'])
  eq('cond drawing: channel top offset by the third point', C.linePriceAt(ch[1].line, 1000), 15)
  eq('cond drawing: hline is a level everywhere', X.drawingLines({ type: 'hline', points: [{ time: 50, price: 7 }] })[0].line.span, 'level')
  eq('cond drawing: vline offers nothing', X.drawingLines({ type: 'vline', points: [{ time: 1, price: 1 }] }).length, 0)
  // Operators.
  eq('cond: crossing up a value', C.evalCond({ a: close, op: 'cross_up', b: val(12) }, ctx(), 2), true)
  eq('cond: no cross on the first bar', C.evalCond({ a: close, op: 'cross', b: val(5) }, ctx(), 0), false)
  eq('cond: crossing down is not crossing up', C.evalCond({ a: close, op: 'cross_down', b: val(12) }, ctx(), 2), false)
  const sma = { t: 'out', uid: 'i1', key: 'v' }
  eq('cond: greater than another series', C.evalCond({ a: close, op: 'gt', b: sma }, ctx({ 'i1.v': [9, 12, 12] }), 2), true)
  eq('cond: missing series value never holds', C.evalCond({ a: close, op: 'gt', b: sma }, ctx({ 'i1.v': [9, 12, null] }), 2), false)
  eq('cond: crossing a trend line', C.evalCond({ a: close, op: 'cross_up', b: { t: 'line', line: { t1: 0, p1: 11, t2: 2, p2: 12, span: 'segment' } } }, ctx(), 2), true)
  const band = { op: 'enter', b: val(12), c: val(14) }
  eq('cond: entering a channel', C.evalCond({ a: close, ...band }, ctx(), 2), true)
  eq('cond: exiting needs to have been inside', C.evalCond({ a: close, ...band, op: 'exit' }, ctx(), 2), false)
  eq('cond: inside channel (bounds in any order)', C.evalCond({ a: close, op: 'inside', b: val(14), c: val(12) }, ctx(), 2), true)
  eq('cond: moving up % in N bars', C.evalCond({ a: close, op: 'up_pct', b: val(30), bars: 2 }, ctx(), 2), true)
  eq('cond: moving up % below the threshold', C.evalCond({ a: close, op: 'up_pct', b: val(31), bars: 2 }, ctx(), 2), false)
  const pineOp = { t: 'pine', uid: 'p1', idx: 0, title: 'Buy' }
  const pine = { p1: [{ title: 'Sell', values: [true, true, true] }, { title: 'Buy', values: [false, false, true] }] }
  eq('cond: Pine alertcondition found by title after an edit', C.evalCond({ a: pineOp, op: 'true' }, ctx({}, pine), 2), true)
  eq('cond: Pine alertcondition false bar', C.evalCond({ a: pineOp, op: 'true' }, ctx({}, pine), 1), false)
  eq('cond: AND of all conditions', C.evalConds([{ a: close, op: 'gt', b: val(12) }, { a: close, op: 'lt', b: val(14) }], ctx(), 2), true)
  eq('cond: AND fails on one', C.evalConds([{ a: close, op: 'gt', b: val(12) }, { a: close, op: 'lt', b: val(13) }], ctx(), 2), false)
  eq('cond: judged bar on close is the last closed one', [C.judgedBar(10, false), C.judgedBar(10, true)], [9, 8])
  // Validation.
  eq('cond norm: more than five rejected', C.normalizeConds(Array(6).fill({ a: close, op: 'gt', b: val(1) })), null)
  eq('cond norm: channel needs both bounds', C.normalizeConds([{ a: close, op: 'enter', b: val(1) }]), null)
  eq('cond norm: bars clamped', C.normalizeConds([{ a: close, op: 'up_pct', b: val(1), bars: 9999 }])[0].bars, 500)
  eq('cond uids: outputs and Pine', C.condUids([{ a: sma, op: 'gt', b: { t: 'out', uid: 'i2', key: 'x' } }, { a: pineOp, op: 'true' }]), ['i1', 'i2', 'p1'])
  const saved = R.normalizeRules([
    { kind: 'cond', id: 'a', sym: 'BTCUSDT', tf: '1h', condition: 'conditions', value: 0, conds: [{ a: close, op: 'gt', b: val(1) }], inds: [{ uid: 'i1', type: 'sma', params: { len: 9 }, source: 'close' }], freq: 'bar', webhook: 'https://example.com/h', message: 'Hi {{ticker}}' },
    { kind: 'cond', id: 'b', sym: 'BTCUSDT', condition: 'conditions', value: 0, conds: [] },
    { kind: 'watchlist', id: 'c', condition: 'any_technical', tech: 'rsi_above', value: 70, tf: '1h' },
    { kind: 'watchlist', id: 'd', condition: 'any_technical', tech: 'nope', value: 70 },
    { kind: 'price', id: 'e', sym: 'BTCUSDT', condition: 'above', value: 1, webhook: 'http://example.com' },
  ])
  eq('rules norm: cond rule kept, empty conds dropped', saved.map((r) => r.id), ['a', 'c', 'e'])
  eq('rules norm: cond extras kept', [saved[0].freq, saved[0].tf, saved[0].inds.length, saved[0].message], ['bar', '1h', 1, 'Hi {{ticker}}'])
  eq('rules norm: watchlist technical keeps tech + tf', [saved[1].tech, saved[1].tf], ['rsi_above', '1h'])
  eq('rules norm: http webhook dropped', saved[2].webhook, undefined)
  // Frequency and expiry.
  const base = { id: 'x', kind: 'cond', sym: 'BTCUSDT', condition: 'conditions', value: 0, once: false, enabled: true, created: 0, triggerCount: 0 }
  const perBar = { ...base, freq: 'bar' }
  const s1 = R.stepRule(perBar, true, 1000, undefined, 60000)
  const s2 = R.stepRule(s1.next, true, 2000, undefined, 60000)
  const s3 = R.stepRule(s2.next, true, 3000, undefined, 120000)
  eq('freq bar: fires, not again in the bar, again next bar', [s1.fire, s2.fire, s3.fire], [true, false, true])
  eq('freq: legacy once/every derived', [R.freqOf({ once: true }), R.freqOf({ once: false })], ['once', 'every'])
  const exp = R.stepRule({ ...base, expires: 500 }, true, 1000)
  eq('expiry: a rule past it switches off unfired', [exp.fire, exp.next.enabled], [false, false])
  eq('every time: cooldown 0 refires on each new edge', R.stepRule({ ...base, cooldownMin: 0, lastTriggered: 999, lastState: false }, true, 1000).fire, true)
  // Technical % moves and watchlist technicals.
  const ramp = Array.from({ length: 70 }, () => ({ c: 100 }))
  ramp.push({ c: 110 })
  eq('tech: moving up % in N bars', R.evalTechnical({ condition: 'move_up_pct', value: 10, value2: 1 }, ramp), true)
  eq('tech: moving down % not on a rise', R.evalTechnical({ condition: 'move_down_pct', value: 1, value2: 1 }, ramp), false)
  const wt = R.evalWatchTech({ tech: 'move_up_pct', value: 5, value2: 1 }, [{ symbol: 'A', candles: ramp }, { symbol: 'B', candles: ramp.slice(0, 70) }])
  eq('watchlist technical: only matching symbols', wt.matched, ['A'])
  // Message templates and webhook URLs.
  eq('template: placeholders filled, unknown kept', C.fillTemplate('{{ticker}} {{ close }} {{interval}} {{nope}}', { ticker: 'BTCUSDT', close: '1.5', interval: '1h' }), 'BTCUSDT 1.5 1h {{nope}}')
  // TradingView's dotted / plot placeholders (templateVars builds them; the worker uses the same two functions).
  const tv = C.templateVars({ ticker: 'ETHUSDT', exchange: 'BINANCE', interval: '1h', now: 0, bar: k(0, 10, { v: 3 }), plots: [{ title: 'Fast MA', value: 12.5 }], fill: { bar: 0, t: 0, action: 'buy', contracts: 2, price: 10, id: 'L', comment: '', alertMessage: '', positionSize: 2, marketPosition: 'long', prevMarketPosition: 'flat', kind: 'entry' } })
  eq('template: dotted and plot placeholders', C.fillTemplate('{{syminfo.basecurrency}} {{plot_0}} {{plot("fast ma")}} {{volume}} {{strategy.order.action}} {{strategy.market_position}}', tv), 'ETH 12.5 12.5 3 buy long')
  // Pine alert() calls on the last two bars, with freq=, and a strategy's alert_message= on its fills.
  const { runPine: rp } = await import(src('features/charts/pine/runtime.ts'))
  const abars = Array.from({ length: 10 }, (_, i) => k(i * 60000, 10 + (i % 2), { o: 10, h: 12, l: 9 }))
  const ar = rp('indicator("a")\nif close > open\n    alert("up", alert.freq_once_per_bar_close)\nplot(close)', abars, {}, { ticker: 'X', period: '1' })
  eq('pine alert(): calls of the last two bars recorded with freq', (ar.alerts || []).map((x) => [x.bar, x.freq]), [[9, 'once_per_bar_close']])
  eq('pine alert(): the log pane still gets the live bar only', ar.logs.filter((l) => l.level === 'alert').length, 1)
  const sr = rp('strategy("s")\nif bar_index == 2\n    strategy.entry("L", strategy.long, alert_message="in")\nif bar_index == 5\n    strategy.close("L", alert_message="out")', abars, {}, { ticker: 'X', period: '1' })
  eq('strategy: alert_message kept on the trade', [sr.strategy.trades[0].entryAlertMessage, sr.strategy.trades[0].exitAlertMessage], ['in', 'out'])
  const fills = X.strategyFills(sr.strategy.trades)
  eq('strategy fills: entry then exit, position carried', fills.map((f) => [f.bar, f.action, f.marketPosition, f.alertMessage]), [[3, 'buy', 'long', 'in'], [6, 'sell', 'flat', 'out']])
  eq('cond drawing: fib levels, rectangle edges, range, pitchfork median', [
    X.drawingLines({ type: 'fibretr', points: [{ time: 0, price: 0 }, { time: 1, price: 100 }] }).length,
    X.drawingLines({ type: 'rect', points: [{ time: 0, price: 1 }, { time: 1, price: 2 }] }).map((x) => x.label),
    X.drawingLines({ type: 'pricerange', points: [{ time: 0, price: 1 }, { time: 1, price: 2 }] }).length,
    C.linePriceAt(X.drawingLines({ type: 'pitchfork', points: [{ time: 0, price: 0 }, { time: 2, price: 20 }, { time: 4, price: 0 }] })[0].line, 6000),
  ], [7, ['Rectangle top', 'Rectangle bottom'], 2, 20])
  const sf = R.stepRule({ ...base, cooldownMin: 0 }, true, 1000, ['f1'])
  eq('strategy fill rule: first look remembers, a new fill key fires, a known one does not', [sf.fire, R.stepRule(sf.next, true, 2000, ['f1', 'f2']).fire, R.stepRule(sf.next, true, 2000, ['f1']).fire], [false, true, false])
  eq('webhook url: https host ok', C.validWebhookUrl(' https://hooks.example.com/x '), 'https://hooks.example.com/x')
  eq('webhook url: http, IP, localhost, credentials refused', ['http://a.com', 'https://10.0.0.1/x', 'https://localhost/x', 'https://u:p@a.com'].map(C.validWebhookUrl), [null, null, null, null])
  const W = await import(pathToFileURL(resolve(__dirname, '..', 'api', 'alert-webhook.mjs')).href)
  eq('relay: private addresses', ['10.1.2.3', '127.0.0.1', '169.254.1.1', '172.20.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1'].every(W.isPrivateAddress), true)
  eq('relay: public addresses', ['8.8.8.8', '1.1.1.1', '2606:4700::1111'].some(W.isPrivateAddress), false)
  eq('relay: target checks', ['https://a.example.com/h', 'https://a.example.com:8443/h', 'https://1.2.3.4/h', 'https://x.internal/h'].map((u) => !!W.webhookTarget(u)), [true, false, false, false])
  eq('relay: JSON messages go out as JSON', [W.messageType('{"a":1}'), W.messageType('BTC up')], ['application/json', 'text/plain; charset=utf-8'])
  eq('relay: a placeholder payload rides along as JSON; a JSON message is sent as written; junk values dropped',
    [W.outgoing('BTC up', { ticker: 'BTCUSDT', 'strategy.order.action': 'buy', bad: { x: 1 } }), W.outgoing('{"a":1}', { ticker: 'X' }), W.outgoing('plain', undefined)],
    [{ body: '{"message":"BTC up","ticker":"BTCUSDT","strategy.order.action":"buy"}', type: 'application/json' }, { body: '{"a":1}', type: 'application/json' }, { body: 'plain', type: 'text/plain; charset=utf-8' }])
}

// ---- r3-indicators: zigzag, auto fib, patterns, new indicators, style, templates ----
{
  const M = await import(src('features/charts/indicators/math.ts'))
  const R = await import(src('features/charts/indicators/registry.ts'))
  const S = await import(src('features/charts/indicators/store.ts'))
  // A price path through the given turning points, 10 bars per leg.
  const path = (pts, step = 60000) => {
    const v = []
    for (let k = 1; k < pts.length; k++)
      for (let j = 0; j < 10; j++) v.push(pts[k - 1] + ((pts[k] - pts[k - 1]) * j) / 10)
    v.push(pts[pts.length - 1])
    return v.map((x, i) => ({ t: i * step, o: x, h: x, l: x, c: x, v: 1 }))
  }
  const turns = (z) => z.pivots.map((p) => [p.i, p.price, p.high])

  // ZigZag: legs end on a 5% reversal; the last leg is still running.
  const dt = path([100, 120, 105, 120, 100])
  const z = M.zigzag(dt, 5, 3)
  eq('zigzag: confirmed turns', turns(z), [[0, 100, false], [10, 120, true], [20, 105, false], [30, 120, true]])
  eq('zigzag: running extreme of the live leg', [z.last.i, z.last.price, z.last.high], [40, 100, false])
  eq('zigzag: a 20% deviation ignores the 12.5% dip', turns(M.zigzag(dt, 20, 3)), [[0, 100, false]])
  // Depth: a leg shorter than `depth` bars cannot end.
  eq('zigzag: depth 15 lets a 10-bar leg run on into the next', turns(M.zigzag(dt, 5, 15)), [[0, 100, false], [30, 120, true]])
  const zl = M.zigzagLine(dt, 5, 3)
  eq('zigzag line: values only at the turns', zl.map((v, i) => (v == null ? null : i)).filter((x) => x != null), [0, 10, 20, 30, 40])

  // Auto Fib: last confirmed swing 105 (bar 20) → 120 (bar 30); 0 at 120.
  const fib = M.autoFib(dt, 5, 3)
  eq('auto fib: drawn from the swing start', fib.from, 20)
  near('auto fib: 0 at the newest pivot', fib.levels[0], 120)
  near('auto fib: 0.618 retracement', fib.levels[4], 120 - 15 * 0.618)
  near('auto fib: 1 at the older pivot', fib.levels[6], 105)
  eq('auto fib: nothing before the swing', [fib.series[4][19], fib.series[4][40]], [null, 120 - 15 * 0.618])
  eq('auto fib: no swing, no levels', M.autoFib(path([100, 101]), 5, 3).levels, [])

  // Chart patterns from pivots.
  const kinds = (pts, dev = 5, tol = 1.5) =>
    M.chartPatterns(M.zigzag(path(pts), dev, 3).pivots, tol).map((p) => p.kind)
  eq('patterns: double top', kinds([90, 120, 100, 120.5, 95, 97]), ['dtop'])
  eq('patterns: double bottom', kinds([130, 100, 120, 100.5, 125, 123]), ['dbot'])
  eq('patterns: head & shoulders claims its pivots before a double bottom', kinds([100, 120, 110, 130, 110, 121, 95]), ['hs'])
  eq('patterns: inverse head & shoulders', kinds([130, 110, 120, 100, 120, 109, 135]), ['ihs'])
  eq('patterns: ascending triangle', kinds([90, 120, 100, 120, 110, 121, 100], 3), ['asc'])
  eq('patterns: descending triangle', kinds([130, 100, 120, 100, 110, 99.5, 112], 3), ['desc'])
  eq('patterns: symmetric triangle', kinds([90, 130, 100, 120, 108, 113], 3), ['sym'])
  eq('patterns: unequal tops are no double top', kinds([90, 120, 100, 130, 95, 97]), [])
  const hs = M.chartPatterns(M.zigzag(path([100, 120, 110, 130, 110, 121, 95]), 5, 3).pivots, 1.5)[0]
  eq('patterns: H&S completes on the right shoulder, bearish', [hs.at, hs.bullish], [50, false])
  const ps = M.patternSeries(70, [hs])
  near('pattern series: outline interpolated between pivots', ps[0][15], 115)
  eq('pattern series: gaps outside the pattern', [ps[0][9], ps[0][51], ps[2][15]], [null, null, null])
  near('pattern series: neckline', ps[1][30], 110)

  // Chandelier Exit: flat, then a collapse flips it short with a sell.
  const bar = (i, h, l, c) => ({ t: i * 60000, o: c, h, l, c, v: 1 })
  const ceBars = Array.from({ length: 30 }, (_, i) => bar(i, 101, 99, 100)).concat([bar(30, 100, 80, 80)])
  const ce = M.chandelier(ceBars, 5, 1)
  near('chandelier: long stop = highest high - ATR', ce.long[20], 101 - 2)
  eq('chandelier: no short stop while long', ce.short[20], null)
  ok('chandelier: a close under the long stop flips short with a sell', ce.sell[30] != null && ce.long[30] == null && ce.short[30] != null)

  // Fisher Transform: flat range reads the middle (0); trigger is a bar late.
  const fl = M.fisher(Array.from({ length: 12 }, (_, i) => bar(i, 101, 99, 100)), 5)
  near('fisher: flat range is 0', fl.fisher[11], 0)
  eq('fisher: warms up after length bars', [fl.fisher[3], fl.fisher[4] != null], [null, true])
  const rise = M.fisher(path([100, 200]), 9)
  ok('fisher: a steady rise reads positive, trigger lags', rise.fisher[10] > 0 && rise.trigger[10] === rise.fisher[9])

  // KST on a steady 1%-per-bar compounding rise: every ROC is constant.
  const geo = Array.from({ length: 80 }, (_, i) => 100 * Math.pow(1.01, i))
  const k = M.kst(geo, 1, 2, 3, 4, 2, 2, 2, 2, 3)
  const r = (n) => (Math.pow(1.01, n) - 1) * 100
  near('kst: weighted sum of smoothed ROCs', k.line[79], r(1) + 2 * r(2) + 3 * r(3) + 4 * r(4), 1e-9)
  near('kst: signal is its SMA', k.signal[79], k.line[79], 1e-9)

  // Pivot point levels by hand: H 110, L 90, C 100 (open 104 for Woodie).
  const tr = M.pivotLevels(110, 90, 100, 1)
  eq('pivots: traditional P/R1/S1/R2/S2/R3/S3', [tr.p, tr.r[0], tr.s[0], tr.r[1], tr.s[1], tr.r[2], tr.s[2]], [100, 110, 90, 120, 80, 130, 70])
  const fb = M.pivotLevels(110, 90, 100, 2)
  near('pivots: fibonacci R1', fb.r[0], 107.64)
  const wd = M.pivotLevels(110, 90, 100, 3, 104)
  eq('pivots: woodie pivot uses the new open', [wd.p, wd.r[0], wd.s[0]], [102, 114, 94])
  const cm = M.pivotLevels(110, 90, 100, 4)
  near('pivots: camarilla R1', cm.r[0], 100 + 22 / 12)
  near('pivots: camarilla S4', cm.s[3], 100 - 11)
  // Daily periods: day 2 draws day 1's levels, starting from its second bar.
  const day = 86400000
  const pp = M.pivotPoints([bar(0, 110, 90, 100), { ...bar(0, 105, 95, 100), t: day }, { ...bar(0, 106, 96, 101), t: day + 3600000 }], 1, 1)
  eq('pivot points: first bar of a period is a break', [pp.p[0], pp.p[1], pp.p[2]], [null, null, 100])
  eq('pivot points: R4 is Camarilla only', pp.r4[2], null)

  // The registry carries the new indicators and they compute.
  const ids = ['zigzag', 'autofib', 'chandelier', 'fisher', 'kst', 'pivotpts', 'patterns']
  ok('registry: new indicators listed', ids.every((id) => R.indicatorDef(id)))
  const pat = R.indicatorDef('patterns').compute([], path([100, 120, 110, 130, 110, 121, 95]), { dev: 5, depth: 3, tol: 1.5 })
  eq('registry: pattern marker code names the pattern', R.indicatorDef('patterns').outputs[5].labelFrom.texts[pat.code[50]], 'H&S')
  ok('registry: bearish marker on the completing bar', pat.bear[50] != null && pat.bull.every((v) => v == null))

  // Interval groups for the Visibility tab.
  eq('tf group: seconds / minutes / hours / days', [S.tfGroupFor(5000), S.tfGroupFor(300000), S.tfGroupFor(4 * 3600000), S.tfGroupFor(7 * day)], ['s', 'm', 'h', 'd'])
  eq('bar step: smallest recent gap (a weekend gap ignored)', S.barStepMs([{ t: 0 }, { t: 3600000 }, { t: 3 * 86400000 }, { t: 3 * 86400000 + 3600000 }]), 3600000)

  // Style settings: cleaned on load, persisted only when set.
  const look = S.sanitizeLook({
    styles: { v: { color: '#ff0000', width: 9, style: 'dotted', visible: false }, x: { color: 'url(evil)' } },
    precision: 4,
    levels: [20, 'x', 80],
    tfVisibility: { s: false, m: true, zz: false },
  })
  eq('style: bad width and colour dropped', look.styles, { v: { color: '#ff0000', style: 'dotted', visible: false } })
  eq('style: precision, levels, tf groups', [look.precision, look.levels, look.tfVisibility], [4, [20, 80], { s: false }])
  eq('style: nothing set, nothing added', S.sanitizeLook({}), {})
  let saved = null
  const st = S.createIndicatorStore({ id: 't', max: 10, load: () => null, save: (d) => (saved = d), prefix: 't' })
  st.addIndicator('rsi')
  const u = st.getIndicators()[0].uid
  eq('style: an untouched instance persists in its old shape', Object.keys(saved[0]).sort(), ['params', 'source', 'type', 'uid', 'visible'])
  st.setStyle(u, 'v', { color: '#00ff00', width: 3 })
  st.setStyle(u, 'v', { style: 'dashed' })
  st.setPrecision(u, 3)
  st.setLevels(u, [25, 75])
  st.setTfVisible(u, 'd', false)
  eq('style: setters merge and persist', [saved[0].styles, saved[0].precision, saved[0].levels, saved[0].tfVisibility], [{ v: { color: '#00ff00', width: 3, style: 'dashed' } }, 3, [25, 75], { d: false }])
  eq('style: round-trips through sanitize', S.sanitizeIndicators(saved)[0].styles, saved[0].styles)
  ok('style: hidden on the days group only', !S.shownOnTf(st.getIndicators()[0], 'd') && S.shownOnTf(st.getIndicators()[0], 'h'))
  st.resetLook(u)
  eq('style: defaults drop every override', Object.keys(saved[0]).sort(), ['params', 'source', 'type', 'uid', 'visible'])

  // Templates: uids re-keyed, references follow.
  let n = 0
  const re = S.remapUids([{ uid: 'a1', type: 'obv', source: 'close' }, { uid: 'a2', type: 'rsi', source: 'a1.v' }, { uid: 'a3', type: 'sma', source: 'zz.v' }], () => 'n' + n++)
  eq('templates: fresh uids, sources remapped, dangling to close', re.map((x) => [x.uid, x.source]), [['n0', 'close'], ['n1', 'n0.v'], ['n2', 'close']])

  const mem = new Map()
  const prevLS = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    },
  })
  const T = await import(src('features/charts/indicators/templates.ts'))
  const other = S.createIndicatorStore({ id: 'o', max: 10, load: () => null, save: () => {}, prefix: 'o' })
  st.addIndicator('obv')
  const obvUid = st.getIndicators()[1].uid
  st.setSource(u, obvUid + '.v')
  st.setStyle(u, 'v', { color: '#123456' })
  ok('templates: saved', T.saveTemplate('  My   set ', st.getIndicators()))
  eq('templates: listed under a clean name', T.listTemplates().map((t) => t.name), ['My set'])
  ok('templates: same name replaces', T.saveTemplate('my set', st.getIndicators()) && T.listTemplates().length === 1)
  ok('templates: empty name refused', !T.saveTemplate('   ', st.getIndicators()))
  ok('templates: applied', T.applyTemplate(other, 'my set'))
  const got = other.getIndicators()
  eq('templates: types and styles carried over', got.map((i) => [i.type, i.styles?.v?.color ?? null]), [['rsi', '#123456'], ['obv', null]])
  ok('templates: applied under new uids with the reference kept', got[0].uid !== u && got[0].source === got[1].uid + '.v')
  T.deleteTemplate('my set')
  eq('templates: deleted', T.listTemplates(), [])
  T.toggleFavourite('rsi')
  T.toggleFavourite('kst')
  T.toggleFavourite('rsi')
  eq('favourites: toggled', T.favourites(), ['kst'])
  if (prevLS) Object.defineProperty(globalThis, 'localStorage', prevLS)
  else delete globalThis.localStorage
}

{
  // r3-strategy: broker emulator, arrays, fill/alertcondition, error hints.
  const { runPine } = await import(src('features/charts/pine/runtime.ts'))
  const S = await import(src('features/charts/pine/strategy.ts'))
  const P = await import(src('features/charts/pine/indicator.ts'))
  const bar = (i, o, h, l, c) => ({ t: i * 60000, o, h, l, c, v: 1 })
  const cfg = (x = {}) => ({ ...S.DEFAULT_STRATEGY, mintick: 1, ...x })
  const lastOf = (a) => a[a.length - 1]
  const catchErr = (fn) => {
    try {
      fn()
      return null
    } catch (e) {
      return e
    }
  }

  // Path model: open → nearer extreme → farther extreme → close.
  eq('broker path: high nearer goes up first', S.barPath(bar(0, 100, 104, 94, 100)), [100, 104, 94, 100])
  eq('broker path: low nearer goes down first', S.barPath(bar(0, 100, 108, 95, 100)), [100, 95, 108, 100])
  eq('broker reach: gap past the level fills at the open', S.reach([100, 104, 94, 100], 98, true), [0, 100])
  eq('broker reach: crossing fills at the level', S.reach([100, 104, 94, 100], 102, true), [0.5, 102])
  eq('broker reach: never reached', S.reach([100, 104, 94, 100], 110, true), null)

  // Market entry next open, bracket exit in the same bar it is reached.
  const runBroker = (bars, place, c) => {
    const b = S.createBroker(cfg(c), bars)
    bars.forEach((_, i) => {
      b.beginBar(i)
      place(b, i)
      b.endBar(i)
    })
    return b.report()
  }
  const bracket = (b, i) => {
    if (i === 0) {
      b.entry({ id: 'L', side: 1 })
      b.exit({ id: 'X', from: 'L', profit: 3, loss: 4 })
    }
  }
  const up = runBroker([bar(0, 100, 101, 99, 100), bar(1, 100, 104, 94, 100)], bracket)
  eq('broker: market entry fills at the next open', [up.trades[0].entryBar, up.trades[0].entryPrice], [1, 100])
  eq('broker: take profit first when the high comes first', [up.trades[0].exitId, up.trades[0].exitPrice, up.trades[0].profit], ['X', 103, 3])
  const dn = runBroker([bar(0, 100, 101, 99, 100), bar(1, 100, 108, 95, 100)], bracket)
  eq('broker: stop first when the low comes first', [dn.trades[0].exitPrice, dn.trades[0].profit], [96, -4])
  eq('broker: summary counts the loss', [dn.summary.totalTrades, dn.summary.losses, dn.summary.winRate, dn.summary.netProfit], [1, 1, 0, -4])
  const lim = runBroker(
    [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 97, 99, 90, 92)],
    (b, i) => i === 0 && b.entry({ id: 'B', side: 1, qty: 1, limit: 98 }),
  )
  eq('broker: buy limit gapped through fills at the open', [lim.trades[0].entryBar, lim.trades[0].entryPrice], [2, 97])
  const stp = runBroker(
    [bar(0, 100, 101, 99, 100), bar(1, 100, 106, 99, 105)],
    (b, i) => i === 0 && b.entry({ id: 'B', side: 1, qty: 2, stop: 103 }),
    { slippage: 1 },
  )
  eq('broker: buy stop fills at the level plus slippage', [stp.trades[0].entryPrice, stp.trades[0].qty], [104, 2])
  const trail = runBroker(
    [bar(0, 100, 100, 100, 100), bar(1, 100, 110, 100, 110), bar(2, 110, 111, 104, 105)],
    (b, i) => {
      if (i === 0) {
        b.entry({ id: 'L', side: 1 })
        b.exit({ id: 'T', from: 'L', trailPoints: 5, trailOffset: 3 })
      }
    },
  )
  eq('broker: trailing stop follows the high', [trail.trades[0].exitBar, trail.trades[0].exitPrice], [2, 107])

  // Through runPine: reversal, position_size, history, open trade.
  const k = [bar(0, 10, 10, 10, 10), bar(1, 11, 12, 11, 12), bar(2, 13, 13, 13, 13), bar(3, 14, 14, 14, 14)]
  const rv = runPine(`strategy("rev", initial_capital=1000)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=2)
if bar_index == 1
    strategy.entry("S", strategy.short, qty=1)
plot(strategy.position_size, "pos")
plot(strategy.position_size[1], "prev")`, k)
  eq('strategy: position_size per bar', rv.plots[0].values, [0, 2, -1, -1])
  eq('strategy: position_size[1]', rv.plots[1].values.slice(1), [0, 2, -1])
  eq('strategy: reversal closes the long at the open', [rv.strategy.trades[0].exitId, rv.strategy.trades[0].exitPrice, rv.strategy.trades[0].profit], ['S', 13, 4])
  eq('strategy: the open short is marked at the last close', [rv.strategy.trades[1].open, rv.strategy.trades[1].profit], [true, -1])
  eq('strategy: equity per bar', rv.strategy.equity, [1000, 1002, 1004, 1003])
  eq('strategy: net profit, open P&L', [rv.strategy.summary.netProfit, rv.strategy.summary.openPL], [4, -1])
  eq('strategy: markers for entries and exits', P.tradeShapes(rv.strategy).map((s) => [s.bar, s.text, s.shape]), [[1, 'L', 'arrowUp'], [2, 'S', 'arrowDown'], [2, 'S', 'arrowDown']])
  const pyr = (n) => runPine(`strategy("p", pyramiding=${n})
if bar_index < 3
    strategy.entry("L", strategy.long)
plot(close)`, k).strategy.trades.length
  eq('strategy: pyramiding 0 allows one entry, 2 allows two', [pyr(0), pyr(2)], [1, 2])
  const com = runPine(`strategy("c", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=50, commission_type=strategy.commission.cash_per_order, commission_value=1)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.close("L")
plot(close)`, k).strategy
  eq('strategy: % of equity sizing, cash commission, close', [com.trades[0].qty, com.trades[0].profit, com.summary.commission], [50, 98, 2])
  const poc = runPine(`strategy("o", process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L", strategy.long)
plot(close)`, k).strategy
  eq('strategy: process_orders_on_close fills at the signal bar close', [poc.trades[0].entryBar, poc.trades[0].entryPrice], [0, 10])
  const ind = runPine('indicator("i")\nstrategy.entry("L", strategy.long)\nplot(close)', k)
  eq('strategy: orders in an indicator are a warning', [ind.warnings, ind.strategy], [['strategy.entry'], undefined])

  // strategy-parity: partial exits, stop-limit, OCA, FIFO/ANY, risk rules,
  // margin, commission types, trade-list functions. Flat bars (o=h=l=c)
  // unless a range matters.
  const flat = (i, p, t = i * 60000) => ({ t, o: p, h: p, l: p, c: p, v: 1 })
  const strat = (body, bars, head = '', opts = {}) =>
    runPine(`strategy("t", initial_capital=1000${head})\n${body}\nplot(close)`, bars, {}, opts).strategy
  const tr = (s) => s.trades.map((t) => [t.entryId, t.exitId ?? null, t.qty, t.entryPrice, t.exitPrice ?? null, t.profit, !!t.open])

  // Partial exits: qty_percent closes half, qty closes one more, the rest stays open.
  const px = strat(`if bar_index == 0
    strategy.entry("L", strategy.long, qty=4)
    strategy.exit("TP1", "L", qty_percent=50, limit=12)
    strategy.exit("TP2", "L", qty=1, limit=14)`, [flat(0, 10), bar(1, 10, 12, 10, 11), bar(2, 11, 15, 11, 14), flat(3, 14)])
  eq('strategy: exit qty_percent then qty, remainder open', tr(px), [['L', 'TP1', 2, 10, 12, 4, false], ['L', 'TP2', 1, 10, 14, 4, false], ['L', null, 1, 10, null, 4, true]])
  const pxPos = runPine(`strategy("t")
if bar_index == 0
    strategy.entry("L", strategy.long, qty=4)
    strategy.exit("TP1", "L", qty_percent=50, limit=12)
plot(strategy.position_size)`, [flat(0, 10), bar(1, 10, 12, 10, 11), flat(2, 11)])
  eq('strategy: position_size after a partial exit', pxPos.plots[0].values, [0, 2, 2])

  // Stop-limit entries: the stop arms the limit; it fills where the path then reaches the limit.
  const sl1 = strat(`if bar_index == 0
    strategy.entry("B", strategy.long, stop=103, limit=104)`, [bar(0, 100, 101, 99, 100), bar(1, 100, 106, 99, 105)])
  eq('strategy: stop-limit fills at the stop when it is already inside the limit', [sl1.trades[0].entryBar, sl1.trades[0].entryPrice], [1, 103])
  const sl2 = strat(`if bar_index == 0
    strategy.entry("B", strategy.long, stop=103, limit=102)`, [bar(0, 100, 101, 99, 100), bar(1, 100, 106, 99, 105), bar(2, 105, 105, 101, 102)])
  eq('strategy: stop-limit waits for the limit after the stop', [sl2.trades.length, sl2.trades[0].entryBar, sl2.trades[0].entryPrice], [1, 2, 102])
  const slo = strat(`if bar_index == 0
    strategy.order("S", strategy.short, stop=97, limit=96)`, [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 94, 95)])
  eq('strategy: strategy.order sell stop-limit fills at the stop', [slo.trades[0].dir, slo.trades[0].entryPrice], ['short', 97])

  // Entry fill rules: a limit the open gaps through fills at the open; a stop gapped fills at the open.
  const gapStop = strat(`if bar_index == 0
    strategy.entry("B", strategy.long, stop=103)`, [flat(0, 100), bar(1, 105, 106, 104, 105)])
  eq('strategy: buy stop gapped through fills at the open', gapStop.trades[0].entryPrice, 105)
  const limT = strat(`if bar_index == 0
    strategy.entry("B", strategy.long, limit=98)`, [flat(0, 100), bar(1, 100, 101, 97, 100)])
  eq('strategy: buy limit fills at the limit when the range touches it', limT.trades[0].entryPrice, 98)

  // OCA groups.
  const ocaBars = [bar(0, 100, 101, 99, 100), bar(1, 100, 106, 99, 105), bar(2, 97, 99, 90, 92)]
  const ocaC = strat(`if bar_index == 0
    strategy.entry("A", strategy.long, limit=98, oca_name="G", oca_type=strategy.oca.cancel)
    strategy.entry("B", strategy.long, stop=103, oca_name="G", oca_type=strategy.oca.cancel)`, ocaBars, ', pyramiding=2')
  eq('strategy: oca cancel drops the other order when one fills', tr(ocaC).map((t) => t[0]), ['B'])
  const ocaN = strat(`if bar_index == 0
    strategy.entry("A", strategy.long, limit=98, oca_name="G", oca_type=strategy.oca.none)
    strategy.entry("B", strategy.long, stop=103, oca_name="G", oca_type=strategy.oca.none)`, ocaBars, ', pyramiding=2')
  eq('strategy: oca none leaves both', tr(ocaN).map((t) => [t[0], t[3]]), [['B', 103], ['A', 97]])
  const ocaR = strat(`if bar_index == 0
    strategy.entry("A", strategy.long, qty=1, limit=99, oca_name="G", oca_type=strategy.oca.reduce)
    strategy.entry("B", strategy.long, qty=3, stop=103, oca_name="G", oca_type=strategy.oca.reduce)`, ocaBars, ', pyramiding=2')
  eq('strategy: oca reduce shrinks the other order by the filled contracts', tr(ocaR).map((t) => [t[0], t[2], t[3]]), [['A', 1, 99], ['B', 2, 103]])

  // close_entries_rule: FIFO closes the oldest trade whatever the exit names; ANY closes the named one.
  const fifoSrc = `if bar_index == 0
    strategy.entry("L1", strategy.long)
if bar_index == 1
    strategy.entry("L2", strategy.long)
if bar_index == 2
    strategy.close("L2")`
  const steps = [flat(0, 10), flat(1, 11), flat(2, 12), flat(3, 13)]
  eq('strategy: FIFO closes the oldest entry', tr(strat(fifoSrc, steps, ', pyramiding=2'))[0], ['L1', 'L2', 1, 11, 13, 2, false])
  eq('strategy: ANY closes the named entry', tr(strat(fifoSrc, steps, ', pyramiding=2, close_entries_rule="ANY"'))[0], ['L2', 'L2', 1, 12, 13, 1, false])

  // strategy.close qty / qty_percent / comment, close_all(immediately), cancel.
  const cq = strat(`if bar_index == 0
    strategy.entry("L", strategy.long, qty=3)
if bar_index == 1
    strategy.close("L", qty=1, comment="part")`, steps)
  eq('strategy: close qty closes part with its comment', [tr(cq)[0], cq.trades[0].exitComment, tr(cq)[1][2]], [['L', 'L', 1, 11, 12, 1, false], 'part', 2])
  const cp = strat(`if bar_index == 0
    strategy.entry("L", strategy.long, qty=4)
if bar_index == 1
    strategy.close("L", qty_percent=25)`, steps)
  eq('strategy: close qty_percent', [cp.trades[0].qty, cp.trades[1].qty], [1, 3])
  const ca = strat(`if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 2
    strategy.close_all(comment="bye", immediately=true)`, steps)
  eq('strategy: close_all(immediately) fills at that bar close', [ca.trades[0].exitBar, ca.trades[0].exitPrice, ca.trades[0].exitId, ca.trades[0].exitComment], [2, 12, 'Close all', 'bye'])
  const cn = strat(`if bar_index == 0
    strategy.entry("B", strategy.long, limit=98)
if bar_index == 1
    strategy.cancel("B")`, [flat(0, 100), flat(1, 100), flat(2, 97)])
  eq('strategy: cancel by id removes the working order', cn.trades.length, 0)

  // Sizing: fixed / cash / percent_of_equity; slippage in ticks; the three commission types.
  const cash = strat(`if bar_index == 0
    strategy.entry("L", strategy.long)`, steps, ', default_qty_type=strategy.cash, default_qty_value=500')
  eq('strategy: cash sizing = cash / close at placement', cash.trades[0].qty, 50)
  const fixed = strat(`if bar_index == 0
    strategy.entry("L", strategy.long)`, steps, ', default_qty_type=strategy.fixed, default_qty_value=7')
  eq('strategy: fixed sizing', fixed.trades[0].qty, 7)
  // 10 % of 1000 equity at close 10 = 10 contracts; the second entry sizes off
  // the equity after the first trade's gain (1000 + 10 × 1 = 1010 → 10.1 at close 10? no:
  // placed on bar 2 at close 12: 1010 × 10 % / 12).
  const poe = strat(`if bar_index == 0 or bar_index == 2
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.close("L")`, steps, ', default_qty_type=strategy.percent_of_equity, default_qty_value=10')
  near('strategy: percent_of_equity sizing follows the equity', poe.trades[0].qty, 10)
  near('strategy: percent_of_equity resizes after a gain', poe.trades[1].qty, (1010 * 0.1) / 12)
  const slp = strat(`if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.close("L")`, steps, ', slippage=2', { mintick: 0.5 })
  eq('strategy: slippage in ticks on both market fills', [slp.trades[0].entryPrice, slp.trades[0].exitPrice], [12, 11])
  const cPct = strat(`if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.close("L")`, steps, ', commission_type=strategy.commission.percent, commission_value=1')
  near('strategy: percent commission on entry and exit', cPct.trades[0].profit, 1 - 0.11 - 0.12)
  near('strategy: commission paid total', cPct.summary.commission, 0.23)
  const cCon = strat(`if bar_index == 0
    strategy.entry("L", strategy.long, qty=2)
if bar_index == 1
    strategy.close("L")`, steps, ', commission_type=strategy.commission.cash_per_contract, commission_value=0.5')
  eq('strategy: cash per contract commission', [cCon.trades[0].profit, cCon.trades[0].commission], [0, 2])
  const cOrd = strat(`if bar_index == 0
    strategy.entry("L", strategy.long, qty=5)
if bar_index == 1
    strategy.close("L")`, steps, ', commission_type=strategy.commission.cash_per_order, commission_value=0.75')
  eq('strategy: cash per order commission is flat whatever the size', [cOrd.trades[0].profit, cOrd.trades[0].commission], [5 - 1.5, 1.5])

  // Trade-list functions and the new strategy.* variables.
  const tl = runPine(`strategy("t", initial_capital=1000, currency=currency.USDT)
if bar_index == 0
    strategy.entry("L", strategy.long, comment="in")
if bar_index == 1
    strategy.close("L", comment="out")
if bar_index == 2
    strategy.entry("S", strategy.short, qty=2)
plot(strategy.closedtrades.entry_price(0), "ep")
plot(strategy.closedtrades.exit_price(0), "xp")
plot(strategy.closedtrades.size(0), "sz")
plot(strategy.closedtrades.profit(0), "pf")
plot(strategy.closedtrades.max_runup(0), "ru")
plot(strategy.closedtrades.max_drawdown(0), "dd")
plot(strategy.closedtrades.entry_bar_index(0), "eb")
plot(strategy.closedtrades.exit_bar_index(0), "xb")
plot(strategy.opentrades.size(0), "os")
plot(strategy.opentrades.entry_price(0), "oe")
plot(strategy.max_contracts_held_all, "mh")
plot(strategy.max_contracts_held_short, "ms")
plot(strategy.avg_winning_trade, "aw")
plot(strategy.grossprofit_percent, "gp")
plot(strategy.netprofit_percent, "np")
plot(strategy.max_runup, "mr")
plot(strategy.opentrades.profit(0), "op")
plot(strategy.convert_to_account(5), "cv")
plot(strategy.default_entry_qty(20), "dq")
plot(strategy.closedtrades.entry_time(0), "et")
plot(strategy.closedtrades.exit_time(0), "xt")
plot(strategy.closedtrades.commission(0), "cm")
plot(strategy.closedtrades.profit_percent(0), "pp")`, [flat(0, 10), bar(1, 10, 13, 9, 12), flat(2, 12), flat(3, 15), flat(4, 18)])
  const last = (name) => lastOf(tl.plots.find((p) => p.title === name).values)
  eq('strategy: closedtrades entry/exit price, size, profit', ['ep', 'xp', 'sz', 'pf'].map(last), [10, 12, 1, 2])
  eq('strategy: closedtrades run-up / drawdown from bar extremes', ['ru', 'dd'].map(last), [3, 1])
  eq('strategy: closedtrades bar indexes and times', ['eb', 'xb', 'et', 'xt'].map(last), [1, 2, 60000, 120000])
  eq('strategy: closedtrades commission and profit percent', ['cm', 'pp'].map(last), [0, 20])
  eq('strategy: opentrades size is signed, entry price, marked profit', ['os', 'oe', 'op'].map(last), [-2, 15, -6])
  eq('strategy: max contracts held, all and short', ['mh', 'ms'].map(last), [2, 2])
  eq('strategy: avg winning trade, gross/net profit percent, max run-up', ['aw', 'gp', 'np', 'mr'].map(last), [2, 0.2, 0.2, 2])
  eq('strategy: convert_to_account is identity; default_entry_qty for fixed sizing', ['cv', 'dq'].map(last), [5, 1])
  eq('strategy: closedtrades functions are na before any trade', tl.plots.find((p) => p.title === 'ep').values[0], null)
  const ids = runPine(`strategy("t")
if bar_index == 0
    strategy.entry("L", strategy.long, comment="in")
if bar_index == 1
    strategy.close("L", comment="out")
plot(strategy.closedtrades.entry_id(0) == "L" and strategy.closedtrades.exit_id(0) == "L" and strategy.closedtrades.entry_comment(0) == "in" and strategy.closedtrades.exit_comment(0) == "out" ? 1 : 0)
plot(strategy.account_currency == "USD" ? 1 : 0)`, steps)
  eq('strategy: closedtrades ids and comments; account currency', [lastOf(ids.plots[0].values), lastOf(ids.plots[1].values)], [1, 1])
  const cur = runPine(`strategy("t", currency=currency.USDT, calc_on_every_tick=true, calc_on_order_fills=true, margin_long=100, margin_short=100)
plot(strategy.account_currency == "USDT" ? 1 : 0)`, steps)
  eq('strategy: currency / calc_on_* / margin params are accepted without warnings', [lastOf(cur.plots[0].values), cur.warnings], [1, []])
  eq('strategy: properties travel with the report', [cur.strategy.cfg.currency, cur.strategy.cfg.marginLong, cur.strategy.cfg.calcOnEveryTick, cur.strategy.barMs, cur.strategy.range], ['USDT', 100, true, 60000, [0, 180000]])

  // Exit comments by leg.
  const xc = strat(`if bar_index == 0
    strategy.entry("L", strategy.long)
    strategy.exit("X", "L", profit=2, loss=2, comment_profit="tp", comment_loss="sl")`, [flat(0, 10), bar(1, 10, 11, 10, 10), bar(2, 10, 13, 10, 12)], '', { mintick: 1 })
  eq('strategy: comment_profit on the take-profit leg', [xc.trades[0].exitPrice, xc.trades[0].exitComment], [12, 'tp'])

  // Risk rules.
  const ra = strat(`strategy.risk.allow_entry_in(strategy.direction.long)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1
    strategy.entry("S", strategy.short)`, steps)
  eq('strategy: allow_entry_in(long): a short entry only closes the long', tr(ra), [['L', 'S', 1, 11, 12, 1, false]])
  const rs = strat(`strategy.risk.allow_entry_in(strategy.direction.long)
if bar_index == 0
    strategy.entry("S", strategy.short)`, steps)
  eq('strategy: allow_entry_in(long): a short entry when flat does nothing', rs.trades.length, 0)
  const rp = strat(`strategy.risk.max_position_size(3)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=5)`, steps)
  eq('strategy: max_position_size caps the entry', rp.trades[0].qty, 3)
  const rd = strat(`strategy.risk.max_drawdown(5, strategy.cash)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 3
    strategy.entry("L2", strategy.long)`, [flat(0, 10), flat(1, 10), flat(2, 4), flat(3, 5), flat(4, 6)])
  eq('strategy: max_drawdown closes at that bar close and halts entries', tr(rd), [['L', 'Max drawdown', 1, 10, 4, -6, false]])
  const rdp = strat(`strategy.risk.max_drawdown(50, strategy.percent_of_equity)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=100)`, [flat(0, 10), flat(1, 10), flat(2, 6), flat(3, 4)])
  eq('strategy: max_drawdown in percent of equity', [rdp.trades[0].exitBar, rdp.trades[0].exitPrice], [3, 4])
  const dayBars = [flat(0, 10, 0), flat(1, 10, 1 * 60000), flat(2, 7, 2 * 60000), flat(3, 7, 86400000), flat(4, 7, 86400000 + 60000)]
  const ri = strat(`strategy.risk.max_intraday_loss(2, strategy.cash)
if bar_index == 0 or bar_index == 2 or bar_index == 3
    strategy.entry("L", strategy.long)`, dayBars)
  eq('strategy: max_intraday_loss closes, blocks the day, allows the next day', tr(ri), [['L', 'Max intraday loss', 1, 10, 7, -3, false], ['L', null, 1, 7, null, 0, true]])
  const rf = strat(`strategy.risk.max_intraday_filled_orders(2)
if bar_index == 0 or bar_index == 1 or bar_index == 2
    strategy.entry("L", strategy.long)`, [flat(0, 10), flat(1, 11), flat(2, 12), flat(3, 13), flat(4, 14)], ', pyramiding=5')
  eq('strategy: max_intraday_filled_orders liquidates after N fills that day', tr(rf).map((t) => [t[0], t[1], t[4]]), [['L', 'Max filled orders', 12], ['L', 'Max filled orders', 12]])
  const days = [flat(0, 10, 0), flat(1, 10, 86400000), flat(2, 9, 2 * 86400000), flat(3, 8, 3 * 86400000), flat(4, 7, 4 * 86400000), flat(5, 6, 5 * 86400000)]
  const rc = strat(`strategy.risk.max_cons_loss_days(2)
if bar_index == 0
    strategy.entry("L", strategy.long)`, days)
  eq('strategy: max_cons_loss_days liquidates after two losing days', tr(rc), [['L', 'Max loss days', 1, 10, 8, -2, false]])

  // Margin call: equity cannot cover margin_long % of the position value.
  const mg = strat(`if bar_index == 0
    strategy.entry("L", strategy.long, qty=10)`, [flat(0, 10), flat(1, 10), flat(2, 8), flat(3, 9)], ', margin_long=50', {})
  const mgR = runPine(`strategy("m", initial_capital=50, margin_long=50)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=10)
plot(close)`, [flat(0, 10), flat(1, 10), flat(2, 8), flat(3, 9)]).strategy
  eq('strategy: no margin call while equity covers the margin', mg.summary.marginCalls, 0)
  // TradingView's stepwise rule: close 8 → equity 30, margin 40, available −10,
  // loss −20, cover trunc(20 / 8) = 2 → 4 × 2 = 8 contracts close; 2 stay open.
  eq('strategy: margin call closes 4× the shortfall at the bar close', [tr(mgR), mgR.summary.marginCalls], [[['L', 'Margin call', 8, 10, 8, -16, false], ['L', null, 2, 10, null, -2, true]], 1])
  eq('strategy: equity after the partial margin call', mgR.equity, [50, 50, 30, 32])
  const mgAllR = runPine(`strategy("m", initial_capital=50, margin_long=50)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=10)
plot(close)`, [flat(0, 10), flat(1, 10), flat(2, 5)]).strategy
  eq('strategy: margin call takes the whole position when 4× the cover exceeds it', tr(mgAllR), [['L', 'Margin call', 10, 10, 5, -50, false]])
  const mgStep = runPine(`strategy("m", initial_capital=50, margin_long=50)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=10)
plot(close)`, [flat(0, 10), flat(1, 10), flat(2, 9.95)]).strategy
  eq('strategy: a margin call closes at least one contract', [mgStep.trades[0].qty, mgStep.trades[1].qty], [1, 9])
  // margin_liquidation_price: long (avg·q − cash) / (q(1 − r)) = (100 − 80) / 5 = 4; short (cash + avg·q) / (q(1 + r)) = 180 / 15 = 12.
  const liqBars = [flat(0, 10), flat(1, 10), flat(2, 10)]
  const liqL = runPine(`strategy("m", initial_capital=80, margin_long=50)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=10)
plot(strategy.margin_liquidation_price)
plot(strategy.opentrades.capital_held)
plot(strategy.closedtrades.first_index)`, liqBars)
  eq('strategy: margin_liquidation_price for a long, na before the position', liqL.plots[0].values, [null, 4, 4])
  eq('strategy: opentrades.capital_held is the margin share of the entry value; closedtrades.first_index 0', [liqL.plots[1].values, liqL.plots[2].values], [[0, 50, 50], [0, 0, 0]])
  const liqS = runPine(`strategy("m", initial_capital=80, margin_short=50)
if bar_index == 0
    strategy.entry("S", strategy.short, qty=10)
plot(strategy.margin_liquidation_price)`, liqBars)
  eq('strategy: margin_liquidation_price for a short', lastOf(liqS.plots[0].values), 12)
  // Capital 200 covers the 100 % margin of 10 × 10, so the position stays whole.
  const liq100 = runPine(`strategy("m", initial_capital=200, margin_long=100)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=10)
plot(strategy.margin_liquidation_price)
plot(strategy.opentrades.capital_held)`, liqBars)
  eq('strategy: margin_liquidation_price is na at 100 % margin; capital_held the full entry value', [lastOf(liq100.plots[0].values), lastOf(liq100.plots[1].values)], [null, 100])

  // Live bar: orders on the forming bar wait for its close unless calc_on_every_tick.
  const onLast = (head, opts) => strat(`if bar_index == last_bar_index
    strategy.entry("L", strategy.long)`, steps, ', process_orders_on_close=true' + head, opts).trades.length
  eq('strategy: an entry on the forming bar is held until the bar closes', [onLast('', {}), onLast('', { forming: true }), onLast(', calc_on_every_tick=true', { forming: true })], [1, 0, 1])
  const every = (opts) => strat(`strategy.entry("L", strategy.long)
if bar_index == last_bar_index
    strategy.close("L")`, steps, ', process_orders_on_close=true', opts)
  eq('strategy: entry every bar — the close on the forming bar waits, earlier bars fill', [tr(every({})), tr(every({ forming: true }))], [[['L', 'L', 1, 10, 13, 3, false]], [['L', null, 1, 10, null, 3, true]]])
  const heldPrev = strat(`if bar_index == 2
    strategy.entry("L", strategy.long)`, steps, '', { forming: true }).trades
  eq('strategy: an order from the bar before still fills at the forming bar open', [heldPrev[0].entryBar, heldPrev[0].entryPrice], [3, 13])

  // chart.is_*: from the chart style; a strategy on derived bars is warned.
  const RT = await import(src('features/charts/pine/runtime.ts'))
  const isStyle = (style) => {
    const r = runPine('indicator("s")\nplot(chart.is_standard ? 1 : 0)\nplot(chart.is_heikinashi ? 1 : 0)\nplot(chart.is_renko ? 1 : 0)\nplot(chart.is_kagi ? 1 : 0)\nplot(chart.is_linebreak ? 1 : 0)\nplot(chart.is_pnf ? 1 : 0)\nplot(chart.is_range ? 1 : 0)', steps, {}, style ? { chartStyle: style } : {})
    return r.plots.map((p) => lastOf(p.values))
  }
  eq('pine chart.is_*: standard by default and for hollow/line styles', [isStyle(''), isStyle('hollow'), isStyle('line')], [[1, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]])
  eq('pine chart.is_*: heikin / renko / kagi / linebreak / pnf / range', [isStyle('heikin'), isStyle('renko'), isStyle('kagi'), isStyle('linebreak'), isStyle('pnf'), isStyle('range')], [[0, 1, 0, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0], [0, 0, 0, 0, 1, 0, 0], [0, 0, 0, 0, 0, 1, 0], [0, 0, 0, 0, 0, 0, 1]])
  const haStrat = runPine('strategy("h")\nplot(close)', steps, {}, { chartStyle: 'heikin' })
  const stdStrat = runPine('strategy("h")\nplot(close)', steps, {}, { chartStyle: 'candle' })
  eq('pine chart.is_*: a strategy on derived bars gets one warning, none on candles', [haStrat.warnings.length, /^Strategy on heikin bars/.test(haStrat.warnings[0]), stdStrat.warnings], [1, true, []])

  // barstate.*: the forming last bar, the realtime start, isnew across tick re-runs.
  RT.resetVarip()
  const bsSrc = 'indicator("b")\nplot(barstate.isconfirmed ? 1 : 0)\nplot(barstate.isrealtime ? 1 : 0)\nplot(barstate.ishistory ? 1 : 0)\nplot(barstate.isnew ? 1 : 0)\nplot(barstate.islastconfirmedhistory ? 1 : 0)\nplot(barstate.islast ? 1 : 0)'
  const bs = (bars, opts) => runPine(bsSrc, bars, {}, { ticker: 'X', period: '1', ...opts }).plots.map((p) => p.values)
  const bs1 = bs(steps, {})
  eq('pine barstate: closed last bar — confirmed everywhere, realtime/history split at the last bar', bs1, [[1, 1, 1, 1], [0, 0, 0, 1], [1, 1, 1, 0], [1, 1, 1, 1], [0, 0, 0, 1], [0, 0, 0, 1]])
  const bs2 = bs(steps, { forming: true })
  eq('pine barstate: forming last bar — not confirmed, not new on the re-run, islastconfirmedhistory one back', bs2, [[1, 1, 1, 0], [0, 0, 0, 1], [1, 1, 1, 0], [1, 1, 1, 0], [0, 0, 1, 0], [0, 0, 0, 1]])
  const bs3 = bs(steps, { forming: true, liveFirstBar: 2 })
  eq('pine barstate: realtime from liveFirstBar, history before it', [bs3[1], bs3[2]], [[0, 0, 1, 1], [1, 1, 0, 0]])
  const bs4 = bs(steps.concat([flat(4, 14)]), { forming: true, liveFirstBar: 2 })
  eq('pine barstate: a new last bar is new again; the bar before it is now confirmed', [bs4[3], bs4[0], bs4[4]], [[1, 1, 1, 1, 1], [1, 1, 1, 1, 0], [0, 0, 0, 1, 0]])
  eq('pine barstate: another chart has its own bar-seen mark', bs(steps, { forming: true, ticker: 'Y' })[3], [1, 1, 1, 1])
  // Two copies of one script on one chart (indicator.ts gives each its uid): each is new on its own first run.
  eq('pine barstate: a second instance of the same script (own uid) is new on its first run too', [bs(steps, { forming: true, uid: 'a' })[3], bs(steps, { forming: true, uid: 'b' })[3], bs(steps, { forming: true, uid: 'a' })[3]], [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 0]])
  RT.resetVarip()
  eq('pine barstate: resetVarip forgets the bar-seen mark', bs(steps, { forming: true })[3], [1, 1, 1, 1])
  eq('pine barstate: a security sub-run does not mark the bar', bs(steps, { forming: true, securityCtx: { key: 'k', captures: new Map() } })[3], [1, 1, 1, 1])

  // indicator.ts live-edge helpers.
  eq('pine live: liveFirstIndex by time', [P.liveFirstIndex([{ t: 0 }, { t: 1 }, { t: 2 }], 1), P.liveFirstIndex([{ t: 0 }, { t: 1 }, { t: 2 }], 5), P.liveFirstIndex([{ t: 0 }, { t: 1 }, { t: 2 }], 0), P.liveFirstIndex([], 0)], [1, 2, 0, -1])
  eq('pine live: isForming while the close time is ahead of the clock', [P.isForming(100, 50, 140), P.isForming(100, 50, 150), P.isForming(100, 0, 0)], [true, false, false])

  // Summary extras and the trade list rows.
  eq('strategy: summary max run-up and contracts held', [px.summary.maxRunup, px.summary.maxContractsHeld], [12, 4])
  eq('strategy: trade rows carry run-up / drawdown', [px.trades[0].runup, px.trades[0].drawdown], [4, 0])

  // Arrays.
  const ar = runPine(`indicator("arr")
var a = array.new_float(0)
array.push(a, bar_index)
b = array.from(3, 1, 2)
array.sort(b)
c = array.slice(b, 1)
plot(array.size(a), "size")
plot(array.sum(b), "sum")
plot(array.get(b, -1), "last")
plot(array.min(b) + 10 * array.max(b), "minmax")
plot(array.avg(c), "avg")
plot(array.includes(b, 2) ? 1 : 0, "incl")
x = array.new_int(3, 7)
array.set(x, 0, 1)
array.unshift(x, 5)
p = array.pop(x)
s = array.shift(x)
x.push(9)
plot(p * 100 + s * 10 + x.size(), "ops")
y = array.copy(x)
array.clear(y)
plot(array.size(y) + array.size(x) * 10, "clear")
var array<float> q = array.new<float>(2, 1.5)
plot(array.sum(q), "generic")`, k)
  eq('array: var array persists across bars', lastOf(ar.plots[0].values), 4)
  eq('array: from / sort / sum / get(-1)', [lastOf(ar.plots[1].values), lastOf(ar.plots[2].values)], [6, 3])
  eq('array: min / max', lastOf(ar.plots[3].values), 31)
  eq('array: slice / avg / includes', [lastOf(ar.plots[4].values), lastOf(ar.plots[5].values)], [2.5, 1])
  eq('array: set / unshift / pop / shift / method push', lastOf(ar.plots[6].values), 753)
  eq('array: copy / clear', lastOf(ar.plots[7].values), 30)
  eq('array: array<float> type and array.new<float>', lastOf(ar.plots[8].values), 3)
  const oob = catchErr(() => runPine('indicator("e")\na = array.new_float(2)\nplot(array.get(a, 5))', k))
  ok('array: out of bounds names line and column', oob && oob.line === 3 && oob.col === 6 && /out of bounds/.test(oob.message), oob && oob.message)
  const emp = catchErr(() => runPine('a = array.new_float()\nv = array.pop(a)', k))
  ok('array: pop on an empty array is an error', emp && /empty/.test(emp.message), emp && emp.message)

  // fill / bgcolor / alertcondition.
  const fl = runPine(`indicator("f")
p1 = plot(high, "h")
p2 = plot(low, "l")
h1 = hline(1)
h2 = hline(2)
fill(p1, p2, color=color.red)
fill(h1, h2)
bgcolor(close > 12 ? color.green : na)
alertcondition(close > 12, "Up", "close above 12")`, k)
  eq('fill: between two plots', [fl.fills[0].plot1 === fl.plots[0].key, fl.fills[0].plot2 === fl.plots[1].key, fl.fills[0].color], [true, true, '#f23645'])
  eq('fill: between two hlines', [fl.fills[1].plot1, fl.fills[1].plot2], ['hline:0', 'hline:1'])
  eq('bgcolor: per bar', fl.bgcolors, [undefined, undefined, '#089981', '#089981'])
  eq('alertcondition: title, message, per-bar values', fl.alertconditions, [{ title: 'Up', message: 'close above 12', values: [false, false, true, true] }])

  // Error hints.
  const dy1 = catchErr(() => runPine('plot(clsoe)', k))
  ok('pine error: did you mean an identifier', dy1 && /did you mean 'close'/.test(dy1.message) && dy1.col === 6, dy1 && dy1.message)
  const dy2 = catchErr(() => runPine('plot(ta.ema2(close, 3))', k))
  ok('pine error: did you mean a function', dy2 && /did you mean 'ta.ema'/.test(dy2.message), dy2 && dy2.message)
  const dy3 = catchErr(() => runPine('plot(sma(close, 3))', k))
  ok('pine error: missing namespace suggested', dy3 && /did you mean 'ta.sma'/.test(dy3.message), dy3 && dy3.message)
}

{
  // r3-orderflow: real footprint book, imbalances, tick bars, depth history.
  const FB = await import(src('features/charts/orderflow/footprintBook.ts'))
  const FS = await import(src('features/charts/orderflow/footprintSource.ts'))
  const book = FB.createFootprintBook(2, 8)
  const tr = (bar, price, qty, buyerMaker, time, key = 'BTC|1m') =>
    FB.addFootprintTrade(book, { key, bar, end: bar + 60000, price, qty, buyerMaker, time })
  tr(60000, 100, 2, false, 61000)
  tr(60000, 100, 1, true, 61500)
  tr(60000, 101, 3, false, 62000)
  const b1 = book.bars.get(60000)
  eq('fp: bar volume and range', [b1.vol, b1.lo, b1.hi], [6, 100, 101])
  eq('fp: bar the page joined mid-way is partial', FB.barCoverage(book, b1), 'partial')
  tr(120000, 102, 1, false, 120500)
  eq('fp: bar opening after the first trade is real', FB.barCoverage(book, book.bars.get(120000)), 'real')
  tr(180000, 103, 1, false, 180500)
  eq('fp: oldest bar evicted past maxBars', [...book.bars.keys()], [120000, 180000])
  for (let i = 0; i < 20; i++) tr(180000, 103 + i * 0.01, 1, false, 181000 + i)
  const b3 = book.bars.get(180000)
  ok('fp: cells coarsen to stay under maxCells', b3.cells.size <= 8 && b3.step > FB.initialStep(103), b3.cells.size)
  const totalCells = [...b3.cells.values()].reduce((a, c) => a + c.buy + c.sell, 0)
  eq('fp: coarsening keeps every unit of volume', Math.round(totalCells * 1e6) / 1e6, 21)
  const rows = FB.rebucket(b1, 100, 101, 2)
  eq('fp: rebucket into candle rows (taker buy / taker sell)', rows.map((r) => [r.buy, r.sell]), [[2, 1], [3, 0]])
  tr(240000, 50, 1, false, 240500, 'ETH|1m')
  eq('fp: a new symbol|interval key starts over', [...book.bars.keys()], [240000])
  const R = (pairs) => pairs.map(([buy, sell], i) => ({ lo: i, hi: i + 1, buy, sell }))
  const fl = FB.imbalances(R([[1, 2], [7, 1], [9, 1], [10, 3], [1, 1]]), 3)
  eq('imbalance: diagonal buy vs sell one row below', fl.map((f) => f.buy), [false, true, true, true, false])
  eq('imbalance: diagonal sell vs buy one row above', FB.imbalances(R([[1, 9], [2, 1]]), 3).map((f) => f.sell), [true, false])
  eq('imbalance: minVol ignores tiny prints', FB.imbalances(R([[0, 0], [0.5, 0]]), 3, 1)[1].buy, false)
  eq('imbalance: stacked run of 3', FB.stackedImbalances(fl, 3), [{ side: 'buy', from: 1, to: 3 }])
  eq('imbalance: run of 2 is not stacked', FB.stackedImbalances(fl.slice(0, 3), 3), [])
  eq('poc: row with most volume', FB.pocRow(R([[1, 1], [5, 4], [2, 2]])), 1)
  eq('poc: empty bar', FB.pocRow(R([[0, 0]])), -1)
  const own = FB.createFootprintBook()
  FB.addFootprintTrade(own, { key: 'k', bar: 0, end: 60000, price: 100, qty: 1, buyerMaker: false, time: 0 })
  eq('fp source: matching bar is used', FS.realFootprint({ ms: 0, low: 99, high: 101 }, null, 60000, 4, own)?.coverage, 'real')
  eq('fp source: other interval rejected', FS.realFootprint({ ms: 0, low: 99, high: 101 }, null, 300000, 4, own), null)
  eq('fp source: trades outside the bar rejected', FS.realFootprint({ ms: 0, low: 200, high: 210 }, null, 60000, 4, own), null)

  const TB = await import(src('features/charts/orderflow/tickBars.ts'))
  ok('tick: N clamped, junk falls back to default', TB.clampTicks(3) === 10 && TB.clampTicks('x') === TB.DEFAULT_TICKS)
  const tape = TB.createTradeTape(100)
  for (let i = 0; i < 25; i++) TB.pushTrade(tape, 100 + (i % 5), 2, 1000 + i * 10)
  const t10 = TB.buildTickBars(tape, 10)
  eq('tick: 25 trades / 10 = 2 closed + 1 forming', t10.length, 3)
  eq('tick: bar OHLCV', [t10[0].o, t10[0].h, t10[0].l, t10[0].c, t10[0].v], [100, 104, 100, 104, 20])
  ok('tick: times strictly increasing by >= 1s', t10.every((b, i) => i === 0 || b.t - t10[i - 1].t >= TB.TICK_STEP_MS))
  eq('tick: forming bar volume', t10[2].v, 10)
  const ring = TB.createTradeTape(25)
  for (let i = 0; i < 37; i++) TB.pushTrade(ring, 1 + i, 1, i * 2000)
  eq('tick: ring keeps bars pinned to the global trade count', TB.buildTickBars(ring, 10).map((b) => b.o), [21, 31])
  TB.clearTape(ring)
  eq('tick: cleared tape has no bars', TB.buildTickBars(ring, 10), [])

  const DH = await import(src('features/charts/orderflow/depthHistory.ts'))
  const hist = DH.createDepthHistory(3)
  const col1 = (t) => DH.bucketBook(t, [{ price: 100, qty: 1 }], [{ price: 101, qty: 1 }], 1)
  for (let i = 1; i <= 5; i++) DH.pushDepthCol(hist, col1(i * 1000))
  DH.pushDepthCol(hist, col1(2000))
  eq('depth: rolling window, out-of-order dropped', hist.cols.map((c) => c.t), [3000, 4000, 5000])
  eq('depth: col at or before', [DH.colAtOrBefore(hist.cols, 4500), DH.colAtOrBefore(hist.cols, 10)], [1, -1])
  DH.clearDepthHistory(hist)
  eq('depth: cleared history forgets its step', [hist.cols.length, hist.step], [0, 0])
  eq('depth: nice bucket steps', [DH.pickStep(47706), DH.pickStep(1473), DH.pickStep(0.5), DH.pickStep(0)], [10, 0.25, 0.0001, 0])
  const bk = DH.bucketBook(
    0,
    [{ price: 99.5, qty: 2 }, { price: 99.2, qty: 1 }, { price: 97, qty: 1 }, { price: 50, qty: 9 }],
    [{ price: 100.5, qty: 1 }, { price: 101.9, qty: 3 }],
    1,
    3,
  )
  // Bids 99.5 + 99.2 share bucket 99; 97 has its own; 50 is past maxPerSide; asks land in 100 and 101.
  eq('depth: bucket start', bk.i0, 97)
  eq('depth: bucketed USD, bids +, asks -', Array.from(bk.v).map((x) => Math.round(x * 10) / 10), [97, 0, 298.2, -100.5, -305.7])
  const touch = DH.bucketBook(0, [{ price: 100.1, qty: 5 }], [{ price: 100.6, qty: 1 }], 1)
  eq('depth: touch bucket keeps the bigger side', Array.from(touch.v).map(Math.round), [501])
  eq('depth: no book, no column', DH.bucketBook(0, [], [{ price: 1, qty: 1 }], 1), null)
  eq('depth: clip range is the 2–98 percentile of non-zero cells', DH.clipRange([0, 1, 2, 3, 4, 100], 0.25, 0.75), [2, 4])
  eq('depth: empty grid has no clip', DH.clipRange([0, 0]), [0, 0])
  eq('depth: intensity is sqrt-scaled and clipped', [DH.intensity(0, 1, 5), DH.intensity(1, 1, 5), DH.intensity(2, 1, 5), DH.intensity(9, 1, 5)], [0, 0, 0.5, 1])
}

{
  // Deep local order book (services/orderbook/bookCore): Binance's snapshot + diff procedure.
  const BC = await import(src('services/orderbook/bookCore.ts'))
  const ev = (U, u, b = [], a = [], pu) => ({ U, u, pu, b, a })
  const snap = { lastUpdateId: 100, bids: [['99', '1'], ['98', '2'], ['90', '5']], asks: [['101', '1'], ['102', '2'], ['110', '5']] }

  const spot = BC.createBookCore('spot')
  eq('book: diffs before the snapshot are buffered', [spot.push(ev(95, 99), 1), spot.push(ev(100, 103, [['99', '3']]), 2), spot.push(ev(104, 104, [], [['101', '0']]), 3)], ['buffered', 'buffered', 'buffered'])
  eq('book: snapshot joins the buffer', spot.load(snap, 10), 'synced')
  let v = spot.view(0.5)
  eq('book: stale buffered diff dropped, straddling one applied', [v.bids[0].qty, spot.lastUpdateId], [3, 104])
  eq('book: zero quantity removes the level', v.asks[0].price, 102)
  eq('book: snapshot levels are born at 0, new levels when seen', [v.bids[0].born, (() => { spot.push(ev(105, 105, [['99.5', '1']]), 50); return spot.view(0.5).bids[0].born })()], [0, 50])
  eq('book: an old diff is ignored', spot.push(ev(90, 105, [['98', '9']]), 60), 'dropped')
  eq('book: a sequence gap drops the book', [spot.push(ev(107, 108, [['97', '1']]), 70), spot.synced, spot.view()], ['gap', false, null])
  eq('book: after a gap the next snapshot rebuilds it', spot.load({ lastUpdateId: 107, bids: [['99', '1']], asks: [['101', '1']] }, 80), 'synced')
  eq('book: the event that revealed the gap is replayed', spot.view(0.5).bids.map((l) => l.price), [99, 97])

  const old = BC.createBookCore('spot')
  old.push(ev(200, 201), 1)
  eq('book: a snapshot older than the buffer is refused', old.load(snap, 2), 'stale')
  eq('book: the buffer survives a stale snapshot', old.buffered, 1)
  const broke = BC.createBookCore('spot')
  broke.push(ev(150, 160), 1)
  broke.push(ev(170, 171), 1)
  eq('book: a buffer that does not join the snapshot is a gap', broke.load({ lastUpdateId: 155, bids: [['1', '1']], asks: [['2', '1']] }, 2), 'gap')

  const perp = BC.createBookCore('perp')
  perp.push(ev(90, 99, [], [], 89), 1)
  perp.push(ev(100, 105, [['99', '7']], [], 99), 1)
  eq('perp: first event straddles lastUpdateId', perp.load(snap, 5), 'synced')
  eq('perp: applied', perp.view(0.5).bids[0].qty, 7)
  eq('perp: pu chains to the previous u', perp.push(ev(106, 110, [], [['101', '4']], 105), 6), 'applied')
  eq('perp: a broken pu chain is a gap', perp.push(ev(111, 115, [], [], 109), 7), 'gap')

  const cov = BC.createBookCore('spot')
  cov.load(snap, 0)
  v = cov.view(0.5)
  eq('book: coverage is the snapshot depth', [v.coverLo, v.coverHi, v.mid], [90, 110, 100])
  eq('book: view range trims far levels', cov.view(0.05).bids.map((l) => l.price), [99, 98])
  const deepNew = BC.createBookCore('spot')
  deepNew.load(snap, 0)
  deepNew.push(ev(101, 101, [['80', '4'], ['95', '1']]), 500)
  eq('book: a level first heard of past the snapshot depth has an unknown age', deepNew.view(0.5).bids.filter((l) => l.price === 80 || l.price === 95).map((l) => l.born), [500, 0])
  const far = BC.createBookCore('spot')
  far.load({ lastUpdateId: 1, bids: [['99', '1'], ['70', '1']], asks: [['101', '1'], ['130', '1']] }, 0)
  far.view(0.1, 0.2)
  eq('book: levels past the prune line are forgotten', far.size, 2)
  const crossed = BC.createBookCore('spot')
  crossed.load({ lastUpdateId: 1, bids: [['101', '1']], asks: [['100', '1']] }, 0)
  eq('book: a crossed book has no view', crossed.view(), null)

  // Imbalance on the deep book (features/orderbook/imbalance).
  const IM = await import(src('features/orderbook/imbalance.ts'))
  const book = {
    mid: 100,
    coverLo: 95,
    coverHi: 105,
    bids: [{ price: 99.8, qty: 10, born: 0 }, { price: 99, qty: 10, born: 0 }, { price: 97, qty: 100, born: 0 }],
    asks: [{ price: 100.2, qty: 5, born: 0 }, { price: 100.4, qty: 50, born: 9_000 }, { price: 103, qty: 10, born: 0 }],
  }
  const r1 = IM.bandImbalance(book, 0.01, { now: 10_000, minAgeMs: 3000, capPct: 1 })
  near('imb: ±1% counts only levels in the band', r1.bidUsd, 998 + 990, 1e-6)
  near('imb: young liquidity is left out', r1.askUsd, 501, 1e-6)
  near('imb: raw keeps it', r1.rawAskUsd, 501 + 5020, 1e-6)
  ok('imb: band selector changes the read', IM.bandImbalance(book, 0.05, { now: 10_000, capPct: 1 }).ratio !== IM.bandImbalance(book, 0.005, { now: 10_000, capPct: 1 }).ratio)
  eq('imb: a band past the book is partial', [IM.bandImbalance(book, 0.02, { now: 0 }).partial, IM.bandImbalance(book, 0.1, { now: 0 }).partial], [false, true])
  const w = IM.bandImbalance(book, 0.02, { now: 10_000, capPct: 1 })
  ok('imb: distance weighting favours the touch', w.weighted < w.ratio, [w.weighted, w.ratio])
  const many = { mid: 100, coverLo: 0, coverHi: 1e9, bids: [], asks: [] }
  for (let i = 1; i <= 30; i++) many.bids.push({ price: 100 - i * 0.01, qty: 1, born: 0 })
  for (let i = 1; i <= 30; i++) many.asks.push({ price: 100 + i * 0.01, qty: 1, born: 0 })
  many.bids[3].qty = 1000
  const capped = IM.bandImbalance(many, 0.01, { now: 0, capPct: 0.95 })
  ok('imb: one fat level is capped at 5% of the band', capped.ratio < 0.5 && capped.raw > 0.9, [capped.ratio, capped.raw])
  near('imb: the cap is the larger of p95 and 5% of the band', capped.bidUsd - 29 * 99.85, (capped.rawBidUsd + capped.rawAskUsd) * IM.CAP_SHARE, 1)
  const tr = IM.createImbalanceTracker({ span: 3, everyMs: 1000, historyMs: 3000 })
  tr.update(book, 0)
  const flip = { ...book, bids: book.bids.map((l) => ({ ...l, qty: l.qty / 100 })) }
  const e1 = tr.update(flip, 500)[1]
  ok('imb: EMA moves part of the way', e1.ema > e1.ratio && e1.ema < 0.9, [e1.ema, e1.ratio])
  for (let t = 1000; t <= 6000; t += 1000) tr.update(flip, t)
  eq('imb: history is sampled and trimmed', tr.history.map((p) => p.t), [3000, 4000, 5000, 6000])

  // Large-order walls (features/orderbook/walls).
  const WL = await import(src('features/orderbook/walls.ts'))
  eq('walls: CoinGlass thresholds', [WL.defaultWallThreshold('BTC', 'perp'), WL.defaultWallThreshold('ETH', 'perp'), WL.defaultWallThreshold('SOL', 'perp'), WL.defaultWallThreshold('BTC', 'spot'), WL.defaultWallThreshold('eth', 'spot'), WL.defaultWallThreshold('DOGE', 'spot')], [1e6, 5e5, 5e4, 3.5e5, 2.5e5, 1e4])
  eq('walls: tiers', [WL.wallTier(1e6, 1e6), WL.wallTier(2.5e6, 1e6), WL.wallTier(5e6, 1e6), WL.wallTier(9e6, 1e6), WL.wallTier(1e9, 1e6), WL.wallTier(5e5, 1e6)], [1, 2, 3, 4, 5, 1])
  eq('walls: labels', [WL.fmtWallUsd(1_234_000), WL.fmtWallUsd(12_500_000), WL.fmtWallUsd(350_000), WL.fmtAge(45_000), WL.fmtAge(720_000), WL.fmtAge(7_500_000)], ['$1.2M', '$13M', '$350K', '45s', '12m', '2h05'])
  const bv = (bidQty, askQty, extra = {}) => ({
    mid: 100,
    coverLo: 90,
    coverHi: 110,
    bids: [{ price: 99.9, qty: 1, born: 0 }, { price: 99, qty: bidQty, born: extra.bidBorn ?? 0 }],
    asks: [{ price: 100.1, qty: 1, born: 0 }, { price: 101, qty: askQty, born: 0 }],
  })
  const wt = WL.createWallTracker(10_000)
  wt.update(bv(200, 50), 0)
  eq('walls: a level at the threshold opens a wall', wt.openWalls().map((x) => [x.side, x.price, x.preexisting]), [['bid', 99, true]])
  wt.update(bv(150, 150, { bidBorn: 0 }), 1000)
  eq('walls: both sides, asks first', wt.openWalls().map((x) => x.side), ['ask', 'bid'])
  eq('walls: size follows the level', wt.openWalls()[1].curUsd, 99 * 150)
  wt.trade(99, 50, true, 1500)
  wt.trade(99, 5, false, 1500)
  eq('walls: only takers against its side count as executed', wt.openWalls()[1].execUsd, 99 * 50)
  wt.update(bv(100, 150), 2000)
  eq('walls: 80% of the threshold keeps it open', wt.openWalls().length, 2)
  wt.update(bv(0, 150), 3000)
  eq('walls: vanished level is closing', wt.history().map((x) => [x.side, x.state, x.endT]), [['bid', 'closing', 3000]])
  wt.trade(99, 80, true, 3500)
  wt.update(bv(0, 150), 5000)
  eq('walls: trades that ate it make it filled', [wt.history()[0].state, wt.history()[0].execUsd], ['filled', 99 * 130])
  wt.update(bv(0, 0), 6000)
  wt.update(bv(0, 0), 8000)
  eq('walls: vanished with no trades is pulled', wt.history().map((x) => x.state), ['filled', 'pulled'])
  wt.update({ ...bv(0, 0), asks: [{ price: 100.1, qty: 1, born: 0 }, { price: 105, qty: 300, born: 7000 }] }, 9000)
  eq('walls: a new level is not preexisting', wt.openWalls()[0].preexisting, false)
  wt.update({ ...bv(0, 0), coverHi: 104 }, 10_000)
  eq('walls: out of range is dropped, not judged', [wt.openWalls().length, wt.history().length], [0, 2])
  wt.setThreshold(5000)
  eq('walls: a new threshold starts over', [wt.threshold, wt.openWalls().length, wt.history().length], [5000, 0, 0])
}

{
  // r4-ux: chart settings sections (U9), collector state (U17), VP plot edge (U21).
  const CS = await import(src('features/charts/chartSettingsMath.ts'))
  const legacy = CS.normalizeSettings({ grid: false, magnet: true })
  eq('r4ux settings: legacy grid seeds both directions', [legacy.gridVert, legacy.gridHorz, legacy.magnet], [false, false, true])
  const bad = CS.normalizeSettings({ crosshair: 'wavy', bodyUp: 'red', bgColor: '', priceLine: 'yes', bodyDown: '#00ff00' })
  eq('r4ux settings: invalid values fall back', [bad.crosshair, bad.bodyUp, bad.bgColor, bad.priceLine, bad.bodyDown], ['dashed', '', CS.DEFAULT_SETTINGS.bgColor, true, '#00ff00'])
  eq('r4ux settings: junk storage gives defaults', CS.normalizeSettings('x'), CS.DEFAULT_SETTINGS)
  eq('r4ux settings: crosshair line styles', ['dashed', 'dotted', 'solid'].map(CS.crosshairLineStyle), [3, 1, 0])
  const grad = CS.settingsChartOptions({ ...CS.DEFAULT_SETTINGS, background: 'gradient', bgColor: '#111111', bgColor2: '#222222', gridVert: false, magnet: true, priceLabels: 'exact' }, '#ffffff')
  eq('r4ux settings: gradient background', grad.layout.background, { type: 'gradient', topColor: '#111111', bottomColor: '#222222' })
  eq('r4ux settings: grid, magnet, label mode', [grad.grid.vertLines.visible, grad.grid.horzLines.visible, grad.crosshair.mode, grad.rightPriceScale.alignLabels], [false, true, 1, false])
  eq('r4ux settings: theme background writes the palette back', CS.settingsChartOptions(CS.DEFAULT_SETTINGS, '#abcdef').layout.background, { type: 'solid', color: '#abcdef' })
  eq('r4ux settings: canvas edge colour', [CS.canvasEdgeColor(CS.DEFAULT_SETTINGS, '#fff'), CS.canvasEdgeColor({ ...CS.DEFAULT_SETTINGS, background: 'gradient', bgColor2: '#010203' }, '#fff')], ['#fff', '#010203'])
  const custom = { ...CS.DEFAULT_SETTINGS, bodyUp: '#00aa00', wickDown: '#aa0000', symbolLabel: false }
  eq('r4ux settings: candle colours on candles', CS.settingsSeriesOptions(custom, 'candle'), { priceLineVisible: true, lastValueVisible: false, upColor: '#00aa00', wickDownColor: '#aa0000' })
  eq('r4ux settings: hollow keeps per-bar bodies', CS.settingsSeriesOptions(custom, 'hollow'), { priceLineVisible: true, lastValueVisible: false, wickDownColor: '#aa0000' })
  eq('r4ux settings: line styles take no candle colours', CS.settingsSeriesOptions(custom, 'line'), { priceLineVisible: true, lastValueVisible: false })
  eq('r4ux settings: a border colour turns borders on', CS.settingsSeriesOptions({ ...CS.DEFAULT_SETTINGS, borderUp: '#123456' }, 'candle').borderVisible, true)
  eq('r4ux settings: legend classes', CS.legendHideClasses({ ...CS.DEFAULT_SETTINGS, legendVolume: false }), { 'cs-hide-ohlc': false, 'cs-hide-chg': false, 'cs-hide-vol': true, 'cs-hide-indv': false, 'cs-hide-indt': false, 'cs-hide-inda': false, 'cs-hide-mx': false })

  const WM = await import(src('features/whales/whaleMath.ts'))
  const now = 1_800_000_000_000
  eq('r4ux collector: states by age', [
    WM.collectorState(false, now, now),
    WM.collectorState(true, now - 5_000, now),
    WM.collectorState(true, now - 10 * 60_000, now),
    WM.collectorState(true, now - 49 * 3600_000, now),
    WM.collectorState(true, NaN, now),
  ], ['none', 'live', 'offline', 'unavailable', 'unavailable'])

  const VP = await import(src('features/charts/volumeProfile.ts'))
  eq('r4ux vp: plot edge is chart offset + left scale + plot width', VP.plotRightEdge(10, 0, 700, 800), 710)
  eq('r4ux vp: plot edge capped to the canvas', VP.plotRightEdge(0, 50, 900, 800), 800)
  eq('r4ux vp: nothing laid out draws nothing', [VP.plotRightEdge(0, 0, 0, 800), VP.plotRightEdge(-4, 0, 300, 800)], [0, 300])
}

// ---- r4-drawings2: visible-on-intervals + the second batch of drawing tools ----------
{
  const V = await import(src('features/charts/drawings/visibility.ts'))
  eq('r4dr vis: 15s is seconds', V.tfGroup('15s'), 'sec')
  eq('r4dr vis: 45m is minutes', V.tfGroup('45m'), 'min')
  eq('r4dr vis: 4h is hours', V.tfGroup('4h'), 'hour')
  eq('r4dr vis: 1M (month) is days and up', V.tfGroup('1M'), 'day')
  eq('r4dr vis: 1w is days and up', V.tfGroup('1w'), 'day')
  ok('r4dr vis: no hideOn shows everywhere', V.visibleOnTf({}, '1m') && V.visibleOnTf({}, '1d'))
  ok('r4dr vis: hidden on minutes', !V.visibleOnTf({ hideOn: ['min'] }, '15m') && V.visibleOnTf({ hideOn: ['min'] }, '1h'))
  eq('r4dr vis: junk entries dropped', V.hiddenGroups({ hideOn: ['x', 'day', 3] }), ['day'])
  eq('r4dr vis: toggle on', V.toggleHidden({}, 'sec'), ['sec'])
  eq('r4dr vis: toggle last off clears', V.toggleHidden({ hideOn: ['sec'] }, 'sec'), undefined)

  const X = await import(src('features/charts/drawings/shapesExtra.ts'))
  const c = X.circleThrough({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 })
  eq('r4dr arc: circle through three points', [c.x, c.y, c.r], [1, 0, 1])
  eq('r4dr arc: collinear has no circle', X.circleThrough({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }), null)
  const ap = X.arcPoints({ x: 0, y: 0 }, { x: 1, y: -1 }, { x: 2, y: 0 }, 4)
  ok('r4dr arc: passes through the bulge side', ap[2].y < -0.9 && Math.abs(ap[4].x - 2) < 1e-9)
  const bz = X.bezierPoints({ x: 0, y: 0 }, { x: 5, y: 10 }, { x: 10, y: 0 }, 2)
  eq('r4dr curve: bezier midpoint', [bz[1].x, bz[1].y], [5, 5])
  const rr = X.rotatedRect({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 3, y: 4 })
  eq('r4dr rotrect: far side through the third point', [rr[2].x, rr[2].y, rr[3].x, rr[3].y], [10, 4, 0, 4])
  eq('r4dr ratio: retrace', X.ratio(105, 110, 110, 100), '0.500')
  eq('r4dr ratio: zero span', X.ratio(1, 2, 3, 3), '')
  const gb = X.ghostBars(100, 110, 5)
  ok('r4dr ghost: count and chained opens', gb.length === 5 && gb.every((b, i) => i === 0 || b.o === gb[i - 1].c))
  ok('r4dr ghost: wicks wrap bodies', gb.every((b) => b.h >= Math.max(b.o, b.c) && b.l <= Math.min(b.o, b.c)))
  eq('r4dr ghost: starts and ends on the path', [gb[0].o, gb[4].c], [100, 110])
  // A minimal map: time = x, price = y.
  const m = {
    x: (t) => t,
    y: (p) => p,
    cw: 500,
    ch: 500,
    fmt: (p) => String(p),
    closesBetween: () => [],
    barsBetween: () => 4,
    timeLabel: () => '',
    candles: () => [
      { t: 10000, o: 5, h: 8, l: 4, c: 7, v: 1 },
      { t: 20000, o: 7, h: 9, l: 6, c: 6, v: 1 },
    ],
  }
  const run = (type, points, extra = {}) => {
    const s = { segs: [], fills: [], arcs: [], labels: [], handles: [] }
    const P = points.map((p) => ({ x: p.time, y: p.price }))
    const done = X.extraShape({ type, color: '#4FC3F7', points, ...extra }, P, m, s)
    return { done, s }
  }
  ok('r4dr extra: unknown type falls through', !run('trend', [{ time: 1, price: 1 }]).done)
  const bp = run('barspattern', [
    { time: 10, price: 5 },
    { time: 20, price: 5 },
    { time: 100, price: 50 },
  ])
  // Copy starts at x=100, price shifted so the first open sits on 50.
  ok('r4dr bars pattern: copy placed at the third point', bp.s.segs.some((g) => g.x1 === 100 && g.y1 === 53 && g.y2 === 49))
  const ic = run('icon', [{ time: 50, price: 50 }], { text: '🔥' })
  eq('r4dr icon: glyph label', ic.s.labels[0].text, '🔥')
  ok('r4dr icon: clickable box', ic.s.fills.length === 1)
  const cy = run('cypher', [0, 1, 2, 3, 4].map((i) => ({ time: i * 10, price: [100, 200, 150, 250, 180][i] })))
  ok('r4dr cypher: X..D tagged with ratios', cy.s.labels.filter((l) => l.box).length === 5 && cy.s.labels.some((l) => l.text === '0.500'))
  const fc = run('forecast', [
    { time: 0, price: 100 },
    { time: 40, price: 110 },
  ])
  ok('r4dr forecast: % and bars', fc.s.labels[0].text.includes('+10.00%') && fc.s.labels[0].text.includes('4 bars'))
  const pn = run('pricenote', [
    { time: 0, price: 100 },
    { time: 40, price: 80 },
  ], { bg: '#00000040', border: 'none' })
  eq('r4dr price note: carries the box style', [pn.s.labels[0].text, pn.s.labels[0].bg, pn.s.labels[0].border], ['100', '#00000040', 'none'])
  ok('r4dr extra: every new tool id handled', X.EXTRA_TOOL_IDS.every((id) => run(id, [0, 1, 2, 3, 4, 5].map((i) => ({ time: i * 10, price: 100 + i }))).done))
}

// ---- r4-replay2: update-interval forming bar, working orders, fill markers ----
{
  const RM = await import(src('features/charts/replayMath.ts'))
  const subs = [
    { t: 0, o: 10, h: 12, l: 9, c: 11, v: 1 },
    { t: 60, o: 11, h: 15, l: 10, c: 14, v: 2 },
    { t: 120, o: 14, h: 14, l: 7, c: 8, v: 3 },
  ]
  eq('replay2: forming bar folds sub-bars up to the cursor', RM.formingBar(subs, 0, 60), { t: 0, o: 10, h: 15, l: 9, c: 14, v: 3 })
  eq('replay2: forming bar of every sub-bar is the whole bar', RM.formingBar(subs, 0, 120), { t: 0, o: 10, h: 15, l: 7, c: 8, v: 6 })
  eq('replay2: forming bar keeps the main bar open time', RM.formingBar(subs.slice(1), 0, 60).t, 0)
  eq('replay2: nothing formed before the first sub-bar', RM.formingBar(subs, 0, -1), null)
  eq('replay2: next / previous sub-bar', [RM.nextSubTime(subs, 0), RM.nextSubTime(subs, 120), RM.prevSubTime(subs, 120), RM.prevSubTime(subs, 0)], [60, null, 60, null])
  const opts = [{ id: '1s', ms: 1000 }, { id: '1m', ms: 60000 }, { id: '1h', ms: 3600000 }, { id: '1d', ms: 86400000 }]
  eq('replay2: update intervals for 1h bars', RM.updateIntervalsFor(3600000, opts).map((o) => o.id), ['1s', '1m'])
  eq('replay2: 1s steps stop past 1h bars', RM.updateIntervalsFor(86400000, opts).map((o) => o.id), ['1m', '1h'])

  const PT = await import(src('features/charts/paperTrading.ts'))
  const b = { o: 100, h: 105, l: 95 }
  eq('replay2: buy limit fills at its price', PT.orderFill({ side: 'buy', type: 'limit', price: 97 }, b), 97)
  eq('replay2: buy limit below the bar waits', PT.orderFill({ side: 'buy', type: 'limit', price: 90 }, b), null)
  eq('replay2: gap through a buy limit fills at the open', PT.orderFill({ side: 'buy', type: 'limit', price: 101 }, b), 100)
  eq('replay2: buy stop fills at its price', PT.orderFill({ side: 'buy', type: 'stop', price: 104 }, b), 104)
  eq('replay2: gap through a buy stop fills at the open', PT.orderFill({ side: 'buy', type: 'stop', price: 99 }, b), 100)
  eq('replay2: sell limit / sell stop', [PT.orderFill({ side: 'sell', type: 'limit', price: 103 }, b), PT.orderFill({ side: 'sell', type: 'stop', price: 96 }, b), PT.orderFill({ side: 'sell', type: 'stop', price: 94 }, b)], [103, 96, null])
  eq('replay2: order type from the picked price', [PT.orderTypeFor('buy', 90, 100), PT.orderTypeFor('buy', 110, 100), PT.orderTypeFor('sell', 110, 100), PT.orderTypeFor('sell', 90, 100)], ['limit', 'stop', 'limit', 'stop'])

  let bk = PT.buy(PT.emptyBook(), 1, 100, 120000)
  bk = PT.sell(bk, 1, 110, 60000)
  bk = PT.sell(bk, 2, 120, 300000)
  const bars = [{ t: 0 }, { t: 60000 }, { t: 120000 }, { t: 180000 }]
  const mk = PT.fillMarkers(bk.fills, bars, 180000, { up: 'g', dn: 'r' })
  eq('replay2: fill markers sorted, future fills hidden', mk.map((m) => [m.time, m.shape, m.color]), [[60, 'arrowDown', 'r'], [120, 'arrowUp', 'g']])
  eq('replay2: fill marker text', mk[1].text, 'Buy 1 @ 100')
  eq('replay2: fill snaps to the bar it happened in', PT.fillMarkers([{ side: 'buy', qty: 1, price: 1, t: 150000 }], bars, 1e9, { up: 'g', dn: 'r' })[0].time, 120)
  eq('replay2: fill before the first bar is not drawn', PT.fillMarkers([{ side: 'buy', qty: 1, price: 1, t: -5 }], bars, 1e9, { up: 'g', dn: 'r' }), [])
}

// ---- r4-indicators2: multi-timeframe inputs, volume profile, auto trendlines, catalogue ----
{
  const MT = await import(src('features/charts/indicators/mtf.ts'))
  const M = await import(src('features/charts/indicators/math.ts'))
  const R = await import(src('features/charts/indicators/registry.ts'))
  const S = await import(src('features/charts/indicators/store.ts'))
  const G = await import(src('features/charts/indicators/graph.ts'))
  const VP = await import(src('features/charts/indicators/vprofile.ts'))
  const H = 3600000
  const bar = (t, c, v = 1) => ({ t, o: c, h: c, l: c, c, v })

  // Alignment: 1h chart, 4h bars. A 4h bar shows from the chart bar whose
  // close ends it; before any closed 4h bar there is nothing.
  const chartT = Array.from({ length: 10 }, (_, i) => i * H)
  const htfT = [0, 4 * H, 8 * H]
  eq('mtf: closed 4h bar from the chart bar that closes it; live bar shows the forming one',
    MT.alignIndex(chartT, H, htfT, 4 * H, false), [-1, -1, -1, 0, 0, 0, 0, 1, 1, 2])
  eq('mtf: wait for close keeps the live bar on the last closed bar',
    MT.alignIndex(chartT, H, htfT, 4 * H, true), [-1, -1, -1, 0, 0, 0, 0, 1, 1, 1])
  eq('mtf: values mapped by index', MT.mapAligned([10, 20, 30], [-1, 0, 0, 1, 2]), [null, 10, 10, 20, 30])
  eq('mtf: once = only on the first bar of each period', MT.mapAligned([10, 20], [0, 0, 1, 1], true), [10, null, 20, null])
  ok('mtf: applies only to a longer timeframe', MT.mtfApplies('1h', 15 * 60000) && !MT.mtfApplies('1h', H) && !MT.mtfApplies(undefined, H))
  eq('mtf: weeks open on Monday', MT.mtfBucketStart(Date.UTC(2024, 0, 3, 12), '1w'), Date.UTC(2024, 0, 1))
  const ch = Array.from({ length: 10 }, (_, i) => bar(i * H, 100 + i, 2))
  const rs = MT.resampleTo(ch, '4h')
  eq('mtf: resample folds OHLCV', rs.map((k) => [k.t, k.o, k.h, k.l, k.c, k.v]),
    [[0, 100, 103, 100, 103, 8], [4 * H, 104, 107, 104, 107, 8], [8 * H, 108, 109, 108, 109, 4]])
  // Fetched bars running past the chart (replay) are cut at the chart's
  // bucket, and the forming bucket is rebuilt from what the chart has seen.
  const ahead = [bar(0, 1), bar(4 * H, 2), { t: 8 * H, o: 1, h: 999, l: 1, c: 999, v: 99 }, bar(12 * H, 3)]
  const wf = MT.withForming(ahead, ch, '4h')
  eq('mtf: no lookahead from fetched bars', wf.map((k) => [k.t, k.h, k.c, k.v]), [[0, 1, 1, 1], [4 * H, 2, 2, 1], [8 * H, 109, 109, 4]])
  ok('mtf: bars needed covers span + warm-up, capped', MT.mtfBarsNeeded(ch, '1h') === 9 + 300 && MT.mtfBarsNeeded(ch, '1h', 300, 50) === 50)

  // computeAll with a frame: SMA(2) of 4h closes onto the 1h bars.
  const smaInst = { uid: 'a', type: 'sma', params: { length: 2 }, source: 'close', visible: true }
  const frame = { candles: rs, idx: MT.alignIndex(ch.map((k) => k.t), H, rs.map((k) => k.t), 4 * H, false) }
  const [cmp] = G.computeAll([smaInst], ch, (i) => R.indicatorDef(i.type), R.sourceSeries, () => frame)
  eq('mtf: indicator computed on the higher timeframe and aligned', cmp.outputs.v,
    [null, null, null, null, null, null, null, 105, 105, 108])

  // Store: the timeframe persists; junk and drawing indicators drop it.
  const san = S.sanitizeIndicators([
    { uid: 'x1', type: 'rsi', params: {}, source: 'close', visible: true, tf: '4h', tfWait: true },
    { uid: 'x2', type: 'rsi', params: {}, source: 'close', visible: true, tf: '7h' },
    { uid: 'x3', type: 'zigzag', params: {}, source: 'close', visible: true, tf: '1h' },
  ])
  eq('mtf: stored timeframe kept / bad dropped / not on drawings', san.map((i) => [i.tf ?? null, i.tfWait ?? null]), [['4h', true], [null, null], [null, null]])
  eq('mtf: serialized', S.serializeIndicators(san)[0].tf, '4h')

  // Trendlines: lows rising 100 → 110 → 120 every 20 bars, highs in between.
  const zz = (pts) => {
    const v = []
    for (let k = 1; k < pts.length; k++)
      for (let j = 0; j < 10; j++) v.push(pts[k - 1] + ((pts[k] - pts[k - 1]) * j) / 10)
    v.push(pts[pts.length - 1])
    return v.map((x, i) => ({ t: i * 60000, o: x, h: x, l: x, c: x, v: 1 }))
  }
  const up = zz([100, 130, 110, 140, 120, 150, 135])
  const lows = [{ i: 0, price: 100, high: false }, { i: 20, price: 110, high: false }, { i: 40, price: 120, high: false }]
  const sup = M.fitTrendline(up, lows, false, 0.5)
  ok('trend: support through three rising lows', sup && sup.a === 0 && Math.abs(sup.slope - 0.5) < 1e-9 && sup.touches === 3, sup)
  eq('trend: line extended to the last bar', M.trendSeries(up.length, sup)[up.length - 1], 100 + 0.5 * (up.length - 1))
  // A close under the line breaks it: no line through those lows survives.
  const broken = up.map((k, i) => (i === 45 ? { ...k, c: 100, l: 100 } : k))
  eq('trend: a line broken by a close is rejected', M.fitTrendline(broken, lows, false, 0.5), null)
  eq('trend: needs two pivots', M.fitTrendline(up, lows.slice(0, 1), false), null)
  const highs = [{ i: 10, price: 130, high: true }, { i: 30, price: 140, high: true }, { i: 50, price: 150, high: true }]
  const res = M.fitTrendline(up, highs, true, 0.5)
  ok('trend: resistance through rising highs', res && res.a === 10 && res.touches === 3, res)
  const at = M.autoTrendlines(up, 5, 3, 0.5)
  ok('trend: auto trendlines find both sides', at.supFit && at.resFit && at.sup[at.sup.length - 1] < at.res[at.res.length - 1], at)

  // Catalogue additions.
  const cs = Array.from({ length: 60 }, (_, i) => ({ t: i, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 10 }))
  const er = M.elderRay(cs, 13)
  ok('elder: bull = high − EMA, bear = low − EMA', er.bull[12] != null && Math.abs(er.bull[59] - er.bear[59] - 3) < 1e-9 && er.bull[11] === null)
  const mi = M.massIndex(cs, 9, 25)
  ok('mass index: constant range → sum length', Math.abs(mi[59] - 25) < 1e-9 && mi[20] === null, mi[59])
  const lin = cs.map((k) => k.c)
  eq('dpo: a straight line detrends to a constant', M.dpo(lin, 20).slice(-2), [20.5, 20.5])
  ok('coppock: rising prices → positive', M.coppock(lin, 10, 14, 11)[59] > 0 && M.coppock(lin, 10, 14, 11)[20] === null)
  const lrc = M.linregChannel(lin, 30, 2)
  ok('lr channel: fits a line exactly, zero width, only the window', Math.abs(lrc.mid[59] - 160) < 1e-9 && Math.abs(lrc.upper[59] - 160) < 1e-6 && lrc.mid[29] === null && Math.abs(lrc.mid[30] - 131) < 1e-9, lrc.mid[59])
  ;['vprofile', 'autotrend', 'lrc', 'elder', 'massindex', 'coppock', 'dpo', 'supertrend', 'ichimoku', 'keltner', 'donchian', 'vortex', 'aroon', 'uo', 'cmf', 'trix', 'hv'].forEach((id) =>
    ok('catalogue: ' + id, !!R.indicatorDef(id)))
  const vpDef = R.indicatorDef('vprofile')
  // Periodic / auto-anchor modes added their period and anchor choices to the label.
  eq('vprofile: label names the range mode', R.instanceLabel(vpDef, { ...R.defaultParams(vpDef), mode: 1 }), 'Volume Profile Session/200/Day/Highest high/48/70/30')
  eq('vprofile: periodic and auto-anchor modes', R.VP_RANGE_MODES.slice(3), ['Periodic', 'Auto anchor'])
  eq('vprofile: no value outputs', R.valueOutputs(vpDef).length, 0)
  ok('vprofile / trendlines take no timeframe', !R.takesMtf(vpDef) && !R.takesMtf(R.indicatorDef('autotrend')) && R.takesMtf(R.indicatorDef('rsi')))

  // Volume profile ranges by mode (4 bars a day).
  const times = Array.from({ length: 10 }, (_, i) => i * 6 * H)
  eq('vprofile: fixed lookback = newest bars', VP.profileRanges(times, 2, null, 3), [[7, 9]])
  eq('vprofile: visible range', VP.profileRanges(times, 0, { from: 2.4, to: 7.2 }, 0), [[2, 8]])
  eq('vprofile: sessions from the day start of the first visible bar', VP.profileRanges(times, 1, { from: 5, to: 9 }, 0), [[4, 7], [8, 9]])
}

{
  // r4-data: chart CSV export, watchlist columns, popout URL / sync, ratio quote
  const DX = await import(src('features/charts/dataExport.ts'))
  eq('csv: plain cell', DX.csvCell('RSI 14'), 'RSI 14')
  eq('csv: comma and quote escaped', DX.csvCell('MACD, "fast"'), '"MACD, ""fast"""')
  eq('csv: newline quoted', DX.csvCell('a\nb'), '"a\nb"')
  eq('csv: formula neutered', DX.csvCell('=HYPERLINK(1)'), "'=HYPERLINK(1)")
  eq('csv: negative number untouched', DX.csvCell(-1.5), '-1.5')
  eq('csv: NaN / null blank', [DX.csvCell(NaN), DX.csvCell(null), DX.csvCell(undefined)], ['', '', ''])
  eq('csv: iso utc', DX.isoAtOffset(Date.UTC(2026, 9, 31, 12, 5, 9), 0), '2026-10-31T12:05:09Z')
  eq('csv: iso +05:00', DX.isoAtOffset(Date.UTC(2026, 9, 31, 22, 0), 300), '2026-11-01T03:00:00+05:00')
  eq('csv: iso -03:30', DX.isoAtOffset(Date.UTC(2026, 9, 31, 2, 0), -210), '2026-10-30T22:30:00-03:30')
  const H = 3600000
  const bars = [2, 0, 1, 3].map((i) => ({ t: i * H, o: i, h: i + 1, l: i - 1, c: i + 0.5, v: 10 * i }))
  const csv = DX.buildChartCsv({
    bars,
    columns: [
      { label: 'SMA 2 · SMA', times: [0, H, 2 * H, 3 * H], values: [null, 1.25, 2.5, NaN] },
      // A column over a different span, out of order: joined on time.
      { label: 'X, y', times: [3 * H, H], values: [7, 6] },
    ],
    from: H,
    to: 2 * H,
  })
  const lines = csv.trim().split('\r\n')
  eq('csv: header', lines[0], 'time,open,high,low,close,volume,SMA 2 · SMA,"X, y"')
  eq('csv: range kept, sorted', lines.length, 3)
  eq('csv: row aligned by time', lines[1], '1970-01-01T01:00:00Z,1,2,0,1.5,10,1.25,6')
  eq('csv: missing value blank', lines[2], '1970-01-01T02:00:00Z,2,3,1,2.5,20,2.5,')
  const csvTz = DX.buildChartCsv({ bars: bars.slice(0, 1), offsetOf: () => 60 })
  eq('csv: chart zone offset applied', csvTz.split('\r\n')[1].split(',')[0], '1970-01-01T03:00:00+01:00')
  eq('csv: file name safe for ratios', DX.csvFileName('BTCUSDT/ETHUSDT', '1h', Date.UTC(2026, 9, 31, 17, 0)), 'BTCUSDT_ETHUSDT-1h-2026-10-31T1700.csv')

  const WC = await import(src('features/favorites/watchColumns.ts'))
  eq('wlcols: default', WC.sanitizeWatchPrefs(null), { cols: ['chg'], sort: null })
  eq('wlcols: unknown dropped, catalogue order', WC.sanitizeWatchPrefs({ cols: ['rsi', 'bogus', 'vol'] }).cols, ['vol', 'rsi'])
  eq('wlcols: sort on a hidden column dropped', WC.sanitizeWatchPrefs({ cols: ['vol'], sort: { key: 'rsi', dir: 'asc' } }).sort, null)
  eq('wlcols: valid sort kept', WC.sanitizeWatchPrefs({ cols: [], sort: { key: 'last', dir: 'asc' } }).sort, { key: 'last', dir: 'asc' })
  const tg = WC.toggleWatchCol({ cols: ['chg', 'rsi'], sort: { key: 'rsi', dir: 'desc' } }, 'rsi')
  eq('wlcols: toggle off clears its sort', tg, { cols: ['chg'], sort: null })
  eq('wlcols: toggle on', WC.toggleWatchCol({ cols: ['rsi'], sort: null }, 'vol').cols, ['vol', 'rsi'])
  let s1 = WC.nextWatchSort(null, 'vol')
  eq('wlcols: first click desc', s1, { key: 'vol', dir: 'desc' })
  s1 = WC.nextWatchSort(s1, 'vol')
  eq('wlcols: second click asc', s1, { key: 'vol', dir: 'asc' })
  eq('wlcols: third click back to list order', WC.nextWatchSort(s1, 'vol'), null)
  eq('wlcols: symbol sorts asc first', WC.nextWatchSort(null, 'sym'), { key: 'sym', dir: 'asc' })
  const vals = { A: 3, B: null, C: 5, D: 3 }
  const by = (it) => vals[it]
  eq('wlcols: sort desc, missing last, ties stable', WC.sortWatch(['A', 'B', 'C', 'D'], { key: 'vol', dir: 'desc' }, by), ['C', 'A', 'D', 'B'])
  eq('wlcols: sort asc, missing still last', WC.sortWatch(['B', 'C', 'A'], { key: 'vol', dir: 'asc' }, by), ['A', 'C', 'B'])
  eq('wlcols: strings sort', WC.sortWatch(['ETH', 'BTC'], { key: 'sym', dir: 'asc' }, (x) => x), ['BTC', 'ETH'])
  eq('wlcols: no sort keeps order', WC.sortWatch(['B', 'A'], null, by), ['B', 'A'])

  const PO = await import(src('features/charts/popoutMath.ts'))
  const qs = PO.popoutSearch({ sym: 'BTCUSDT+ETHUSDT', tf: '1h', ch: 'abc123' })
  eq('popout: round trip keeps + in a spread', PO.parsePopout(qs), { sym: 'BTCUSDT+ETHUSDT', tf: '1h', ch: 'abc123' })
  eq('popout: normal app', PO.parsePopout('?sym=BTCUSDT'), null)
  eq('popout: junk cleaned', PO.parsePopout('?popout=1&sym=<x>&tf=1h;x&ch=A!'), { sym: '', tf: '', ch: '' })
  eq('popout: sym upper-cased', PO.parsePopout('?popout=1&sym=ethusdt&tf=4h').sym, 'ETHUSDT')
  eq('popout: sync msg sym', PO.readSyncMsg({ k: 'sym', v: 'BTCUSDT/ETHUSDT' }), { k: 'sym', v: 'BTCUSDT/ETHUSDT' })
  eq('popout: sync msg tf', PO.readSyncMsg({ k: 'tf', v: '15m' }), { k: 'tf', v: '15m' })
  eq('popout: bad msgs ignored', [PO.readSyncMsg(null), PO.readSyncMsg({ k: 'x', v: 'a' }), PO.readSyncMsg({ k: 'tf', v: 'drop table' })], [null, null, null])

  const SY = await import(src('services/syntheticSymbol.ts'))
  const day = 86400000
  const sc = [
    { t: 0, o: 1, h: 1.2, l: 0.9, c: 1, v: 0 },
    { t: day / 2, o: 1, h: 1.6, l: 0.95, c: 1.5, v: 0 },
    { t: day, o: 1.5, h: 2.1, l: 1.4, c: 2, v: 0 },
  ]
  eq('synthQuote: last, 24h change and range', SY.synthQuote(sc), { last: 2, pct: 100, high: 2.1, low: 0.95 })
  eq('synthQuote: under a day has no change', SY.synthQuote(sc.slice(1)).pct, null)
  eq('synthQuote: empty', SY.synthQuote([]), null)
  eq('ratio: n/a text', typeof SY.RATIO_NA, 'string')
}

// ---------------------------------------------------------------- r4-pine2: language, drawings, security
{
  const { runPine } = await import(src('features/charts/pine/runtime.ts'))
  const S = await import(src('features/charts/pine/security.ts'))
  const BC = await import(src('features/charts/pine/barColors.ts'))
  const PI = await import(src('features/charts/pine/indicator.ts'))
  const mk = (len, step = 900_000, t0 = 1_700_000_000_000) =>
    Array.from({ length: len }, (_, i) => {
      const o = 100 + Math.sin(i / 7) * 10 + i * 0.05
      const cl = o + Math.cos(i / 3) * 2
      return { t: t0 + i * step, o, h: Math.max(o, cl) + 1, l: Math.min(o, cl) - 1, c: cl, v: 100 + (i % 9) }
    })
  const c = mk(120)
  const lastV = (p) => p.values[p.values.length - 1]
  const lc = c[c.length - 1]
  const up = lc.c > lc.o

  // ---- language ----
  const L = runPine(`indicator("lang")
type Pivot
    float price
    int bar = 7
    string kind = "high"
method double(Pivot p, float k = 2) =>
    p.price * k
var Pivot pv = Pivot.new(1.5)
pv.price := pv.price + 1
q = Pivot.new(kind = "low", price = 3)
s = switch
    close > open => 1
    => -1
k = switch s
    1 => "up"
    -1 => "down"
    => "?"
x = if close > open
    10
else if close < open
    20
else
    30
var a = array.new_float()
array.push(a, bar_index)
tot = 0
for v in a
    if v % 2 == 1
        continue
    tot += 1
    if tot >= 5
        break
cnt = 0
for [i, v] in a
    cnt += i
f(a, b = 2) => a * b
plot(pv.double(), "m")
plot(pv.double(k = 10), "m10")
plot(q.bar, "qbar")
plot(q.kind == "low" ? 1 : 0, "qkind")
plot(s, "s")
plot(k == "up" ? 1 : k == "down" ? -1 : 0, "k")
plot(x, "x")
plot(tot, "tot")
plot(cnt, "cnt")
plot(f(3), "f3")
plot(f(3, b = 5), "f35")
plot(str.length(str.format("{0}|{1,number,#.##}", "ab", 1.2345)), "fmt")`, c)
  const P = Object.fromEntries(L.plots.map((p) => [p.title, lastV(p)]))
  eq('pine2: type fields, := and a method with a default', [P.m, P.m10], [(1.5 + 120) * 2, (1.5 + 120) * 10])
  eq('pine2: Type.new by name with field defaults', [P.qbar, P.qkind], [7, 1])
  eq('pine2: switch without and with a subject', [P.s, P.k], [up ? 1 : -1, up ? 1 : -1])
  eq('pine2: if as an expression', P.x, up ? 10 : lc.c < lc.o ? 20 : 30)
  eq('pine2: for…in with continue/break', P.tot, 5)
  eq('pine2: for [i, v] in', P.cnt, (119 * 120) / 2)
  eq('pine2: default and named function arguments', [P.f3, P.f35], [6, 15])
  eq('pine2: str.format with a number pattern', P.fmt, 'ab|1.23'.length)
  const bad = (() => {
    try {
      runPine('type P\n    float a\np = P.new(1)\nplot(p.b)', c)
    } catch (e) {
      return e.message
    }
  })()
  ok('pine2: unknown field is a located error', /Line 4.*no field 'b'/.test(bad || ''), bad)

  // ---- drawings ----
  const D = runPine(`indicator("d", overlay=true, max_labels_count=3)
label.new(bar_index, na, "L" + str.tostring(bar_index), yloc=yloc.abovebar, style=label.style_label_down)
var line ln = na
var box bx = na
if barstate.islast
    ln := line.new(bar_index - 10, low, bar_index, high, extend=extend.right, color=color.red)
    ln.set_width(3)
    line.set_y1(ln, 50)
    bx := box.new(bar_index - 5, high, bar_index + 5, low, bgcolor=color.new(color.green, 80), text="B")
    tmp = line.new(time, 1, time, 2, xloc=xloc.bar_time)
    line.delete(tmp)
var tb = table.new(position.top_right, 3, 3, border_width=1)
if barstate.islast
    table.cell(tb, 0, 0, "Close", bgcolor=color.gray)
    table.cell(tb, 1, 0, str.tostring(close, "#.##"))
plot(array.size(label.all), "nl")
plot(line.get_price(ln, bar_index - 5), "lp")`, c)
  const dr = D.drawings
  eq('pine2: max_labels_count keeps the newest labels', dr.labels.map((l) => l.text), ['L117', 'L118', 'L119'])
  eq('pine2: yloc.abovebar sits on the bar high', [dr.labels[2].y, dr.labels[2].t], [lc.h, lc.t])
  eq('pine2: line.new + set_* (xloc bar_index → time)', [dr.lines.length, dr.lines[0].t1, dr.lines[0].y1, dr.lines[0].width, dr.lines[0].extend], [1, c[109].t, 50, 3, 'right'])
  eq('pine2: a box past the last bar gets a future time', dr.boxes[0].t2, lc.t + 5 * 900_000)
  eq('pine2: table trimmed to its filled cells', [dr.tables[0].rows, dr.tables[0].columns, dr.tables[0].cells[0][1].text], [1, 2, String(Math.round(lc.c * 100) / 100)])
  eq('pine2: label.all counts live labels', lastV(D.plots[0]), 3)
  near('pine2: line.get_price interpolates', lastV(D.plots[1]), 50 + ((lc.h - 50) * 5) / 10, 1e-9)
  eq('pine2: drawing calls no longer warn', D.warnings, [])

  // ---- bgcolor / barcolor / fill colours ----
  const B = runPine(`indicator("b", overlay=true)
bgcolor(close > open ? color.new(color.green, 90) : na, offset=1)
barcolor(close > open ? color.lime : na)
p1 = plot(close)
p2 = plot(open)
fill(p1, p2, color = close > open ? color.green : color.red)`, c)
  const ups = c.map((k) => k.c > k.o)
  eq('pine2: bgcolor offset shifts a bar right', B.bgcolors.map(Boolean), [false, ...ups.slice(0, -1)])
  eq('pine2: barcolor per bar, na = chart colour', B.barcolors.map(Boolean), ups)
  ok('pine2: fill keeps per-bar colours', B.fills[0].colors.length === c.length && B.fills[0].colors.some(Boolean), B.fills[0].colors?.length)

  BC.setPineBarColors(new Map([[c[1].t, '#ff0000']]))
  const items = [{ time: c[0].t / 1000, open: 1, close: 2 }, { time: c[1].t / 1000, open: 2, close: 1 }]
  eq('pine2: bar colours applied to candle data only on their bars', BC.withPineBarColors(items, 'candle').map((d) => d.color), [undefined, '#ff0000'])
  eq('pine2: line styles take no bar colours', BC.withPineBarColors(items, 'line'), items)
  BC.setPineBarColors(new Map())

  // ---- request.security ----
  eq('pine2: timeframe spellings', ['60', '1H', 'D', '1D', '3D', 'W', '30S', 'x', ''].map(S.normTf), ['60', '60', 'D', 'D', '3D', 'W', '30S', null, null])
  eq('pine2: app interval ids', ['60', '240', '45', 'D', 'W', 'M', '1440'].map(S.appTf), ['1h', '4h', '45m', '1d', '1w', '1M', '1d'])
  eq('pine2: symbols lose the exchange prefix', S.normSymbol('BINANCE:ethusdt'), 'ETHUSDT')
  // Chart 15m bars, requested 1h bars on the same clock.
  const ch = Array.from({ length: 10 }, (_, i) => ({ t: i * 15 }))
  const hr = Array.from({ length: 3 }, (_, j) => ({ t: j * 60 }))
  eq('pine2: no lookahead — value lands where the hour closes; last bar sees the forming hour', Array.from(S.alignSecurity(ch, hr, 60)), [-1, -1, -1, 0, 0, 0, 0, 1, 1, 2])
  eq('pine2: lookahead_on — the hour the bar opens in', Array.from(S.alignSecurity(ch, hr, 60, true)), [0, 0, 0, 0, 1, 1, 1, 1, 2, 2])
  eq('pine2: gaps_on — only where a value first appears', Array.from(S.alignSecurity(ch, hr, 60, false, true)), [-1, -1, -1, 0, -1, -1, -1, 1, -1, 2])
  const sec = `indicator("s")
plot(request.security("BINANCE:BTCUSDT", "60", close), "same sym")
plot(request.security(syminfo.tickerid, "15", close), "chart")
plot(request.security("ETHUSDT", "60", ta.sma(close, 2)), "eth")`
  const opt = { ticker: 'BTCUSDT', period: '15' }
  const r1 = runPine(sec, c, {}, opt)
  eq('pine2: missing bars are reported, not fetched', r1.securityNeeds.map((x) => x.key), ['BTCUSDT|60', 'ETHUSDT|60'])
  eq('pine2: the chart\'s own symbol/interval needs nothing', lastV(r1.plots[1]), lc.c)
  const htf = mk(40, 3_600_000)
  const r2 = runPine(sec, c, {}, { ...opt, security: { 'BTCUSDT|60': htf, 'ETHUSDT|60': htf } })
  eq('pine2: nothing missing once the bars are given', r2.securityNeeds, undefined)
  const v = r2.plots[0].values
  eq('pine2: hourly close appears at the hour\'s last 15m bar', [v[2], v[3], v[6], v[7]], [null, htf[0].c, htf[0].c, htf[1].c])
  const e = r2.plots[2].values
  near('pine2: expression evaluated on the requested bars', e[7], (htf[0].c + htf[1].c) / 2, 1e-9)
  eq('pine2: no value before the requested series has one', e[3], null)

  // ---- request.* data universe: TradingView spellings, ticker.* tags, lower TF, economic ----
  {
    const I = await import(src('constants/instruments.ts'))
    const E = await import(src('features/charts/pine/economic.ts'))
    const HA = await import(src('features/charts/series/heikinAshi.ts'))
    const throws = (fn) => { try { fn(); return null } catch (err) { return err } }
    eq('reqdata: TradingView spellings resolve to app symbols',
      ['BINANCE:BTCUSDT', 'BTCUSDT.P', 'BTCUSDTPERP', 'BYBIT:BTCUSD', 'COINBASE:BTCUSD', 'BTCUSD', 'OANDA:XAUUSD', 'TVC:GOLD', 'FX:XAUUSD', 'TVC:DXY', 'SP:SPX', 'SPX500USD', 'TVC:SPX', 'NASDAQ:NDX', 'TVC:NDQ', 'FX_IDC:EURUSD', 'OANDA:EURGBP', 'NASDAQ:PLTR', 'CRYPTOCAP:BTC.D', 'ECONOMICS:USGDP', 'ethusdt'].map(S.normSymbol),
      ['BTCUSDT', 'BTCUSDT', 'BTCUSDT', 'BTCUSDT', 'BTCUSDT', 'BTCUSDT', 'XAUUSD', 'XAUUSD', 'XAUUSD', 'DXY', 'SPX500', 'SPX500', 'SPX500', 'NAS100', 'NAS100', 'EURUSD', 'EURGBP', 'PLTR', 'CRYPTOCAP:BTC.D', 'ECONOMICS:USGDP', 'ETHUSDT'])
    eq('reqdata: sources behind the spellings', ['BYBIT:ETHUSD', 'TVC:DXY', 'OANDA:EURGBP', 'CRYPTOCAP:TOTAL', 'ECONOMICS:USGDP'].map((x) => I.resolveTvSymbol(x).source), ['binance', 'yahoo', 'yahoo', 'cryptocap', 'economic'])
    eq('reqdata: an FX pair / a listed stock is registered as a Yahoo instrument on the way through', [I.instrumentOf('EURGBP')?.yahoo, I.instrumentOf('PLTR')?.yahoo, I.instrumentOf('US10Y')?.yahoo ?? (I.resolveTvSymbol('TVC:US10Y'), I.instrumentOf('US10Y')?.yahoo)], ['EURGBP=X', 'PLTR', '^TNX'])
    eq('reqdata: unknown spellings resolve to nothing', ['TVC:NOPE', 'CRYPTOCAP:', 'NASDAQ:', 'FOO:BAR BAZ'].map((x) => I.resolveTvSymbol(x)), [null, null, null, null])
    // ticker.* tags round-trip and never change the fetched key.
    const tagged = S.tagTicker('renko', 'BINANCE:BTCUSDT', ['ATR', '14'])
    eq('reqdata: renko tag spelling', tagged, '@renko:BINANCE:BTCUSDT:ATR:14')
    eq('reqdata: tag round-trip', S.parseTicker(tagged), { tag: { kind: 'renko', params: ['ATR', '14'] }, base: 'BINANCE:BTCUSDT' })
    eq('reqdata: pnf tag keeps its four parameters', S.parseTicker(S.tagTicker('pnf', 'ETHUSDT', ['hl', 'Traditional', '5', '3'])).tag.params, ['hl', 'Traditional', '5', '3'])
    eq('reqdata: a tagged symbol keys the plain bars', [S.securityKey(tagged, '60'), S.normSymbol(S.tagTicker('ha', 'BYBIT:ETHUSD'))], ['BTCUSDT|60', 'ETHUSDT'])
    const haExpected = HA.heikinAshi(c)
    const haDerived = S.deriveTicker({ kind: 'ha', params: [] }, c)
    ok('reqdata: deriveTicker(ha) is the chart\'s Heikin Ashi builder', haDerived.every((b, i) => Math.abs(b.c - haExpected[i].c) < 1e-12 && Math.abs(b.o - haExpected[i].o) < 1e-12))
    ok('reqdata: deriveTicker(renko/lb/kagi/pnf) build bars from the base candles', ['renko', 'lb', 'kagi', 'pnf'].every((kind) => S.deriveTicker(S.parseTicker(S.tagTicker(kind, 'X', ['ATR', '14', '3', '3'])).tag, c).length > 0))
    const rt = runPine(`indicator("t")
ha = request.security(ticker.heikinashi(syminfo.tickerid), timeframe.period, close)
plot(ha, "ha")
plot(ticker.new("BINANCE", "BTCUSDT") == "BINANCE:BTCUSDT" ? 1 : 0, "new")
plot(ticker.standard(ticker.heikinashi("BINANCE:BTCUSDT")) == "BINANCE:BTCUSDT" ? 1 : 0, "std")
plot(ticker.inherit("BYBIT:ETHUSDT", "SOLUSDT") == "BYBIT:SOLUSDT" ? 1 : 0, "inh")
plot(ticker.modify(ticker.renko("ETHUSDT", "Traditional", 5), "0930-1600") == "@renko:ETHUSDT:Traditional:5" ? 1 : 0, "mod")
plot(request.security("ETHUSDT", "60", close), "e1")
plot(request.security("BYBIT:ETHUSD", "60", open), "e2")
plot(request.security(ticker.heikinashi("ETHUSDT"), "60", close), "e3")`, c, {}, opt)
    eq('reqdata: three spellings of one market ask for one base window', rt.securityNeeds.map((x) => x.key), ['ETHUSDT|60'])
    eq('reqdata: the chart\'s own Heikin Ashi needs no fetch and matches the HA builder', [rt.securityNeeds.length, Math.abs(lastV(rt.plots[0]) - haExpected[c.length - 1].c) < 1e-9], [1, true])
    eq('reqdata: ticker.new / standard / inherit / modify strings', [1, 2, 3, 4].map((i) => lastV(rt.plots[i])), [1, 1, 1, 1])
    const rt2 = runPine('indicator("t")\nplot(request.security(ticker.heikinashi("ETHUSDT"), "60", close), "e3")\nplot(request.security("ETHUSDT", "60", close), "e1")', c, {}, { ...opt, security: { 'ETHUSDT|60': htf } })
    const htfHa = HA.heikinAshi(htf)
    // 120 × 15m chart bars end inside hourly bar 29 (the forming one is what the last chart bar sees).
    eq('reqdata: a tagged request derives from the given base bars', [rt2.securityNeeds, lastV(rt2.plots[0]), lastV(rt2.plots[1])], [undefined, htfHa[29].c, htf[29].c])
    // Failed feed: an empty list carrying the reason turns into a warning, not an endless wait.
    const failed = S.failedBars('HTTP 404')
    const rf = runPine('indicator("f")\nplot(request.security("ETHUSDT", "60", close))', c, {}, { ...opt, security: { 'ETHUSDT|60': failed } })
    eq('reqdata: a failed fetch warns once and is not requested again', [rf.securityNeeds, rf.warnings.filter((w) => /could not be loaded \(HTTP 404\)/.test(w)).length], [undefined, 1])
    // Unknown symbols are an error, not a silent na; ignore_invalid_symbol keeps na.
    const eu = throws(() => runPine('indicator("u")\nplot(request.security("TVC:NOPE", "60", close))', c, {}, opt))
    ok('reqdata: an unknown symbol is a clear error', eu && /symbol 'TVC:NOPE' not available \(sources: Binance/.test(eu.message), eu && eu.message)
    const ri = runPine('indicator("u")\nplot(request.security("TVC:NOPE", "60", close, ignore_invalid_symbol = true))', c, {}, opt)
    eq('reqdata: ignore_invalid_symbol keeps na', [ri.securityNeeds, lastV(ri.plots[0])], [undefined, null])
    // request.financial & co: na with one warning.
    const rfin = runPine('indicator("fin")\nplot(request.financial("NASDAQ:AAPL", "TOTAL_REVENUE", "FQ"))\nplot(request.dividends("NASDAQ:AAPL"))\nplot(request.earnings("NASDAQ:AAPL", "actual"))', c, {}, opt)
    eq('reqdata: financial/dividends/earnings are na with one warning each', [rfin.plots.every((p) => p.values.every((v) => v == null)), rfin.warnings.filter((w) => /not available without TradingView data/.test(w)).length], [true, 3])
    // request.security_lower_tf: intrabars grouped per chart bar; na where the window does not reach.
    const intra = mk(180, 300_000, c[60].t)
    const grp = S.groupIntrabars(c, intra)
    eq('reqdata: intrabar bounds — none before the window, three 5m bars per 15m bar after', [S.intrabarRange(grp, 0), S.intrabarRange(grp, 59), S.intrabarRange(grp, 60), S.intrabarRange(grp, 119)], [[0, 0], [0, 0], [0, 3], [177, 180]])
    const rl = runPine(`indicator("ltf")
a = request.security_lower_tf(syminfo.tickerid, "5", close)
n = -1
first = 0.0
s = 0.0
n := array.size(a)
if n > 0
    first := array.get(a, 0)
    s := array.sum(a)
plot(n, "n")
plot(first, "first")
plot(s, "sum")`, c, {}, { ...opt, security: { 'BTCUSDT|5': intra } })
    eq('reqdata: lower-tf arrays have one value per intrabar, an empty array (size 0) before the window', [rl.plots[0].values[0], rl.plots[0].values[59], rl.plots[0].values[60], lastV(rl.plots[0])], [0, 0, 3, 3])
    near('reqdata: the array holds the expression on each intrabar', lastV(rl.plots[1]), intra[177].c, 1e-9)
    near('reqdata: array.sum over the three intrabars', lastV(rl.plots[2]), intra[177].c + intra[178].c + intra[179].c, 1e-9)
    ok('reqdata: one warning about the window', rl.warnings.filter((w) => /cover the newest chart bars only/.test(w)).length === 1)
    const rlNeed = runPine('indicator("ltf")\na = request.security_lower_tf("ETHUSDT", "1", close)\nplot(na(a) ? -1 : 1)', c, {}, opt)
    eq('reqdata: lower-tf bars are requested like any other window', rlNeed.securityNeeds.map((x) => x.key), ['ETHUSDT|1'])
    eq('reqdata: until they arrive the result is an empty array, not na', lastV(rlNeed.plots[0]), 1)
    const rlSize = runPine('indicator("ltf")\nplot(array.size(request.security_lower_tf(syminfo.tickerid, "1", close)))', c, {}, opt)
    eq('reqdata: array.size() on an uncovered lower-tf request is 0 on every bar and never throws', [rlSize.plots[0].values.every((v) => v === 0), rlSize.securityNeeds.length], [true, 1])
    const el = throws(() => runPine('indicator("ltf")\na = request.security_lower_tf(syminfo.tickerid, "60", close)\nplot(1)', c, {}, opt))
    ok('reqdata: a timeframe that is not lower is an error', el && /not lower than the chart/.test(el.message), el && el.message)
    const rlIgn = runPine('indicator("ltf")\na = request.security_lower_tf(syminfo.tickerid, "60", close, ignore_invalid_timeframe = true)\nplot(na(a) ? 1 : 0)', c, {}, opt)
    eq('reqdata: ignore_invalid_timeframe keeps na', lastV(rlIgn.plots[0]), 1)
    // request.economic: FRED mapping, CSV parsing and forward-filled alignment.
    eq('reqdata: TradingView fields map to FRED ids', [E.economicSeries('US', 'GDP').id, E.economicSeries('us', 'ur').id, E.economicSeries('US', 'IR').id, E.economicSeries('EU', 'IR').id, E.economicSeries('UK', 'CPI').id, E.economicSeries('US', 'NOPE')], ['GDP', 'UNRATE', 'FEDFUNDS', 'ECBDFR', 'GBRCPIALLMINMEI', null])
    eq('reqdata: ECONOMICS symbols round-trip', [E.economicSymbol('US', 'UR'), E.parseEconomicSymbol('ECONOMICS:USUR').series.id, E.parseEconomicSymbol('FRED:DGS10').series.id, E.parseEconomicSymbol('ECONOMICS:ZZNOPE')], ['ECONOMICS:USUR', 'UNRATE', 'DGS10', null])
    const csv = 'DATE,UNRATE\n2025-01-01,4.1\n2025-01-03,.\n2025-01-05,4.2\n'
    const econBars = E.parseFredCsv(csv)
    eq('reqdata: fredgraph.csv parses to dated bars, missing observations skipped', econBars.map((b) => [b.t, b.c]), [[Date.UTC(2025, 0, 1), 4.1], [Date.UTC(2025, 0, 5), 4.2]])
    let seenUrl = ''
    const fetched = await E.fetchEconomicBars('ECONOMICS:USUR', async (url) => { seenUrl = url; return csv })
    eq('reqdata: the fetch goes to the keyless FRED CSV endpoint', [seenUrl, fetched.length], ['https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE', 2])
    const daily = mk(10, 86_400_000, Date.UTC(2025, 0, 1))
    const dOpt = { ticker: 'BTCUSDT', period: 'D' }
    const re0 = runPine('indicator("e")\nplot(request.economic("US", "UR"))', daily, {}, dOpt)
    eq('reqdata: economic data is requested as a daily ECONOMICS window', re0.securityNeeds.map((x) => x.key), ['ECONOMICS:USUR|D'])
    const re = runPine('indicator("e")\nplot(request.economic("US", "UR"), "ff")\nplot(request.economic("US", "UR", gaps = true), "gaps")', daily, {}, { ...dOpt, security: { 'ECONOMICS:USUR|D': econBars } })
    // One-period release lag: an observation is visible from the next one's date (the last from its date + the series' period, here 4 days).
    eq('reqdata: observations forward-fill from the NEXT observation’s date, not their own', re.plots[0].values, [null, null, null, null, 4.1, 4.1, 4.1, 4.1, 4.2, 4.2])
    eq('reqdata: gaps=true keeps only the bar an observation is released on', re.plots[1].values, [null, null, null, null, 4.1, null, null, null, 4.2, null])
    // A synthetic monthly series: March's figure (dated Mar 1) shows from Apr 1; April's (dated Apr 1) is not on the Apr 1 bar.
    const monthly = [[2025, 0], [2025, 1], [2025, 2], [2025, 3]].map(([y, m], i) => ({ t: Date.UTC(y, m, 1), o: i + 1, h: i + 1, l: i + 1, c: i + 1, v: 0 }))
    eq('reqdata: the period is the median gap between observations', E.economicPeriodMs(monthly), 31 * 86_400_000)
    eq('reqdata: lagEconomicBars re-dates each observation to its release', E.lagEconomicBars(monthly).map((b) => [new Date(b.t).toISOString().slice(0, 10), b.c]), [['2025-02-01', 1], ['2025-03-01', 2], ['2025-04-01', 3], ['2025-05-02', 4]])
    const spring = mk(12, 86_400_000, Date.UTC(2025, 2, 25)) // Mar 25 … Apr 5
    const econOpt = { ...dOpt, security: { 'ECONOMICS:USCPI|D': monthly } }
    const rm = runPine('indicator("e")\nplot(request.economic("US", "CPI"))', spring, {}, econOpt)
    const byDay = Object.fromEntries(spring.map((b, i) => [new Date(b.t).toISOString().slice(5, 10), rm.plots[0].values[i]]))
    eq('reqdata: no lookahead — Mar 31 still shows February, Apr 1 shows March, April’s own value is not visible yet', [byDay['03-31'], byDay['04-01'], byDay['04-05']], [2, 3, 3])
    const rs = runPine('indicator("e")\nplot(request.security("ECONOMICS:USCPI", "D", close))', spring, {}, econOpt)
    eq('reqdata: request.security on the ECONOMICS symbol gets the same lag', rs.plots[0].values, rm.plots[0].values)
    const ee = throws(() => runPine('indicator("e")\nplot(request.economic("US", "NOPE"))', daily, {}, dOpt))
    ok('reqdata: an unmapped field is a clear error listing what FRED has', ee && /no data for US\/NOPE \(FRED series here for US: GDP/.test(ee.message), ee && ee.message)
    eq('reqdata: ignore_invalid_symbol on economic keeps na', lastV(runPine('indicator("e")\nplot(request.economic("US", "NOPE", ignore_invalid_symbol = true))', daily, {}, dOpt).plots[0]), null)
    // request.currency_rate: same currency 1, else a daily Yahoo FX window.
    const rc = runPine('indicator("c")\nplot(request.currency_rate("EUR", "EUR"), "same")\nplot(request.currency_rate("EUR", "USD"), "eurusd")\nplot(request.currency_rate("XYZ", "USD", true), "bad")', daily, {}, dOpt)
    eq('reqdata: currency_rate', [lastV(rc.plots[0]), rc.securityNeeds.map((x) => x.key), lastV(rc.plots[2])], [1, ['EURUSD|D'], null])
    // CRYPTOCAP: CoinGecko's global figures, current value only.
    eq('reqdata: CoinGecko global → CRYPTOCAP values', ['TOTAL', 'TOTAL2', 'TOTAL3', 'BTC.D', 'USDT.D'].map((k) => Math.round(S.cryptocapValue('CRYPTOCAP:' + k, { data: { total_market_cap: { usd: 1000 }, market_cap_percentage: { btc: 60, eth: 10, usdt: 5 } } }) * 1e6) / 1e6), [1000, 400, 300, 60, 5])
    eq('reqdata: an unknown CRYPTOCAP field still resolves (it fails at fetch time with a warning)', I.resolveTvSymbol('CRYPTOCAP:STABLE.C')?.source, 'cryptocap')
    const capBar = [{ t: daily[daily.length - 1].t, o: 60, h: 60, l: 60, c: 60, v: 0 }]
    const rcap = runPine('indicator("d")\nplot(request.security("CRYPTOCAP:BTC.D", "D", close))', daily, {}, { ...dOpt, security: { 'CRYPTOCAP:BTC.D|D': capBar } })
    eq('reqdata: dominance shows on the last bar only, with one warning', [lastV(rcap.plots[0]), rcap.plots[0].values[8], rcap.warnings.filter((w) => /current value only/.test(w)).length], [60, null, 1])
  }

  // ---- page side: a script that only draws gets a carrier series ----
  const def = PI.pineLive({ uid: 'r4pi-bg', type: 'pine', script: 'indicator("bg", overlay=true)\nbgcolor(color.red)' }, c)
  eq('pine2: draw-only script has an invisible carrier output', def.outputs.map((o) => o.key + ':' + o.kind), ['draw:signal'])
  eq('pine2: its run is kept for the drawing layer', PI.pineDrawState('r4pi-bg').result.bgcolors.length, c.length)
  PI.forgetPine('r4pi-bg')
}

{
  // Price Action chart — MT5 + CoinGlass extras (features/charts/chartProMath).
  const PM = await import(src('features/charts/chartProMath.ts'))
  const now = Date.UTC(2026, 11, 8, 10, 0, 0)
  const base = { price: 50000, fr: null, oi: null, ls: null, liqs: null, liqSym: null, liqSince: now - 3_600_000, liqCap: 200, bid: null, ask: null, now }
  eq('pa-pro: no data, no chips', PM.legendMetrics(base), [])
  const full = PM.legendMetrics({
    ...base,
    oi: { openInterest: '100000' },
    fr: { lastFundingRate: '0.0001', nextFundingTime: now + 3 * 3_600_000 + 12 * 60_000 },
    ls: [{ ts: 1, longAccount: 0.6, shortAccount: 0.4, ratio: 1.5 }],
    liqs: [
      { symbol: 'BTCUSDT', side: 'SELL', price: 50000, qty: 2, ts: now - 60_000 },
      { symbol: 'BTCUSDT', side: 'BUY', price: 50000, qty: 1, ts: now - 120_000 },
      { symbol: 'ETHUSDT', side: 'SELL', price: 3000, qty: 10, ts: now - 60_000 },
      { symbol: 'BTCUSDT', side: 'SELL', price: 50000, qty: 9, ts: now - 2 * 3_600_000 },
    ],
    liqSym: 'BTCUSDT',
    bid: 49999.99,
    ask: 50000,
  })
  eq('pa-pro: chip order', full.map((c) => c.key), ['oi', 'fr', 'ls', 'liq', 'spr'])
  eq('pa-pro: OI in dollars', full[0].parts[0].text, '$5.00B')
  eq('pa-pro: funding % and sign colour', [full[1].parts[0].text, full[1].parts[0].tone, full[1].sub], ['+0.0100%', 'up', '3h 12m'])
  eq('pa-pro: long/short ratio', [full[2].parts[0].text, full[2].parts[0].tone], ['1.50', 'up'])
  eq('pa-pro: liquidations for this perp in the window only', full[3].parts.map((p) => p.text), ['L $100.0K', 'S $50.0K'])
  eq('pa-pro: spread in price decimals', full[4].parts[0].text, '0.01')
  eq('pa-pro: an empty tape shows no Liq chip', PM.legendMetrics({ ...base, liqs: [], liqSym: 'BTCUSDT' }).map((c) => c.key), [])
  eq('pa-pro: negative funding is red', PM.legendMetrics({ ...base, fr: { lastFundingRate: -0.00005 } })[0].parts[0], { text: '−0.0050%', tone: 'dn' })
  eq('pa-pro: liq window starts when the tape did', PM.liqWindowStart({ liqs: [], liqSince: now - 5 * 60_000, liqCap: 200, now }), now - 5 * 60_000)
  const fullTape = Array.from({ length: 200 }, (_, i) => ({ symbol: 'X', side: 'BUY', price: 1, qty: 1, ts: now - i * 1000 }))
  eq('pa-pro: a rolled-over tape covers only back to its oldest row', PM.liqWindowStart({ liqs: fullTape, liqSince: now - 3_600_000, liqCap: 200, now }), now - 199_000)
  eq('pa-pro: book far from the price is ignored', PM.bestBidAsk({ bids: [[100, 1]], asks: [[101, 1]] }, 50000), null)
  eq('pa-pro: best bid/ask', PM.bestBidAsk({ bids: [['49999.5', 1]], asks: [['50000.5', 1]] }, 50000), { bid: 49999.5, ask: 50000.5 })
  eq('pa-pro: crossed book ignored', PM.bestBidAsk({ bids: [[50001, 1]], asks: [[50000, 1]] }, 50000), null)
  eq('pa-pro: MT5 period by interval', [60_000, 3_600_000, 14_400_000, 86_400_000, 7 * 86_400_000].map((m) => PM.periodKind(m)), ['day', 'day', 'week', 'month', 'year'])
  const H = 3_600_000
  const t0 = Date.UTC(2026, 11, 6, 20, 0, 0) // Sun 20:00 UTC
  const hours = Array.from({ length: 30 }, (_, i) => t0 + i * H)
  eq('pa-pro: day breaks at UTC midnight', PM.periodBreaks(hours, 'day', () => 0), [4, 28])
  eq('pa-pro: day breaks follow the chart zone (UTC+5)', PM.periodBreaks(hours, 'day', () => 300), [23])
  const fourH = Array.from({ length: 60 }, (_, i) => t0 + i * 4 * H)
  eq('pa-pro: weeks roll over on Monday', PM.periodBreaks(fourH, 'week', () => 0), [1, 43])
  eq('pa-pro: a new month in the chart zone', PM.periodKey(Date.UTC(2026, 0, 31, 23), 'month', 60) !== PM.periodKey(Date.UTC(2026, 0, 31, 22), 'month', 60), true)
  eq('pa-pro: side labels only with room', [PM.sideLabelFits(100, 104, 17), PM.sideLabelFits(40, 100, 17), PM.sideLabelFits(null, 100, 17)], [false, true, false])
  eq('pa-pro: bid/ask line hidden on the last-price row', [PM.sideLineFits(100, 101), PM.sideLineFits(100, 104), PM.sideLineFits(100, null), PM.sideLineFits(null, 100)], [false, true, true, false])
  eq('pa-pro: short durations', [PM.shortDuration(45_000), PM.shortDuration(12 * 60_000), PM.shortDuration(3 * H + 5 * 60_000)], ['45s', '12m', '3h 05m'])
}

// ---- liquidation heatmap: instant grid, colour LUT, axis ticks ----
{
  const { buildHeatmap, MODELS, COLORMAPS } = await import(src('features/analysis/liqHeatmap/engine.ts'))
  const { buildLut, niceTicks, tickUsd, timeTicks } = await import(src('features/analysis/liqHeatmap/render.ts'))
  const cs = Array.from({ length: 40 }, (_, i) => {
    const o = 100 + Math.sin(i / 3) * 4
    const c = o + Math.cos(i) * 1.5
    return { t: i * 3_600_000, o, h: Math.max(o, c) + 1, l: Math.min(o, c) - 1, c, v: 1000 }
  })
  const h = buildHeatmap(cs, { bins: 60, model: MODELS[0] })
  eq('lhm: instant grid has the cumulative shape', h.instant.length, h.grid.length)
  ok('lhm: instant holds only non-negative new levels', h.instant.every((v) => v >= 0) && h.instantMax > 0, h.instantMax)
  let colSum = 0
  for (let k = 0; k < h.bins; k++) colSum += h.instant[k]
  // Bar 0 opens 3 anchors x tiers; nothing carries in, so the column sums to the bar's notional.
  near('lhm: first instant column = bar notional', colSum, cs[0].v * cs[0].c, 1e-3 * cs[0].v * cs[0].c)
  const lut = buildLut(COLORMAPS.coinglass, 0.72)
  eq('lhm: LUT is 256 RGB entries', lut.length, 768)
  eq('lhm: LUT starts at the floor colour', [lut[0], lut[1], lut[2]], COLORMAPS.coinglass[0])
  eq('lhm: LUT ends at the top colour', [lut[765], lut[766], lut[767]], COLORMAPS.coinglass[COLORMAPS.coinglass.length - 1])
  eq('lhm: nice USD ticks', niceTicks(0, 87e6, 4), [0, 20e6, 40e6, 60e6, 80e6])
  eq('lhm: compact USD', [tickUsd(2.5e6), tickUsd(60e6), tickUsd(750e3), tickUsd(1.2e9)], ['2.5M', '60M', '750K', '1.2B'])
  const hrs = Array.from({ length: 168 }, (_, i) => Date.UTC(2026, 10, 30, 19) + i * 3_600_000)
  const tt = timeTicks(hrs, 272, 58, 0)
  ok('lhm: week on a phone gets 2-day ticks on midnights', tt.length >= 3 && tt.every(([i, d]) => d && new Date(hrs[i]).getUTCHours() === 0), tt)
}

// ---- code dedupe (2026-12-08): shared helpers must reproduce what each call site had --------
{
  const F = await import(src('utils/format.ts'))
  // fmtUsd — one copy (was liqHeatmap/engine + sidePanels/metrics, identical).
  eq('fmtUsd: billions / millions / thousands / units', [F.fmtUsd(1.234e9), F.fmtUsd(2.5e6), F.fmtUsd(7_650), F.fmtUsd(42.4)], ['1.23B', '2.50M', '7.7K', '42'])
  eq('fmtUsd: metrics re-exports the same function', fmtUsd, F.fmtUsd)

  // timeAgo styles: each one is a former inline helper, reproduced exactly.
  const now = 1_765_000_000_000
  const at = (ms) => now - ms
  const oldFull = (ts) => {
    const s = Math.max(1, Math.floor((now - ts) / 1000))
    if (s < 60) return s + 's ago'
    const m = Math.floor(s / 60)
    if (m < 60) return m + 'm ago'
    const h = Math.floor(m / 60)
    if (h < 24) return h + 'h ' + (m % 60) + 'm ago'
    return Math.floor(h / 24) + 'd ago'
  }
  const oldRounded = (t) => {
    const s = Math.max(0, Math.round((now - t) / 1000))
    if (s < 60) return 'just now'
    const m = Math.round(s / 60)
    if (m < 60) return m + 'm ago'
    const h = Math.round(m / 60)
    return h < 48 ? h + 'h ago' : Math.round(h / 24) + 'd ago'
  }
  const oldMinutes = (t) => {
    const m = Math.max(0, Math.round((now - t) / 60_000))
    return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'
  }
  const oldShort = (t) => {
    const s = Math.max(0, Math.round((now - t) / 1000))
    return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : Math.round(s / 3600) + 'h ago'
  }
  const oldRecent = (t) => {
    const s = Math.max(0, Math.round((now - t) / 1000))
    return s < 10 ? 'just now' : s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : Math.round(s / 3600) + 'h ago'
  }
  const oldHours = (ts) => {
    const m = Math.max(0, Math.round((now - ts) / 60000))
    return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : Math.floor(m / 60) + 'h ago'
  }
  const oldUnits = (ms) => {
    const m = Math.max(0, Math.round(ms / 60_000))
    return m < 60 ? m + ' min' : m < 48 * 60 ? (m / 60).toFixed(1) + ' h' : Math.round(m / 1440) + ' d'
  }
  // Elapsed times straddling every threshold of every style (ms).
  const spans = [0, 400, 1_000, 5_000, 9_600, 10_000, 29_500, 30_500, 59_000, 60_000, 61_000, 89_000, 90_001, 150_000, 240_000,
    35 * 60_000, 59 * 60_000 + 29_000, 59 * 60_000 + 31_000, 3_600_000, 3_600_000 + 40_000, 2 * 3_600_000 + 10 * 60_000,
    23 * 3_600_000 + 50 * 60_000, 24 * 3_600_000, 47 * 3_600_000, 47 * 3_600_000 + 50 * 60_000, 48 * 3_600_000, 3 * 86_400_000 + 7_200_000]
  const same = (name, style, old) => eq('timeAgo ' + style + ': ' + name, spans.map((ms) => F.timeAgo(at(ms), now, style)), spans.map((ms) => old(at(ms))))
  same('matches utils/format (default)', 'full', oldFull)
  same('matches signals/board ago', 'rounded', oldRounded)
  same('matches LearningLab / NeuralViews ago', 'minutes', oldMinutes)
  same('matches BinanceAccount ago', 'short', oldShort)
  same('matches AccountMenu ago', 'recent', oldRecent)
  same('matches EconomicCalendar ago', 'hours', oldHours)
  eq('timeAgo units: matches chat/botContext ago', spans.map((ms) => F.timeAgo(at(ms), now, 'units')), spans.map(oldUnits))
  eq('timeAgo: default style and clock are the old timeAgo(ts)', F.timeAgo(Date.now() - 5_000), '5s ago')
  eq('timeAgo: sample wording', [F.timeAgo(at(90_000), now, 'full'), F.timeAgo(at(5_000), now, 'rounded'), F.timeAgo(at(150 * 60_000), now, 'units')], ['1m ago', 'just now', '2.5 h'])
  const B2 = await import(src('features/signals/board.ts'))
  eq('board.ago is the rounded style', spans.map((ms) => B2.ago(at(ms), now)), spans.map((ms) => F.timeAgo(at(ms), now, 'rounded')))

  // esc: compare.ts / llm.ts now use utils/format's (which also escapes the apostrophe).
  eq('esc: html specials', F.esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;')

  // rsiArr — the multi-chart's Wilder RSI, now in utils/indicators.
  const IND = await import(src('utils/indicators.ts'))
  const closes = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 2.7) * 6 + Math.cos(i / 1.3) * 2 + i * 0.05)
  const oldRsiPoints = (cs, period = 14) => {
    const out = []
    if (cs.length <= period) return out
    let gain = 0
    let loss = 0
    for (let i = 1; i <= period; i++) {
      const d = cs[i] - cs[i - 1]
      if (d > 0) gain += d
      else loss -= d
    }
    gain /= period
    loss /= period
    for (let i = period + 1; i < cs.length; i++) {
      const d = cs[i] - cs[i - 1]
      gain = (gain * (period - 1) + Math.max(0, d)) / period
      loss = (loss * (period - 1) + Math.max(0, -d)) / period
      out.push(loss === 0 ? 100 : 100 - 100 / (1 + gain / loss))
    }
    return out
  }
  const r14 = IND.rsiArr(closes, 14)
  eq('rsiArr: aligned to closes, null through the seed window', [r14.length, r14.slice(0, 15).every((v) => v === null), r14[15] !== null], [80, true, true])
  eq('rsiArr: bit-identical to the old multi-chart loop', r14.filter((v) => v !== null), oldRsiPoints(closes))
  eq('rsiArr: last value is calcRSI', r14[79], IND.calcRSI(closes, 14))
  eq('rsiArr(7): bit-identical to the old loop', IND.rsiArr(closes, 7).filter((v) => v !== null), oldRsiPoints(closes, 7))
  eq('rsiArr: too short → all null', IND.rsiArr([1, 2, 3], 14), [null, null, null])
  eq('rsiArr: only gains reads 100', IND.rsiArr(Array.from({ length: 20 }, (_, i) => i), 14)[19], 100)

  // board.regimeOf — EMA and ATR now via utils/indicators; same numbers.
  const daily = Array.from({ length: 70 }, (_, i) => {
    const c = 50_000 + Math.sin(i / 5) * 1500 + i * 40
    return { t: i * 86_400_000, o: c - 100, h: c + 350 + (i % 3) * 50, l: c - 300 - (i % 2) * 70, c }
  })
  const oldEma = (v, p) => {
    const k = 2 / (p + 1)
    let e = v[0]
    for (let i = 1; i < v.length; i++) e = v[i] * k + e * (1 - k)
    return e
  }
  const oldRegime = (d) => {
    const cs = d.map((x) => x.c)
    const last = cs[cs.length - 1]
    const e20 = oldEma(cs, 20)
    const e50 = oldEma(cs, 50)
    const trend = last > e20 && e20 > e50 ? 'up' : last < e20 && e20 < e50 ? 'down' : 'range'
    let tr = 0
    const n = 14
    for (let i = d.length - n; i < d.length; i++) {
      const prev = d[i - 1].c
      tr += Math.max(d[i].h - d[i].l, Math.abs(d[i].h - prev), Math.abs(d[i].l - prev))
    }
    return { trend, volPct: (tr / n / last) * 100 }
  }
  eq('regimeOf: bit-identical to the old inline EMA/ATR', B2.regimeOf(daily), oldRegime(daily))
  const downDaily = daily.map((d, i) => ({ ...d, c: 60_000 - i * 120, h: 60_000 - i * 120 + 200, l: 60_000 - i * 120 - 200 }))
  eq('regimeOf: downtrend still identical', B2.regimeOf(downDaily), oldRegime(downDaily))
  eq('emaArr last = scalar ema', IND.emaArr(closes, 20)[closes.length - 1], oldEma(closes, 20))

  // tfMs: alerts now use services/timeframe's. Same for every fixed-length timeframe.
  const BASE_MS_LOCAL = { '1s': 1000, '1m': 60000, '3m': 180000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '2h': 7200000, '4h': 14400000, '6h': 21600000, '8h': 28800000, '12h': 43200000, '1d': 86400000, '3d': 259200000, '1w': 604800000 }
  const oldAlertTfMs = (tf) => {
    const d = tfDef(tf)
    return (BASE_MS_LOCAL[d.base] || 86400000) * d.factor
  }
  const { tfMs } = await import(src('services/timeframe.ts'))
  const fixedTfs = ['1s', '5s', '1m', '3m', '5m', '15m', '45m', '1h', '3h', '4h', '12h', '1d', '3d', '1w', '3w']
  eq('tfMs(tfDef): the alerts helper for every fixed-length timeframe', fixedTfs.map((t) => tfMs(tfDef(t))), fixedTfs.map(oldAlertTfMs))
  eq('tfMs(tfDef): a month is 30 days (the alerts copy said 1 day)', tfMs(tfDef('1M')), 30 * 86400000)

  // ML standardizer — shared by model.ts and rl.ts; same arithmetic as both copies.
  const S = await import(src('features/ml/standardize.ts'))
  const oldStd = (rows) => {
    const n = rows.length
    const dims = rows[0].length
    const mean = new Array(dims).fill(0)
    for (const r of rows) for (let d = 0; d < dims; d++) mean[d] += r[d] / n
    const std = new Array(dims).fill(0)
    for (const r of rows) for (let d = 0; d < dims; d++) std[d] += (r[d] - mean[d]) ** 2 / n
    for (let d = 0; d < dims; d++) std[d] = Math.sqrt(std[d]) || 1
    return { mean, std }
  }
  const rows = Array.from({ length: 37 }, (_, i) => [Math.sin(i) * 3.1, i * 0.37 - 5, 7, (i % 5) ** 2 / 3, Math.cos(i * 0.9) * 1e-3])
  const sNew = S.computeStandardizer(rows)
  const sOld = oldStd(rows)
  ok('standardize: mean bit-identical', sNew.mean.every((v, i) => Object.is(v, sOld.mean[i])), sNew.mean)
  ok('standardize: std bit-identical', sNew.std.every((v, i) => Object.is(v, sOld.std[i])), sNew.std)
  eq('standardize: an exactly flat column gets std 1', S.computeStandardizer([[2, 5], [2, 7]]).std, [1, 1])
  eq('standardize: rows = old model.ts map', S.standardizeRows(rows, sNew), rows.map((r) => r.map((v, d) => (v - sOld.mean[d]) / sOld.std[d])))
  eq('standardize: one = old rl.ts map', S.standardizeOne(rows[5], sNew), rows[5].map((v, d) => (v - sOld.mean[d]) / sOld.std[d]))

  // withAlpha: lineFamily's is the one export; the palette's callers only pass #rrggbb.
  const oldPaletteAlpha = (color, a) => {
    let h = color.trim()
    if (/^#[0-9a-f]{3}$/i.test(h)) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]
    if (!/^#[0-9a-f]{6}$/i.test(h)) return color
    const n = parseInt(h.slice(1), 16)
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'
  }
  const { withAlpha } = await import(src('features/charts/series/lineFamily.ts'))
  const cols = ['#089981', '#F23645', '#2962ff', '#fff', ' #0f0 ']
  eq('withAlpha: equals the removed palette copy on its inputs', cols.map((c) => withAlpha(c, 0.5)), cols.map((c) => oldPaletteAlpha(c, 0.5)))
  eq('withAlpha: accepts a preformatted alpha (Pine runtime)', withAlpha('#ff0000', '0.50'), 'rgba(255,0,0,0.50)')
  // (api/client's `proxied` is browser-only — its import chain touches the DOM
  // adapters — so the one URL builder is covered by the browser smoke gates.)

  // tradeTape: one download per symbol, shared and sliced.
  const T = await import(src('services/tradeTape.ts'))
  const raw = Array.from({ length: 1000 }, (_, i) => ({ id: 5000 + i, time: 1_700_000_000_000 + i * 250, price: String(100 + i * 0.01), qty: String(0.5 + (i % 7) * 0.25), isBuyerMaker: i % 3 === 0 }))
  let calls = []
  T.resetTradeTape(async (u) => {
    calls.push(u)
    return raw
  })
  const [a1, a2, a3] = await Promise.all([T.tradeTape('BTCUSDT', 1000), T.tradeTape('BTCUSDT', 1000), T.tradeTape('BTCUSDT', 500)])
  eq('tradeTape: three concurrent readers → one request', calls.length, 1)
  eq('tradeTape: asks for the endpoint maximum', calls[0], 'https://api.binance.com/api/v3/trades?symbol=BTCUSDT&limit=1000')
  eq('tradeTape: rows parsed to numbers', a1[3], { id: 5003, time: 1_700_000_000_750, price: 100.03, qty: 1.25, isBuyerMaker: true })
  eq('tradeTape: same tape for the second reader', a2, a1)
  eq('tradeTape: limit=500 is the newest 500 (what Binance would return for limit=500)', a3, a1.slice(500))
  const a4 = await T.tradeTape('BTCUSDT', 1000)
  eq('tradeTape: a fresh tape is reused without a request', [calls.length, a4 === a1 || JSON.stringify(a4) === JSON.stringify(a1)], [1, true])
  await T.tradeTape('ETHUSDT', 500)
  eq('tradeTape: another symbol is its own request', calls.length, 2)
  // Consumers' derived numbers are what they computed from the raw JSON before.
  const flowOld = (() => {
    const f = { buyUsd: 0, sellUsd: 0, lb: 0, ls: 0, rb: 0, rs: 0 }
    raw.forEach((t) => {
      const usd = +t.price * +t.qty
      const buy = !t.isBuyerMaker
      if (buy) f.buyUsd += usd
      else f.sellUsd += usd
      if (usd >= 25000) {
        if (buy) f.lb++
        else f.ls++
      } else if (buy) f.rb++
      else f.rs++
    })
    return f
  })()
  const flowNew = (() => {
    const f = { buyUsd: 0, sellUsd: 0, lb: 0, ls: 0, rb: 0, rs: 0 }
    a1.forEach((t) => {
      const usd = t.price * t.qty
      const buy = !t.isBuyerMaker
      if (buy) f.buyUsd += usd
      else f.sellUsd += usd
      if (usd >= 25000) {
        if (buy) f.lb++
        else f.ls++
      } else if (buy) f.rb++
      else f.rs++
    })
    return f
  })()
  eq('tradeTape: Order Flow sums identical on parsed rows', flowNew, flowOld)
  eq('tradeTape: whale filter identical', a1.filter((t) => t.price * t.qty >= 50000).length, raw.filter((t) => Number(t.price) * Number(t.qty) >= 50000).length)
  T.resetTradeTape(async () => {
    throw new Error('offline')
  })
  let failed = false
  await T.tradeTape('BTCUSDT').catch(() => (failed = true))
  eq('tradeTape: a failure rejects and caches nothing', failed, true)
  eq('tradeTape: parseTrades tolerates junk', T.parseTrades([null, 'x', { id: '1', time: '2', price: '3', qty: '4', isBuyerMaker: 0 }]), [{ id: 1, time: 2, price: 3, qty: 4, isBuyerMaker: false }])
  eq('tradeTape: parseTrades of a non-array is empty', T.parseTrades({ code: -1 }), [])
  T.resetTradeTape()

  // fearGreed: one ?limit=30 answer for the header and the Home history.
  const G = await import(src('services/fearGreed.ts'))
  const fng = { data: Array.from({ length: 30 }, (_, i) => ({ value: String(50 + i), value_classification: 'Neutral', timestamp: String(1_765_000_000 - i * 86400) })) }
  calls = []
  G.resetFearGreed(async (u) => {
    calls.push(u)
    return fng
  })
  const [g1, g2] = await Promise.all([G.fearGreed(), G.fearGreed()])
  eq('fearGreed: concurrent readers share one request', [calls.length, calls[0]], [1, 'https://api.alternative.me/fng/?limit=30'])
  eq('fearGreed: 30 rows, newest first (today = [0])', [g1.length, g1[0].value, g2 === g1], [30, '50', true])
  const g3 = await G.fearGreed()
  eq('fearGreed: a fresh answer is reused', [calls.length, g3 === g1], [1, true])
  G.resetFearGreed(async () => ({ data: [] }))
  eq('fearGreed: an empty answer is returned, not cached', await G.fearGreed(), [])
  eq('fearGreed: parseFng of junk', G.parseFng(null), [])
  G.resetFearGreed()

  // (oiDivergence.regimeFromState reads the live store, whose import chain is
  // browser-only; the side panel's block was a verbatim copy of it.)
}

// ------------------------- utils/indicators: the chart's EMA/RSI/ATR/RMA/VWAP, one home
// indicators/math.ts, series/rangeBars.ts, drawings/ops.ts and the signals
// sparkline used to carry their own copies; each is now utils/indicators.
// The reference bodies below are the old copies, verbatim.
{
  const I = await import(src('utils/indicators.ts'))
  const M = await import(src('features/charts/indicators/math.ts'))
  const O = await import(src('features/charts/drawings/ops.ts'))
  let seed = 7
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const n = 120
  const closes = []
  const bars = []
  let px = 100
  for (let i = 0; i < n; i++) {
    px = px * (1 + (rnd() - 0.5) * 0.04)
    const h = px * (1 + rnd() * 0.01)
    const l = px * (1 - rnd() * 0.01)
    closes.push(px)
    bars.push({ t: 1_700_000_000_000 + i * 3_600_000, o: px, h, l, c: px, v: Math.round(rnd() * 1000) })
  }
  const NaNs = (k) => Array(k).fill(null)
  const oldEma = (v, p) => {
    const out = NaNs(v.length)
    const k = 2 / (p + 1)
    let prev = null
    let sd = 0
    for (let i = 0; i < v.length; i++) {
      if (i < p - 1) {
        sd += v[i]
        continue
      }
      if (i === p - 1) {
        sd += v[i]
        prev = sd / p
        out[i] = prev
        continue
      }
      prev = v[i] * k + prev * (1 - k)
      out[i] = prev
    }
    return out
  }
  const oldRsi = (close, p = 14) => {
    const out = NaNs(close.length)
    let g = 0
    let l = 0
    for (let i = 1; i < close.length; i++) {
      const d = close[i] - close[i - 1]
      const up = Math.max(d, 0)
      const dn = Math.max(-d, 0)
      if (i <= p) {
        g += up
        l += dn
        if (i === p) {
          g /= p
          l /= p
          out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l)
        }
        continue
      }
      g = (g * (p - 1) + up) / p
      l = (l * (p - 1) + dn) / p
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l)
    }
    return out
  }
  const oldRsiArr = (closes, p = 14) => {
    const out = new Array(closes.length).fill(null)
    if (closes.length <= p) return out
    let gain = 0
    let loss = 0
    for (let i = 1; i <= p; i++) {
      const d = closes[i] - closes[i - 1]
      if (d > 0) gain += d
      else loss -= d
    }
    gain /= p
    loss /= p
    for (let i = p + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1]
      gain = (gain * (p - 1) + Math.max(0, d)) / p
      loss = (loss * (p - 1) + Math.max(0, -d)) / p
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
    }
    return out
  }
  const oldTr = (c) =>
    c.map((k, i) => (i === 0 ? k.h - k.l : Math.max(k.h - k.l, Math.abs(k.h - c[i - 1].c), Math.abs(k.l - c[i - 1].c))))
  const oldAtr = (c, p = 14) => {
    const tr = oldTr(c)
    const out = NaNs(c.length)
    let prev = 0
    for (let i = 0; i < tr.length; i++) {
      if (i < p) {
        prev += tr[i]
        if (i === p - 1) {
          prev /= p
          out[i] = prev
        }
        continue
      }
      prev = (prev * (p - 1) + tr[i]) / p
      out[i] = prev
    }
    return out
  }
  const oldRangeAtr = (src, len = 14) => {
    if (src.length <= len) return null
    let sum = 0
    let val = 0
    for (let i = 1; i < src.length; i++) {
      const k = src[i]
      const pc = src[i - 1].c
      const tr = Math.max(k.h - k.l, Math.abs(k.h - pc), Math.abs(k.l - pc))
      if (i <= len) {
        sum += tr
        if (i === len) val = sum / len
      } else val = (val * (len - 1) + tr) / len
    }
    return val > 0 ? val : null
  }
  const oldSma = (v, p) => {
    const out = NaNs(v.length)
    let s = 0
    for (let i = 0; i < v.length; i++) {
      s += v[i]
      if (i >= p) s -= v[i - p]
      if (i >= p - 1) out[i] = s / p
    }
    return out
  }
  const oldSparkEma = (bars) => {
    const k = 2 / 11
    const out = []
    for (let i = 0, e = bars[0].c; i < bars.length; i++) {
      e = i ? bars[i].c * k + e * (1 - k) : bars[i].c
      out.push(e)
    }
    return out
  }
  const oldAvwap = (bars) => {
    let pv = 0
    let vol = 0
    return bars.map((b) => {
      const tp = (b.h + b.l + b.c) / 3
      const v = Number(b.v) || 0
      if (v > 0) {
        pv += tp * v
        vol += v
      }
      return vol > 0 ? pv / vol : tp
    })
  }
  for (const p of [5, 14, 21]) {
    eq('ind: chart EMA(' + p + ') bit-identical to the old math.ts copy', M.ema(closes, p), oldEma(closes, p))
    eq('ind: chart RSI(' + p + ') bit-identical to the old math.ts copy', M.rsi(closes, p), oldRsi(closes, p))
    eq('ind: rsiArr(' + p + ') unchanged (null at the seed index)', I.rsiArr(closes, p), oldRsiArr(closes, p))
    eq('ind: chart ATR(' + p + ') bit-identical to the old math.ts copy', M.atr(bars, p), oldAtr(bars, p))
    eq('ind: range-bar ATR(' + p + ') bit-identical to its old loop', rangeAtr(bars, p), oldRangeAtr(bars, p))
    const sma = M.sma(closes, p)
    const ref = oldSma(closes, p)
    ok(
      'ind: chart SMA(' + p + ') equals the old running sum to 1e-9',
      sma.every((x, i) => (x == null) === (ref[i] == null) && (x == null || Math.abs(x - ref[i]) < 1e-9)),
    )
    eq('ind: chart SMA(' + p + ') warms up at the same bar', sma.findIndex((x) => x != null), p - 1)
  }
  eq('ind: rma(14) is the chart ATR seed/recursion', I.rma(oldTr(bars), 14), oldAtr(bars, 14))
  eq('ind: true range per candle', M.trueRange(bars), oldTr(bars))
  eq('ind: range-bar ATR still null on too few candles', rangeAtr(bars.slice(0, 14), 14), null)
  eq('ind: signals sparkline EMA(10) is emaArr', I.emaArr(bars.map((b) => b.c), 10), oldSparkEma(bars))
  eq('ind: anchored VWAP (drawing) bit-identical', O.anchoredVwap(bars), oldAvwap(bars))
  eq(
    'ind: anchored VWAP carries through zero-volume bars',
    I.anchoredVwap([{ h: 3, l: 1, c: 2, v: 0 }, { h: 4, l: 2, c: 3, v: 2 }, { h: 9, l: 7, c: 8, v: 0 }]),
    [2, 3, 3],
  )
  ok('ind: math.ts and utils export the same vwapBands', M.vwapBands === I.vwapBands)
  eq('ind: emaArr and emaSeries agree at length 1 (no warm-up)', I.emaArr(closes, 1), I.emaSeries(closes, 1))
}

// ---- order flow: spot vs perp CVD (USD notional) + developing POC ----
{
  const SP = await import(src('features/delta/spotPerpCvd.ts'))
  const C = await import(src('features/delta/cvd.ts'))
  const VPm = await import(src('features/charts/volumeProfile.ts'))
  const T = await import(src('services/timeframe.ts'))
  const M = 60_000
  // Binance kline row: [t, o, h, l, c, v, T, q, n, tb, tbq, ignore]
  const k = (t, v, q, tb, tbq) => [t, '1', '1', '1', '1', String(v), t + M - 1, String(q), 5, String(tb), String(tbq), '0']
  const r0 = SP.flowRowFromKline(k(0, 10, 1000, 7, 720))
  eq('spcvd: kline row parsed (fields 0/5/7/9/10)', r0, { t: 0, v: 10, q: 1000, tb: 7, tbq: 720 })
  eq(
    'spcvd: short / junk kline rows rejected',
    [SP.flowRowFromKline([1, 2, 3]), SP.flowRowFromKline(null), SP.flowRowFromKline(k('x', 1, 1, 1, 1))],
    [null, null, null],
  )
  eq('spcvd: USD delta = taker buy quote - taker sell quote', SP.usdDelta(r0), 720 - 280)
  eq('spcvd: coin delta = 2 tb - v', SP.baseDelta(r0), 4)
  // USD delta is the exact sum of price x qty of aggressive trades, not delta x close:
  // 2 buys of 1 @ 100 and 1 sell of 1 @ 50 -> +150 USD, though coin delta x close(50) = 50.
  const trades = [
    { p: 100, q: 1, buy: true },
    { p: 100, q: 1, buy: true },
    { p: 50, q: 1, buy: false },
  ]
  const tradeRow = {
    t: 0,
    v: trades.reduce((a, x) => a + x.q, 0),
    tb: trades.filter((x) => x.buy).reduce((a, x) => a + x.q, 0),
    q: trades.reduce((a, x) => a + x.p * x.q, 0),
    tbq: trades.filter((x) => x.buy).reduce((a, x) => a + x.p * x.q, 0),
  }
  eq('spcvd: USD delta is the signed notional of the trades', SP.usdDelta(tradeRow), 150)
  ok('spcvd: ... which differs from coin delta x close', SP.baseDelta(tradeRow) * 50 !== 150)

  const row = (t, d) => ({ t, v: 0, tb: 0, q: 0, tbq: d / 2 }) // usdDelta = d
  // mergeRows: forming bar replaced by its fresh copy, ascending, store untouched.
  const store = [row(0, 1), row(M, 2)]
  const merged = SP.mergeRows(store, [row(M, 5), row(2 * M, 3)])
  eq(
    'spcvd: merge replaces the forming bar and appends',
    merged.map((r) => [r.t, SP.usdDelta(r)]),
    [
      [0, 1],
      [M, 5],
      [2 * M, 3],
    ],
  )
  eq('spcvd: merge leaves the store as it was', store.map(SP.usdDelta), [1, 2])
  ok('spcvd: merge with nothing new returns the store', SP.mergeRows(store, []) === store)

  // Aligned to the chart's bars: same maths as the single-market CVD when the bars match.
  const times = [0, M, 2 * M, 3 * M, 4 * M]
  const rows = times.map((t, i) => row(t, [5, -2, 3, 1, -4][i]))
  const a = SP.alignedCvd(times, rows, SP.usdDelta, 'loaded')
  eq('spcvd: matching bars -> plain running sum', a.cvd, [5, 3, 6, 7, 3])
  eq('spcvd: matching bars -> per-bar deltas', a.deltas, [5, -2, 3, 1, -4])
  eq('spcvd: equals cvdSeries over the same deltas', a.cvd, C.cvdSeries(times, a.deltas, 'loaded'))
  const vis = SP.alignedCvd(times, rows, SP.usdDelta, 'visible', { visibleFrom: 2 * M })
  eq('spcvd: visible reset zeroes just before the left edge', vis.cvd, [2, 0, 3, 4, 0])
  // Session reset across a UTC midnight on 1h bars.
  const H = 60 * M
  const D0 = Date.UTC(2026, 11, 13)
  const st = [D0 - 2 * H, D0 - H, D0, D0 + H]
  const ss = SP.alignedCvd(
    st,
    st.map((t) => row(t, 10)),
    SP.usdDelta,
    'session',
    { barMs: H },
  )
  eq('spcvd: session reset restarts at the UTC day', ss.cvd, [10, 20, 10, 20])
  // A gap on the chart: the market's row in the missing bucket counts toward the next chart bar.
  const gapT = [0, M, 3 * M]
  const g = SP.alignedCvd(gapT, [row(0, 1), row(M, 1), row(2 * M, 4), row(3 * M, 1)], SP.usdDelta, 'loaded')
  eq('spcvd: row in a chart gap folds into the next bar', g.deltas, [1, 1, 5])
  eq('spcvd: nothing lost to the gap', g.cvd[2], 7)
  // Market history shorter than the chart: null before its first row, not a made-up zero line.
  const short = SP.alignedCvd(times, [row(2 * M, 3), row(3 * M, 1)], SP.usdDelta, 'loaded')
  eq('spcvd: bars before the first / after the last market row read null', short.cvd, [null, null, 3, 4, null])
  // A chart bar the market has no row for holds the line.
  const hole = SP.alignedCvd(times, [row(0, 2), row(M, 2), row(3 * M, 2), row(4 * M, 2)], SP.usdDelta, 'loaded')
  eq('spcvd: a missing market row adds 0', hole.cvd, [2, 4, 4, 6, 8])
  eq(
    'spcvd: rows outside the chart are left out',
    SP.alignedCvd([M, 2 * M], [row(0, 9), row(M, 1), row(2 * M, 1), row(3 * M, 9)], SP.usdDelta, 'loaded').cvd,
    [1, 2],
  )
  eq('spcvd: no rows -> all null', SP.alignedCvd(times, [], SP.usdDelta, 'loaded').cvd, [null, null, null, null, null])
  eq('spcvd: no bars -> empty', SP.alignedCvd([], rows, SP.usdDelta, 'loaded').cvd, [])
  // Resampled interval: 15m base rows folded into 45m chart bars via bucketIndex.
  const def45 = T.tfDef('45m')
  const b15 = 15 * M
  const chart45 = [D0, D0 + 3 * b15, D0 + 6 * b15]
  const base15 = Array.from({ length: 9 }, (_, i) => row(D0 + i * b15, i + 1))
  const r45 = SP.alignedCvd(chart45, base15, SP.usdDelta, 'loaded', { bucketOf: (t) => T.bucketIndex(t, def45) })
  eq('spcvd: 45m bars sum their three 15m rows', r45.deltas, [1 + 2 + 3, 4 + 5 + 6, 7 + 8 + 9])
  eq('spcvd: 45m CVD', r45.cvd, [6, 21, 45])

  // Lead: only when the markets disagree; the forming (last) bar is left out.
  const L = SP.leadOf([1, 1, 1, 99], [-3, -3, -3, -99], 3)
  eq('spcvd: perp selling harder than spot buys -> perp-led', [L.lead, L.spot, L.perp, L.bars], ['perp-led', 3, -9, 3])
  eq('spcvd: spot flow larger and opposite -> spot-led', SP.leadOf([-5, -5, 0], [1, 1, 0], 2).lead, 'spot-led')
  eq('spcvd: agreeing markets -> no lead', SP.leadOf([1, 1, 1], [2, 2, 2], 2).lead, null)
  eq('spcvd: a flat side -> no lead', SP.leadOf([0, 0, 0], [2, 2, 2], 2).lead, null)
  eq('spcvd: too little history -> no lead', SP.leadOf([1, 2], [-1, -2], 5), { lead: null, spot: 0, perp: 0, bars: 0 })
  eq('spcvd: the forming bar cannot flip the read', SP.leadOf([1, 1, -1000], [-1, -3, 1000], 2).lead, 'perp-led')

  // ---- developing POC ----
  const bar = (t, h, l, v) => ({ t, o: l, h, l, c: h, v })
  const w = [
    bar(0, 101, 100, 10),
    bar(M, 101, 100, 5),
    bar(2 * M, 110, 109, 30),
    bar(3 * M, 105, 104, 1),
    bar(4 * M, 110, 100, 0),
  ]
  const vp = VPm.buildVolumeProfile(w, 10, 0.7)
  const dev = VPm.developingPoc(w, vp)
  eq('dpoc: one value per bar', dev.length, w.length)
  eq('dpoc: starts at the first busiest row, moves when another row overtakes', dev, [0, 0, 9, 9, 9])
  eq('dpoc: last value is the profile POC', dev[dev.length - 1], vp.pocIdx)
  near('dpoc: rowMid of the POC is pocPrice', VPm.rowMid(vp, vp.pocIdx), VPm.pocPrice(vp))
  // Ties keep the lower row, as the final POC does.
  const tie = [bar(0, 101, 100, 10), bar(M, 110, 108, 10)]
  const vt = VPm.buildVolumeProfile(tie, 10, 0.7)
  eq('dpoc: a tie keeps the lower row', VPm.developingPoc(tie, vt), [0, 0])
  eq('dpoc: ... same as the final POC', vt.pocIdx, 0)
  const z = [bar(0, 101, 100, 0)]
  eq('dpoc: zero-volume bars repeat the previous value', VPm.developingPoc(z, VPm.buildVolumeProfile(z, 10, 0.7)), [0])
  // Random walks: the last developing POC always equals the full profile's POC,
  // and each step equals the busiest row of the bars so far on the final rows.
  let seed = 7
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  let allMatch = true
  let prefixMatch = true
  for (let run = 0; run < 25; run++) {
    let p = 100
    const ws = []
    for (let i = 0; i < 60; i++) {
      const o = p
      p += (rnd() - 0.5) * 4
      ws.push({ t: i * M, o, c: p, h: Math.max(o, p) + rnd(), l: Math.min(o, p) - rnd(), v: rnd() < 0.1 ? 0 : rnd() * 50 })
    }
    const prof = VPm.buildVolumeProfile(ws, 24, 0.7)
    const d = VPm.developingPoc(ws, prof)
    if (d[d.length - 1] !== prof.pocIdx) allMatch = false
    const rw = (x) => Math.max(0, Math.min(23, Math.floor((x - prof.lo) / prof.binSize)))
    for (const cut of [1, 10, 33]) {
      const acc = new Array(24).fill(0)
      for (const c of ws.slice(0, cut)) {
        if (!(c.v > 0)) continue
        const a0 = rw(c.l)
        const b0 = rw(c.h)
        for (let i = a0; i <= b0; i++) acc[i] += c.v / (b0 - a0 + 1)
      }
      let best = 0
      for (let i = 1; i < 24; i++) if (acc[i] > acc[best]) best = i
      if (d[cut - 1] !== best) prefixMatch = false
    }
  }
  ok('dpoc: last value equals the POC over 25 random walks', allMatch)
  ok('dpoc: each step equals the busiest row of the bars so far', prefixMatch)
}

// ---------------------------------------------------------------- pine editor (tokens, completion, keys, logs)
{
  const { tokenizeLine, lineHtml } = await import(src('features/charts/pine/editor/tokenize.ts'))
  const { complete, completionContext, userNames } = await import(src('features/charts/pine/editor/complete.ts'))
  const { indent, toggleComment, newline, findNext } = await import(src('features/charts/pine/editor/editorMath.ts'))
  const { BUILTIN_DOCS, PINE_BUILTINS } = await import(src('features/charts/pine/builtinsList.ts'))
  const L = await import(src('features/charts/pine/logs.ts'))
  const { PINE_EXAMPLES } = await import(src('features/charts/pine/examples.ts'))
  const { TV_EXAMPLES } = await import(src('features/charts/pine/tvExamples.ts'))

  const kinds = (l) => tokenizeLine(l).filter((t) => t.k !== 'ws').map((t) => t.k + ':' + t.s)
  eq('pine editor: dotted builtin splits into namespace + member', kinds('ta.sma(close, 14)'), [
    'ns:ta', 'punc:.', 'fn:sma', 'punc:(', 'var:close', 'punc:,', 'num:14', 'punc:)',
  ])
  eq('pine editor: keyword / type / comment', kinds('var float v = na // c'), ['kw:var', 'type:float', 'id:v', 'op:=', 'kw:na', 'cmt:// c'])
  // Every bundled script round-trips through the tokenizer (the overlay must keep each character).
  let roundTrip = true
  let t0 = performance.now()
  for (const ex of [...PINE_EXAMPLES, ...TV_EXAMPLES])
    for (const line of ex.script.split('\n')) if (tokenizeLine(line).map((t) => t.s).join('') !== line) roundTrip = false
  const tokMs = performance.now() - t0
  ok('pine editor: tokenizer keeps every character of all ' + (PINE_EXAMPLES.length + TV_EXAMPLES.length) + ' bundled scripts', roundTrip)
  ok('pine editor: tokenizing every bundled script takes < 1.5 s (' + tokMs.toFixed(0) + ' ms)', tokMs < 1500)
  ok('pine editor: HTML is escaped', lineHtml('s = "<b>"').includes('&lt;b&gt;') && !lineHtml('s = "<b>"').includes('<b>'))

  eq('pine editor: completion opens after a namespace dot', completionContext('x = ta.', 7), { from: 4, word: 'ta.' })
  eq('pine editor: no completion inside a string', completionContext('s = "ta.', 8), null)
  ok('pine editor: "ta.s" lists only ta.s* members, shortest first', (() => {
    const n = complete('ta.s').map((i) => i.name)
    return n.length > 0 && n.every((x) => x.startsWith('ta.s')) && n.indexOf('ta.sma') < n.indexOf('ta.stoch')
  })())
  ok('pine editor: a bare "rsi" finds ta.rsi', complete('rsi').some((i) => i.name === 'ta.rsi'))
  eq('pine editor: script names come first', complete('my', ['myLen'])[0], { name: 'myLen', user: true })
  ok('pine editor: user names from assignments and functions', (() => {
    const n = userNames('len = input.int(14)\nf(a) =>\n    a\nvar float acc = na')
    return n.includes('len') && n.includes('f') && n.includes('acc')
  })())
  ok('pine editor: at least 150 builtins documented', Object.keys(BUILTIN_DOCS).length >= 150)
  ok('pine editor: builtins list has no duplicates', new Set(PINE_BUILTINS).size === PINE_BUILTINS.length)

  eq('pine editor: Tab indents a selection', indent('a\nb', 0, 3, false).value, '    a\n    b')
  eq('pine editor: Shift+Tab outdents', indent('    a\n\tb', 0, 7, true).value, 'a\nb')
  eq('pine editor: Ctrl+/ comments then uncomments', toggleComment(toggleComment('x = 1', 0, 5).value, 0, 8).value, 'x = 1')
  eq('pine editor: Enter deepens after =>', newline('f(x) =>', 7).value, 'f(x) =>\n    ')
  eq('pine editor: find wraps', findNext('a\nxa', 'a', 4), 0)

  L.clearPineLogs()
  for (let i = 0; i < 520; i++) L.pushPineLog({ t: i, bar: i, level: 'info', msg: 'm' + i, script: i % 2 ? 'A' : 'B' })
  eq('pine logs: ring buffer keeps the last 500', L.getPineLogs().length, 500)
  eq('pine logs: the oldest were dropped', L.getPineLogs()[0].bar, 20)
  L.clearPineLogs('A')
  ok('pine logs: clear by script leaves the others', L.getPineLogs().length === 250 && L.getPineLogs().every((l) => l.script === 'B'))
  let fired = 0
  const off = L.onPineLog(() => fired++)
  L.pushPineLog({ t: 0, bar: 0, level: 'alert', msg: 'x', script: 'B' })
  off()
  L.pushPineLog({ t: 0, bar: 0, level: 'alert', msg: 'x', script: 'B' })
  eq('pine logs: subscribe / unsubscribe', fired, 1)
  L.clearPineLogs()
}

// ---- volume profile tools: periodic split, auto anchor, session breaks, drawing settings ----
{
  const VP = await import(src('features/charts/volumeProfile.ts'))
  const M = 60_000
  const H = 60 * M
  const DAY = 24 * H
  const flat = (t0, n, step = 15 * M) =>
    Array.from({ length: n }, (_, i) => ({ t: t0 + i * step, o: 100, h: 101, l: 99, c: 100, v: 1 }))
  const d0 = Date.UTC(2026, 11, 22) // Tuesday
  // 20:00 .. 04:00 on 15m: the UTC day rolls over at the 16th bar.
  eq('vpt: splitPeriods cuts at UTC midnight', VP.splitPeriods(flat(d0 + 20 * H, 32), 'day'), [
    { a: 0, b: 16 },
    { a: 16, b: 32 },
  ])
  eq('vpt: splitPeriods honours a wall-clock offset (UTC+2)', VP.splitPeriods(flat(d0 + 20 * H, 32), 'day', 50, 120)[0], { a: 0, b: 8 })
  const days = Array.from({ length: 14 }, (_, i) => ({ t: d0 + i * DAY, o: 1, h: 2, l: 0, c: 1, v: 1 }))
  eq('vpt: weeks start on Monday', VP.splitPeriods(days, 'week').map((p) => p.a), [0, 6, 13])
  eq('vpt: months start on the 1st', VP.splitPeriods(days, 'month').map((p) => p.a), [0, 10])
  const grid = VP.splitPeriods(flat(d0 + 7 * 15 * M, 40), 'bars', 10)
  const gridMore = VP.splitPeriods(flat(d0 + 7 * 15 * M, 45), 'bars', 10)
  eq('vpt: every-N-bars grid is absolute — new bars never move earlier cuts', gridMore.slice(0, grid.length - 1), grid.slice(0, -1))
  eq('vpt: full N-bar slots hold exactly N bars', [grid[1].b - grid[1].a, grid[2].b - grid[2].a], [10, 10])
  eq('vpt: splitPeriods of nothing / one bar', [VP.splitPeriods([], 'day'), VP.splitPeriods(flat(d0, 1), 'day')], [[], [{ a: 0, b: 1 }]])
  eq('vpt: barMsOf is the smallest gap near the end', [VP.barMsOf(flat(d0, 3)), VP.barMsOf(flat(d0, 1))], [15 * M, 0])
  eq('vpt: clampPeriodBars', [VP.clampPeriodBars(1), VP.clampPeriodBars(1e9), VP.clampPeriodBars(NaN)], [2, 2000, 50])

  // Period profiles: one per span, complete periods served from the cache.
  const cs = [...flat(d0, 96), ...flat(d0 + DAY, 10)]
  const cache = new Map()
  const p1 = VP.periodProfiles(cs, VP.splitPeriods(cs, 'day'), 24, 0.7, cache)
  eq('vpt: periodProfiles totals per day', p1.map((p) => Math.round(p.totalVol)), [96, 10])
  const cs2 = [...cs, { t: d0 + DAY + 10 * 15 * M, o: 100, h: 101, l: 99, c: 100, v: 1 }]
  const p2 = VP.periodProfiles(cs2, VP.splitPeriods(cs2, 'day'), 24, 0.7, cache)
  ok('vpt: a new live bar reuses the finished day and rebuilds only the live one', p2[0] === p1[0] && p2[1] !== p1[1])
  eq('vpt: cache holds the three distinct keys', cache.size, 3)

  // Developing levels end on the profile's own levels and keep VAL <= POC <= VAH.
  const w = [
    { t: 0, o: 100, h: 110, l: 100, c: 105, v: 10 },
    { t: 1, o: 105, h: 106, l: 104, c: 105, v: 50 },
    { t: 2, o: 105, h: 120, l: 105, c: 118, v: 5 },
    { t: 3, o: 118, h: 119, l: 117, c: 118, v: 30 },
  ]
  const vpw = VP.buildVolumeProfile(w, 20, 0.7)
  const dev = VP.developingLevels(w, vpw, 0.7)
  eq('vpt: developing levels end on the final profile', [dev.poc[3], dev.vah[3], dev.val[3]], [vpw.pocIdx, vpw.vahIdx, vpw.valIdx])
  ok('vpt: developing VAL <= POC <= VAH on every bar', dev.poc.every((p, i) => dev.val[i] <= p && p <= dev.vah[i]))

  // Auto anchor: extreme bar inside the visible range, ties to the earliest.
  const ac = [
    { t: 0, o: 1, h: 5, l: 1, c: 2, v: 10 },
    { t: 1, o: 2, h: 9, l: 2, c: 3, v: 70 },
    { t: 2, o: 3, h: 4, l: 0.5, c: 1, v: 20 },
    { t: 3, o: 1, h: 3, l: 1, c: 2, v: 5 },
  ]
  eq('vpt: autoAnchorIndex high / low / volume', ['high', 'low', 'volume'].map((by) => VP.autoAnchorIndex(ac, null, by)), [1, 2, 1])
  eq('vpt: autoAnchorIndex respects the visible range', VP.autoAnchorIndex(ac, { from: 2, to: 3 }, 'high'), 2)
  eq('vpt: autoAnchorIndex falls back to every bar off-screen; -1 without bars', [VP.autoAnchorIndex(ac, { from: 50, to: 60 }, 'low'), VP.autoAnchorIndex([], null, 'high')], [2, -1])

  // Session breaks: UTC midnights, shifted by the clock offset; never from 1d up.
  const times = flat(d0 + 22 * H, 16).map((c) => c.t)
  eq('vpt: session break at UTC midnight', VP.sessionBreakIndices(times, 'day', () => 0), [8])
  eq('vpt: session break on local midnight (UTC+1 / UTC-5)', [VP.sessionBreakIndices(times, 'day', () => 60), VP.sessionBreakIndices(times, 'day', () => -300)], [[4], []])
  eq('vpt: session breaks apply only intraday', [15 * M, 4 * H, DAY, 0].map(VP.sessionBreaksApply), [true, true, false, false])

  // Drawing settings: defaults and clamping.
  eq('vpt: normalizeVpDrawing defaults', VP.normalizeVpDrawing(undefined), { rows: 24, va: 70, levels: true, split: false, width: 70, side: 'left' })
  eq('vpt: normalizeVpDrawing clamps junk', VP.normalizeVpDrawing({ rows: 999, va: 5, width: 1, side: 'up', levels: false, split: true }), {
    rows: 200,
    va: 10,
    levels: false,
    split: true,
    width: 10,
    side: 'left',
  })
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed')
if (fails.length) {
  fails.forEach((f) => console.log('  FAIL  ' + f))
  process.exit(1)
}
console.log('engines OK')
