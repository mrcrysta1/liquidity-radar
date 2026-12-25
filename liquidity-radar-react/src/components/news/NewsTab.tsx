// The News tab's body: breaking box, economic calendar, the wire and the
// trending list.
//
// Mounted the first time the tab is opened (Shell wraps it in WhenTab). The
// wire itself (features/news/newsFeed) runs from boot regardless — it keeps
// the cache and the dashboard's headlines — and writes into these ids only
// while they exist; mountNewsUI puts whatever it holds on screen the moment
// the markup is there and wires the search box, the source filter and the
// "load more" button.
import { lazy, Suspense, useEffect } from 'react'
import { Guard } from '../ErrorBoundary'
import { WhenTab } from '../WhenTab'
import { DashHead } from '../DashHead'
import { Loading } from '../common/State'
import { mountNewsUI } from '../../features/news/newsFeed'

const loadCalendar = () => import('./EconomicCalendar')
const EconomicCalendar = lazy(() => loadCalendar().then((m) => ({ default: m.EconomicCalendar })))

export function NewsTab() {
  useEffect(() => {
    mountNewsUI()
  }, [])
  return (
    <>
      <DashHead zone="flow" name="News" sub="Breaking wire, the economic calendar and which coins the stories name" />
      {/* 1 — breaking, 2 — economic calendar, 3 — news */}
      <div className="breaking-box" id="breakingBox" style={{ 'display': 'none' }}>
        <div className="sec-head" style={{ 'marginBottom': '6px' }}><div className="sec-title" style={{ 'color': 'var(--red)' }}>Breaking</div><span className="bb-live">LIVE WIRE</span></div>
        <div id="breakingList"></div>
      </div>

      <Guard name="Economic calendar"><WhenTab tab="news" preload={loadCalendar}><Suspense fallback={<Loading className="tab-loading" />}><EconomicCalendar /></Suspense></WhenTab></Guard>

      <div className="news-grid">
        <div className="card">
          <div className="sec-head"><div className="sec-title">Latest Crypto News</div><span className="badge b-cyan" id="newsCount">—</span></div>
          <div className="news-toolbar">
            <input type="text" id="newsSearch" className="news-search" placeholder="🔍 Search news…" aria-label="Search news" autoComplete="off" />
            <button className="news-src-clear" id="newsSrcClear" style={{ 'display': 'none' }} title="Clear source filter">✕ <span id="newsSrcName"></span></button>
          </div>
          <div className="news-sent-row" id="newsSentRow" style={{ 'display': 'none' }}>
            <div className="ns-gauge-wrap"><div className="ns-gauge" id="newsSentGauge"><div className="ns-gauge-fill" id="newsSentFill"></div></div><span className="ns-gauge-lbl" id="newsSentLbl">Neutral</span></div>
            <span className="ns-count" id="newsSentCount"></span>
          </div>
          <div className="news-src-strip" id="newsSrcStrip"></div>
          <div className="news-src-strip" id="newsCoinStrip"></div>
          <div id="newsList"><Loading className="fc-note">Loading live feed…</Loading></div>
          <button className="news-more" id="newsMore" style={{ 'display': 'none' }}>Load more stories</button>
        </div>
        <div className="card">
          <div className="sec-head">
            <div className="sec-title">Trending Coins</div>
            <span className="badge b-purple">IN THE NEWS</span>
          </div>
          <div className="tc-note">Ranked by how many stories in the feed name each coin — tap one to filter.</div>
          <div id="trendingList"><Loading className="fc-note">Loading trends…</Loading></div>
        </div>
      </div>
    </>
  )
}
