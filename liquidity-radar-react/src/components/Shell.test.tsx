// The Shell: every tab has its section, every nav button points at one (the
// invariant the browser smoke gate also checks), the ids the engine looks up
// are present, hidden tabs mount their panel only when opened, and the one
// price-action chart card hops between the Radar and Charts hosts.
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Dashboard data fetchers (CoinGecko, Binance, alternative.me) — no network here.
vi.mock('../features/home/homeData', () => ({
  RANGES: ['1D', '1W', '1M', '3M', '1Y'],
  getGlobal: () => null,
  getFgHistory: () => [],
  getSeries: () => [],
  refreshGlobal: () => Promise.resolve(),
  refreshFgHistory: () => Promise.resolve(),
  refreshSeries: () => Promise.resolve(),
}))
// Floating helpers that talk to their own services; not under test here.
vi.mock('./chat/AiAssistant', () => ({ AiAssistant: () => null }))
vi.mock('./onboarding/OnboardingTour', () => ({ OnboardingTour: () => null }))
// The learning bot is started by the Shell after 8 s; keep it out of the test run.
vi.mock('../features/selflearn/engine', () => ({ startSelfLearning: vi.fn() }))
// Chart resizes after the card moves host; the chart itself is not mounted.
vi.mock('../features/charts/chartRender', async (orig) => ({
  ...(await orig<typeof import('../features/charts/chartRender')>()),
  resizeChart: vi.fn(),
}))
vi.mock('../features/charts/companionCharts', async (orig) => ({
  ...(await orig<typeof import('../features/charts/companionCharts')>()),
  resizeAll: vi.fn(),
}))

import { switchTab } from '../features/actions/userActions'
import { Shell } from './Shell'

const TABS = [
  'home',
  'radar',
  'multichart',
  'signals',
  'screener',
  'market',
  'bubbles',
  'analysis',
  'news',
  'neuralnet',
  'selflearn',
  'pro',
  'settings',
]

describe('Shell', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    act(() => switchTab('home'))
  })
  afterEach(() => {
    act(() => switchTab('home'))
  })

  it('renders a section for every tab and only Home is active', () => {
    render(<Shell />)
    const sections = [...document.querySelectorAll('section.tab-section')].map((s) => s.id)
    expect(sections).toHaveLength(TABS.length)
    for (const t of TABS) expect(sections).toContain('tab-' + t)
    expect(document.querySelectorAll('.tab-section.active')).toHaveLength(1)
    expect(document.querySelector('.tab-section.active')).toHaveAttribute('id', 'tab-home')
  })

  it('every nav button points at a section and every section is reachable', () => {
    render(<Shell />)
    const targets = [
      ...new Set([...document.querySelectorAll<HTMLElement>('.tab-btn')].map((b) => b.dataset.tab)),
    ]
    const sections = [...document.querySelectorAll('.tab-section')].map((s) =>
      s.id.replace(/^tab-/, ''),
    )
    expect(targets.filter((t) => !sections.includes(t!))).toEqual([])
    expect(sections.filter((s) => !targets.includes(s))).toEqual([])
  })

  it('exposes the ids the engine writes into at boot', () => {
    render(<Shell />)
    for (const id of [
      'main',
      'statusPill',
      'statusTxt',
      'tickerTrack',
      'symSelect',
      'wsKlineState',
      'chartTitle',
      'chart',
      'legendOHLC',
      'radarChartCard',
      'chartHostRadar',
      'chartHostCharts',
      'heroPrice',
      'toast',
      'thModal',
      'palGrid',
      'themeBtn',
      'paletteBtn',
      'alertBtn',
    ]) {
      expect(document.getElementById(id), id).not.toBeNull()
    }
    expect(document.getElementById('symSelect')).toHaveAttribute('hidden')
    expect(document.getElementById('statusTxt')).toHaveTextContent('Try')
  })

  // The Market tables and the News wire are the first screen's largest
  // subtrees for nobody: they are built when their tab is first opened, and
  // the engine's renderers tolerate the ids being absent until then.
  it('builds the Market tables and the News wire on first open, not at boot', async () => {
    render(<Shell />)
    for (const id of ['coinsBody', 'futuresBody', 'memeBody', 'celebGrid', 'moVol', 'newsList', 'newsSearch', 'trendingList'])
      expect(document.getElementById(id), id).toBeNull()
    act(() => switchTab('market'))
    for (const id of ['coinsBody', 'futuresBody', 'memeBody', 'celebGrid', 'moVol', 'topCoinsUpd'])
      expect(document.getElementById(id), id).not.toBeNull()
    act(() => switchTab('news'))
    // The News tab is a lazy chunk: let the import land before looking.
    await act(async () => {
      await import('./news/NewsTab')
      await vi.advanceTimersByTimeAsync(0)
    })
    for (const id of ['newsList', 'newsSearch', 'newsMore', 'newsSrcClear', 'trendingList', 'breakingBox'])
      expect(document.getElementById(id), id).not.toBeNull()
    // Still there after leaving: the engine keeps writing into them.
    act(() => switchTab('home'))
    expect(document.getElementById('coinsBody')).not.toBeNull()
    expect(document.getElementById('newsList')).not.toBeNull()
  })

  it('builds the Radar panels below the chart on first open', () => {
    render(<Shell />)
    const radar = document.getElementById('tab-radar')!
    expect(radar.querySelector('.rd-hero')).not.toBeNull()
    expect(radar.querySelector('.rd-metrics, .rd-lower, #advLiqBody')).toBeNull()
    act(() => switchTab('radar'))
    for (const sel of ['.rd-metrics', '.rd-lower', '#advLiqBody', '#advXexBadge'])
      expect(radar.querySelector(sel), sel).not.toBeNull()
  })

  it('switching tabs moves the active class and hops the chart card to the Charts host', () => {
    render(<Shell />)
    const card = document.getElementById('radarChartCard')!
    expect(card.parentElement).toHaveAttribute('id', 'chartHostRadar')
    act(() => switchTab('multichart'))
    expect(document.querySelector('.tab-section.active')).toHaveAttribute('id', 'tab-multichart')
    expect(card.parentElement).toHaveAttribute('id', 'chartHostCharts')
    act(() => switchTab('radar'))
    expect(card.parentElement).toHaveAttribute('id', 'chartHostRadar')
    // Any other tab leaves the card on the Radar host.
    act(() => switchTab('news'))
    expect(card.parentElement).toHaveAttribute('id', 'chartHostRadar')
  })

  it('a hidden tab mounts its panel only once opened', () => {
    render(<Shell />)
    const settings = document.getElementById('tab-settings')!
    // Only the DashHead is there before the tab is opened.
    expect(settings.querySelector('.set-tabs, .tab-loading')).toBeNull()
    act(() => switchTab('settings'))
    // The lazy chunk is loading: the fallback is up straight away.
    expect(settings.querySelector('.set-tabs, .tab-loading')).not.toBeNull()
  })

  it('opens Self Learning when the page is loaded on #track-record', () => {
    location.hash = '#track-record'
    try {
      render(<Shell />)
      expect(document.querySelector('.tab-section.active')).toHaveAttribute('id', 'tab-selflearn')
    } finally {
      location.hash = ''
    }
  })
})
