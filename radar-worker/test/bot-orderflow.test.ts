// The order-flow recorder (src/bot/orderflow.ts) with stubbed fetch and
// WebSocket: feature math, graceful nulls when a source is blocked, a tick that
// never waits on the network, and sql/015 on PGlite (private to anon).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { COLUMNS, OrderflowRecorder, bookBands, parseLiq, saveRows, tradeSplit, whaleUsd } from '../src/bot/orderflow.ts'
import type { Row } from '../src/bot/orderflow.ts'

const STEP = 14_400_000
const BAR = Date.UTC(2026, 11, 20, 4)

test('bookBands: USD per side within each band, spread, and null where the book does not reach', () => {
  // mid 100, spread 2 bp.
  const bids: Array<[string, string]> = [['99.99', '1'], ['99.6', '2'], ['99.2', '3'], ['98.5', '4']]
  const asks: Array<[string, string]> = [['100.01', '1'], ['100.4', '2'], ['100.9', '3']]
  const b = bookBands(bids, asks, [0.005, 0.01, 0.02], 4)!
  assert.equal(b.mid, 100)
  assert.ok(Math.abs(b.spreadBp - 2) < 1e-9)
  // ±0.5 %: bids >= 99.5, asks <= 100.5.
  assert.ok(Math.abs(b.bid[0]! - (99.99 + 99.6 * 2)) < 1e-9)
  assert.ok(Math.abs(b.ask[0]! - (100.01 + 100.4 * 2)) < 1e-9)
  // ±1 %: bids >= 99 (the 98.5 level shows the book reaches past the edge).
  assert.ok(Math.abs(b.bid[1]! - (99.99 + 99.6 * 2 + 99.2 * 3)) < 1e-9)
  // ±2 %: the 4-level bid book (= the limit) stops at 98.5 > 98: not reached.
  assert.equal(b.bid[2], null)
  // Asks came back shorter than the limit: the whole book, so every band counts.
  assert.ok(Math.abs(b.ask[2]! - (100.01 + 100.4 * 2 + 100.9 * 3)) < 1e-9)
  assert.equal(bookBands([], asks, [0.01], 10), null)
  assert.equal(bookBands([['101', '1']], [['100', '1']], [0.01], 10), null, 'crossed book')
})

test('tradeSplit: only trades after the last id seen; whales by taker side', () => {
  const w = whaleUsd('BTCUSDT')
  assert.equal(w, 100_000)
  assert.equal(whaleUsd('TRXUSDT'), 20_000)
  const t = [
    { a: 10, p: '50000', q: '1', T: 1_000, m: false }, // 50k buy, below the line
    { a: 11, p: '50000', q: '3', T: 2_000, m: false }, // 150k whale buy
    { a: 12, p: '50000', q: '4', T: 4_000, m: true }, // 200k whale sell
  ]
  const s = tradeSplit(t, null, w)!
  assert.deepEqual(s, { usd: 400_000, spanS: 3, whBuy: 150_000, whSell: 200_000, whN: 2, lastId: 12 })
  // Overlapping sample: id 10 and 11 were counted before.
  const s2 = tradeSplit(t, 11, w)!
  assert.deepEqual(s2, { usd: 200_000, spanS: 0, whBuy: 0, whSell: 200_000, whN: 1, lastId: 12 })
  assert.equal(tradeSplit(t, 12, w)!.usd, 0)
  assert.equal(tradeSplit([], null, w), null)
})

test('parseLiq: a SELL forced order is a long liquidated; filled qty × average price', () => {
  const l = parseLiq({ e: 'forceOrder', o: { s: 'BTCUSDT', S: 'SELL', p: '99', ap: '100', q: '3', z: '2', T: 5 } })
  assert.deepEqual(l, { s: 'BTCUSDT', T: 5, usd: 200, long: true })
  assert.equal(parseLiq({ o: { s: 'ETHUSDT', S: 'BUY', p: '10', q: '1', T: 1 } })!.long, false)
  assert.equal(parseLiq({ nope: 1 }), null)
  assert.equal(parseLiq(null), null)
})

/** A Binance stub: spot answers, perp per `fut` ('ok' | 451). */
function stub(opts: { fut: 'ok' | 451; depthLevels?: number; depthStep?: number; hang?: boolean }) {
  const calls: string[] = []
  let aggId = 0
  const json = (body: unknown, status = 200) =>
    ({ ok: status === 200, status, headers: new Headers(), json: async () => body }) as unknown as Response
  const f = (async (url: string | URL) => {
    const u = String(url)
    calls.push(u)
    if (opts.hang) return new Promise<Response>(() => {})
    if (u.includes('/api/v3/depth')) {
      const n = Math.min(opts.depthLevels ?? 3, Number(/limit=(\d+)/.exec(u)?.[1] ?? 1e9))
      // mid 100; levels every 0.4 % (depthStep), 10 units each.
      const d = opts.depthStep ?? 0.4
      const bids = Array.from({ length: n }, (_, k) => [String(99.99 - d * k), '10'])
      const asks = Array.from({ length: n }, (_, k) => [String(100.01 + d * k), '10'])
      return json({ bids, asks })
    }
    if (u.includes('/api/v3/aggTrades')) {
      aggId += 2
      return json([
        { a: aggId - 1, p: '100', q: '1000', T: 1000, m: false }, // 100k
        { a: aggId, p: '100', q: '10', T: 3000, m: true }, // 1k
      ])
    }
    if (opts.fut === 451) return json({ code: 0, msg: 'restricted location' }, 451)
    if (u.includes('/fapi/v1/depth')) return json({ bids: [['99.99', '5'], ['99.5', '1']], asks: [['100.01', '5'], ['100.5', '1']] })
    if (u.includes('/fapi/v1/premiumIndex')) return json({ markPrice: '100.05', indexPrice: '100' })
    if (u.includes('/fapi/v1/openInterest')) return json({ openInterest: '1000' })
    if (u.includes('globalLongShortAccountRatio')) return json([{ longShortRatio: '1.5' }])
    return json({}, 404)
  }) as typeof fetch
  return { f, calls }
}

/** Runs the recorder through one bar on a 15 s tick and returns what it wrote. */
async function runBar(rec: OrderflowRecorder, clock: { t: number }, written: Row[][]) {
  for (clock.t = BAR + 1_000; clock.t <= BAR + STEP + 90_000; clock.t += 15_000) {
    rec.tick(clock.t)
    await rec.idle()
  }
  return written
}

test('a full bar: 8 samples per market, spot features filled, perp blocked (451) → perp and liquidation columns null', async () => {
  const clock = { t: BAR }
  const written: Row[][] = []
  const logs: string[] = []
  const { f, calls } = stub({ fut: 451 })
  const rec = new OrderflowRecorder(['BTCUSDT', 'TRXUSDT'], {
    fetch: f,
    WebSocket: null,
    write: async (rows) => void written.push(rows),
    log: (m) => logs.push(m),
    now: () => clock.t,
  })
  await runBar(rec, clock, written)
  assert.equal(written.length, 1, 'one write for the bar')
  const rows = written[0]
  assert.deepEqual(rows.map((r) => r.symbol), ['BTCUSDT', 'TRXUSDT'])
  const r = rows[0]
  assert.equal(r.bar_open, new Date(BAR).toISOString())
  assert.equal(r.n_spot, 8)
  assert.equal(r.n_fut, 0)
  // Each side: 3 levels at 0 / 0.4 / 0.8 % from the best price, whole book (3 < 1000).
  assert.ok(Math.abs((r.sb_bid05 as number) - (99.99 + 99.59) * 10) < 1e-6)
  assert.ok(Math.abs((r.sb_ask2 as number) - (100.01 + 100.41 + 100.81) * 10) < 1e-6)
  // ±1 %: bids 99.99 / 99.59 / 99.19, asks 100.01 / 100.41 / 100.81.
  const bid1 = (99.99 + 99.59 + 99.19) * 10
  const ask1 = (100.01 + 100.41 + 100.81) * 10
  assert.ok(Math.abs((r.sb_imb1_last as number) - (bid1 - ask1) / (bid1 + ask1)) < 1e-4)
  assert.ok(Math.abs((r.sb_spread_bp as number) - 2) < 1e-9)
  // 8 samples × (100k whale buy + 1k sell), deduplicated by id.
  assert.equal(r.tr_usd, 8 * 101_000)
  // BTC's whale line is 100k: the 100k trade counts, the 1k one does not.
  assert.equal(r.wh_buy_usd, 800_000)
  assert.equal(r.wh_n, 8)
  for (const c of ['fb_bid01', 'fb_ask025', 'fb_spread_bp', 'oi_usd', 'premium_bp', 'ls_ratio', 'liq_long_usd', 'liq_short_usd', 'liq_n', 'liq_cover']) assert.equal(r[c as keyof Row], null, c)
  assert.equal(rows[1].wh_n, 8)
  assert.equal(rows[1].wh_buy_usd, 800_000)
  assert.equal(rows[1].wh_sell_usd, 0)
  // The perp host was tried once, then left alone for an hour (not every sample).
  const perp = calls.filter((u) => u.includes('fapi.binance.com'))
  assert.ok(perp.length <= 4 * 5, `perp requests while blocked: ${perp.length}`)
  assert.equal(logs.filter((m) => m.includes('perp data unavailable')).length, 1, 'logged once')
  // Every row has every column.
  for (const row of rows) assert.deepEqual(Object.keys(row), [...COLUMNS])
})

test('perp reachable: book bands, premium, OI in USD and long/short ratio', async () => {
  const clock = { t: BAR }
  const written: Row[][] = []
  const { f } = stub({ fut: 'ok' })
  const rec = new OrderflowRecorder(['ETHUSDT'], { fetch: f, WebSocket: null, write: async (rows) => void written.push(rows), log: () => {}, now: () => clock.t })
  await runBar(rec, clock, written)
  const r = written[0][0]
  assert.equal(r.n_fut, 8)
  assert.ok(Math.abs((r.fb_bid01 as number) - 99.99 * 5) < 1e-6)
  assert.ok(Math.abs((r.fb_ask025 as number) - 100.01 * 5) < 1e-6, 'the 100.5 level is outside ±0.25 %, and the short book is the whole book')
  assert.equal(r.premium_bp, 5)
  assert.ok(Math.abs((r.oi_usd as number) - 100_050) < 1e-6)
  assert.equal(r.ls_ratio, 1.5)
})

test('the ±2 % band not reached: the next samples ask for the 5000-level book', async () => {
  const clock = { t: BAR }
  // Levels 0.001 apart: 1000 of them reach only ±1 %, 5000 reach ±5 %.
  const { f, calls } = stub({ fut: 451, depthLevels: 5000, depthStep: 0.001 })
  const written: Row[][] = []
  const rec = new OrderflowRecorder(['BTCUSDT'], { fetch: f, WebSocket: null, write: async (rows) => void written.push(rows), log: () => {}, now: () => clock.t })
  await runBar(rec, clock, written)
  const depth = calls.filter((u) => u.includes('/api/v3/depth'))
  assert.deepEqual(depth.map((u) => /limit=(\d+)/.exec(u)![1]), ['1000', '5000', '5000', '5000', '5000', '5000', '5000', '5000'])
  const r = written[0][0]
  // ±2 %: the 1000-level sample did not reach it and is left out of the average
  // (not a truncated sum): the average is the 5000-level samples' value.
  const bid2 = Array.from({ length: 5000 }, (_, k) => 99.99 - 0.001 * k).filter((p) => p >= 98).reduce((a, p) => a + p * 10, 0)
  assert.ok(Math.abs((r.sb_bid2 as number) - bid2) < 1e-3)
  // A book shorter than the limit is the whole book: no escalation.
  const s2 = stub({ fut: 451, depthLevels: 2, depthStep: 0.001 })
  const thin = new OrderflowRecorder(['BTCUSDT'], { fetch: s2.f, WebSocket: null, write: async () => {}, log: () => {}, now: () => clock.t })
  await runBar(thin, clock, [])
  assert.ok(s2.calls.filter((u) => u.includes('/api/v3/depth')).every((u) => u.includes('limit=1000')))
})

test('tick never waits on the network: a hanging host and a failing write do not block or throw', async () => {
  const clock = { t: BAR + 30 * 60_000 }
  const { f } = stub({ fut: 'ok', hang: true })
  const logs: string[] = []
  const rec = new OrderflowRecorder(['BTCUSDT', 'ETHUSDT'], {
    fetch: f,
    WebSocket: null,
    write: async () => {
      throw new Error('db down')
    },
    log: (m) => logs.push(m),
    now: () => clock.t,
  })
  const t0 = performance.now()
  for (let k = 0; k < 50; k++) {
    clock.t += 15_000
    assert.equal(rec.tick(clock.t), undefined)
  }
  assert.ok(performance.now() - t0 < 200, 'ticks return at once')
  // A write that fails is logged, not thrown.
  const ok = stub({ fut: 451 })
  const clock2 = { t: BAR }
  const rec2 = new OrderflowRecorder(['BTCUSDT'], {
    fetch: ok.f,
    WebSocket: null,
    write: async () => {
      throw new Error('db down')
    },
    log: (m) => logs.push(m),
    now: () => clock2.t,
  })
  await runBar(rec2, clock2, [])
  assert.ok(logs.some((m) => m.includes('db down')))
})

test('liquidations from the stream: per market and side, with the stream coverage; down = null', async () => {
  const clock = { t: BAR }
  const sockets: FakeWs[] = []
  class FakeWs {
    onopen: ((ev: unknown) => void) | null = null
    onmessage: ((ev: { data: unknown }) => void) | null = null
    onclose: ((ev: unknown) => void) | null = null
    onerror: ((ev: unknown) => void) | null = null
    closed = false
    url: string
    constructor(url: string) {
      this.url = url
      sockets.push(this)
    }
    close() {
      this.closed = true
    }
  }
  const written: Row[][] = []
  const { f } = stub({ fut: 451 })
  const rec = new OrderflowRecorder(['BTCUSDT', 'ETHUSDT'], { fetch: f, WebSocket: FakeWs, write: async (rows) => void written.push(rows), log: () => {}, now: () => clock.t })
  rec.tick(BAR) // opens the socket
  assert.equal(sockets.length, 1)
  assert.match(sockets[0].url, /fstream\.binance\.com\/market\/ws\/!forceOrder@arr/)
  sockets[0].onopen?.({})
  const send = (o: object) => sockets[0].onmessage?.({ data: JSON.stringify({ e: 'forceOrder', o }) })
  send({ s: 'BTCUSDT', S: 'SELL', ap: '100', z: '10', p: '100', q: '10', T: BAR + 60_000 })
  send({ s: 'BTCUSDT', S: 'BUY', ap: '100', z: '3', p: '100', q: '3', T: BAR + 120_000 })
  send({ s: 'DOGEUSDT', S: 'SELL', ap: '1', z: '1000', p: '1', q: '1000', T: BAR + 120_000 }) // not a bot market
  // The stream drops at half time and stays down.
  clock.t = BAR + STEP / 2
  sockets[0].onclose?.({})
  await runBar(rec, clock, written)
  rec.stop()
  const btc = written[0].find((r) => r.symbol === 'BTCUSDT')!
  assert.equal(btc.liq_long_usd, 1000)
  assert.equal(btc.liq_short_usd, 300)
  assert.equal(btc.liq_n, 2)
  assert.equal(btc.liq_cover, 0.5)
  const eth = written[0].find((r) => r.symbol === 'ETHUSDT')!
  assert.equal(eth.liq_n, 0, 'connected and nothing liquidated: zero, not null')
  assert.ok(!written[0].some((r) => r.symbol === 'DOGEUSDT'))
})

test('sql/015: the table takes the recorder rows; anon and authenticated cannot read it', async () => {
  const pg = new PGlite()
  await pg.exec('create role anon; create role authenticated;')
  await pg.exec('grant usage on schema public to anon, authenticated; alter default privileges in schema public grant select on tables to anon, authenticated;')
  const sql = readFileSync(new URL('../sql/015_orderflow_bars.sql', import.meta.url), 'utf8')
  await pg.exec(sql)
  await pg.exec(sql) // idempotent
  const clock = { t: BAR }
  const written: Row[][] = []
  const { f } = stub({ fut: 'ok' })
  const rec = new OrderflowRecorder(['BTCUSDT', 'ETHUSDT'], { fetch: f, WebSocket: null, write: async (rows) => void written.push(rows), log: () => {}, now: () => clock.t })
  await runBar(rec, clock, written)
  const db = { query: (text: string, params?: unknown[]) => pg.query(text, params) } as never
  await saveRows(db, written[0])
  await saveRows(db, written[0]) // a second write of the same bar is ignored
  const rows = (await pg.query<{ symbol: string; n_spot: number; oi_usd: number; liq_n: number | null }>('select symbol, n_spot, oi_usd, liq_n from orderflow_bars order by symbol')).rows
  assert.deepEqual(rows.map((r) => [r.symbol, r.n_spot, r.liq_n]), [['BTCUSDT', 8, null], ['ETHUSDT', 8, null]])
  assert.ok(Math.abs(rows[0].oi_usd - 100_050) < 1)
  await pg.exec('set role anon')
  await assert.rejects(pg.query('select * from orderflow_bars'), /permission denied/)
  await pg.exec('reset role')
  await pg.exec('set role authenticated')
  await assert.rejects(pg.query('select symbol from orderflow_bars'), /permission denied/)
  await pg.exec('reset role')
})
