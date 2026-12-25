// The landing page: seven tiles, one thing each — price, signals, book
// quality, movers, liquidations, sentiment, headlines — plus a slim Pro Desk
// strip, every one with a link to the page that owns the subject. What used
// to be here as well (cross-exchange, watchlist, market overview) lives on
// its owner page only, so the same figure is never on two screens at once.
//
// Every widget reads the live state the full sections already keep, so they
// cost no extra requests. The one that needs data nobody else fetches (Fear &
// Greed history) comes from features/home/homeData, cached and throttled.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { state } from '../services/store'
import { signalData } from '../features/signals'
import { bookMetrics, fmtUsd, liquidityScore } from '../features/charts/sidePanels/metrics'
import { isSynthetic } from '../services/syntheticSymbol'
import { binancePerpOf, isInstrument } from '../constants/instruments'
import { latestNews, newsLoadPhase, retryNews } from '../features/news/newsFeed'
import { baseOf } from '../utils/coins'
import { cfmt, pfmt } from '../utils/format'
import { useTick } from './useTick'
import { AreaChart, PairBars } from './home/charts'
import { HomeIcon } from './home/icons'
import type { HomeIconId } from './home/icons'
import { Empty as EmptyState, ErrorState } from './common/State'
import { fgHistoryFailed, getFgHistory, getFgToday, getSeries, refreshFgHistory, refreshSeries, retryFgHistory } from '../features/home/homeData'
import { deepObFailed, fetchDeepOB } from '../features/advanced/advancedData'
import { openProSection } from '../features/home/openPro'
import { CoinBadge } from './common/CoinBadge'
import { TileSkeleton } from './home/Skeleton'
// Small: its fetchers import the Pro Desk parsers lazily (features/home/proSnapshot).
// Loaded when its deferred tile comes near the viewport, not with the first screen.
const ProSnapshotTile = lazy(() => import('./home/ProSnapshotTile').then((m) => ({ default: m.ProSnapshotTile })))

const w = window as unknown as { switchTab?: (t: string) => void; setSymbol?: (s: string) => void }
const go = (tab: string) => w.switchTab?.(tab)
const open = (sym: string, tab = 'radar') => {
  w.setSymbol?.(sym)
  go(tab)
}

function Arrow() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M5 12h13M12.5 5.5 19 12l-6.5 6.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Whether a tile's body is built now, or once the tile is near the viewport.
 *
 * The dashboard is the first screen, but on a phone (one column, index.css
 * `.dash-grid` at 760px) only the first few tiles are on it: the rest start
 * well below the fold, and each one's body — a table, a chart, a list — was
 * built before the first paint for nobody. On a wide screen the grid is three
 * rows and all of it is on the first screen, so nothing is deferred there.
 * In one column a tile marked `defer` renders its shell (card, header, link —
 * so the column keeps its shape) and builds its body when it scrolls within a
 * screen of the viewport, or at the browser's first idle moment after start,
 * whichever comes first. Nothing is measured: a layout read here would force
 * the first layout early, which is the cost this is meant to avoid.
 */
const ONE_COLUMN = '(max-width:760px)'
function useNearViewport(ref: RefObject<HTMLElement | null>, defer: boolean): boolean {
  const [near, setNear] = useState(
    () =>
      !defer ||
      typeof window === 'undefined' ||
      typeof IntersectionObserver === 'undefined' ||
      !window.matchMedia ||
      !window.matchMedia(ONE_COLUMN).matches,
  )
  useEffect(() => {
    if (near) return
    const el = ref.current
    if (!el) {
      setNear(true)
      return
    }
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    const show = () => setNear(true)
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) show()
      },
      { rootMargin: '100% 0px' },
    )
    io.observe(el)
    let idle = 0
    const t = setTimeout(() => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(show, { timeout: 8000 })
      else show()
    }, 2500)
    return () => {
      io.disconnect()
      clearTimeout(t)
      if (idle && w.cancelIdleCallback) w.cancelIdleCallback(idle)
    }
  }, [near, ref])
  return near
}

/** One dashboard card: an icon, a title, a link through, and its content. */
function Tile({
  title,
  icon,
  tab,
  cta,
  onOpen,
  area,
  defer,
  children,
}: {
  title: string
  icon: HomeIconId | ReactNode
  tab?: string
  cta?: string
  /** Replaces the plain tab switch (e.g. a Pro Desk section). */
  onOpen?: () => void
  /** Grid slot, see .dash-grid in index.css. */
  area: string
  /** Below the fold in one column: build the body when near (useNearViewport). */
  defer?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  const near = useNearViewport(ref, !!defer)
  return (
    <section ref={ref} className={'card dt dt-' + area} aria-label={title}>
      <header className="dt-head">
        <span className="dt-ico">
          {typeof icon === 'string' ? <HomeIcon id={icon as HomeIconId} /> : icon}
        </span>
        <h3 className="dt-title">{title}</h3>
        {cta && (tab || onOpen) && (
          <button type="button" className="dt-cta" onClick={onOpen ?? (() => go(tab as string))}>
            {cta}
            <Arrow />
          </button>
        )}
      </header>
      <div className="dt-body">{near ? children : null}</div>
    </section>
  )
}

/** The tile's "nothing here" text: the shared state with the tile's own class. */
function Empty({ children }: { children: ReactNode }) {
  return <EmptyState className="dt-empty">{children}</EmptyState>
}

const pct = (v: number | undefined) =>
  v == null || !isFinite(v) ? '—' : (v >= 0 ? '+' : '') + v.toFixed(2) + '%'

function ago(t: number, now: number): string {
  const m = Math.max(0, Math.round((now - t) / 60_000))
  if (m < 60) return m + 'm ago'
  const h = Math.round(m / 60)
  return h < 48 ? h + 'h ago' : Math.round(h / 24) + 'd ago'
}

// ---- tiles --------------------------------------------------------------

function PriceTile() {
  const t = state.tickers[state.symbol] as
    { last?: number; pct?: number; high?: number; low?: number; qvol?: number } | undefined
  const closes = (state.candles as Array<{ c: number }>).slice(-96).map((c) => c.c)
  if (!t || !t.last) return <TileSkeleton shape="price">Waiting for the first tick…</TileSkeleton>
  const up = (t.pct ?? 0) >= 0
  return (
    <div className="pt">
      <div className="pt-price">
        <b>${pfmt(t.last)}</b>
        <span className={up ? 'up' : 'dn'}>
          {pct(t.pct)} <small>(24h)</small>
        </span>
      </div>
      <div className="pt-row">
        <div className="pt-spark">
          <AreaChart values={closes} height={48} />
        </div>
        <dl className="dt-kv">
          <dt>24h Low</dt>
          <dd>{t.low ? '$' + pfmt(t.low) : '—'}</dd>
          <dt>24h High</dt>
          <dd>{t.high ? '$' + pfmt(t.high) : '—'}</dd>
          <dt>Volume</dt>
          <dd>{t.qvol ? cfmt(t.qvol) : '—'}</dd>
        </dl>
      </div>
    </div>
  )
}

function SignalsTile() {
  const rows = signalData as Array<{
    sym: string
    score: number
    master: { type: string }
    conv?: { tier: string; agree: number; of: number }
    plan?: { rr: number } | null
  }>
  const top = useMemo(() => {
    const rank: Record<string, number> = { STRONG: 2, MODERATE: 1, WEAK: 0 }
    return rows
      .filter((r) => r.master.type !== 'WAIT')
      .slice()
      .sort(
        (a, b) =>
          (rank[b.conv?.tier ?? ''] || 0) - (rank[a.conv?.tier ?? ''] || 0) ||
          Math.abs(b.score) - Math.abs(a.score),
      )
      .slice(0, 4)
  }, [rows])
  if (!rows.length)
    return (
      <TileSkeleton shape="list" rows={4} stallMs={150_000}>
        Scanner is warming up — it sweeps ten majors every two minutes.
      </TileSkeleton>
    )
  if (!top.length)
    return <Empty>No actionable signal right now. {rows.length} coins all reading flat.</Empty>
  return (
    <ul className="dt-list">
      {top.map((s) => (
        <li key={s.sym}>
          <button type="button" onClick={() => open(s.sym, 'signals')}>
            <CoinBadge size={22} sym={s.sym} />
            <span className="dt-sym">{baseOf(s.sym)}</span>
            <span className={'dt-pill ' + (s.master.type === 'BUY' ? 'up' : 'dn')}>
              {s.master.type}
            </span>
            <span className="dt-meta">
              {s.conv ? s.conv.agree + '/' + s.conv.of + ' TF' : ''}
              {s.plan ? ' · ' + s.plan.rr.toFixed(1) + ':1' : ''}
            </span>
            <b className={s.score > 0 ? 'up' : 'dn'}>
              {s.score > 0 ? '+' : ''}
              {s.score}
            </b>
          </button>
        </li>
      ))}
    </ul>
  )
}

function LiquidityTile() {
  const [, force] = useState(0)
  const deep = state.deepOb as {
    bids: Array<{ price: number; size: number }>
    asks: Array<{ price: number; size: number }>
  } | null
  const tk = state.tickers[state.symbol] as { qvol?: number } | undefined
  const m = deep && deep.bids.length ? bookMetrics(deep.bids, deep.asks) : null
  if (!m && (isSynthetic(state.symbol) || (isInstrument(state.symbol) && !binancePerpOf(state.symbol))))
    return <Empty>No order book on Binance for {baseOf(state.symbol)}.</Empty>
  // The loader (features/advanced fetchDeepOB) failed for this coin: say so
  // and offer to ask again rather than sit on the skeleton.
  if (!m && deepObFailed())
    return (
      <ErrorState className="dt-empty" retry={() => void fetchDeepOB().then(() => force((n) => n + 1))}>
        Order book unavailable.
      </ErrorState>
    )
  if (!m) return <TileSkeleton shape="score">Waiting for the deep order book…</TileSkeleton>
  const sc = liquidityScore(m, tk?.qvol)
  return (
    <>
      <div className="dt-score">
        <b>{sc.value}</b>
        <small>/100</small>
      </div>
      <div className="dt-meter mint">
        <i style={{ width: sc.value + '%' }} />
      </div>
      <dl className="dt-kv">
        <dt>Spread</dt>
        <dd>{m.spreadBps.toFixed(2)} bps</dd>
        <dt>Depth ±1%</dt>
        <dd>${fmtUsd(m.bidDepth1 + m.askDepth1)}</dd>
        <dt>Walls</dt>
        <dd>{m.walls.length || '—'}</dd>
      </dl>
    </>
  )
}

function MoversTile() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 20000)
    return () => clearTimeout(id)
  }, [])
  const tickers = state.tickers as Record<string, { last?: number; pct?: number }>
  // The engine mutates `tickers` in place, so a memo on it would never refresh.
  const rows = Object.keys(tickers)
    .map((sym) => ({ sym, ...tickers[sym] }))
    .filter((r) => typeof r.pct === 'number' && r.last)
    .sort((a, b) => Math.abs(b.pct as number) - Math.abs(a.pct as number))
    .slice(0, 5)
  if (!rows.length && slow)
    return (
      <ErrorState className="dt-empty" retry={() => location.reload()} retryLabel="Reload">
        Market data hasn't arrived yet. The live feed may be blocked or offline.
      </ErrorState>
    )
  if (!rows.length)
    return (
      <TileSkeleton shape="list" rows={5}>
        Loading the tracked set…
      </TileSkeleton>
    )
  return (
    <ul className="dt-list dense">
      {rows.map((r) => (
        <li key={r.sym}>
          <button type="button" onClick={() => open(r.sym)}>
            <span className="dt-sym">{baseOf(r.sym)}</span>
            <span className="dt-meta mono">{pfmt(r.last as number)}</span>
            <b className={(r.pct as number) >= 0 ? 'up' : 'dn'}>{pct(r.pct)}</b>
          </button>
        </li>
      ))}
    </ul>
  )
}

function LiquidationsTile({ now }: { now: number }) {
  const liqs =
    (state.liqs as Array<{ side: string; price: number; qty: number; ts: number }> | null) ?? []
  if (!liqs.length)
    return (
      <TileSkeleton shape="bars" still>
        No forced orders yet — listening live
      </TileSkeleton>
    )
  // Last hour in 12 five-minute buckets. A SELL forceOrder closes a long.
  const B = 12
  const step = 5 * 60_000
  const buckets = Array.from({ length: B }, () => ({ long: 0, short: 0 }))
  let longs = 0
  let shorts = 0
  for (const l of liqs) {
    const age = now - l.ts
    if (age < 0 || age >= B * step) continue
    const usd = l.price * l.qty
    const b = buckets[B - 1 - Math.floor(age / step)]
    if (l.side === 'SELL') {
      b.long += usd
      longs += usd
    } else {
      b.short += usd
      shorts += usd
    }
  }
  return (
    <div className="lq">
      <PairBars buckets={buckets} />
      <dl className="lq-tot">
        <dt className="up">Shorts</dt>
        <dd>{cfmt(shorts)}</dd>
        <dt className="dn">Longs</dt>
        <dd>{cfmt(longs)}</dd>
      </dl>
    </div>
  )
}

function SentimentTile() {
  const [, force] = useState(0)
  // Today's reading: the header's (marketData.fetchFG), or the newest row of
  // the dashboard's own history download when that landed first.
  const fg = (state.fg as { value?: string | number; value_classification?: string } | null) ?? getFgToday()
  const hist = getFgHistory()
  if ((!fg || fg.value == null) && fgHistoryFailed())
    return (
      <ErrorState className="dt-empty" retry={() => void retryFgHistory().then(() => force((n) => n + 1))}>
        Sentiment index unavailable.
      </ErrorState>
    )
  if (!fg || fg.value == null)
    return (
      <TileSkeleton shape="score" rows={1}>
        Fetching the sentiment index…
      </TileSkeleton>
    )
  const v = Number(fg.value)
  return (
    <div className="st">
      <div className="st-now">
        <div className="dt-score">
          <b>{v}</b>
          <small>/100</small>
        </div>
        <div className="dt-meter fire">
          <i style={{ width: v + '%' }} />
        </div>
        <span className={'st-cls ' + (v >= 55 ? 'up' : v <= 45 ? 'dn' : '')}>
          {fg.value_classification || 'Fear & Greed'}
        </span>
      </div>
      <div className="st-hist">
        <AreaChart values={hist.map((h) => h.v)} color="var(--primary)" height={74} dot />
        <small>Last {hist.length || 30} days</small>
      </div>
    </div>
  )
}

function NewsTile({ now }: { now: number }) {
  const items = latestNews()
  const phase = newsLoadPhase()
  if (!items.length && phase === 'error')
    return (
      <ErrorState className="dt-empty" retry={retryNews}>
        News unavailable.
      </ErrorState>
    )
  if (!items.length && phase === 'empty')
    return <Empty>No headlines in the feeds right now.</Empty>
  if (!items.length)
    return (
      <TileSkeleton shape="news" rows={4}>
        Loading the wire…
      </TileSkeleton>
    )
  return (
    <ul className="nw">
      {items.slice(0, 4).map((n, i) => (
        <li key={(n.url || '') + i}>
          <a href={n.url} target="_blank" rel="noopener noreferrer">
            <span className="nw-thumb">
              {n.img ? (
                <img
                  src={n.img}
                  alt=""
                  width={48}
                  height={40}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <HomeIcon id="news" />
              )}
            </span>
            <span className="nw-text">
              <b>{n.title}</b>
              <small>
                <i style={{ color: n.color }}>{n.src}</i> · {ago(n.time, now)}
              </small>
            </span>
            <span className={'nw-tag ' + n.sent}>
              {n.sent === 'pos' ? 'Bullish' : n.sent === 'neg' ? 'Bearish' : 'Neutral'}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

// Four shortcuts, to pages no tile above already links to.
const LINKS: Array<{ label: string; tab: string; icon: HomeIconId }> = [
  { label: 'Liquidity Heatmap', tab: 'analysis', icon: 'heatmap' },
  { label: 'Bubbles', tab: 'bubbles', icon: 'bubbles' },
  { label: 'Pro Desk', tab: 'pro', icon: 'pro' },
  { label: 'Economic Calendar', tab: 'news', icon: 'calendar' },
]

/** The Home header: title, tagline, and a live 7-day BTC ridge behind it. */
export function HomeHero() {
  const [, force] = useState(0)
  useEffect(() => {
    let alive = true
    void refreshSeries('BTCUSDT', '1W').then(() => alive && force((n) => n + 1))
    return () => {
      alive = false
    }
  }, [])
  const ridge = getSeries('BTCUSDT', '1W').map((p) => p[1])
  return (
    <div className="home-hero">
      <span className="home-hero-ico">
        <HomeIcon id="radar" size={30} />
      </span>
      <div className="home-hero-txt">
        <h1>Dashboard</h1>
        <p>Every section at a glance — open one to go deeper</p>
      </div>
      <p className="home-hero-tag">
        “Better Analysis <Arrow /> Better Decisions <Arrow /> Better Trades”
      </p>
      <div className="home-hero-art" aria-hidden="true">
        <AreaChart values={ridge} color="var(--primary)" height={70} className="home-hero-ridge" />
      </div>
    </div>
  )
}

export function HomeDashboard() {
  const now = useTick(2000, ['home'])
  useEffect(() => {
    void refreshFgHistory()
  }, [now])

  return (
    <>
      <div className="dash-grid">
        <Tile
          area="price"
          title={baseOf(state.symbol) + ' Price'}
          icon={<CoinBadge sym={state.symbol} size={26} />}
          tab="radar"
          cta="Overview"
        >
          <PriceTile />
        </Tile>
        <Tile area="signals" title="Top Signals" icon="signals" tab="signals" cta="Scanner">
          <SignalsTile />
        </Tile>
        <Tile area="liquidity" title="Liquidity" icon="liquidity" tab="radar" cta="Order book">
          <LiquidityTile />
        </Tile>
        {/* In one column the three tiles above fill the first screen; these
            start below it and are built as they come near (Tile `defer`). */}
        <Tile area="movers" title="Biggest Movers" icon="movers" tab="market" cta="Market" defer>
          <MoversTile />
        </Tile>
        <Tile
          area="liqs"
          title="Liquidations 1h"
          icon="liqs"
          cta="Liq. map"
          onOpen={() => openProSection('liqmap')}
          defer
        >
          <LiquidationsTile now={now} />
        </Tile>
        <Tile area="sentiment" title="Sentiment" icon="sentiment" tab="radar" cta="Index" defer>
          <SentimentTile />
        </Tile>
        <Tile area="news" title="Headlines" icon="news" tab="news" cta="News" defer>
          <NewsTile now={now} />
        </Tile>
        <Tile area="pro" title="Pro Snapshot" icon="pro" tab="pro" cta="Pro Desk" defer>
          <Suspense fallback={null}>
            <ProSnapshotTile />
          </Suspense>
        </Tile>
      </div>
      <nav className="quick-links" aria-label="Shortcuts">
        {LINKS.map((l) => (
          <button key={l.label} type="button" onClick={() => go(l.tab)}>
            <HomeIcon id={l.icon} size={17} />
            {l.label}
          </button>
        ))}
        <span className="quick-motto">
          <HomeIcon id="overview" size={17} />
          Trade with Data, Not Emotions
        </span>
      </nav>
    </>
  )
}
