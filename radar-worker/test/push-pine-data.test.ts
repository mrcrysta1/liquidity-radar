// request.security() data on the server (src/push/pine.ts securityBars):
// a Yahoo instrument (TVC:DXY) through the worker's own small Yahoo fetch, a
// FRED series, a CoinGecko global, and a clean "could not be loaded" outcome
// (never a throw) when nothing answers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PineRunner, yahooKlines } from '../src/push/pine.ts'
import type { Candle } from '../src/push/engine.ts'
import type { IndSnap } from '../../liquidity-radar-react/src/features/alerts/rules.ts'

const T0 = Date.UTC(2026, 11, 1)
const H = 3600_000
const D = 86400_000
const candles = (n: number, step = H): Candle[] =>
  Array.from({ length: n }, (_, i) => ({ t: T0 + i * step, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 1 }))

const inst = (script: string): IndSnap => ({ uid: 'p1', type: 'pine', params: {}, source: 'close', visible: true, script, title: 'T' })

/** A Yahoo v8 chart payload: daily bars, one null gap Yahoo would pad a holiday with. */
function yahooBody(n: number, step = D) {
  const ts = Array.from({ length: n }, (_, i) => (T0 - (n - i) * step) / 1000)
  const close = ts.map((_, i) => (i === 2 ? null : 100 + i))
  return {
    chart: { result: [{ timestamp: ts, indicators: { quote: [{ open: close, high: close, low: close, close, volume: close.map(() => 0) }] } }] },
  }
}
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

test('request.security("TVC:DXY", "D", close): DXY is not a Binance market, so the worker asks Yahoo and the plot gets data', async () => {
  const urls: string[] = []
  const fetchFn = (async (url: string | URL | Request) => {
    urls.push(String(url))
    return json(yahooBody(30))
  }) as typeof fetch
  const runner = new PineRunner({ fetchFn, klines: async () => null, log: () => {} })
  runner.reset()
  const out = await runner.run(inst('indicator("d")\nplot(request.security("TVC:DXY", "D", close))'), candles(48), 'BTCUSDT', '1h')
  assert.ok(out && 'result' in out, JSON.stringify(out))
  assert.equal(urls.length, 1)
  assert.match(urls[0], /query1\.finance\.yahoo\.com\/v8\/finance\/chart\/DX-Y\.NYB\?interval=1d/)
  const vals = out.result.plots[0].values
  assert.ok(vals.some((v) => v != null && Number.isFinite(v)), 'the DXY close reached the chart bars')
  assert.equal(out.result.securityNeeds, undefined)
})

test('when Yahoo fails the run reports a clean skip reason instead of throwing', async () => {
  const fetchFn = (async () => {
    throw new Error('ECONNRESET')
  }) as typeof fetch
  const runner = new PineRunner({ fetchFn, klines: async () => null, log: () => {} })
  runner.reset()
  const out = await runner.run(inst('indicator("d")\nplot(request.security("TVC:DXY", "D", close))'), candles(48), 'BTCUSDT', '1h')
  assert.ok(out && 'error' in out)
  assert.match(out.error, /request\.security\(\) for DXY D could not be loaded/)
})

test('an unknown symbol is the script\'s error, reported, not thrown', async () => {
  const runner = new PineRunner({ fetchFn: fetch, klines: async () => null, log: () => {} })
  runner.reset()
  const out = await runner.run(inst('indicator("d")\nplot(request.security("TVC:NOPE", "D", close))'), candles(48), 'BTCUSDT', '1h')
  assert.ok(out && 'error' in out)
  assert.match(out.error, /symbol 'TVC:NOPE' not available/)
})

test('FRED series and CoinGecko globals come through the same path', async () => {
  const fetchFn = (async (url: string | URL | Request) => {
    const u = String(url)
    if (/fred\.stlouisfed\.org/.test(u)) return new Response('DATE,UNRATE\n2026-11-01,4.1\n2026-12-01,4.3\n', { status: 200 })
    if (/coingecko/.test(u)) return json({ data: { total_market_cap: { usd: 3e12 }, market_cap_percentage: { btc: 58, eth: 12 } } })
    throw new Error('unexpected ' + u)
  }) as typeof fetch
  const runner = new PineRunner({ fetchFn, klines: async () => null, log: () => {} })
  runner.reset()
  const out = await runner.run(
    inst('indicator("m")\nplot(request.economic("US", "UR"), "ur")\nplot(request.security("CRYPTOCAP:BTC.D", "D", close), "dom")'),
    candles(10, D),
    'BTCUSDT',
    '1d',
  )
  assert.ok(out && 'result' in out, JSON.stringify(out))
  const ur = out.result.plots[0].values
  assert.equal(ur[ur.length - 1], 4.3, 'the newest observation forward-fills to the last bar')
  const dom = out.result.plots[1].values
  assert.equal(dom[dom.length - 1], 58)
  assert.equal(dom[dom.length - 2], null, 'a global figure is the current value only')
})

test('yahooKlines folds 60m bars into the app\'s 4h interval and drops Yahoo\'s null gaps', async () => {
  const fetchFn = (async () => json(yahooBody(12, H))) as typeof fetch
  const bars = await yahooKlines(fetchFn, 'DX-Y.NYB', '4h', 10)
  assert.equal(bars.length, 3)
  assert.equal(bars[0].t, T0 - 12 * H)
  // Hourly closes 100, 101, (null gap dropped), 103, 104, …: the first fold takes four real bars.
  assert.equal(bars[0].c, 104, 'the folded bar closes on its last hourly close')
})
