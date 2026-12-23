// Positioning research helpers (src/research/positioning.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import type { Bar } from '../src/bot/features.ts'
import { c2Inputs, days, dedupe, parseMetrics, posInputs, sampleAtCloses, unzipFirst, zPast } from '../src/research/positioning.ts'
import type { MetricRow } from '../src/research/positioning.ts'

const MIN = 60_000
const H4 = 4 * 60 * MIN

/** A one-file zip archive (deflated), as Binance publishes. */
function zip(name: string, text: string): Buffer {
  const data = deflateRawSync(Buffer.from(text))
  const n = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(8, 8)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(text.length, 22)
  local.writeUInt16LE(n.length, 26)
  const cd = Buffer.alloc(46)
  cd.writeUInt32LE(0x02014b50, 0)
  cd.writeUInt16LE(8, 10)
  cd.writeUInt32LE(data.length, 20)
  cd.writeUInt32LE(text.length, 24)
  cd.writeUInt16LE(n.length, 28)
  cd.writeUInt32LE(0, 42)
  const cdAt = local.length + n.length + data.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(cd.length + n.length, 12)
  eocd.writeUInt32LE(cdAt, 16)
  return Buffer.concat([local, n, data, cd, n, eocd])
}

const CSV = [
  'create_time,symbol,sum_open_interest,sum_open_interest_value,count_toptrader_long_short_ratio,sum_toptrader_long_short_ratio,count_long_short_ratio,sum_taker_long_short_vol_ratio',
  '2020-09-01 00:05:00,BTCUSDT,100,1000,1.1,1.2,1.3,0.8',
  '2020-09-01 00:00:00,BTCUSDT,99,990,1.1,1.2,1.3,0.9',
  '2020-09-01 00:00:00,BTCUSDT,99,990,1.1,1.2,1.3,0.9',
  '2020-09-01 00:10:00,BTCUSDT,101,1010,,1.25,1.35,',
].join('\n')

test('unzipFirst + parseMetrics + dedupe: archive rows, sorted, one per time, empty fields NaN', () => {
  const rows = dedupe(parseMetrics(unzipFirst(zip('BTCUSDT-metrics-2020-09-01.csv', CSV))))
  assert.deepEqual(rows.map((r) => new Date(r.t).toISOString()), ['2020-09-01T00:00:00.000Z', '2020-09-01T00:05:00.000Z', '2020-09-01T00:10:00.000Z'])
  assert.deepEqual([rows[1].oi, rows[1].topPos, rows[1].acct, rows[1].taker], [100, 1.2, 1.3, 0.8])
  assert.ok(Number.isNaN(rows[2].taker))
})

/** Rows every 5 minutes from t0, n of them, with OI = f(k). */
function rows5m(t0: number, n: number, f: (k: number) => Partial<MetricRow> = () => ({})): MetricRow[] {
  return Array.from({ length: n }, (_, k) => ({ t: t0 + k * 5 * MIN, oi: 100 + k, topPos: 1.5, acct: 2, taker: 1, ...f(k) }))
}

test('sampleAtCloses: the snapshot is the last row 5 minutes before the close, never a later one', () => {
  const t0 = Date.UTC(2021, 0, 1)
  const rows = rows5m(t0, 400)
  const opens = [t0, t0 + H4, t0 + 2 * H4]
  const s = sampleAtCloses(rows, opens, H4)
  // Bar 0 closes at t0 + 4h; the row at 3h55 (k = 47) is the last one read.
  assert.equal(s.oi[0], 100 + 47)
  assert.equal(s.oi[1], 100 + 95)
  // The taker mean needs 144 rows in the last 24h: not there yet.
  assert.ok(Number.isNaN(s.taker24[0]))
})

test('sampleAtCloses: a snapshot older than an hour is missing; the 24h taker mean is in log terms', () => {
  const t0 = Date.UTC(2021, 0, 1)
  // 300 rows (25h) with taker ratio 2 then a 3-hour gap.
  const rows = rows5m(t0, 300, () => ({ taker: 2 }))
  const close = t0 + 300 * 5 * MIN // just after the last row
  const s = sampleAtCloses(rows, [close - H4 + 5 * MIN, close - H4 + 3 * 60 * MIN], H4)
  assert.ok(Number.isFinite(s.oi[0]))
  assert.ok(Math.abs(s.taker24[0] - Math.log(2)) < 1e-12)
  assert.ok(Number.isNaN(s.oi[1]), 'stale snapshot')
})

test('zPast: the current value is scored only against earlier ones', () => {
  const v = [...Array.from({ length: 200 }, (_, k) => (k % 2 ? 1 : -1)), 3]
  assert.ok(Math.abs(zPast(v, 200) - 3) < 1e-12)
  assert.ok(Number.isNaN(zPast(v, 150)), 'fewer than 180 earlier values')
  v[150] = NaN
  assert.ok(Number.isNaN(zPast(v, 150)))
})

test('posInputs: OI-vs-price sign, top-trader 3-day change, null when anything is missing', () => {
  const n = 250
  const b: Bar[] = Array.from({ length: n }, (_, i) => ({ t: i * H4, o: 100, h: 101, l: 99, c: 100 + i, v: 1, tb: 0 }))
  const s = {
    oi: Array.from({ length: n }, (_, i) => 1000 * Math.exp(0.01 * i + (i % 5) * 0.001)),
    topPos: Array.from({ length: n }, (_, i) => Math.exp(0.002 * i)),
    acct: Array.from({ length: n }, (_, i) => 1 + (i % 5) * 0.1),
    taker24: Array.from({ length: n }, () => 0.05),
  }
  const x = posInputs(b, s)
  assert.equal(x[100], null, 'z needs 180 earlier values')
  const last = x[n - 1]!
  assert.equal(last[2], 1, 'OI and price both rose over 24h')
  assert.ok(Math.abs(last[4] - 0.002 * 18) < 1e-12)
  assert.ok(Math.abs(last[3] - 0.002 * (n - 1)) < 1e-12)
  assert.equal(last[6], 0.05)
  s.taker24[n - 1] = NaN
  assert.equal(posInputs(b, s)[n - 1], null)
  // Price falling while OI rises: −1.
  const down = b.map((x, i) => ({ ...x, c: 1000 - i }))
  s.taker24[n - 1] = 0
  assert.equal(posInputs(down, s)[n - 1]![2], -1)
})

test('c2Inputs: the mirror of the breakout shape, in ATR', () => {
  const b: Bar[] = Array.from({ length: 400 }, (_, i) => ({ t: i, o: 100, h: 102, l: 98, c: 100, v: 1, tb: 0 }))
  b[399] = { ...b[399], c: 95, l: 94 }
  const atr = b.map(() => 2)
  const e300 = b.map((_, i) => 110 - i * 0.01)
  const x = c2Inputs(b, atr, e300, 399)!
  assert.equal(x[0], (98 - 95) / 2)
  assert.ok(Math.abs(x[1] - (110 - 3.99 - 95) / 2) < 1e-9)
  assert.ok(Math.abs(x[2] - 0.15) < 1e-9)
  assert.equal(x[3], 2)
  assert.equal(c2Inputs(b, atr, e300, 300), null)
})

test('days: UTC days inclusive', () => {
  assert.deepEqual(days(Date.UTC(2020, 7, 30, 13), Date.UTC(2020, 8, 1, 2)), ['2020-08-30', '2020-08-31', '2020-09-01'])
})
