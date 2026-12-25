// Server-side judging of the remaining alert kinds (src/push/engine, pine,
// deriv, watch, data): Pine alertconditions on the last closed bar, the
// frequencies, indicator conditions, derivatives via Binance and the Bybit /
// Hyperliquid fallbacks, watchlist expansion, the Pine budget and sql/017.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { ERROR_PREFIX, judge, rulesFromSettings, serverJudged, whyAppOnly } from '../src/push/engine.ts'
import type { AlertRule, AlertState, Candle, JudgeData } from '../src/push/engine.ts'
import { PineRunner, condContext } from '../src/push/pine.ts'
import { DerivFeed, OI_META_KEY } from '../src/push/deriv.ts'
import { DEFAULT_WATCH, watchBases, watchSymbols } from '../src/push/watch.ts'
import { rotate } from '../src/push/data.ts'
import { newMemory, runPass } from '../src/push/run.ts'
import type { Deps } from '../src/push/run.ts'

const T0 = Date.UTC(2026, 11, 20, 12, 0)
const H = 3600_000
const MIN = 60_000

/** 1h bars from T0, oldest first; `tail` spells the last bars: u = up bar (close > open), d = down. */
function bars(n: number, tail: string, base = 100): Candle[] {
  const dir = (i: number) => {
    const k = i - (n - tail.length)
    return k >= 0 ? tail[k] : 'd'
  }
  return Array.from({ length: n }, (_, i) => {
    const o = base + (i % 7)
    const c = dir(i) === 'u' ? o + 1 : o - 1
    return { t: T0 + i * H, o, h: Math.max(o, c) + 0.5, l: Math.min(o, c) - 0.5, c, v: 10 }
  })
}

const PINE_UP = [
  '//@version=5',
  'indicator("Up bar")',
  'up = close > open',
  'alertcondition(up, title="Up", message="{{ticker}} up on {{interval}}")',
  'plot(close)',
].join('\n')

const condRule = (o: Partial<AlertRule> = {}): AlertRule => ({
  id: 'c1',
  kind: 'cond',
  sym: 'BTCUSDT',
  tf: '1h',
  condition: 'conditions',
  value: 0,
  once: false,
  freq: 'every',
  enabled: true,
  created: T0 - 86400_000,
  triggerCount: 0,
  conds: [{ a: { t: 'pine', uid: 'p1', idx: 0, title: 'Up' }, op: 'true' }],
  inds: [{ uid: 'p1', type: 'pine', params: {}, source: 'close', visible: true, script: PINE_UP, title: 'Up bar' }],
  ...o,
})

async function judgeCond(r: AlertRule, c: Candle[], prev: AlertState | null, now: number, runner = new PineRunner()) {
  runner.reset()
  const cond = await condContext(r, c, runner)
  assert.ok(cond, 'the run fits the budget')
  return judge(r, { candles: c, cond }, prev, 'u1', now)
}

test('serverJudged / whyAppOnly: every kind on Binance data, liquidations and non-Binance symbols stay in the app', () => {
  assert.equal(whyAppOnly(condRule()), null)
  assert.equal(whyAppOnly({ ...condRule(), kind: 'deriv', condition: 'funding_above', value: 0.05 }), null)
  assert.equal(whyAppOnly({ ...condRule(), kind: 'watchlist', sym: undefined, condition: 'any_pct_24h_above', value: 5 }), null)
  assert.match(whyAppOnly({ ...condRule(), kind: 'deriv', condition: 'liq_total', value: 1e6, value2: 5 })!, /live stream/)
  assert.match(whyAppOnly({ ...condRule(), sym: 'AAPL' })!, /not a Binance market/)
  assert.ok(!serverJudged({ ...condRule(), sym: 'BTCUSDT/ETHUSDT' }))
  // rulesFromSettings keeps every server-judged kind now.
  const saved = JSON.stringify([
    condRule(),
    { ...condRule({ id: 'd' }), kind: 'deriv', condition: 'oi_rise', value: 2, value2: 15 },
    { ...condRule({ id: 'w' }), kind: 'watchlist', sym: undefined, condition: 'count_above_pct', value: 3, value2: 2 },
  ])
  assert.deepEqual(rulesFromSettings(saved).map((r) => r.id), ['c1', 'd', 'w'])
})

test('Pine alertcondition: judged on the last closed bar, never on the forming one; fires with its own message', async () => {
  const r = condRule()
  // Forming bar up, last closed bar down: no hit (first sight remembers "false").
  const v1 = await judgeCond(r, bars(100, 'ddu'), null, T0)
  assert.ok(v1 && !v1.fire)
  assert.equal(v1.state.last_state, false)
  // The bar closed (it is now at n-2), a new forming bar is down: hit → fires, body from alertcondition().
  const v2 = await judgeCond(r, bars(101, 'dud'), v1.state, T0 + H)
  assert.ok(v2?.fire)
  assert.equal(v2.body, 'BTCUSDT up on 1h')
  assert.equal(v2.title, 'BTCUSDT 1h Up')
  // Still true on the next closed bar: an edge rule (freq every) does not repeat.
  const v3 = await judgeCond(r, bars(102, 'duud'), v2.state, T0 + 2 * H)
  assert.ok(v3 && !v3.fire)
  // A custom message on the rule wins over the script's.
  const custom = condRule({ message: 'Custom {{close}}' })
  const c1 = await judgeCond(custom, bars(100, 'ddd'), null, T0)
  const c2 = await judgeCond(custom, bars(101, 'dud'), c1!.state, T0 + H)
  assert.match(c2!.body, /^Custom \d/)
})

test('frequencies: once fires once and is spent; once-per-bar-close fires again on each new closed bar that holds', async () => {
  const once = condRule({ freq: 'once', once: true })
  const o1 = await judgeCond(once, bars(100, 'ddd'), null, T0)
  const o2 = await judgeCond(once, bars(101, 'dud'), o1!.state, T0 + H)
  assert.ok(o2?.fire)
  assert.equal(o2.state.ack_count, 1, 'spent until the app marks it fired')
  assert.equal(await judgeCond(once, bars(102, 'dudu'), o2.state, T0 + 2 * H), null)

  const close = condRule({ freq: 'close', onClose: true })
  const k1 = await judgeCond(close, bars(100, 'ddd'), null, T0)
  const k2 = await judgeCond(close, bars(101, 'dud'), k1!.state, T0 + H)
  assert.ok(k2?.fire)
  const k3 = await judgeCond(close, bars(101, 'dud'), k2.state, T0 + H + 10 * MIN)
  assert.ok(k3 && !k3.fire, 'same closed bar: once per bar')
  const k4 = await judgeCond(close, bars(102, 'duud'), k3.state, T0 + 2 * H)
  assert.ok(k4?.fire, 'the next closed bar holds too: fires again')
  assert.equal(k4.state.fire_count, 2)
})

const PINE_ALERT = [
  '//@version=5',
  'indicator("Alerter")',
  'if close > open',
  '    alert("Up {{ticker}} {{plot_0}} {{plot(\\"Close\\")}}", alert.freq_once_per_bar)',
  'plot(close, title="Close")',
].join('\n')

test('Pine alert(): "any alert() call" fires on the last closed bar with the call\'s message and plot placeholders', async () => {
  const r = condRule({
    id: 'a1',
    conds: [{ a: { t: 'pine_alert', uid: 'p1', label: 'Alerter' }, op: 'true' }],
    inds: [{ uid: 'p1', type: 'pine', params: {}, source: 'close', visible: true, script: PINE_ALERT, title: 'Alerter' }],
  })
  // Forming bar up, closed bar down: nothing (first sight remembers "false").
  const v1 = await judgeCond(r, bars(100, 'ddu'), null, T0)
  assert.ok(v1 && !v1.fire)
  assert.equal(v1.state.last_state, false)
  // That bar closed: the alert() it made is the alert, its message expanded.
  const c2 = bars(101, 'dud')
  const v2 = await judgeCond(r, c2, v1.state, T0 + H)
  assert.ok(v2?.fire)
  assert.equal(v2.body, 'Up BTCUSDT ' + c2[99].c + ' ' + c2[99].c)
  assert.equal(v2.title, 'BTCUSDT 1h Alerter: any alert() call')
  // The rule's own message wins and knows the new placeholders.
  const custom = condRule({ ...r, message: '{{exchange}}:{{syminfo.basecurrency}} o={{open}} {{plot_0}}' })
  const c1 = await judgeCond(custom, bars(100, 'ddd'), null, T0)
  const cv = await judgeCond(custom, c2, c1!.state, T0 + H)
  assert.equal(cv!.body, 'BINANCE:BTC o=' + c2[99].o + ' ' + c2[99].c)
  // Mirror: the app's serverJudged agrees these are server rules.
  assert.ok(serverJudged(r))
})

const PINE_STRATEGY = [
  '//@version=5',
  'strategy("Fills", overlay=true)',
  'if bar_index == 95',
  '    strategy.entry("L", strategy.long, qty=2, alert_message="LONG {{strategy.order.contracts}} @ {{strategy.order.price}}")',
  'if bar_index == 97',
  '    strategy.close("L", alert_message="FLAT {{strategy.market_position}} was {{strategy.prev_market_position}}")',
].join('\n')

test('strategy fills: each new fill is one push with its alert_message; fills already seen are kept in last_matched', async () => {
  const r = condRule({
    id: 's1',
    conds: [{ a: { t: 'strategy_fill', uid: 'p1', label: 'Fills' }, op: 'true' }],
    inds: [{ uid: 'p1', type: 'pine', params: {}, source: 'close', visible: true, script: PINE_STRATEGY, title: 'Fills' }],
  })
  // 97 bars: the entry (placed on bar 95) filled at bar 96's open — the forming bar; nothing closed yet.
  const v1 = await judgeCond(r, bars(97, 'ddd'), null, T0)
  assert.ok(v1 && !v1.fire)
  assert.deepEqual(v1.state.last_matched, [], 'first sight: no fill on a closed bar yet')
  // Bar 96 closed: its fill is news.
  const c2 = bars(98, 'dddd')
  const v2 = await judgeCond(r, c2, v1.state, T0 + H)
  assert.ok(v2?.fire)
  assert.equal(v2.body, 'LONG 2 @ ' + c2[96].o)
  assert.equal(v2.state.last_matched!.length, 1)
  // Same bars again: quiet.
  const v3 = await judgeCond(r, c2, v2.state, T0 + H + 5 * MIN)
  assert.ok(v3 && !v3.fire)
  // The close (placed on bar 97) fills at bar 98's open; once bar 98 closes it fires, the entry does not repeat.
  const c4 = bars(100, 'dddddd')
  const v4 = await judgeCond(r, c4, v3.state, T0 + 3 * H)
  assert.ok(v4?.fire)
  assert.equal(v4.body, 'FLAT flat was long')
  assert.equal(v4.state.fire_count, 2)
  const v5 = await judgeCond(r, bars(101, 'ddddddd'), v4.state, T0 + 4 * H)
  assert.ok(v5 && !v5.fire)
  assert.ok(serverJudged(r))
})

test('indicator condition: RSI(14) greater than 70 from the catalogue math, as the chart computes it', async () => {
  const r = condRule({
    id: 'i1',
    conds: [{ a: { t: 'out', uid: 'r1', key: 'v', label: 'RSI' }, op: 'gt', b: { t: 'value', v: 70 } }],
    inds: [{ uid: 'r1', type: 'rsi', params: { length: 14 }, source: 'close', visible: true }],
  })
  const rising = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ t: T0 + i * H, o: 100 + i, h: 101.5 + i, l: 99.5 + i, c: 101 + i, v: 1 }))
  const falling = (n: number): Candle[] => Array.from({ length: n }, (_, i) => ({ t: T0 + i * H, o: 200 - i, h: 200.5 - i, l: 198.5 - i, c: 199 - i, v: 1 }))
  const runner = new PineRunner()
  const f = await judgeCond(r, falling(80), null, T0, runner)
  assert.equal(f!.state.last_state, false)
  const v = await judgeCond(r, rising(80), f!.state, T0 + H, runner)
  assert.ok(v?.fire)
  assert.match(v.body, /^RSI greater than 70 — BTCUSDT 1h close/)
  assert.equal(runner.count, 0, 'no Pine run for a catalogue indicator')
})

test('a failing script: nothing fires, the error lands in last_message for the app, and clears once it runs again', async () => {
  const bad = condRule({ inds: [{ uid: 'p1', type: 'pine', params: {}, source: 'close', visible: true, script: 'indicator("x")\nplot(nope(', title: 'Broken' }] })
  const runner = new PineRunner({ log: () => {} })
  const v = await judgeCond(bad, bars(100, 'ddu'), null, T0, runner)
  assert.ok(v && !v.fire)
  assert.ok(v.state.last_message?.startsWith(ERROR_PREFIX + 'Broken: '), v.state.last_message!)
  const ok = await judgeCond(condRule(), bars(100, 'ddu'), v.state, T0 + H, runner)
  assert.equal(ok!.state.last_message, null)
  // A script over its time budget is an error too, not a hang.
  const slow = condRule({ inds: [{ uid: 'p1', type: 'pine', params: {}, source: 'close', visible: true, script: PINE_UP.replace('up = close > open', 'var s = 0.0\nfor i = 0 to 200000\n    s := s + i\nup = close > open'), title: 'Slow' }] })
  const tight = new PineRunner({ maxMs: 1, log: () => {} })
  tight.reset()
  const out = await condContext(slow, bars(100, 'ddu'), tight)
  assert.ok(out && 'error' in out)
})

test('Pine budget: runs are cached per script + candles within a pass and capped; the cap skips, never throws', async () => {
  const runner = new PineRunner({ maxRuns: 1 })
  runner.reset()
  const c = bars(100, 'ddu')
  assert.ok(await condContext(condRule(), c, runner))
  assert.ok(await condContext(condRule({ id: 'other-user-same-script' }), c, runner), 'cache hit: same script, same bars')
  assert.equal(runner.count, 1)
  const other = condRule({ inds: [{ uid: 'p1', type: 'pine', params: {}, source: 'close', visible: true, script: PINE_UP + '\n// v2' }] })
  assert.equal(await condContext(other, c, runner), null, 'over budget: judged next pass')
  assert.ok(runner.exhausted)
  assert.deepEqual(rotate(['a', 'b', 'c'], 1), ['b', 'c', 'a'])
  assert.deepEqual(rotate(['a', 'b', 'c'], 4), ['b', 'c', 'a'])
})

// ---------------------------------------------------------------- derivatives

/** A fake of the three venues; `fapiStatus` 451 plays a US runner. */
function venues(o: { fapiStatus?: number; funding?: string; oi?: string[]; oiT?: number; hl?: boolean; bybit?: boolean; ls?: string }) {
  const calls: string[] = []
  let oiCall = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  const fetchFn = async (url: string): Promise<Response> => {
    calls.push(url)
    if (url.startsWith('https://fapi.test')) {
      if (o.fapiStatus && o.fapiStatus !== 200) return new Response('blocked', { status: o.fapiStatus })
      if (url.includes('/premiumIndex')) return json({ symbol: 'BTCUSDT', lastFundingRate: o.funding ?? '0.0005' })
      if (url.includes('/fundingInfo')) return json([{ symbol: 'ALTUSDT', fundingIntervalHours: 4 }])
      if (url.includes('/openInterest')) return json({ symbol: 'BTCUSDT', openInterest: o.oi?.[Math.min(oiCall++, (o.oi?.length ?? 1) - 1)] ?? '1000', time: (o.oiT ?? T0) + oiCall * 5 * MIN })
      if (url.includes('/globalLongShortAccountRatio')) return json([{ longShortRatio: o.ls ?? '1.8' }])
    }
    if (url.startsWith('https://hl.test')) {
      if (o.hl === false) return new Response('down', { status: 503 })
      return json([
        ['BTC', [['BinPerp', { fundingRate: '0.0004', fundingIntervalHours: 8 }], ['BybitPerp', { fundingRate: '0.0001', fundingIntervalHours: 8 }], ['HlPerp', { fundingRate: '0.0000125', fundingIntervalHours: 1 }]]],
      ])
    }
    if (url.startsWith('https://bybit.test')) {
      if (o.bybit === false) return new Response('down', { status: 503 })
      if (url.includes('/tickers')) return json({ result: { list: [{ symbol: 'BTCUSDT', fundingRate: '0.0002', openInterest: '55000' }] } })
      if (url.includes('/instruments-info')) return json({ result: { list: [{ fundingInterval: '480' }] } })
      if (url.includes('/account-ratio')) return json({ result: { list: [{ buyRatio: '0.6', sellRatio: '0.4' }] } })
    }
    return new Response('not found', { status: 404 })
  }
  const feed = new DerivFeed(fetchFn as typeof fetch, { fapi: 'https://fapi.test', bybit: 'https://bybit.test', hl: 'https://hl.test' })
  return { feed, calls }
}
const derivRule = (condition: AlertRule['condition'], value: number, o: Partial<AlertRule> = {}): AlertRule => ({
  id: 'd1',
  kind: 'deriv',
  sym: 'BTCUSDT',
  condition,
  value,
  once: false,
  freq: 'every',
  enabled: true,
  created: T0 - H,
  triggerCount: 0,
  ...o,
})

test('deriv funding: Binance first (lastFundingRate → % per 8 h), judged with the app code and the venue named', async () => {
  const { feed, calls } = venues({})
  const r = derivRule('funding_above', 0.04)
  const got = await feed.collect(r, T0)
  assert.equal(got?.source, 'Binance')
  assert.ok(Math.abs(got!.data.funding!.pct - 0.05) < 1e-9)
  const seed = judge(r, { deriv: got }, null, 'u1', T0)
  const v = judge(r, { deriv: got }, seed!.state, 'u1', T0 + 5 * MIN)
  // Seeded with the condition already true: no edge, as the app would not re-ring either.
  assert.ok(v && !v.fire)
  const low = venues({ funding: '0.0001' })
  const s2 = judge(r, { deriv: await low.feed.collect(r, T0) }, null, 'u1', T0)
  const fired = judge(r, { deriv: got }, s2!.state, 'u1', T0 + 5 * MIN)
  assert.ok(fired?.fire)
  assert.match(fired.body, /funding \+0\.0500% \/ 8h \(Binance\)/)
  assert.ok(calls.every((u) => u.startsWith('https://fapi.test')), 'no fallback needed')
})

test('deriv funding on a US runner: fapi 451 → Hyperliquid predictedFundings (Binance rate) → Bybit tickers', async () => {
  const us = venues({ fapiStatus: 451 })
  const r = derivRule('funding_above', 0.03)
  const a = await us.feed.collect(r, T0)
  assert.equal(a?.source, 'Binance via Hyperliquid')
  assert.ok(Math.abs(a!.data.funding!.pct - 0.04) < 1e-9)
  assert.ok(us.feed.fapiBlocked, '451 remembered: fapi is not asked again')
  const n = us.calls.filter((u) => u.startsWith('https://fapi.test')).length
  await us.feed.collect(r, T0 + MIN)
  assert.equal(us.calls.filter((u) => u.startsWith('https://fapi.test')).length, n)
  const noHl = venues({ fapiStatus: 451, hl: false })
  const b = await noHl.feed.collect(r, T0)
  assert.equal(b?.source, 'Bybit')
  assert.ok(Math.abs(b!.data.funding!.pct - 0.02) < 1e-9, 'Bybit rate × 8h/480min')
  const r2 = derivRule('funding_above', 0.01)
  const detail = judge(r2, { deriv: b }, judge(r2, { deriv: { data: { funding: { pct: 0, t: T0 } }, source: 'Bybit' } }, null, 'u1', T0)!.state, 'u1', T0 + MIN)
  assert.ok(detail?.fire)
  assert.match(detail.body, /funding \+0\.0200% \/ 8h \(Bybit\)/)
  const nothing = venues({ fapiStatus: 451, hl: false, bybit: false })
  assert.equal(await nothing.feed.collect(r, T0), null)
})

test('deriv OI change: samples ring-buffered across passes through push_meta, the window judged with changePct', async () => {
  const meta = new Map<string, unknown>()
  const store = {
    meta: async (k: string) => (meta.has(k) ? { value: meta.get(k), updated_at: new Date(T0).toISOString() } : null),
    setMeta: async (k: string, v: unknown) => void meta.set(k, JSON.parse(JSON.stringify(v))),
  }
  const r = derivRule('oi_rise', 2, { value2: 15 })
  // Five 5-minute passes, each a fresh process (the GitHub --once run). The
  // buffer spans 15 m from the 4th pass (+1.2%: first sight, remembered as
  // "false"); the 5th reads +4% against the sample 15 m back and fires.
  const oi = ['1000', '1005', '1010', '1012', '1045']
  let state: AlertState | null = null
  const fires: number[] = []
  for (let i = 0; i < 5; i++) {
    const { feed } = venues({ oi: [oi[i]], oiT: T0 + i * 5 * MIN })
    await feed.load(store)
    const got = await feed.collect(r, T0 + i * 5 * MIN)
    await feed.save(store, ['BTCUSDT'])
    const v = got ? judge(r, { deriv: got }, state, 'u1', T0 + i * 5 * MIN) : null
    if (v) {
      state = v.state
      if (v.fire) fires.push(i)
    }
  }
  const saved = meta.get(OI_META_KEY) as Record<string, { src: string; samples: unknown[] }>
  assert.equal(saved.BTCUSDT.src, 'Binance')
  assert.equal(saved.BTCUSDT.samples.length, 5)
  assert.deepEqual(fires, [4], 'warming up until the buffer spans 15 minutes, then the +4% fires')
  assert.match(state!.last_message!, /open interest \+3\.98% in 15m \(Binance, contracts\)/)
  // A venue switch (Binance blocked next pass) restarts the buffer rather than mixing units.
  const { feed } = venues({ fapiStatus: 451 })
  await feed.load(store)
  await feed.collect(r, T0 + 20 * MIN)
  assert.equal(feed.buffers.BTCUSDT.src, 'Bybit')
  assert.equal(feed.buffers.BTCUSDT.samples.length, 1)
})

test('deriv long/short: Binance 5m ratio, else Bybit buyRatio ÷ sellRatio', async () => {
  const r = derivRule('ls_above', 1.5)
  const a = await venues({}).feed.collect(r, T0)
  assert.deepEqual([a?.source, a?.data.ls?.v], ['Binance', 1.8])
  const b = await venues({ fapiStatus: 451 }).feed.collect(r, T0)
  assert.equal(b?.source, 'Bybit')
  assert.ok(Math.abs(b!.data.ls!.v - 1.5) < 1e-9)
})

// ---------------------------------------------------------------- watchlist

test('watchlist expansion reads the synced keys as favorites.ts does: pinned first, Favourites list, default when empty', () => {
  assert.deepEqual(watchBases({}), DEFAULT_WATCH)
  assert.deepEqual(watchBases({ favs: '["ETH","BTC","XAUUSD"]' }), ['ETH', 'BTC', 'XAUUSD'])
  assert.deepEqual(watchBases({ favs: '["ETH","BTC"]', pin: '"BTC"' }), ['BTC', 'ETH'])
  // lr-favCoins stays the source of truth for the Favourites list when both are saved.
  const lists = JSON.stringify({ lists: [{ id: 'fav', name: 'Favourites', symbols: ['SOL'], pinned: [] }, { id: 'x', name: 'Alts', symbols: ['DOGE'], pinned: [] }], active: 'x' })
  assert.deepEqual(watchBases({ lists, favs: '["ETH"]' }), ['ETH'])
  assert.deepEqual(watchBases({ lists }), ['SOL'])
  assert.deepEqual(watchSymbols({ favs: '["ETH","XAUUSD"]' }), ['ETHUSDT', 'XAUUSD'])
  assert.deepEqual(watchBases({ favs: 'not json' }), DEFAULT_WATCH)
})

// ---------------------------------------------------------------- a whole pass with the new kinds

function fakeDeps(o: {
  alerts: Record<string, AlertRule[]>
  pct?: Record<string, number>
  klines?: (symbol: string) => Candle[]
  prefs?: Record<string, { favs?: string; pin?: string; lists?: string }>
  pine?: PineRunner
}) {
  const saved: AlertState[] = []
  const sent: Array<{ token: string; title: string; body: string; data: Record<string, string> }> = []
  let now = T0
  const deps = {
    now: () => now,
    log: () => {},
    store: {
      devices: async () => Object.keys(o.alerts).map((u) => ({ user_id: u, fcm_token: 'tok-' + u })),
      alerts: async () => Object.entries(o.alerts).map(([u, rules]) => ({ user_id: u, updated_at: '', alerts: JSON.stringify(rules) })),
      states: async () => [],
      saveStates: async (rows: AlertState[]) => void saved.push(...rows),
      dropStates: async () => {},
      dropDevice: async () => {},
      prefs: async (ids: string[]) => ids.map((u) => ({ user_id: u, favs: o.prefs?.[u]?.favs ?? null, pin: o.prefs?.[u]?.pin ?? null, lists: o.prefs?.[u]?.lists ?? null })),
    },
    market: {
      quote: async (m: { symbol: string }) => ({ last: 100, pct: o.pct?.[m.symbol] ?? 0 }),
      klines: async (m: { symbol: string }) => (o.klines ? o.klines(m.symbol) : []),
      rangeSince: async () => null,
    },
    fcm: { send: async (m: (typeof sent)[number]) => (sent.push(m), { ok: true }) },
    pine: o.pine,
    deriv: venues({}).feed,
  } as unknown as Deps
  return { deps, saved, sent, tick: (ms: number) => (now += ms) }
}

test('pass: a watchlist rule fires when a new favourite joins the matching set, with the symbols in the push', async () => {
  const pct: Record<string, number> = { BTCUSDT: 2, ETHUSDT: 6 }
  const rule: AlertRule = { id: 'w1', kind: 'watchlist', condition: 'any_pct_24h_above', value: 5, once: false, freq: 'every', enabled: true, created: T0 - H, triggerCount: 0 }
  const f = fakeDeps({ alerts: { u1: [rule] }, pct, prefs: { u1: { favs: '["BTC","ETH"]' } } })
  const mem = newMemory()
  let r = await runPass(f.deps, mem)
  assert.deepEqual([r.rules, r.fired], [1, 0], 'first sight: ETH already matches, remembered')
  assert.deepEqual(mem.states!.get('u1|w1')!.last_matched, ['ETHUSDT'])
  f.tick(5 * MIN)
  r = await runPass(f.deps, mem)
  assert.equal(r.fired, 0, 'the same symbol matching is not news')
  pct.BTCUSDT = 7
  f.tick(5 * MIN)
  r = await runPass(f.deps, mem)
  assert.equal(r.fired, 1)
  assert.equal(f.sent[0].title, 'Watchlist: any % 24h above 5')
  assert.match(f.sent[0].body, /BTCUSDT 7\.00%, ETHUSDT 6\.00%/)
  assert.deepEqual(f.saved.at(-1)!.last_matched, ['BTCUSDT', 'ETHUSDT'])
})

test('pass: conditions rules of several users share one Pine run per script and are budgeted round-robin', async () => {
  let c = bars(100, 'ddd')
  const alerts = { u1: [condRule()], u2: [condRule({ id: 'c2' })], u3: [condRule({ id: 'c3', inds: [{ ...condRule().inds![0], script: PINE_UP + '\n// variant' }] })] }
  const pine = new PineRunner({ maxRuns: 1 })
  const f = fakeDeps({ alerts, klines: () => c, pine })
  const mem = newMemory()
  let r = await runPass(f.deps, mem)
  // u1 and u2 run the same script on the same bars: one run serves both; u3's variant waits.
  assert.deepEqual([r.rules, r.skipped, r.fired], [3, 1, 0])
  assert.deepEqual([...mem.states!.keys()], ['u1|c1', 'u2|c2'])
  assert.equal(r.ms!.pineRuns, 1)
  // Round-robin: the next pass starts with u2 (same script as u1: one run serves both again), u3 still waits…
  f.tick(5 * MIN)
  c = bars(101, 'ddd')
  r = await runPass(f.deps, mem)
  assert.equal(r.skipped, 1)
  assert.ok(!mem.states!.has('u3|c3'))
  // …and the pass after that starts with u3: its variant gets the one run, the shared script waits this time.
  f.tick(5 * MIN)
  r = await runPass(f.deps, mem)
  assert.equal(r.skipped, 2)
  assert.ok(mem.states!.has('u3|c3'), 'every user is served in turn')
  // With room for both scripts everyone fires on the closed up bar.
  const wide = fakeDeps({ alerts, klines: () => c, pine: new PineRunner({ maxRuns: 40 }) })
  wide.deps.now = () => T0 + 2 * H
  const mem2 = newMemory()
  await runPass(wide.deps, mem2)
  c = bars(102, 'dud')
  wide.deps.now = () => T0 + 3 * H
  r = await runPass(wide.deps, mem2)
  assert.deepEqual([r.fired, r.skipped, r.ms!.pineRuns], [3, 0, 2])
  assert.ok(wide.sent.every((m) => m.body === 'BTCUSDT up on 1h'))
})

// ---------------------------------------------------------------- SQL

test('migration 017 adds last_matched after 014 (both run twice)', async () => {
  const pg = new PGlite()
  await pg.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `)
  await pg.exec(readFileSync(new URL('../sql/014_push_alerts.sql', import.meta.url), 'utf8'))
  const sql = readFileSync(new URL('../sql/017_push_judge_all.sql', import.meta.url), 'utf8')
  await pg.exec(sql)
  await pg.exec(sql)
  const cols = await pg.query<{ column_name: string; data_type: string }>(
    "select column_name, data_type from information_schema.columns where table_name = 'push_alert_state' and column_name = 'last_matched'",
  )
  assert.deepEqual(cols.rows, [{ column_name: 'last_matched', data_type: 'jsonb' }])
})

// JudgeData is what run.ts hands judge(); keep the type exercised here so a shape change shows up.
const _shape: JudgeData = { watch: { tickers: [] } }
void _shape
