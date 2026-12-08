// Liquidity Radar — React shell DOM. Began as a 1:1 port of the original
// single-file app; ids/classes are kept stable because src/engine and the
// feature modules still look elements up by id. Hand-edited React now.
import { TimeframePicker } from './chart/TimeframePicker'
import { LayoutPicker } from './chart/LayoutPicker'
import { ToolbarOverflow } from './chart/ToolbarOverflow'
import { CoinPicker } from './chart/CoinPicker'
import { CompareButton } from './chart/CompareButton'
import { LogoMark } from './Logo'
import { BellIcon, MoonIcon, PaletteIcon, SunIcon } from './icons'
import { WhaleLegend } from './chart/WhaleLegend'
import { ChartBottomBar, ChartNavOverlay } from './chart/ScaleNav'
import { lazy, Suspense } from 'react'
import type { ComponentType, ReactNode } from 'react'

// Shown while a lazy tab's code downloads, so a slow link isn't a blank section.
function TabLoading() {
  return (
    <div className="tab-loading" role="status">
      Loading…
    </div>
  )
}
// Click-opened chart tools, the alerts dialog and the account menu are not
// needed to paint the first screen, so each lives in its own chunk. The
// wrapper mounts in the same place as the component did, so the markup below
// is unchanged; the code arrives right after the entry bundle instead of
// inside it. `fallback` holds the space for a control that is always on
// screen (the header's account button).
function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>, fallback: ReactNode = null) {
  const Inner = lazy(() => load().then((C) => ({ default: C })))
  return function LazyPart(props: P) {
    return (
      <Suspense fallback={fallback}>
        <Inner {...props} />
      </Suspense>
    )
  }
}
// A tab's own views: mounted the first time that tab opens (WhenTab) and, when
// `preload` is given, fetched quietly on idle like the other lazy tabs.
function lazyTabPart<P extends object>(
  tab: string,
  load: () => Promise<ComponentType<P>>,
  opts: { preload?: () => Promise<unknown>; fallback?: ReactNode } = {},
) {
  const Part = lazyPart(load, opts.fallback)
  return function LazyTabPart(props: P) {
    return (
      <WhenTab tab={tab} preload={opts.preload}>
        <Part {...props} />
      </WhenTab>
    )
  }
}
const loadLiqHeatmap = () => import('./analysis/LiqHeatmap')
const loadCrossExchange = () => import('./analysis/CrossExchangeTable')
const LiqHeatmap = lazy(() => loadLiqHeatmap().then((m) => ({ default: m.LiqHeatmap })))
const CrossExchangeTable = lazy(() => loadCrossExchange().then((m) => ({ default: m.CrossExchangeTable })))
const loadDrawTools = () => import('./chart/DrawToolPicker')
const DrawToolPicker = lazyPart(() => loadDrawTools().then((m) => m.DrawToolPicker))
const DrawQuickTools = lazyPart(() => loadDrawTools().then((m) => m.DrawQuickTools))
const DrawEditTools = lazyPart(() => loadDrawTools().then((m) => m.DrawEditTools))
const IndicatorPicker = lazyPart(() => import('./chart/IndicatorPicker').then((m) => m.IndicatorPicker))
const ChartStylePicker = lazyPart(() => import('./chart/ChartStylePicker').then((m) => m.ChartStylePicker))
const loadReplay = () => import('./chart/ReplayBar')
const ReplayBar = lazyPart(() => loadReplay().then((m) => m.ReplayBar))
const ReplayButton = lazyPart(() => loadReplay().then((m) => m.ReplayButton))
import { ScreenshotButton } from './chart/ScreenshotButton'
import { ChartDataMenu } from './chart/ChartDataMenu'
import { OverlayTogglePicker } from './chart/OverlayTogglePicker'
import { OBImbalanceGauge } from './chart/OBImbalanceGauge'
import { DivergenceBanner } from './chart/DivergenceBanner'
const loadRLPanel = () => import('./chart/RLPolicyPanel')
const loadNeuralNet = () => import('./neural/NeuralDashboard')
const loadLab = () => import('./neural/LearningLab')
const loadBubbles = () => import('./BubblesCanvas')
const RLPolicyPanel = lazy(() => loadRLPanel().then((m) => ({ default: m.RLPolicyPanel })))
const NeuralDashboard = lazy(() => loadNeuralNet().then((m) => ({ default: m.NeuralDashboard })))
const LearningLab = lazy(() => loadLab().then((m) => ({ default: m.LearningLab })))
const BubblesCanvas = lazy(() => loadBubbles().then((m) => ({ default: m.BubblesCanvas })))
const loadRadarPanels = () => Promise.all([loadRLPanel(), loadCrossExchange()])
import { renderAlerts } from '../features/alerts/alerts'
const AlertsModal = lazyPart(() => import('./alerts/AlertsModal').then((m) => m.AlertsModal))
import { openModal } from '../utils/dom'
const ChartSidePanel = lazyPart(() => import('./chart/ChartSidePanel').then((m) => m.ChartSidePanel))
import { AlertRailButton, DrawHistoryButtons } from './chart/ChartActions'
import { ChartSettingsButton } from './chart/ChartSettingsButton'
const DrawingPropsBar = lazyPart(() => import('./chart/DrawingPropsBar').then((m) => m.DrawingPropsBar))
import { DrawingContextMenu } from './chart/DrawingContextMenu'
import { Footer } from './footer/Footer'
import { DashHead } from './DashHead'
import { Sidebar } from './Sidebar'
import { MarketHead, SecHead } from './market/MarketHead'
import { MK_ICONS } from './market/mkIcons'
import { CoinWishlist } from './market/CoinWishlist'
import { Guard } from './ErrorBoundary'
import { HomeDashboard, HomeHero } from './HomeDashboard'
import { RadarHero, RadarLower, RadarMetrics, RadarSide } from './radar/RadarViews'
import { QuickTools, WorkspaceHead } from './charts/ChartsViews'
import { MultiChartGrid } from './chart/MultiChartGrid'
// Signals and Analysis views: the scanner itself (features/signals) runs from
// the engine and writes into the always-present legacy ids, so these views
// only need to exist once their tab is opened.
const loadSignalsViews = () => import('./signals/SignalsViews')
const SignalsHead = lazyTabPart('signals', () => loadSignalsViews().then((m) => m.SignalsHead), {
  preload: loadSignalsViews,
  fallback: <TabLoading />,
})
const SignalsBoard = lazyTabPart('signals', () => loadSignalsViews().then((m) => m.SignalsBoard))
const TscScanner = lazyPart(() => import('./signals/TscScanner').then((m) => m.TscScanner))
// The header's account button is always on screen: a same-size placeholder
// keeps the header from shifting while its chunk lands.
const AccountMenu = lazyPart(
  () => import('./auth/AccountMenu').then((m) => m.AccountMenu),
  <button type="button" className="theme-btn icon-btn acct-trigger" aria-label="Sign in" disabled />,
)
import { initAuth } from '../features/auth/session'
const loadAnalysisViews = () => import('./analysis/AnalysisViews')
const AnalysisHead = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.AnalysisHead), {
  preload: loadAnalysisViews,
  fallback: <TabLoading />,
})
const LiqZones = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.LiqZones))
const AnalysisStats = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.AnalysisStats))
const VolumeProfile = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.VolumeProfile))
const OrderFlow = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.OrderFlow))
const LiqLevels = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.LiqLevels))
const TopZones = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.TopZones))
const MultiTf = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.MultiTf))
const AiAnalysis = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.AiAnalysis))
const AnQuickTools = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.AnQuickTools))
import { ClockChip } from './home/ClockChip'
import { HeaderSearch } from './search/HeaderSearch'
import { WhenTab } from './WhenTab'
const loadSettings = () => import('./SettingsPage')
const loadScreener = () => import('./screener/Screener')
const loadCalendar = () => import('./news/EconomicCalendar')
const SettingsPage = lazy(() => loadSettings().then((m) => ({ default: m.SettingsPage })))
const Screener = lazy(() => loadScreener().then((m) => ({ default: m.Screener })))
const AiAssistant = lazy(() => import('./chat/AiAssistant').then((m) => ({ default: m.AiAssistant })))
const OnboardingTour = lazy(() => import('./onboarding/OnboardingTour').then((m) => ({ default: m.OnboardingTour })))
const EconomicCalendar = lazy(() => loadCalendar().then((m) => ({ default: m.EconomicCalendar })))
import { useEffect, useRef } from 'react'
import { switchTab } from '../features/actions/userActions'
const w = window as any

export function Shell() {
  // Accounts: restores a stored session (or finishes a sign-in link) and
  // loads that user's settings. A no-op until sign-in is configured.
  useEffect(() => {
    initAuth()
  }, [])
  // A shared track-record link (…/#track-record) opens Self Learning; the sub-tab is chosen there.
  useEffect(() => {
    if (location.hash === '#track-record') switchTab('selflearn')
  }, [])
  // The self-learning engine trades on its own, whichever tab is open. It is
  // started once the page has settled so it never competes with first paint.
  useEffect(() => {
    const id = setTimeout(() => {
      void import('../features/selflearn/engine').then((m) => m.startSelfLearning())
    }, 8000)
    return () => clearTimeout(id)
  }, [])
  // Pro Terminal embed — the iframe src is only set once the Pro tab becomes
  // visible (IntersectionObserver) so the embedded app's streams don't run in
  // the background while the user is on another tab. Dev serves pro-terminal on
  // :5174; production serves the pre-built /pro/ assets from the same deploy.
  const proRef = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const PRO_SRC = (import.meta as any).env?.DEV ? 'http://localhost:5174' : '/pro/'
    const el = proRef.current
    const tab = document.getElementById('tab-pro')
    if (!el || !tab) return
    const obs = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) { el.src = PRO_SRC; obs.disconnect() }
    }, { threshold: 0 })
    obs.observe(tab)
    return () => obs.disconnect()
  }, [])

  return (
    <>
      <Sidebar />
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="top">
        <div className="top-inner">
          <div className="logo"><LogoMark size={36} animated /><span className="logo-text"><b>LIQUIDITY</b>&nbsp;<span>RADAR</span></span></div>
          <div className="top-actions">
            <ClockChip />
            <HeaderSearch />
            <AccountMenu />
            <button className="theme-btn icon-btn" id="alertBtn" title="Price alerts" aria-label="Price alerts" onClick={() => { renderAlerts(); openModal('alModal') }}><BellIcon /></button>
            <button className="theme-btn icon-btn" id="paletteBtn" title="Colour themes" aria-label="Colour themes"><PaletteIcon /></button>
            {/* Both glyphs are always here; CSS shows the one for the mode you would switch to. */}
            <button className="theme-btn icon-btn" id="themeBtn" title="Switch light / dark" aria-label="Switch light or dark mode"><SunIcon className="ico-sun" /><MoonIcon className="ico-moon" /></button>
            <div className="status-pill" id="statusPill"><span className="dot"></span><span id="statusTxt">Try</span></div>
          </div>
        </div>
        <div className="tickerbar"><div className="ticker-track" id="tickerTrack"></div></div>
      </header>
      
      <div className="container">
      <main id="main" tabIndex={-1}>
      
      <section className="tab-section active" id="tab-home">
        <Guard name="Dashboard hero"><HomeHero /></Guard>
        <Guard name="Dashboard"><HomeDashboard /></Guard>
      </section>

      <section className="tab-section" id="tab-radar">
        <DashHead zone="overview" name="Overview" sub="Live price, derivatives and momentum at a glance" />
        <Guard name="Radar hero"><RadarHero /></Guard>
        {/* The engine writes into these ids without null checks; the new views above read the same state. */}
        <div className="rd-legacy" hidden>
        <div className="card hero-card">
          <div className="hero-main">
            <div className="hero-id">
              <div className="hero-icon" id="heroIcon">₿</div>
              <div>
                <div className="hero-name" id="heroName">Bitcoin</div>
                <div className="hero-pair" id="heroPair">BTCUSDT · BINANCE SPOT</div>
              </div>
            </div>
            <div className="hero-price-block">
              <div className="hero-price" id="heroPrice">—</div>
              <div className="hero-sub"><span id="heroChg">—</span><span id="heroUpdated"></span></div>
            </div>
          </div>
          <div className="hero-stats">
            <div className="hstat"><div className="hl">24h High</div><div className="hv" id="hsHigh">—</div></div>
            <div className="hstat"><div className="hl">24h Low</div><div className="hv" id="hsLow">—</div></div>
            <div className="hstat"><div className="hl">24h Volume (USDT)</div><div className="hv" id="hsVol">—</div></div>
            <div className="hstat"><div className="hl">24h Trades</div><div className="hv" id="hsTrades">—</div></div>
            <div className="hstat"><div className="hl">Mark Price</div><div className="hv" id="hsMark">—</div></div>
          </div>
        </div>
      
        <div className="metric-grid">
          <div className="metric"><div className="ml"><span>Funding Rate</span><span className="badge b-purple">PERP</span></div><div className="mv" id="mFR">—</div><div className="ms" id="mFRNext">—</div></div>
          <div className="metric"><div className="ml"><span>Open Interest</span><span className="badge b-cyan">LIVE</span></div><div className="mv" id="mOI">—</div><div className="ms" id="mOISub">—</div></div>
          <div className="metric"><div className="ml"><span>RSI (14)</span><span className="badge b-gray" id="mRSIZone">—</span></div><div className="mv" id="mRSI">—</div><div className="ms">15m closes · Wilder</div></div>
          <div className="metric"><div className="ml"><span>MACD Signal</span><span className="badge b-gray" id="mMACDZone">—</span></div><div className="mv" id="mMACD">—</div><div className="ms" id="mMACDSub">12/26/9 histogram</div></div>
          <div className="metric"><div className="ml"><span>AI Composite</span><span className="badge b-gray" id="mAIZone">—</span></div><div className="mv" id="mAIScore">—</div><div className="score-track"><div className="score-marker" id="mAIMarker" style={{ 'left': 'calc(50% - 2px)' }}></div></div></div>
          <div className="metric"><div className="ml"><span>Volatility (24H est)</span><span className="badge b-amber">RISK</span></div><div className="mv" id="mVol">—</div><div className="ms">realized · 96×15m</div></div>
          <div className="metric"><div className="ml"><span>EMA (20)</span><span className="badge b-gray" id="mEMAZone">—</span></div><div className="mv" id="mEMA">—</div><div className="ms" id="mEMASub">—</div></div>
          <div className="metric"><div className="ml"><span>Bollinger %B</span><span className="badge b-gray" id="mBBZone">—</span></div><div className="mv" id="mBB">—</div><div className="ms" id="mBBSub">20, 2σ band position</div></div>
          <div className="metric"><div className="ml"><span>Volume Trend</span><span className="badge b-gray" id="mVTZone">—</span></div><div className="mv" id="mVT">—</div><div className="ms">last 10 vs prior 10 bars</div></div>
        </div>
      
        </div>
        <DivergenceBanner />
        <div className="rd-chart-row">
        <div className="chart-host" id="chartHostRadar">
        <div className="card" id="radarChartCard">
          <div className="sec-head">
            <div className="sec-title" id="chartTitle">Price Action · 15m Candles</div>
            {/* TradingView's top toolbar: symbol, intervals, chart type,
                indicators and layout, then replay / snapshot / full screen. */}
            <div className="chart-toolbar tvb" role="toolbar" aria-label="Chart toolbar">
              <CoinPicker keepTab />
              <CompareButton />
              {/* Filled and kept in sync by the engine; the picker above is its face. */}
              <select id="symSelect" hidden aria-hidden="true" tabIndex={-1}></select>
              <span className="tvb-sep" aria-hidden="true" />
              <TimeframePicker />
              <span className="tvb-sep" aria-hidden="true" />
              <ChartStylePicker />
              <span className="tvb-sep" aria-hidden="true" />
              <IndicatorPicker />
              <span className="badge b-cyan" id="wsKlineState">WS SYNCING</span>
              <span className="tvb-sep tvb-sep-end" aria-hidden="true" />
              {/* Phones: the drawing strip took 36px of a ~260px plot, so it
                  hides behind this button (shown only on narrow screens). */}
              <button
                type="button"
                className="chart-tool-btn tvb-icon tvb-draw-toggle"
                aria-label="Drawing tools"
                onClick={(e) => {
                  const stage = (e.currentTarget.closest('#radarChartCard') as HTMLElement | null)?.querySelector('.chart-stage')
                  const on = stage?.classList.toggle('draw-open')
                  e.currentTarget.setAttribute('aria-pressed', on ? 'true' : 'false')
                }}
              >
                <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
                  <path d="M4 20h4L19 9l-4-4L4 16v4ZM14 6l4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
                </svg>
                <span className="tvb-tip">Drawing tools</span>
              </button>
              {/* Low-priority tools fold behind "…" when the row would wrap. */}
              <ToolbarOverflow>
                <LayoutPicker />
                <ReplayButton />
                <ScreenshotButton />
                <ChartDataMenu />
              </ToolbarOverflow>
              {/* The engine swaps this button's tooltip and label on toggle;
                  the icon is drawn in CSS so it survives that. */}
              <button className="chart-tool-btn tvb-icon" id="fsBtn" aria-label="Full screen">
                <span className="tvb-tip">
                  Full screen <kbd>F</kbd>
                </span>
              </button>
            </div>
          </div>

          <ReplayBar />
          <div className="chart-stage">
            {/* TradingView's left drawing toolbar. */}
            <div className="tv-drawbar" role="toolbar" aria-orientation="vertical" aria-label="Drawing tools">
              <DrawQuickTools />
              <DrawToolPicker />
              <span className="tvd-sep" aria-hidden="true" />
              <DrawEditTools />
              <DrawHistoryButtons />
              <span className="tvd-sep" aria-hidden="true" />
              <OverlayTogglePicker />
            </div>
            <div className="chart-layout" id="chartLayout">
              <div className="chart-wrap" id="chartWrap">
                <div className="legend" id="legendOHLC">Loading chart…</div>
                <div id="chart"></div>
                <span className="chart-draw-hint" id="drawHint"></span>
                <Guard name="Whale legend"><WhaleLegend /></Guard>
                <Guard name="Drawing properties"><DrawingPropsBar /></Guard>
                <Guard name="Chart menu"><DrawingContextMenu /></Guard>
                <Guard name="Chart navigation"><ChartNavOverlay /></Guard>
              </div>
            </div>
            <Guard name="Chart side panel">
              <ChartSidePanel tools={<><AlertRailButton /><ChartSettingsButton /></>} />
            </Guard>
          </div>
          <Guard name="Chart bottom bar"><ChartBottomBar /></Guard>
        </div>
        </div>
        <Guard name="Radar side"><RadarSide /></Guard>
        </div>
        {/* The chart comes first, straight under the price header, as on
            TradingView; the stat cards follow it (they pushed it below the
            fold at 900px). */}
        <Guard name="Radar metrics"><RadarMetrics /></Guard>

        <Guard name="Radar lower"><RadarLower /></Guard>
        <WhenTab tab="radar" preload={loadRadarPanels}>
          <Guard name="RL policy"><Suspense fallback={<TabLoading />}><RLPolicyPanel /></Suspense></Guard>
        </WhenTab>
        <OBImbalanceGauge />

        <DashHead zone="analytics" name="Intelligence" sub="Sentiment, forecast and large-order flow" />
        <div className="desktop-grid">
          <div className="card">
            <div className="sec-head"><div className="sec-title">Fear &amp; Greed Index</div><span className="badge b-pink">SENTIMENT</span></div>
            <div className="fng-wrap">
              <canvas id="gauge" width="130" height="130" style={{ 'width': '130px', 'height': '130px' }}></canvas>
              <div className="fng-meta">
                <div className="fng-big" id="fngVal">—</div>
                <div className="fng-class" id="fngClass">loading…</div>
                <div className="fng-note" id="fngNote">Aggregated crypto market sentiment from alternative.me</div>
              </div>
            </div>
          </div>
      
          <div className="card full">
            <div className="sec-head"><div className="sec-title">ML Price Forecast</div><span className="badge b-cyan">LINREG · 20P WINDOW</span></div>
            <div className="fc-bias">
              <div><div className="fb-l">Direction Bias</div><div className="fb-v" id="fcBias">—</div></div>
              <div style={{ 'textAlign': 'right' }}><div className="fb-l">Model Confidence (24H)</div><div className="fb-v" id="fcConf">—</div></div>
            </div>
            <div className="table-scroll">
            <table className="fc-table">
              <thead><tr><th>Horizon</th><th>Target</th><th>Δ%</th><th>Range (σ band)</th><th>Confidence</th></tr></thead>
              <tbody id="fcRows"></tbody>
            </table>
            </div>
            <div className="fc-note">Ordinary least squares regression on the last 20 × 15m closes, projected forward with damping. σ bands = realized per-bar volatility scaled by √horizon. Statistical estimate — not financial advice.</div>
          </div>
      
          <div className="card full">
            <div className="sec-head"><div className="sec-title">Whale Order Tracker</div><span className="badge b-amber" id="whaleCount">≥ $50,000</span></div>
            <div className="whale-list" id="whaleList"><div className="fc-note">Scanning tape for block trades…</div></div>
          </div>
        </div>

        <DashHead zone="flow" name="Market Flow" sub="Where price differs across venues, and who is being liquidated" />
        <div className="desktop-grid grid-2">
          <div className="card">
            <div className="sec-head"><div className="sec-title">Cross-Exchange Radar</div><span className="badge b-cyan" id="advXexBadge">—</span></div>
            <Guard name="Cross-exchange radar"><WhenTab tab="radar"><Suspense fallback={<TabLoading />}><CrossExchangeTable /></Suspense></WhenTab></Guard>
          </div>

          <div className="card">
            <div className="sec-head"><div className="sec-title">Live Liquidations</div><span className="badge b-gray" id="advLiqBadge">ws closed</span></div>
            <div className="fc-note" id="advLiqTotals" style={{ 'margin': '0 0 8px' }}></div>
            <div className="table-scroll">
              <table className="fc-table">
                <thead><tr><th>Symbol</th><th>Type</th><th>Price</th><th>Notional</th><th>Time</th></tr></thead>
                <tbody id="advLiqBody"><tr><td colSpan={5} className="muted">Listening for forced orders…</td></tr></tbody>
              </table>
            </div>
            <div className="fc-note">All-market Binance USD-M forceOrder stream. Long liquidation = a long was forced out (sell side); notional is price × quantity.</div>
          </div>
        </div>
      </section>
      
      <section className="tab-section" id="tab-multichart">
        {/* Chart Intelligence moved into the chart's right rail, so the chart
            gets the full width here. */}
        <div className="ch-top">
          <div className="chart-host" id="chartHostCharts"></div>
        </div>
        <div className="card ws-card">
          <Guard name="Workspace header"><WorkspaceHead /></Guard>
          {/* The four workspace charts are built on first visit, not at boot. */}
          <Guard name="Chart workspace"><WhenTab tab="multichart"><MultiChartGrid /></WhenTab></Guard>
        </div>
        <Guard name="Quick tools"><QuickTools /></Guard>
      </section>
      
      <section className="tab-section" id="tab-signals">
        <Guard name="Signals header"><SignalsHead /></Guard>
        <div className="sig-mode-tabs">
          <div className="sig-mode-tab active" data-sigmode="auto" role="button" tabIndex={0} onClick={() => { w.switchSigMode('auto') }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); w.switchSigMode('auto') } }}>Auto Scanner</div>
          <div className="sig-mode-tab" data-sigmode="search" role="button" tabIndex={0} onClick={() => { w.switchSigMode('search') }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); w.switchSigMode('search') } }}>Coin Analysis</div>
        </div>
      
        <div id="sigAutoView">
          <Guard name="Signal scanner"><SignalsBoard /></Guard>
          <Guard name="TSC scanner"><WhenTab tab="signals"><TscScanner /></WhenTab></Guard>
          <div className="disclaimer sg-disc">Signals are generated from multi-indicator confluence (RSI, MACD, EMA, BB, volume, divergence). This is algorithmic analysis — not financial advice. Always do your own research.</div>
          {/* The engine still renders its own card list into these; kept for its writes, not shown. */}
          <div className="sg-legacy" hidden>
            <span id="sigCount">SCANNING</span>
            <div id="sigFilters"></div>
            <div id="signalGrid"></div>
          </div>
        </div>
      
        <div id="sigSearchView" style={{ 'display': 'none' }}>
          <div className="sig-search-wrap">
            <CoinPicker
              tabs={['signals']}
              label="Analyze market"
              className="sig-picker"
              onPick={(sym) => w.analyzeSigCoin(sym)}
              trigger={<span className="cp-id"><b>Search any market to analyze…</b><small>Coins, gold, forex, indices, stocks</small></span>}
            />
          </div>
          <div id="sigAnalysisResult"></div>
        </div>
      </section>
      
      <section className="tab-section" id="tab-screener">
        <DashHead zone="analytics" name="Screener" sub="Every tracked coin, sortable and filterable, with daily indicators and a technical rating" />
        <Guard name="Screener"><WhenTab tab="screener" preload={loadScreener}><Suspense fallback={<TabLoading />}><Screener /></Suspense></WhenTab></Guard>
      </section>

      <section className="tab-section mk-tab" id="tab-market">
        <MarketHead />
        <Guard name="Coin wishlist"><CoinWishlist /></Guard>

        <div className="card mk-card" id="mkTop">
          <SecHead icon={MK_ICONS.coins} title="Top Coins" sub="Biggest markets by size, with gold (XAUUSD) for comparison" right={<span className="badge b-cyan" id="topCoinsUpd">LIVE · BINANCE</span>} />
          <div className="table-scroll">
            <table className="coins-table cmc-table">
              <thead><tr><th className="cmc-rank">#</th><th>Coin</th><th>Price</th><th>1h %</th><th>24h %</th><th>Market Cap</th><th>Circulating Supply</th><th>Volume (24h)</th></tr></thead>
              <tbody id="coinsBody"></tbody>
            </table>
          </div>
        </div>
      
        <div className="card mk-card" id="mkFut">
          <SecHead icon={MK_ICONS.perp} tone="purple" title="Perpetual Futures" sub="Mark price, funding and open interest on Binance USDⓈ-M" right={<span className="badge b-purple">USDT-M · BINANCE</span>} />
          <div className="table-scroll">
            <table className="coins-table cmc-table">
              <thead><tr><th className="cmc-rank">#</th><th>Contract</th><th>Mark Price</th><th>24h %</th><th>Funding (8h)</th><th>Open Interest</th><th>Volume (24h)</th></tr></thead>
              <tbody id="futuresBody"></tbody>
            </table>
          </div>
          <div className="disclaimer">Funding is charged/paid every 8h between longs and shorts — positive means longs pay shorts. Open interest is notional (contracts × mark price).</div>
        </div>
      
        <div className="card mk-card" id="mkCeleb">
          <SecHead icon={MK_ICONS.star} tone="pink" title="Celebrity & Meme Coins" sub="Narrative-driven coins with a live scanner call" right={<span className="badge b-pink">HIGH VOLATILITY</span>} />
          <div className="celeb-grid" id="celebGrid"></div>
          <div className="disclaimer">Meme assets routinely draw down 30–80%. Position sizes should reflect that these trade on narrative flow, not cash flows.</div>
        </div>
      
        <div className="card mk-card" id="mkMeme">
          <SecHead icon={MK_ICONS.flame} tone="amber" title="Meme Coin Universe" sub="Wider meme coverage; click a row to open its chart" right={<span className="badge b-pink" id="memeCount">SCANNING</span>} />
          <div className="table-scroll">
            <table className="coins-table">
              <thead><tr><th>Coin</th><th>Last Price</th><th>24h Change</th><th>24h Volume</th><th>Signal</th><th></th></tr></thead>
              <tbody id="memeBody"></tbody>
            </table>
          </div>
          <div className="disclaimer">Extended meme coverage — coins with high retail attention and narrative-driven price action. Click any row to load its chart.</div>
        </div>
      </section>
      
      <section className="tab-section" id="tab-bubbles">
        <Guard name="Bubbles"><WhenTab tab="bubbles" prefetch={loadBubbles}><Suspense fallback={<TabLoading />}><BubblesCanvas /></Suspense></WhenTab></Guard>
      </section>
      
      <section className="tab-section" id="tab-analysis">
        <Guard name="Analysis header"><AnalysisHead /></Guard>
        <div className="an-row an-row-top">
          <Guard name="Liquidation heatmap"><WhenTab tab="analysis" preload={loadLiqHeatmap}><Suspense fallback={<TabLoading />}><LiqHeatmap /></Suspense></WhenTab></Guard>
          <Guard name="Key liquidity zones"><LiqZones /></Guard>
        </div>
        <Guard name="Analysis stats"><AnalysisStats /></Guard>
        <div className="an-row an-row-mid">
          <Guard name="Volume profile"><VolumeProfile /></Guard>
          <Guard name="Order flow"><OrderFlow /></Guard>
          <Guard name="Liquidation levels"><LiqLevels /></Guard>
          <Guard name="Top zones"><TopZones /></Guard>
        </div>
        <div className="an-row an-row-low">
          <Guard name="Multi-timeframe"><MultiTf /></Guard>
          <Guard name="AI analysis"><AiAnalysis /></Guard>
          <Guard name="Analysis tools"><AnQuickTools /></Guard>
        </div>
        {/* The engine still writes these; kept for its writes, not shown. */}
        <div className="an-legacy" hidden>
        <div className="card">
          <div className="sec-head"><div className="sec-title">Liquidation Heat Zones</div><span className="badge b-amber" id="liqSym">BTCUSDT</span></div>
          <div className="metric-grid" style={{ 'marginBottom': '13px' }}>
            <div className="metric"><div className="ml"><span>Open Interest (notional)</span></div><div className="mv" id="liqOI">—</div><div className="ms">USD · perpetual futures</div></div>
            <div className="metric"><div className="ml"><span>Mark Price</span></div><div className="mv" id="liqMark">—</div><div className="ms" id="liqMarkSrc">fapi premium index</div></div>
            <div className="metric"><div className="ml"><span>ATR (14×15m)</span></div><div className="mv" id="liqATR">—</div><div className="ms">average true range</div></div>
            <div className="metric"><div className="ml"><span>Support Distance</span></div><div className="mv" style={{ 'fontSize': '15px' }} id="liqLev">—</div><div className="ms">distance to major support</div></div>
          </div>
          <div className="liq-zones">
            <div className="liq-zone">
              <div className="liq-zh"><span className="badge b-red">SHORT LIQUIDATION CLUSTER</span><span className="fc-note" style={{ 'margin': '0' }}>above swing high</span></div>
              <div className="liq-range" id="liqShortRange">—</div>
              <div className="liq-bar"><i id="liqShortBar" style={{ 'width': '100%', 'background': 'linear-gradient(90deg,rgba(255,23,68,.15),var(--red))' }}></i></div>
              <div className="liq-est" id="liqShortEst">estimated magnet: —</div>
            </div>
            <div className="liq-zone">
              <div className="liq-zh"><span className="badge b-green">LONG LIQUIDATION CLUSTER</span><span className="fc-note" style={{ 'margin': '0' }}>below swing low</span></div>
              <div className="liq-range" id="liqLongRange">—</div>
              <div className="liq-bar"><i id="liqLongBar" style={{ 'width': '100%', 'background': 'linear-gradient(90deg,var(--green),rgba(0,230,118,.15))' }}></i></div>
              <div className="liq-est" id="liqLongEst">estimated magnet: —</div>
            </div>
          </div>
          <div className="disclaimer">Zones are heuristic estimates derived from swing structure + ATR offsets applied to open interest — Binance does not expose public liquidation heatmaps on REST. Treat magnitudes as directional intuition only.</div>
        </div>
        <div className="card">
          <div className="sec-head"><div className="sec-title">Volume Profile</div><span className="badge b-cyan" id="vpSym">BTCUSDT · 96 BARS</span></div>
          <div id="vpList"></div>
          <div className="fc-note">Distribution of traded volume across price bins over the last 96 × 15m candles. ★ POC = Point of Control (highest-volume node) — historically acts as a magnet price.</div>
        </div>
        </div>
      </section>

      <section className="tab-section" id="tab-neuralnet">
        <Guard name="Neural dashboard"><WhenTab tab="neuralnet" preload={loadNeuralNet}><Suspense fallback={<TabLoading />}><NeuralDashboard /></Suspense></WhenTab></Guard>
      </section>

      <section className="tab-section" id="tab-selflearn">
        <Guard name="Learning lab"><WhenTab tab="selflearn" preload={loadLab}><Suspense fallback={<TabLoading />}><LearningLab /></Suspense></WhenTab></Guard>
      </section>
      
      <section className="tab-section" id="tab-news">
        {/* 1 — breaking, 2 — economic calendar, 3 — news */}
        <div className="breaking-box" id="breakingBox" style={{ 'display': 'none' }}>
          <div className="sec-head" style={{ 'marginBottom': '6px' }}><div className="sec-title" style={{ 'color': 'var(--red)' }}>Breaking</div><span className="bb-live">LIVE WIRE</span></div>
          <div id="breakingList"></div>
        </div>

        <Guard name="Economic calendar"><WhenTab tab="news" preload={loadCalendar}><Suspense fallback={<TabLoading />}><EconomicCalendar /></Suspense></WhenTab></Guard>

        <div className="news-grid">
          <div className="card">
            <div className="sec-head"><div className="sec-title">Latest Crypto News</div><span className="badge b-cyan" id="newsCount">—</span></div>
            <div className="news-toolbar">
              <input type="text" id="newsSearch" className="news-search" placeholder="🔍 Search news…" autoComplete="off" />
              <button className="news-src-clear" id="newsSrcClear" style={{ 'display': 'none' }} title="Clear source filter">✕ <span id="newsSrcName"></span></button>
            </div>
            <div className="news-sent-row" id="newsSentRow" style={{ 'display': 'none' }}>
              <div className="ns-gauge-wrap"><div className="ns-gauge" id="newsSentGauge"><div className="ns-gauge-fill" id="newsSentFill"></div></div><span className="ns-gauge-lbl" id="newsSentLbl">Neutral</span></div>
              <span className="ns-count" id="newsSentCount"></span>
            </div>
            <div className="news-src-strip" id="newsSrcStrip"></div>
            <div className="news-src-strip" id="newsCoinStrip"></div>
            <div id="newsList"><div className="fc-note">Loading live feed…</div></div>
            <button className="news-more" id="newsMore" style={{ 'display': 'none' }}>Load more stories</button>
          </div>
          <div className="card">
            <div className="sec-head">
              <div className="sec-title">Trending Coins</div>
              <span className="badge b-purple">IN THE NEWS</span>
            </div>
            <div className="tc-note">Ranked by how many stories in the feed name each coin — tap one to filter.</div>
            <div id="trendingList"><div className="fc-note">Loading trends…</div></div>
          </div>
        </div>
      </section>

      <section className="tab-section" id="tab-settings">
        <DashHead zone="analytics" name="Settings" sub="Learn how every tool and model works, check data sources, and change the look" />
        <Guard name="Settings"><WhenTab tab="settings" preload={loadSettings}><Suspense fallback={<TabLoading />}><SettingsPage /></Suspense></WhenTab></Guard>
      </section>

      <section className="tab-section" id="tab-pro">
        <div className="pro-frame">
          <iframe ref={proRef} id="proFrame" title="Pro Terminal" aria-label="Embedded Pro Terminal (order book, tape, liquidations, cross-exchange, structure, futures, alerts, news)"></iframe>
        </div>
      </section>

      </main>
      <Footer />
      </div>
      
      <div className="toast" id="toast"></div>

      <Guard name="Radar AI"><Suspense fallback={null}><AiAssistant /></Suspense></Guard>
      <Guard name="Tour"><Suspense fallback={null}><OnboardingTour /></Suspense></Guard>
      
      <AlertsModal />
      
      <div className="modal-overlay" id="thModal" role="dialog" aria-modal="true" aria-label="Color themes" onClick={(e) => { if(e.target=== e.currentTarget)w.closeModal('thModal') }}>
        <div className="modal-box" style={{ 'maxWidth': '560px' }}>
          <div className="modal-head">
            <div>Color Themes</div>
            <button className="modal-x" aria-label="Close color themes" onClick={() => { w.closeModal('thModal') }}>X</button>
          </div>
          <div className="modal-body">
            <div style={{ 'fontSize': '12px', 'color': 'var(--muted)', 'marginBottom': '4px' }}>Pick a color combo — the whole interface (with dark &amp; light) follows. Your choice is saved automatically.</div>
            <div className="pal-grid" id="palGrid"></div>
          </div>
        </div>
      </div>
      
      
      

    </>
  )
}
