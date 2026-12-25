// HomeDashboard with the live state the engine normally fills in: every tile
// shows its skeleton while empty and its figures once the data is there, and
// the links through to the full sections go through window.switchTab /
// window.setSymbol as the engine exposes them.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const signals = { rows: [] as unknown[] }
vi.mock('../features/signals', () => ({
  get signalData() {
    return signals.rows
  },
}))

const news = { items: [] as unknown[], phase: 'loading' as string, retry: vi.fn() }
vi.mock('../features/news/newsFeed', () => ({
  latestNews: () => news.items,
  newsLoadPhase: () => news.phase,
  retryNews: () => news.retry(),
}))

const home = {
  global: null as null | {
    totalMcapUsd: number
    mcapChg24h: number
    btcDominance: number
    activeCoins: number
  },
  fg: [] as Array<{ t: number; v: number }>,
  fgToday: null as null | { value: string; value_classification?: string },
  fgFailed: false,
  series: new Map<string, Array<[number, number]>>(),
  refreshGlobal: vi.fn(() => Promise.resolve()),
  refreshFgHistory: vi.fn(() => Promise.resolve()),
  retryFgHistory: vi.fn(() => Promise.resolve()),
  refreshSeries: vi.fn((_sym: string, _r: string) => Promise.resolve()),
}
vi.mock('../features/home/homeData', () => ({
  RANGES: ['1D', '1W', '1M', '3M', '1Y'],
  getGlobal: () => home.global,
  getFgHistory: () => home.fg,
  getFgToday: () => home.fgToday,
  fgHistoryFailed: () => home.fgFailed,
  getSeries: (sym: string, r: string) => home.series.get(sym + '|' + r) ?? [],
  refreshGlobal: () => home.refreshGlobal(),
  refreshFgHistory: () => home.refreshFgHistory(),
  retryFgHistory: () => home.retryFgHistory(),
  refreshSeries: (sym: string, r: string) => home.refreshSeries(sym, r),
}))

// The deep order book is loaded by features/advanced; the tile only reads its failure flag and retries through it.
const book = { failed: false, fetch: vi.fn(() => Promise.resolve()) }
vi.mock('../features/advanced/advancedData', () => ({
  deepObFailed: () => book.failed,
  fetchDeepOB: () => book.fetch(),
}))

// The Pro snapshot tile has its own test (home/ProSnapshotTile.test.tsx);
// here it only has to be there, so its fetch never answers.
vi.mock('../features/home/proSnapshot', () => ({
  loadProSnapshot: () => new Promise(() => {}),
}))
const pro = { open: vi.fn() }
vi.mock('../features/home/openPro', () => ({
  openProSection: (id: string) => pro.open(id),
}))

import { state } from '../services/store'
import { HomeDashboard, HomeHero } from './HomeDashboard'

const NOW = new Date('2026-06-01T12:00:00Z').getTime()
const w = window as unknown as { switchTab?: (t: string) => void; setSymbol?: (s: string) => void }

function clearState(): void {
  state.symbol = 'BTCUSDT'
  state.tickers = {}
  state.candles = []
  state.deepOb = null
  state.crossEx = []
  state.liqs = []
  state.fg = null
  state.marketCaps = {}
}

function fillState(): void {
  state.symbol = 'BTCUSDT'
  state.tickers = {
    BTCUSDT: { last: 65432.1, pct: 2.5, qvol: 2.4e9, high: 66000, low: 64000 },
    ETHUSDT: { last: 3500, pct: -4.25, qvol: 1.1e9 },
    SOLUSDT: { last: 150, pct: 9.9, qvol: 5e8 },
    DOGEUSDT: { last: 0.12, pct: 0.5, qvol: 2e8 },
    XRPUSDT: { last: 0.6, pct: -1, qvol: 3e8 },
    ADAUSDT: { last: 0.4, pct: 12.3, qvol: 1e8 },
    BNBUSDT: { last: 600, pct: 0.1, qvol: 4e8 },
  }
  state.candles = Array.from({ length: 50 }, (_, i) => ({
    t: NOW - (50 - i) * 60_000,
    o: 65000 + i,
    h: 65010 + i,
    l: 64990 + i,
    c: 65000 + i,
    v: 1,
  })) as typeof state.candles
  state.deepOb = {
    bids: Array.from({ length: 20 }, (_, i) => ({ price: 65430 - i * 10, size: 1 + i * 0.1 })),
    asks: Array.from({ length: 20 }, (_, i) => ({ price: 65435 + i * 10, size: 1 + i * 0.1 })),
  } as unknown as typeof state.deepOb
  state.crossEx = [
    { id: 'binance', name: 'Binance', kind: 'spot', usd: false, last: 65400 },
    { id: 'coinbase', name: 'Coinbase', kind: 'spot', usd: true, last: 65465.4 },
    { id: 'kraken', name: 'Kraken', kind: 'spot', usd: true },
  ] as unknown as typeof state.crossEx
  state.liqs = [
    { symbol: 'BTCUSDT', side: 'SELL', price: 65000, qty: 2, ts: NOW - 60_000 }, // a long forced out
    { symbol: 'BTCUSDT', side: 'BUY', price: 65000, qty: 1, ts: NOW - 120_000 },
    { symbol: 'BTCUSDT', side: 'BUY', price: 65000, qty: 10, ts: NOW - 3 * 3_600_000 }, // outside the hour
  ]
  state.fg = { value: '61', value_classification: 'Greed' }
  home.global = { totalMcapUsd: 2.5e12, mcapChg24h: -1.23, btcDominance: 55.04, activeCoins: 12345 }
  home.fg = Array.from({ length: 30 }, (_, i) => ({ t: NOW - i * 86_400_000, v: 40 + i }))
  home.series.set(
    'BTCUSDT|1D',
    Array.from(
      { length: 96 },
      (_, i) => [NOW - (96 - i) * 900_000, 65000 + i * 3] as [number, number],
    ),
  )
  signals.rows = [
    {
      sym: 'ETHUSDT',
      score: -40,
      master: { type: 'SELL' },
      conv: { tier: 'MODERATE', agree: 2, of: 4 },
      plan: { rr: 1.8 },
    },
    {
      sym: 'BTCUSDT',
      score: 70,
      master: { type: 'BUY' },
      conv: { tier: 'STRONG', agree: 4, of: 4 },
      plan: { rr: 2.5 },
    },
    { sym: 'SOLUSDT', score: 5, master: { type: 'WAIT' } },
    {
      sym: 'XRPUSDT',
      score: 30,
      master: { type: 'BUY' },
      conv: { tier: 'WEAK', agree: 1, of: 4 },
      plan: null,
    },
  ]
  news.items = Array.from({ length: 6 }, (_, i) => ({
    title: 'Story ' + (i + 1),
    url: 'https://news.example/' + i,
    time: NOW - (i + 1) * 30 * 60_000,
    src: 'Wire',
    color: '#abc',
    img: i === 0 ? 'https://img.example/0.jpg' : null,
    coins: ['BTC'],
    sent: i % 3 === 0 ? 'pos' : i % 3 === 1 ? 'neg' : 'neu',
  }))
  news.phase = 'done'
}

const tile = (name: string) => screen.getByRole('region', { name })

describe('HomeDashboard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    clearState()
    signals.rows = []
    news.items = []
    news.phase = 'loading'
    home.global = null
    home.fg = []
    home.fgToday = null
    home.fgFailed = false
    home.retryFgHistory.mockClear()
    home.series.clear()
    book.failed = false
    book.fetch.mockClear()
    w.switchTab = vi.fn()
    w.setSymbol = vi.fn()
    pro.open.mockClear()
  })
  afterEach(() => {
    clearState()
    delete w.switchTab
    delete w.setSymbol
  })

  it('shows a skeleton in every tile before any data arrives', () => {
    render(<HomeDashboard />)
    expect(screen.getByText('Waiting for the first tick…')).toBeInTheDocument()
    expect(screen.getByText(/Scanner is warming up/)).toBeInTheDocument()
    expect(screen.getByText('Waiting for the deep order book…')).toBeInTheDocument()
    expect(screen.getByText('Loading the tracked set…')).toBeInTheDocument()
    expect(screen.getByText(/No forced orders yet/)).toBeInTheDocument()
    expect(screen.getByText('Fetching the sentiment index…')).toBeInTheDocument()
    expect(screen.getByText('Loading the wire…')).toBeInTheDocument()
    // The one piece of dashboard-only data is requested on mount; the market
    // overview's global stats are not (that tile lives on the Market tab now).
    expect(home.refreshFgHistory).toHaveBeenCalled()
    expect(home.refreshGlobal).not.toHaveBeenCalled()
  })

  it('renders seven tiles plus the Pro strip, every one linking to its owner page, and four shortcuts', async () => {
    render(<HomeDashboard />)
    expect(document.querySelectorAll('.dash-grid > .dt')).toHaveLength(8)
    expect([...document.querySelectorAll('.dash-grid > .dt')].map((t) => t.getAttribute('aria-label'))).toEqual([
      'BTC Price',
      'Top Signals',
      'Liquidity',
      'Biggest Movers',
      'Liquidations 1h',
      'Sentiment',
      'Headlines',
      'Pro Snapshot',
    ])
    // One header link per tile, all the way through.
    expect(document.querySelectorAll('.dash-grid > .dt .dt-cta')).toHaveLength(8)
    // Nothing the owner pages already show: no venues, watchlist or market overview tile.
    for (const gone of ['Cross-Exchange', 'Quick Watchlist', 'Market Overview'])
      expect(screen.queryByRole('region', { name: gone })).toBeNull()
    // The Pro snapshot tile is lazy-loaded: let its chunk resolve (fake timers
    // are on, so findBy* polling would never tick).
    await act(async () => {
      await import('./home/ProSnapshotTile')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText(/Reading funding, open interest and options/)).toBeInTheDocument()
    const links = screen.getByRole('navigation', { name: 'Shortcuts' })
    expect(within(links).getAllByRole('button')).toHaveLength(4)
    fireEvent.click(within(links).getByRole('button', { name: /Economic Calendar/ }))
    expect(w.switchTab).toHaveBeenCalledWith('news')
    fireEvent.click(within(links).getByRole('button', { name: /Pro Desk/ }))
    expect(w.switchTab).toHaveBeenCalledWith('pro')
  })

  it('price tile: last, 24h change, range and volume for the focused coin', () => {
    fillState()
    render(<HomeDashboard />)
    const t = tile('BTC Price')
    expect(t.querySelector('.pt-price b')).toHaveTextContent('$65,432.10')
    expect(within(t).getByText(/\+2\.50%/)).toHaveClass('up')
    const kv = [...t.querySelectorAll('.dt-kv dd')].map((d) => d.textContent)
    expect(kv).toEqual(['$64,000.00', '$66,000.00', '$2.40B'])
    expect(t.querySelector('svg')).not.toBeNull()
    fireEvent.click(within(t).getByRole('button', { name: /Overview/ }))
    expect(w.switchTab).toHaveBeenCalledWith('radar')
  })

  it('signals tile: strongest first, WAIT calls left out, click opens the scanner on that coin', () => {
    fillState()
    render(<HomeDashboard />)
    const items = within(tile('Top Signals')).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('BTC')
    expect(items[0]).toHaveTextContent('BUY')
    expect(items[0]).toHaveTextContent('4/4 TF · 2.5:1')
    expect(items[0]).toHaveTextContent('+70')
    expect(items[1]).toHaveTextContent('ETH')
    expect(items[1].querySelector('.dt-pill')).toHaveClass('dn')
    expect(within(tile('Top Signals')).queryByText('SOL')).toBeNull()
    fireEvent.click(within(items[1]).getByRole('button'))
    expect(w.setSymbol).toHaveBeenCalledWith('ETHUSDT')
    expect(w.switchTab).toHaveBeenCalledWith('signals')
  })

  it('signals tile: all-flat scanner says so', () => {
    signals.rows = [{ sym: 'BTCUSDT', score: 0, master: { type: 'WAIT' } }]
    render(<HomeDashboard />)
    expect(
      within(tile('Top Signals')).getByText(/No actionable signal right now\. 1 coins/),
    ).toBeInTheDocument()
  })

  it('movers tile: top five by absolute 24h move, opens the coin on the Radar', () => {
    fillState()
    render(<HomeDashboard />)
    const rows = within(tile('Biggest Movers')).getAllByRole('listitem')
    expect(rows).toHaveLength(5)
    expect(rows.map((r) => r.querySelector('.dt-sym')!.textContent)).toEqual([
      'ADA',
      'SOL',
      'ETH',
      'BTC',
      'XRP',
    ])
    expect(rows[2].querySelector('b')).toHaveClass('dn')
    expect(rows[2]).toHaveTextContent('-4.25%')
    fireEvent.click(within(rows[0]).getByRole('button'))
    expect(w.setSymbol).toHaveBeenCalledWith('ADAUSDT')
    expect(w.switchTab).toHaveBeenCalledWith('radar')
  })

  it('movers tile: after 20 s with no data it offers a reload', () => {
    render(<HomeDashboard />)
    expect(screen.getByText('Loading the tracked set…')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(20_000)
    })
    expect(
      within(tile('Biggest Movers')).getByRole('button', { name: 'Reload' }),
    ).toBeInTheDocument()
  })

  it('liquidity tile: a market with no Binance book says so instead of waiting forever', () => {
    state.symbol = 'EURUSD'
    render(<HomeDashboard />)
    expect(within(tile('Liquidity')).getByText('No order book on Binance for EURUSD.')).toBeInTheDocument()
  })

  it('liquidations tile: last-hour totals by side, header link opens the Pro liquidation map', () => {
    fillState()
    render(<HomeDashboard />)
    const t = tile('Liquidations 1h')
    const dds = [...t.querySelectorAll('dd')].map((d) => d.textContent)
    // Shorts: BUY 1 × 65000 = $65.0K; Longs: SELL 2 × 65000 = $130.0K; the 3h-old one is outside the window.
    expect(dds).toEqual(['$65.0K', '$130.0K'])
    // Twelve five-minute buckets, each with a short and a long bar.
    expect(t.querySelectorAll('.hc-pair')).toHaveLength(12)
    expect(t.querySelectorAll('.hc-pair i.up')).toHaveLength(12)
    fireEvent.click(within(t).getByRole('button', { name: /Liq\. map/ }))
    expect(pro.open).toHaveBeenCalledWith('liqmap')
  })

  it('liquidity tile: a score out of 100 with spread and depth', () => {
    fillState()
    render(<HomeDashboard />)
    const t = tile('Liquidity')
    const score = Number(t.querySelector('.dt-score b')!.textContent)
    expect(score).toBeGreaterThan(0)
    expect(score).toBeLessThanOrEqual(100)
    expect(t.querySelector('.dt-meter i')).toHaveStyle({ width: score + '%' })
    expect(within(t).getByText(/bps$/)).toBeInTheDocument()
    expect(within(t).getByText(/^\$/)).toBeInTheDocument()
  })

  it('liquidity tile: a failed deep-book fetch says so and retries through the loader', async () => {
    book.failed = true
    render(<HomeDashboard />)
    const t = tile('Liquidity')
    expect(within(t).getByRole('alert')).toHaveTextContent('Order book unavailable.')
    expect(t.querySelector('.skeleton, [aria-busy="true"]')).toBeNull()
    await act(async () => {
      fireEvent.click(within(t).getByRole('button', { name: 'Retry' }))
    })
    expect(book.fetch).toHaveBeenCalledTimes(1)
  })

  it('liquidity tile: a failure for another coin is not this coin’s (the skeleton stays)', () => {
    book.failed = false
    render(<HomeDashboard />)
    expect(within(tile('Liquidity')).queryByRole('alert')).toBeNull()
  })

  it('sentiment tile: a failed index fetch says so and retries at once, skipping the back-off', async () => {
    home.fgFailed = true
    render(<HomeDashboard />)
    const t = tile('Sentiment')
    expect(within(t).getByRole('alert')).toHaveTextContent('Sentiment index unavailable.')
    await act(async () => {
      fireEvent.click(within(t).getByRole('button', { name: 'Retry' }))
    })
    expect(home.retryFgHistory).toHaveBeenCalledTimes(1)
  })

  it('sentiment tile: today’s row of the shared history download stands in until the header’s own fetch lands', () => {
    state.fg = null
    home.fgToday = { value: '28', value_classification: 'Fear' }
    home.fg = Array.from({ length: 30 }, (_, i) => ({ t: NOW - i * 86_400_000, v: 40 + i }))
    render(<HomeDashboard />)
    const t = tile('Sentiment')
    expect(t.querySelector('.dt-score b')).toHaveTextContent('28')
    expect(within(t).getByText('Fear')).toHaveClass('dn')
    expect(within(t).queryByRole('alert')).toBeNull()
  })

  it('sentiment tile: today’s reading and its classification, with the 30-day history', () => {
    fillState()
    render(<HomeDashboard />)
    const t = tile('Sentiment')
    expect(t.querySelector('.dt-score b')).toHaveTextContent('61')
    expect(within(t).getByText('Greed')).toHaveClass('up')
    expect(within(t).getByText('Last 30 days')).toBeInTheDocument()
    expect(t.querySelector('.dt-meter i')).toHaveStyle({ width: '61%' })
  })

  it('headlines tile: four newest stories with sentiment tags and age', () => {
    fillState()
    render(<HomeDashboard />)
    const t = tile('Headlines')
    const items = within(t).getAllByRole('listitem')
    expect(items).toHaveLength(4)
    expect(items[0]).toHaveTextContent('Story 1')
    expect(items[0]).toHaveTextContent('30m ago')
    expect(items[0].querySelector('.nw-tag')).toHaveTextContent('Bullish')
    expect(items[1].querySelector('.nw-tag')).toHaveTextContent('Bearish')
    expect(items[2].querySelector('.nw-tag')).toHaveTextContent('Neutral')
    expect(items[0].querySelector('img')).toHaveAttribute('src', 'https://img.example/0.jpg')
    expect(items[1].querySelector('img')).toBeNull()
    expect(items[0].querySelector('a')).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('headlines tile: a failed feed offers a retry; an empty feed says so', () => {
    news.phase = 'error'
    const { unmount } = render(<HomeDashboard />)
    fireEvent.click(within(tile('Headlines')).getByRole('button', { name: 'Retry' }))
    expect(news.retry).toHaveBeenCalledTimes(1)
    unmount()
    news.phase = 'empty'
    render(<HomeDashboard />)
    expect(
      within(tile('Headlines')).getByText('No headlines in the feeds right now.'),
    ).toBeInTheDocument()
  })

  it('re-renders on the tick so a new price lands without a remount', () => {
    fillState()
    render(<HomeDashboard />)
    expect(tile('BTC Price').querySelector('.pt-price b')).toHaveTextContent('$65,432.10')
    state.tickers.BTCUSDT = { ...state.tickers.BTCUSDT, last: 70000 }
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(tile('BTC Price').querySelector('.pt-price b')).toHaveTextContent('$70,000.00')
  })

  it('HomeHero draws the 7-day ridge from the shared series', async () => {
    home.series.set('BTCUSDT|1W', [
      [NOW - 2000, 1],
      [NOW - 1000, 2],
      [NOW, 3],
    ])
    render(<HomeHero />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Dashboard')
    expect(home.refreshSeries).toHaveBeenCalledWith('BTCUSDT', '1W')
    await act(async () => {
      await Promise.resolve()
    })
    expect(document.querySelector('.home-hero-ridge')).not.toBeNull()
  })
})
