// request.* data universe — the page-side feed and the pure helpers behind
// Pine's request.security / ticker.* / request.economic (the runtime's
// behaviour over given bars is asserted in scripts/test-engines.mjs).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveTvSymbol, instrumentOf } from '../../../constants/instruments'
import { cryptocapValue, groupIntrabars, intrabarRange, normSymbol, parseTicker, securityKey, tagTicker } from './security'
import { economicSeries, parseEconomicSymbol, parseFredCsv } from './economic'
import { requestSecurity, resetSecurityFeed, securityData } from './securityFeed'

const loadCandleWindow = vi.fn()
vi.mock('../../../services/marketData', () => ({ loadCandleWindow: (...a: unknown[]) => loadCandleWindow(...a) }))

const T0 = Date.UTC(2026, 0, 1)
const H = 3_600_000
const bars = (n: number, step = H) => Array.from({ length: n }, (_, i) => ({ t: T0 + i * step, o: 1, h: 2, l: 0.5, c: 1 + i, v: 10 }))

describe('TradingView symbol resolution', () => {
  it('maps exchange spellings, perpetual suffixes and USD quotes onto Binance pairs', () => {
    expect(['BINANCE:BTCUSDT', 'BTCUSDT.P', 'BTCUSDTPERP', 'BYBIT:BTCUSD', 'OKX:BTCUSD', 'COINBASE:BTCUSD'].map(normSymbol)).toEqual(Array(6).fill('BTCUSDT'))
    expect(resolveTvSymbol('KRAKEN:ETHUSD')).toEqual({ sym: 'ETHUSDT', source: 'binance', prefix: 'BINANCE' })
  })
  it('keeps USD-stablecoin quotes as their own Binance pairs instead of growing a T', () => {
    expect(['BINANCE:BTCFDUSD', 'BTCTUSD', 'BINANCE:ETHBUSD', 'BTCPYUSD', 'BTCUSDC'].map(normSymbol)).toEqual(['BTCFDUSD', 'BTCTUSD', 'ETHBUSD', 'BTCPYUSD', 'BTCUSDC'])
    // …while a base that merely ends in B or T keeps the plain USD reading.
    expect(['COINBASE:DOTUSD', 'BNBUSD', 'KRAKEN:APTUSD', 'ARBUSD'].map(normSymbol)).toEqual(['DOTUSDT', 'BNBUSDT', 'APTUSDT', 'ARBUSDT'])
  })
  it('maps metals, indices, the dollar index and FX pairs onto Yahoo instruments', () => {
    expect(['OANDA:XAUUSD', 'TVC:GOLD', 'FX:XAUUSD', 'TVC:DXY', 'SP:SPX', 'SPX500USD', 'TVC:SPX', 'NASDAQ:NDX', 'TVC:NDQ', 'TVC:VIX'].map(normSymbol)).toEqual([
      'XAUUSD', 'XAUUSD', 'XAUUSD', 'DXY', 'SPX500', 'SPX500', 'SPX500', 'NAS100', 'NAS100', 'VIX',
    ])
    expect(resolveTvSymbol('FX_IDC:EURGBP')?.source).toBe('yahoo')
    expect(instrumentOf('EURGBP')?.yahoo).toBe('EURGBP=X')
    expect(resolveTvSymbol('LSE:VOD')).toEqual({ sym: 'VOD', source: 'yahoo', prefix: 'LSE' })
    expect(instrumentOf('VOD')?.yahoo).toBe('VOD.L')
  })
  it('knows CoinGecko globals and FRED series, and nothing else under a foreign prefix', () => {
    expect(resolveTvSymbol('CRYPTOCAP:TOTAL2')?.source).toBe('cryptocap')
    expect(resolveTvSymbol('ECONOMICS:USCPI')).toEqual({ sym: 'ECONOMICS:USCPI', source: 'economic', prefix: 'ECONOMICS' })
    expect(resolveTvSymbol('CRYPTOCAP:')).toBeNull()
    expect(resolveTvSymbol('TVC:WHATEVER')).toBeNull()
    expect(resolveTvSymbol('')).toBeNull()
  })
})

describe('ticker.* tags and intrabar grouping', () => {
  it('round-trips a tag and keys the base bars without it', () => {
    const t = tagTicker('pnf', 'BINANCE:BTCUSDT', ['hl', 'ATR', '14', '3'])
    expect(t).toBe('@pnf:BINANCE:BTCUSDT:hl:ATR:14:3')
    expect(parseTicker(t)).toEqual({ tag: { kind: 'pnf', params: ['hl', 'ATR', '14', '3'] }, base: 'BINANCE:BTCUSDT' })
    expect(parseTicker('ETHUSDT')).toEqual({ tag: null, base: 'ETHUSDT' })
    expect(securityKey(tagTicker('ha', 'BYBIT:ETHUSD'), '240')).toBe('ETHUSDT|240')
  })
  it('groups intrabars under the chart bar they open in', () => {
    const chart = bars(4)
    const intra = bars(8, H / 4).slice(2) // 15-minute bars from 00:30 on: bar 0 has two, bars 1..3 none past 02:00
    const g = groupIntrabars(chart, intra)
    expect([0, 1, 2, 3].map((i) => intrabarRange(g, i))).toEqual([[0, 2], [2, 6], [6, 6], [6, 6]])
  })
  it('reads CoinGecko globals', () => {
    const g = { data: { total_market_cap: { usd: 2000 }, market_cap_percentage: { btc: 50, eth: 20, usdt: 4 } } }
    const got = ['CRYPTOCAP:TOTAL', 'CRYPTOCAP:TOTAL2', 'CRYPTOCAP:TOTAL3', 'CRYPTOCAP:ETH.D'].map((k) => cryptocapValue(k, g))
    ;[2000, 1000, 600, 20].forEach((want, i) => expect(got[i]).toBeCloseTo(want, 9))
    expect(cryptocapValue('CRYPTOCAP:BTC.D', null)).toBeNaN()
  })
})

describe('economic series', () => {
  it('maps TradingView fields to FRED ids and parses the CSV', () => {
    expect(economicSeries('US', 'CCPI')?.id).toBe('CPILFESL')
    expect(economicSeries('JP', 'UR')?.id).toBe('LRUNTTTTJPM156S')
    expect(parseEconomicSymbol('ECONOMICS:GBIR')?.series.id).toBe('IRSTCB01GBM156N')
    expect(parseFredCsv('DATE,GDP\n2025-01-01,29000.5\n2025-04-01,.\n').map((b) => [b.t, b.c])).toEqual([[Date.UTC(2025, 0, 1), 29000.5]])
  })
})

describe('securityFeed', () => {
  beforeEach(() => {
    resetSecurityFeed()
    loadCandleWindow.mockReset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fetches one window for three requests of the same key and serves it from the cache', async () => {
    const rows = bars(50)
    loadCandleWindow.mockResolvedValue(rows)
    const need = { key: 'ETHUSDT|60', symbol: 'ETHUSDT', tf: '60' }
    requestSecurity([need, need, { ...need }], T0, T0 + 49 * H)
    requestSecurity([need], T0, T0 + 49 * H)
    await vi.waitFor(() => expect(securityData(['ETHUSDT|60'], T0, T0 + 49 * H)?.['ETHUSDT|60']).toBeTruthy())
    expect(loadCandleWindow).toHaveBeenCalledTimes(1)
    expect(loadCandleWindow).toHaveBeenCalledWith('ETHUSDT', '1h', expect.any(Number))
    const data = securityData(['ETHUSDT|60'], T0, T0 + 49 * H)
    expect(data?.['ETHUSDT|60']).toHaveLength(50)
    // Fresh: a later read does not refetch.
    securityData(['ETHUSDT|60'], T0, T0 + 49 * H)
    expect(loadCandleWindow).toHaveBeenCalledTimes(1)
  })

  it('serves FRED series through the /api/fetch proxy with an hour-long cache', async () => {
    const csv = 'DATE,UNRATE\n2025-01-01,4.1\n2025-02-01,4.2\n'
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(csv, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    requestSecurity([{ key: 'ECONOMICS:USUR|D', symbol: 'ECONOMICS:USUR', tf: 'D' }], T0, T0 + H)
    await vi.waitFor(() => expect(securityData(['ECONOMICS:USUR|D'], T0, T0 + H)?.['ECONOMICS:USUR|D']).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toContain('/api/fetch?url=')
    expect(decodeURIComponent(url.split('url=')[1])).toBe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=UNRATE')
    const data = securityData(['ECONOMICS:USUR|D'], T0, T0 + H)
    expect(data?.['ECONOMICS:USUR|D'].map((b) => b.c)).toEqual([4.1, 4.2])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(loadCandleWindow).not.toHaveBeenCalled()
  })

  it('hands a failed window back with its reason instead of leaving the script waiting', async () => {
    loadCandleWindow.mockRejectedValue(new Error('HTTP 451'))
    requestSecurity([{ key: 'XAUUSD|D', symbol: 'XAUUSD', tf: 'D' }], T0, T0 + H)
    await vi.waitFor(() => expect(securityData(['XAUUSD|D'], T0, T0 + H)?.['XAUUSD|D']).toBeTruthy())
    const data = securityData(['XAUUSD|D'], T0, T0 + H)
    const got = data?.['XAUUSD|D'] as (unknown[] & { failed?: string }) | undefined
    expect(got).toHaveLength(0)
    expect(got?.failed).toBe('HTTP 451')
    // A failure a moment ago is not retried straight away.
    requestSecurity([{ key: 'XAUUSD|D', symbol: 'XAUUSD', tf: 'D' }], T0, T0 + H)
    expect(loadCandleWindow).toHaveBeenCalledTimes(1)
  })
})
