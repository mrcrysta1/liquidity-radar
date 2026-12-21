// Funding history from Binance's archive host when fapi refuses (HTTP 451 on
// US runners): zip reading, CSV parsing, the funding formula, the rebuilt
// recent days, the cache, and the fallback in data.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { CLAMP, FundingArchive, calibrate, fundingFromPremium, parseFundingCsv, parsePremiumCsv, reconstructFunding, unzipFirst } from '../src/bot/fundingArchive.ts'
import { Refused, withArchiveFallback } from '../src/bot/data.ts'
import type { Funding } from '../src/bot/data.ts'

const HOUR = 3_600_000
const DAY = 86_400_000

/** A one-file zip. `descriptor`: sizes left 0 in the local header (bit 3), as streaming writers do. */
function zip(name: string, text: string, method: 0 | 8 = 8, descriptor = false): Uint8Array {
  const raw = Buffer.from(text, 'utf8')
  const data = method === 8 ? deflateRawSync(raw) : raw
  const n = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(descriptor ? 8 : 0, 6)
  local.writeUInt16LE(method, 8)
  local.writeUInt32LE(descriptor ? 0 : data.length, 18)
  local.writeUInt32LE(descriptor ? 0 : raw.length, 22)
  local.writeUInt16LE(n.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(method, 10)
  central.writeUInt32LE(data.length, 20)
  central.writeUInt32LE(raw.length, 24)
  central.writeUInt16LE(n.length, 28)
  central.writeUInt32LE(0, 42)
  const cdAt = local.length + n.length + data.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length + n.length, 12)
  eocd.writeUInt32LE(cdAt, 16)
  return new Uint8Array(Buffer.concat([local, n, data, central, n, eocd]))
}

test('unzipFirst reads a deflated, a stored and a streamed (data descriptor) entry', () => {
  const text = 'calc_time,funding_interval_hours,last_funding_rate\n1793491200000,8,0.00010000\n'.repeat(50)
  assert.equal(unzipFirst(zip('a.csv', text)), text)
  assert.equal(unzipFirst(zip('a.csv', text, 0)), text)
  assert.equal(unzipFirst(zip('a.csv', text, 8, true)), text)
  assert.throws(() => unzipFirst(new Uint8Array(40)), /end of central directory/)
})

test('archive CSVs: monthly funding and 1m premium klines (header or not)', () => {
  const f = parseFundingCsv('calc_time,funding_interval_hours,last_funding_rate\n1793491200000,8,0.00010000\n1793520000003,8,-0.00002500\n')
  assert.deepEqual(f, [
    { t: 1793491200000, hours: 8, rate: 0.0001 },
    { t: 1793520000003, hours: 8, rate: -0.000025 },
  ])
  assert.deepEqual(parseFundingCsv('1793491200000,4,0.00005\n'), [{ t: 1793491200000, hours: 4, rate: 0.00005 }])
  const p = parsePremiumCsv(
    'open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore\n' +
      '1793491200000,-0.00051473,-0.00039698,-0.00059669,-0.00054368,0,1793491259999,0,12,0,0,0\n',
  )
  assert.deepEqual(p, [{ t: 1793491200000, p: -0.00054368 }])
})

test("Binance's formula: F = P + clamp(I − P, ±0.05%)", () => {
  // A small premium: the rate is exactly the interest.
  assert.equal(fundingFromPremium(0.0003), 0.0001)
  assert.equal(fundingFromPremium(-0.0003), 0.0001)
  // Past the clamp the premium shows through, less/plus 0.05%.
  assert.ok(Math.abs(fundingFromPremium(0.002) - (0.002 - CLAMP)) < 1e-15)
  assert.ok(Math.abs(fundingFromPremium(-0.001) - (-0.001 + CLAMP)) < 1e-15)
  // 4 h interval: half the interest; or a market's own (0 for BNB, gold).
  assert.equal(fundingFromPremium(0.0001, 4), 0.00005)
  assert.equal(fundingFromPremium(0.0002, 8, 0), 0)
  assert.ok(Math.abs(fundingFromPremium(0.0009, 8, 0) - 0.0004) < 1e-15)
})

test('reconstruct: weighted 1..n average premium per 8 h window; thin windows skipped', () => {
  const t0 = Date.UTC(2026, 11, 1)
  // Premium rising linearly over the day, one row a minute.
  const prem = Array.from({ length: 1440 }, (_, k) => ({ t: t0 + k * 60_000, p: 0.001 + k * 1e-6 }))
  const got = reconstructFunding(prem, t0, t0 + DAY)
  assert.deepEqual(
    got.map((f) => f.t),
    [t0 + 8 * HOUR, t0 + 16 * HOUR, t0 + DAY],
  )
  // Expected for the first window by hand: sum(k·p_k)/sum(k), k = 1..480.
  let num = 0
  let den = 0
  for (let k = 1; k <= 480; k++) ((num += k * prem[k - 1].p), (den += k))
  assert.ok(Math.abs(got[0].rate - (num / den - CLAMP)) < 1e-15)
  // A window with under 95% of its minutes is not rebuilt.
  const holey = prem.filter((x) => !(x.t >= t0 + 8 * HOUR && x.t < t0 + 9 * HOUR))
  assert.deepEqual(
    reconstructFunding(holey, t0, t0 + DAY).map((f) => f.t),
    [t0 + 8 * HOUR, t0 + DAY],
  )
})

test('calibrate: interval and interest from the real settlements', () => {
  const rows = (rates: number[], hours = 8) => rates.map((rate, k) => ({ t: k, rate, hours }))
  assert.deepEqual(calibrate(rows([0.0001, 0.0001, 0.00023, 0.0001, -0.0002])), { hours: 8, interest: 0.0001 })
  assert.deepEqual(calibrate(rows([0, 0, 0.00003, 0, 0.00001])), { hours: 8, interest: 0 })
  assert.deepEqual(calibrate(rows([0, 0, 0.00003], 4)), { hours: 4, interest: 0 })
  // No clear mode, or no rows: Binance's default.
  assert.deepEqual(calibrate(rows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => x * 1e-5))), { hours: 8, interest: 0.0001 })
  assert.deepEqual(calibrate([]), { hours: 8, interest: 0.0001 })
})

/** An archive host with November's settlements and daily premium files up to `lastDay`. */
function archiveHost(lastDay: number) {
  const h = {
    lastDay,
    calls: [] as string[],
    async fetch(url: string) {
      h.calls.push(url)
      const res = (body: Uint8Array | null) => ({
        ok: !!body,
        status: body ? 200 : 404,
        arrayBuffer: async () => (body ?? new Uint8Array(0)).buffer as ArrayBuffer,
      })
      const month = /fundingRate-(\d{4})-(\d{2})\.zip$/.exec(url)
      if (month) {
        if (month[1] !== '2026' || month[2] !== '11') return res(null)
        const m0 = Date.UTC(2026, 10, 1)
        let csv = 'calc_time,funding_interval_hours,last_funding_rate\n'
        for (let k = 0; k < 90; k++) csv += `${m0 + k * 8 * HOUR + (k % 4)},8,${k % 3 ? '0.00010000' : '0.00012000'}\n`
        return res(zip('f.csv', csv))
      }
      const day = /1m-(\d{4}-\d{2}-\d{2})\.zip$/.exec(url)
      if (day) {
        const t0 = Date.parse(day[1] + 'T00:00:00Z')
        if (t0 > h.lastDay) return res(null)
        let csv = 'open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore\n'
        // A premium of 0.08%: rebuilt rate = 0.08% − 0.05% = 0.03%.
        for (let k = 0; k < 1440; k++) csv += `${t0 + k * 60_000},0,0,0,0.0008,0,0,0,12,0,0,0\n`
        return res(zip('p.csv', csv))
      }
      throw new Error('unexpected ' + url)
    },
  }
  return h
}

test('archive: real November, rebuilt December up to the last published day, cached', async () => {
  let now = Date.UTC(2026, 11, 20, 4)
  const h = archiveHost(Date.UTC(2026, 11, 18))
  const a = new FundingArchive({ fetch: (u) => h.fetch(u), now: () => now, retryMs: 1 })
  const got = await a.funding('BTCUSDT', Date.UTC(2026, 10, 25), now)
  const nov = got.filter((f) => f.t < Date.UTC(2026, 11, 1))
  const dec = got.filter((f) => f.t >= Date.UTC(2026, 11, 1))
  // November: the real settlements, jittered times kept, no rebuilt duplicate.
  assert.equal(nov.length, 18)
  assert.ok(nov.every((f) => f.rate === 0.0001 || f.rate === 0.00012))
  // December: every 8 h from Dec 1 00:00 (rebuilt from Nov 30) to Dec 19 00:00 (from Dec 18).
  assert.equal(dec.length, 18 * 3 + 1)
  assert.equal(dec[0].t, Date.UTC(2026, 11, 1))
  assert.equal(dec[dec.length - 1].t, Date.UTC(2026, 11, 19))
  assert.ok(dec.every((f, k) => Math.abs(f.rate - 0.0003) < 1e-12 && (k === 0 || f.t - dec[k - 1].t === 8 * HOUR)))
  // The current month's monthly file is never asked for.
  assert.ok(!h.calls.some((u) => u.includes('fundingRate-2026-12')))
  // Again: all from the cache (the missing Dec 19 too, within the hour).
  const n = h.calls.length
  assert.deepEqual(await a.funding('BTCUSDT', Date.UTC(2026, 10, 25), now), got)
  assert.equal(h.calls.length, n)
  // An hour on, Dec 19 is out: asked again and used.
  now += HOUR + 1
  h.lastDay = Date.UTC(2026, 11, 19)
  const later = await a.funding('BTCUSDT', Date.UTC(2026, 10, 25), now)
  assert.equal(later[later.length - 1].t, Date.UTC(2026, 11, 20))
  assert.equal(h.calls.length, n + 2)
})

test('archive: a range inside the current month reads the last month to calibrate', async () => {
  const now = Date.UTC(2026, 11, 20, 4)
  const h = archiveHost(Date.UTC(2026, 11, 18))
  const a = new FundingArchive({ fetch: (u) => h.fetch(u), now: () => now, retryMs: 1 })
  const got = await a.funding('BTCUSDT', now - 10 * DAY, now)
  assert.ok(h.calls.some((u) => u.includes('fundingRate-2026-11')))
  assert.equal(got[0].t, Date.UTC(2026, 11, 10, 8))
  assert.equal(got[got.length - 1].t, Date.UTC(2026, 11, 19))
})

test('archive: a failing host throws after retries and is not cached', async () => {
  let fail = true
  const a = new FundingArchive({
    fetch: async () => {
      if (fail) throw new Error('network down')
      return { ok: true, status: 200, arrayBuffer: async () => zip('f.csv', '1793491200000,8,0.0001\n').buffer as ArrayBuffer }
    },
    now: () => Date.UTC(2026, 11, 20),
    retryMs: 1,
  })
  await assert.rejects(a.funding('BTCUSDT', Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 30)), /network down/)
  assert.equal(a.requests, 3)
  fail = false
  assert.equal((await a.funding('BTCUSDT', Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 30))).length, 1)
})

test('fallback: fapi when it works; the archive after a 451, without asking fapi again', async () => {
  const rows: Funding[] = [{ t: 1, rate: 0.0001 }]
  const fromArchive: Funding[] = [{ t: 2, rate: 0.0002 }]
  let fapi: 'ok' | '451' | 'down' = 'ok'
  let fapiCalls = 0
  let archiveCalls = 0
  const f = withArchiveFallback(
    async () => {
      fapiCalls++
      if (fapi === '451') throw new Refused('/fapi/v1/fundingRate → HTTP 451')
      if (fapi === 'down') throw new Error('/fapi/v1/fundingRate → HTTP 502')
      return rows
    },
    {
      funding: async () => {
        archiveCalls++
        return fromArchive
      },
    },
  )
  assert.equal(await f('BTCUSDT', 0, 10 * DAY), rows)
  assert.equal(archiveCalls, 0)
  // A plain failure: archive this time, fapi asked again next time.
  fapi = 'down'
  assert.equal(await f('BTCUSDT', 0, 10 * DAY), fromArchive)
  fapi = 'ok'
  assert.equal(await f('BTCUSDT', 0, 10 * DAY), rows)
  // Geo-blocked: archive, and fapi left alone for the rest of the process.
  fapi = '451'
  assert.equal(await f('BTCUSDT', 0, 10 * DAY), fromArchive)
  const n = fapiCalls
  assert.equal(await f('ETHUSDT', 0, 10 * DAY), fromArchive)
  assert.equal(fapiCalls, n)
})

test('fallback: both failing (or an empty archive over days) throws with both reasons', async () => {
  const f = withArchiveFallback(
    async () => {
      throw new Refused('/fapi/v1/fundingRate → HTTP 451')
    },
    {
      funding: async () => {
        throw new Error('archive down')
      },
    },
  )
  await assert.rejects(f('BTCUSDT', 0, 10 * DAY), /HTTP 451; archive: archive down/)
  const g = withArchiveFallback(
    async () => {
      throw new Error('HTTP 451')
    },
    { funding: async () => [] },
  )
  await assert.rejects(g('BTCUSDT', 0, 10 * DAY), /no settlements/)
  assert.deepEqual(await g('BTCUSDT', 0, DAY), [])
})
