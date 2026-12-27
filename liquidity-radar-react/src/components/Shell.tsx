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
import { LegendToggle } from './chart/LegendToggle'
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
import { NavToggle, Sidebar } from './Sidebar'
// The Market and News bodies (tables the engine fills, the wire) are built
// the first time their tab opens — see components/market/MarketTab and
// components/news/NewsTab for how the engine's writes land once they exist.
import { MarketTab } from './market/MarketTab'
import { Guard } from './ErrorBoundary'
import { HomeDashboard, HomeHero } from './HomeDashboard'
import { RadarHero, RadarLower, RadarMetrics } from './radar/RadarViews'
import { WorkspaceHead } from './charts/ChartsViews'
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
const VolumeProfile = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.VolumeProfile))
const OrderFlow = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.OrderFlow))
const LiqLevels = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.LiqLevels))
const TopZones = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.TopZones))
const AiAnalysis = lazyTabPart('analysis', () => loadAnalysisViews().then((m) => m.AiAnalysis))
import { ClockChip } from './home/ClockChip'
import { HeaderSearch } from './search/HeaderSearch'
import { WhenTab } from './WhenTab'
import { WhenIdle } from './WhenIdle'
const loadSettings = () => import('./SettingsPage')
const loadScreener = () => import('./screener/Screener')
const loadProDesk = () => import('./pro/ProDesk')
const ProDesk = lazy(() => loadProDesk().then((m) => ({ default: m.ProDesk })))
const SettingsPage = lazy(() => loadSettings().then((m) => ({ default: m.SettingsPage })))
const Screener = lazy(() => loadScreener().then((m) => ({ default: m.Screener })))
const AiAssistant = lazy(() => import('./chat/AiAssistant').then((m) => ({ default: m.AiAssistant })))
const OnboardingTour = lazy(() => import('./onboarding/OnboardingTour').then((m) => ({ default: m.OnboardingTour })))
// Accounts / sync outage notice (features/status): fetched on idle, never on first paint.
const StatusBanner = lazy(() => import('./StatusBanner').then((m) => ({ default: m.StatusBanner })))
// The News tab carries the whole news feed module; it loads when the tab opens.
const NewsTab = lazy(() => import('./news/NewsTab').then((m) => ({ default: m.NewsTab })))
import { useEffect } from 'react'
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
      // Load, then start, as two statements: a `.then` chained onto `import()`
      // is folded into Vite's chunk-preload wrapper, where an error thrown by
      // the start would be reported as a failed chunk and reload the page.
      void (async () => {
        const m = await import('../features/selflearn/engine')
        m.startSelfLearning()
      })()
    }, 8000)
    return () => clearTimeout(id)
  }, [])
  return (
    <>
      {/* Tab order follows the screen: skip link, header (hamburger, search,
          account…), then the navigation rail / tab bar, then the page. The
          rail and bar are position:fixed, so their place in the DOM only
          decides focus order. */}
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="top">
        <NavToggle />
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
            <div className="status-pill" id="statusPill" role="status" aria-live="polite"><span className="dot"></span><span id="statusTxt">Try</span></div>
          </div>
        </div>
        {/* Prices change every second: a marquee is announced only on request (implicit aria-live="off"). */}
        <div className="tickerbar" role="marquee" aria-label="Price ticker"><div className="ticker-track" id="tickerTrack"></div></div>
      </header>
      <Sidebar />
      <div className="container">
      <Guard name="Service status"><WhenIdle><Suspense fallback={null}><StatusBanner /></Suspense></WhenIdle></Guard>
      <main id="main" tabIndex={-1}>
      
      <section className="tab-section active" id="tab-home">
        <Guard name="Dashboard hero"><HomeHero /></Guard>
        <Guard name="Dashboard"><HomeDashboard /></Guard>
      </section>

      <section className="tab-section" id="tab-radar">
        <DashHead zone="overview" name="Overview" sub="Live price, derivatives and momentum at a glance" />
        <Guard name="Radar hero"><RadarHero /></Guard>
        <DivergenceBanner />
        <div className="rd-chart-row">
        <div className="chart-host" id="chartHostRadar">
        <div className="card" id="radarChartCard">
          <div className="sec-head">
            <div className="sec-title" id="chartTitle">Price Action · 15m Candles</div>
            {/* TradingView's top toolbar: symbol, intervals, chart type,
                indicators and layout, then replay / snapshot / full screen. */}
            <div className="chart-toolbar tvb" role="toolbar" aria-label="Chart toolbar">
              <CoinPicker keepTab hotkeys />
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
                <LegendToggle />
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
        </div>
        {/* Everything on the Radar tab besides the hero and the chart card is
            built the first time the tab opens: these panels only read live
            state (or, for the liquidations table, are re-rendered by the
            engine's own 1 s poll, which tolerates the missing ids). */}
        {/* The chart comes first, straight under the price header, as on
            TradingView; the stat cards follow it (they pushed it below the
            fold at 900px). */}
        <WhenTab tab="radar">
          <Guard name="Radar metrics"><RadarMetrics /></Guard>

          <Guard name="Radar lower"><RadarLower /></Guard>
        </WhenTab>
        <WhenTab tab="radar" preload={loadRadarPanels}>
          <Guard name="RL policy"><Suspense fallback={<TabLoading />}><RLPolicyPanel /></Suspense></Guard>
        </WhenTab>
        <OBImbalanceGauge />

        <WhenTab tab="radar">
        <DashHead zone="flow" name="Market Flow" sub="Where price differs across venues, and who is being liquidated" />
        <div className="desktop-grid grid-2">
          <div className="card">
            <div className="sec-head"><div className="sec-title">Cross-Exchange Radar</div><span className="badge b-cyan" id="advXexBadge">—</span></div>
            <Guard name="Cross-exchange radar"><Suspense fallback={<TabLoading />}><CrossExchangeTable /></Suspense></Guard>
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
        </WhenTab>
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
        <Guard name="Market"><WhenTab tab="market"><MarketTab /></WhenTab></Guard>
      </section>
      
      <section className="tab-section" id="tab-pro">
        <DashHead zone="analytics" name="Pro Desk" sub="Briefing, derivatives, liquidation map, perp screener, options, whales, heatmaps, macro and trader tools from free public data" />
        <Guard name="Pro Desk"><WhenTab tab="pro" prefetch={loadProDesk}><Suspense fallback={<TabLoading />}><ProDesk /></Suspense></WhenTab></Guard>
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
        <div className="an-row an-row-mid">
          <Guard name="Volume profile"><VolumeProfile /></Guard>
          <Guard name="Order flow"><OrderFlow /></Guard>
          <Guard name="Liquidation levels"><LiqLevels /></Guard>
          <Guard name="Top zones"><TopZones /></Guard>
        </div>
        <Guard name="AI analysis"><AiAnalysis /></Guard>
      </section>

      <section className="tab-section" id="tab-neuralnet">
        <Guard name="Neural dashboard"><WhenTab tab="neuralnet" preload={loadNeuralNet}><Suspense fallback={<TabLoading />}><NeuralDashboard /></Suspense></WhenTab></Guard>
      </section>

      <section className="tab-section" id="tab-selflearn">
        <Guard name="Learning lab"><WhenTab tab="selflearn" preload={loadLab}><Suspense fallback={<TabLoading />}><LearningLab /></Suspense></WhenTab></Guard>
      </section>
      
      <section className="tab-section" id="tab-news">
        <Guard name="News"><WhenTab tab="news"><Suspense fallback={<TabLoading />}><NewsTab /></Suspense></WhenTab></Guard>
      </section>

      <section className="tab-section" id="tab-settings">
        <DashHead zone="analytics" name="Settings" sub="Learn how every tool and model works, check data sources, and change the look" />
        <Guard name="Settings"><WhenTab tab="settings" preload={loadSettings}><Suspense fallback={<TabLoading />}><SettingsPage /></Suspense></WhenTab></Guard>
      </section>

      </main>
      <Footer />
      </div>
      
      <div className="toast" id="toast"></div>

      <Guard name="Radar AI"><WhenIdle><Suspense fallback={null}><AiAssistant /></Suspense></WhenIdle></Guard>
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
