// The Radar tab, laid out after the owner's reference design: a hero with
// the focused coin, a strip of derivatives metrics, the chart flanked by key
// levels and quick stats, then the paper-trade summary, the direction model,
// multi-timeframe analysis and a market watch table.
//
// Every figure is read from live state the engine already keeps (tickers,
// candles, funding, open interest, long/short, fear & greed, the ML model,
// multi-timeframe confluence and the paper-trade ledger). Nothing here is
// estimated for show: where the app has no data for a reference element, the
// element says what it does have instead.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { state } from '../../services/store'
import { COINS } from '../../constants/market'
import { coinMeta, venueOf } from '../../utils/coins'
import { cfmt, pfmt } from '../../utils/format'
import { calcATR, calcBB, calcMACD, calcRSI } from '../../utils/indicators'
import { useTick } from '../useTick'
import { synthTicker } from '../../services/synthQuote'
import { currentChip } from '../../features/charts/freshness'
import { useFavorites, watchList } from '../../features/favorites/favorites'
import { AreaChart } from '../home/charts'
import { HomeIcon } from '../home/icons'
import type { HomeIconId } from '../home/icons'
import { getSeries, refreshSeries } from '../../features/home/homeData'
import { evidence, pivots } from '../../features/analysis/insights'
import {
  INDICATORS,
  INDICATOR_LABEL,
  consensus,
  getConfluenceRows,
  getConfluenceSymbol,
  confluenceSummary,
  onConfluenceChange,
} from '../../features/analysis/confluence'
import type { ConfluenceRow, IndicatorId, Verdict } from '../../features/analysis/confluence'
import { getMLState, onMLChange, trainForSymbol } from '../../features/ml/store'
import { directionCall, holdoutSummary, plattApply } from '../../features/ml/edge'
import { getOverallStats, onPaperTradingChange } from '../../features/ml/paperTrading'
import {
  getShowConfluence,
  getShowMLPrediction,
  onOverlayTogglesChange,
} from '../../features/charts/overlayToggles'
import { CoinBadge } from '../common/CoinBadge'
import { Loading } from '../common/State'

const w = window as unknown as { switchTab?: (t: string) => void; setSymbol?: (s: string) => void }
const go = (tab: string) => w.switchTab?.(tab)
const open = (sym: string) => w.setSymbol?.(sym)
const pct = (v: number | undefined | null, d = 2) =>
  v == null || !isFinite(v) ? '—' : (v >= 0 ? '+' : '') + v.toFixed(d) + '%'
/** Compact number for indicator readouts: 2 decimals, or 3 significant figures when tiny. */
const short = (v: number) =>
  Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(3)
const RADAR = ['radar']

function useBump(sub: (fn: () => void) => () => void) {
  const [, f] = useState(0)
  useEffect(() => sub(() => f((n) => n + 1)), [sub])
}


function Card({
  title,
  icon,
  right,
  className,
  children,
}: {
  title: string
  icon?: HomeIconId
  right?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={'card rd ' + (className || '')} aria-label={title}>
      <header className="rd-head">
        {icon && <HomeIcon id={icon} size={18} />}
        <h3>{title}</h3>
        {right}
      </header>
      {children}
    </section>
  )
}

type Candle = { t: number; o: number; h: number; l: number; c: number; v: number }
const candles = () => state.candles as Candle[]

// ---- hero ------------------------------------------------------------------

export function RadarHero() {
  useTick(1000, RADAR)
  useBump(onConfluenceChange)
  const sym = state.symbol
  const meta = coinMeta(sym)
  // A ratio / spread has no ticker: its quote comes from its own candles.
  const t = (state.tickers[sym] ?? synthTicker(sym) ?? undefined) as
    { last?: number; pct?: number | null; high?: number; low?: number; qvol?: number } | undefined
  const last = t?.last
  const abs = last && t?.pct != null ? last - last / (1 + t.pct / 100) : null
  const trend = confluenceSummary()
  const up = (t?.pct ?? 0) >= 0
  // Age of the last tick (features/charts/freshness); its one-second ticker
  // also writes #heroAge in place, from the same cached value.
  const chip = currentChip()
  return (
    <section className="card rd-hero" aria-label="Focused market">
      <div className="rd-hero-id">
        {/* Phones show the hero as one row (index.css): a smaller badge there. */}
        <CoinBadge sym={sym} size={typeof window !== 'undefined' && window.matchMedia?.('(max-width:640px)').matches ? 36 : 54} />
        <div>
          <h2>{meta.name}</h2>
          <small>
            {sym} ·{' '}
            {venueOf(sym)
              .replace(/\bSPOT\b/, 'Spot')
              .replace('BINANCE', 'Binance')}
          </small>
        </div>
      </div>
      <div className="rd-hero-price">
        {/* #heroPrice / #heroChg / #heroPct are also written in place by the
            trade tape (engine/app streamCb.onTickerLive), between this
            component's once-a-second renders. */}
        <b id="heroPrice">{last ? '$' + pfmt(last) : '—'}</b>
        <span id="heroChg" className={up ? 'up' : 'dn'}>
          <i id="heroPct">{pct(t?.pct)}</i>{' '}
          {abs != null && (
            <small>
              ({(abs >= 0 ? '+' : '') + (Math.abs(abs) >= 1 ? abs.toFixed(2) : abs.toPrecision(3))})
            </small>
          )}
        </span>
        <span id="heroAge" className={chip.cls}>
          {chip.text}
        </span>
      </div>
      <dl className="rd-hero-stats">
        <div>
          <dt>24h High</dt>
          <dd>{t?.high ? pfmt(t.high) : '—'}</dd>
        </div>
        <div>
          <dt>24h Low</dt>
          <dd>{t?.low ? pfmt(t.low) : '—'}</dd>
        </div>
        <div>
          <dt>Volume (24h)</dt>
          <dd>{t?.qvol ? cfmt(t.qvol).replace('$', '') : '—'}</dd>
        </div>
      </dl>
      <div className="rd-hero-act">
        <span
          className={'rd-trend ' + trend}
          title="Weighted consensus of the multi-timeframe analysis (closed bars)"
        >
          <HomeIcon id="star" size={16} />
          <span>
            <small>Trend</small>
            <b>{trend === 'bull' ? 'Bullish' : trend === 'bear' ? 'Bearish' : 'Neutral'}</b>
          </span>
        </span>
      </div>
    </section>
  )
}

// ---- metrics strip ------------------------------------------------------------

function Gauge({
  value,
  label,
  size = 76,
  text,
}: {
  value: number
  label?: string
  size?: number
  /** Replaces the "nn%" read-out (e.g. "—" when there is no number worth showing). */
  text?: string
}) {
  const r = 30
  const len = Math.PI * 1.5 * r
  const on = (Math.max(0, Math.min(100, value)) / 100) * len
  return (
    <svg className="rd-gauge" width={size} height={size} viewBox="0 0 76 76" aria-hidden="true">
      <circle
        cx="38"
        cy="38"
        r={r}
        className="rd-gauge-track"
        strokeDasharray={`${len} 999`}
        transform="rotate(135 38 38)"
      />
      <circle
        cx="38"
        cy="38"
        r={r}
        className="rd-gauge-fill"
        strokeDasharray={`${on} 999`}
        transform="rotate(135 38 38)"
      />
      {label && (
        <text x="38" y="33" textAnchor="middle" className="rd-gauge-lbl">
          {label}
        </text>
      )}
      <text x="38" y="48" textAnchor="middle" className="rd-gauge-val">
        {text ?? Math.round(value) + '%'}
      </text>
    </svg>
  )
}

function countdown(ms: number): string {
  if (!(ms > 0)) return '—'
  const s = Math.floor(ms / 1000)
  const h = String(Math.floor(s / 3600)).padStart(2, '0')
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
  return h + ':' + m + ':' + String(s % 60).padStart(2, '0')
}

export function RadarMetrics() {
  const now = useTick(1000, RADAR)
  const fr = state.fr as {
    lastFundingRate?: string
    nextFundingTime?: number
    markPrice?: string
  } | null
  const rate = fr?.lastFundingRate != null ? Number(fr.lastFundingRate) * 100 : null
  const oi = state.oi as { openInterest?: string } | null
  const mark =
    Number(fr?.markPrice) ||
    (state.tickers[state.symbol] as { last?: number } | undefined)?.last ||
    0
  const oiUsd = oi?.openInterest ? Number(oi.openInterest) * mark : null
  const hist = (state.oiHist as Array<{ openInterest: string | number }> | null) ?? []
  const oiChg =
    hist.length > 24
      ? (Number(hist[hist.length - 1].openInterest) / Number(hist[hist.length - 25].openInterest) -
          1) *
        100
      : null
  const ls =
    (state.ls as Array<{ longAccount: string | number; shortAccount: string | number }> | null) ??
    []
  const lastLs = ls[ls.length - 1]
  const longP = lastLs ? Number(lastLs.longAccount) * 100 : null
  const fg = state.fg as { value?: string | number; value_classification?: string } | null
  const cs = candles()
  const rets = cs
    .slice(-97)
    .map((c, i, a) => (i ? Math.log(c.c / a[i - 1].c) : 0))
    .slice(1)
  const sd = rets.length > 2 ? Math.sqrt(rets.reduce((s, r) => s + r * r, 0) / rets.length) : null
  const vol = sd != null ? sd * Math.sqrt(rets.length) * 100 : null
  return (
    <div className="rd-metrics">
      <div className="card rd-m">
        <span className="rd-m-h">
          <HomeIcon id="calendar" size={16} />
          Funding Rate
        </span>
        <b className={rate != null && rate < 0 ? 'dn' : 'up'}>
          {rate != null ? (rate >= 0 ? '+' : '') + rate.toFixed(4) + '%' : '—'}
        </b>
        <small>Next: {fr?.nextFundingTime ? countdown(fr.nextFundingTime - now) : '—'}</small>
      </div>
      <div className="card rd-m">
        <span className="rd-m-h">
          <HomeIcon id="liquidity" size={16} />
          Open Interest
        </span>
        <b>{oiUsd ? cfmt(oiUsd) : '—'}</b>
        <small className={oiChg != null && oiChg < 0 ? 'dn' : 'up'}>
          {oiChg != null
            ? pct(oiChg) + ' 24h'
            : 'contracts ' + (oi?.openInterest ? Number(oi.openInterest).toLocaleString() : '—')}
        </small>
      </div>
      <div className="card rd-m">
        <span className="rd-m-h">
          <HomeIcon id="venues" size={16} />
          Long / Short Ratio
        </span>
        <b>{longP != null ? longP.toFixed(1) + ' / ' + (100 - longP).toFixed(1) : '—'}</b>
        <div className="rd-ls" aria-hidden="true">
          <i style={{ width: (longP ?? 50) + '%' }} />
        </div>
        <small>
          <span className="up">Long {longP != null ? longP.toFixed(1) + '%' : '—'}</span>
          <span className="dn">Short {longP != null ? (100 - longP).toFixed(1) + '%' : '—'}</span>
        </small>
      </div>
      <div className="card rd-m rd-m-g">
        <span className="rd-m-h">
          <HomeIcon id="sentiment" size={16} />
          Market Sentiment
        </span>
        <div className="rd-m-gauge">
          {fg?.value != null ? (
            <Gauge value={Number(fg.value)} label={fg.value_classification} size={82} />
          ) : (
            <Loading as="small" />
          )}
        </div>
      </div>
      <div className="card rd-m">
        <span className="rd-m-h">
          <HomeIcon id="overview" size={16} />
          Volatility ({rets.length} bars)
        </span>
        <b>{vol != null ? vol.toFixed(2) + '%' : '—'}</b>
        <AreaChart values={cs.slice(-96).map((c) => c.c)} height={36} color="var(--green)" />
      </div>
    </div>
  )
}

// ---- beside the chart ------------------------------------------------------------

export function RadarSide() {
  useTick(2000, RADAR)
  const p = pivots()
  const cs = candles()
  const closes = cs.map((c) => c.c)
  const enough = closes.length >= 30
  const rsi = enough ? calcRSI(closes) : null
  const macd = enough ? calcMACD(closes) : null
  const bb = enough ? calcBB(closes) : null
  const atr = cs.length > 15 ? calcATR(cs) : null
  const last = closes[closes.length - 1]
  const bbw = bb && bb.mid ? ((bb.up - bb.lo) / bb.mid) * 100 : null
  const atrPct = atr && last ? (atr / last) * 100 : null
  const tag = (txt: string, tone: 'up' | 'dn' | 'mid' | 'dim') => (
    <span className={'rd-tag ' + tone}>{txt}</span>
  )
  const lv = (v: number[]) => v.map((x) => pfmt(x)).join(' / ')
  return (
    <aside className="rd-side">
      <Card title="Key Levels" icon="radar" className="rd-levels">
        {p ? (
          <dl>
            <dt>
              <i className="dot dn" />
              Resistance
            </dt>
            <dd>{lv(p.R)}</dd>
            <dt>
              <i className="dot up" />
              Support
            </dt>
            <dd>{lv(p.S)}</dd>
            <dt>
              <i className="dot" />
              Pivot
            </dt>
            <dd>{pfmt(p.P)}</dd>
          </dl>
        ) : (
          <Loading className="rd-empty">Waiting for the 24h range…</Loading>
        )}
        <small className="rd-foot">Classic floor pivots from the 24h high, low and last</small>
      </Card>
      <Card title="Quick Stats" icon="overview" className="rd-stats">
        <ul>
          <li>
            <span>RSI (14)</span>
            <b>{rsi != null ? rsi.toFixed(1) : '—'}</b>
            {rsi != null &&
              (rsi >= 70
                ? tag('Overbought', 'dn')
                : rsi >= 55
                  ? tag('Bullish', 'up')
                  : rsi <= 30
                    ? tag('Oversold', 'up')
                    : rsi <= 45
                      ? tag('Bearish', 'dn')
                      : tag('Neutral', 'dim'))}
          </li>
          <li>
            <span>MACD</span>
            <b>{macd ? (macd.hist >= 0 ? '+' : '') + short(macd.hist) : '—'}</b>
            {macd && (macd.hist >= 0 ? tag('Bullish', 'up') : tag('Bearish', 'dn'))}
          </li>
          <li>
            <span>BB Width</span>
            <b>{bbw != null ? bbw.toFixed(2) + '%' : '—'}</b>
            {bbw != null &&
              (bbw < 1.5
                ? tag('Squeeze', 'mid')
                : bbw > 5
                  ? tag('Wide', 'mid')
                  : tag('Normal', 'dim'))}
          </li>
          <li>
            <span>ATR (14)</span>
            <b>{atr != null ? short(atr) : '—'}</b>
            {atrPct != null &&
              (atrPct > 1.5
                ? tag('High', 'dn')
                : atrPct > 0.6
                  ? tag('Medium', 'mid')
                  : tag('Low', 'dim'))}
          </li>
        </ul>
      </Card>
    </aside>
  )
}

// ---- below the chart -------------------------------------------------------------

function Spark({ sym }: { sym: string }) {
  const v = getSeries(sym, '1D').map((p) => p[1])
  return <AreaChart values={v} height={28} className="rd-spark" />
}

function TradeSummary() {
  useBump(onPaperTradingChange)
  const s = getOverallStats()
  return (
    <Card title="Trade Summary" icon="overview" className="rd-ts">
      <dl>
        <div>
          <dt>Closed paper trades</dt>
          <dd>{s.count}</dd>
        </div>
        <div>
          <dt>Win rate</dt>
          <dd className={s.winRate >= 0.5 ? 'up' : s.count ? 'dn' : ''}>
            {s.count ? (s.winRate * 100).toFixed(0) + '%' : '—'}
          </dd>
        </div>
        <div>
          <dt>Average trade</dt>
          <dd className={s.avgReturn >= 0 ? 'up' : 'dn'}>
            {s.count ? pct(s.avgReturn * 100) : '—'}
          </dd>
        </div>
        <div>
          <dt>Compounded</dt>
          <dd className={s.totalReturn >= 0 ? 'up' : 'dn'}>
            {s.count ? pct(s.totalReturn * 100) : '—'}
          </dd>
        </div>
      </dl>
    </Card>
  )
}

const when = (t: number | undefined) =>
  t
    ? new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—'
const p1 = (v: number) => (v * 100).toFixed(1) + '%'

function DirectionModel() {
  useBump(onMLChange)
  useBump(onOverlayTogglesChange)
  const ml = getMLState()
  if (!getShowMLPrediction()) return null
  const pred = ml.prediction
  const tr = ml.trained
  // The network's raw P(up), then Platt-calibrated on its own holdout.
  const raw = pred ? (pred.direction === 'up' ? pred.confidence : 1 - pred.confidence) : null
  const pUp = raw != null ? plattApply(tr?.calibration, raw) : null
  const call = tr
    ? directionCall({
        accuracy: tr.backtestAccuracy,
        baseline: tr.baselineAccuracy,
        n: tr.backtestN,
        brier: tr.backtestBrier,
        baseRateBrier: tr.baseRateBrier,
        pUp,
      })
    : null
  const edge = call?.kind === 'edge' ? call : null
  const horizon = tr ? `next ${tr.horizon} bars on ${tr.tf}` : ''
  return (
    <Card
      title="My Direction Model"
      icon="radar"
      className="rd-dm"
      right={
        <span className="rd-head-r">
          <span
            className={'rd-tag ' + (edge ? (edge.side === 'up' ? 'up' : 'dn') : 'dim')}
            title={call && call.kind === 'no-edge' ? 'No edge: ' + call.reason : undefined}
          >
            {ml.status === 'ready'
              ? edge
                ? 'Edge on holdout'
                : 'No edge'
              : ml.status === 'training'
                ? 'Training…'
                : 'Not trained'}
          </span>
          <button type="button" className="rd-link" onClick={() => go('neuralnet')}>
            Details →
          </button>
        </span>
      }
    >
      <p className="rd-sub">
        Neural network trained on this market&apos;s own candles · probabilities, not trade instructions
      </p>
      <div className="rd-dm-body">
        <div className={'rd-dm-ring ' + (edge ? (edge.side === 'up' ? 'up' : 'dn') : 'neutral')}>
          {pred && call ? (
            edge ? (
              <>
                <Gauge
                  value={(edge.side === 'up' ? edge.pUp : 1 - edge.pUp) * 100}
                  label={edge.side === 'up' ? 'P(UP)' : 'P(DOWN)'}
                  size={128}
                />
                <small>{horizon}</small>
                <b className={edge.side === 'up' ? 'up' : 'dn'}>
                  {p1(edge.pUp)} up
                </b>
              </>
            ) : (
              <>
                {/* No P(UP) number here: in this state it would read like a call. */}
                <Gauge value={0} label="NO EDGE" text="—" size={128} />
                <small>{horizon}</small>
                <b className="dim">No edge</b>
                <small className="rd-dm-why">{call.kind === 'no-edge' ? call.reason : ''}</small>
              </>
            )
          ) : (
            <button
              type="button"
              className="rd-cta"
              disabled={ml.status === 'training'}
              onClick={() => void trainForSymbol(state.symbol, state.tf, state.candles as never)}
            >
              {ml.status === 'training' ? 'Training…' : 'Train model'}
            </button>
          )}
        </div>
        <div className="rd-dm-side">
          {tr && (
            <dl className="rd-dm-stats" aria-label="Holdout evidence">
              <div>
                <dt>Holdout hit rate</dt>
                <dd>
                  <b className={tr.backtestAccuracy > tr.baselineAccuracy ? 'up' : 'dn'}>{p1(tr.backtestAccuracy)}</b>{' '}
                  vs {p1(tr.baselineAccuracy)} always-guess · n={tr.backtestN}
                </dd>
              </div>
              <div>
                <dt>Brier score</dt>
                <dd>
                  {tr.backtestBrier != null && tr.baseRateBrier != null ? (
                    <>
                      <b className={tr.backtestBrier < tr.baseRateBrier ? 'up' : 'dn'}>{tr.backtestBrier.toFixed(3)}</b> vs{' '}
                      {tr.baseRateBrier.toFixed(3)} base rate (lower is better)
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div>
                <dt>Calibration</dt>
                <dd>{tr.ece != null ? 'ECE ' + p1(tr.ece) + ' on the holdout' : '—'}</dd>
              </div>
              <div>
                <dt>Holdout window</dt>
                <dd>
                  {when(tr.holdoutFrom)} → {when(tr.holdoutTo)}
                  {tr.bars ? ' · trained on ' + tr.bars + ' bars' : ''}
                </dd>
              </div>
              <div>
                <dt>Last trained</dt>
                <dd>{when(tr.trainedAt)}</dd>
              </div>
            </dl>
          )}
          <div className="rd-dm-ev">
            <h4>Rule checklist</h4>
            <small className="rd-dm-note">Separate rule-based read, not the model&apos;s reasons</small>
            <ul>
              {evidence().map((e) => (
                <li key={e.text} className={e.ok ? 'up' : 'dn'}>
                  <span aria-hidden="true">{e.ok ? '✓' : '✗'}</span>
                  {e.text}
                </li>
              ))}
            </ul>
          </div>
          {tr && (
            <small className="rd-foot">
              {holdoutSummary({
                accuracy: tr.backtestAccuracy,
                baseline: tr.baselineAccuracy,
                n: tr.backtestN,
                brier: tr.backtestBrier,
                baseRateBrier: tr.baseRateBrier,
              })}{' '}
              Not a guarantee. Not financial advice.
            </small>
          )}
        </div>
      </div>
    </Card>
  )
}

const VOTE_CLS = { 1: 'up', 0: 'dim', [-1]: 'dn' } as Record<number, string>
const VOTE_TXT = { 1: '▲', 0: '•', [-1]: '▼' } as Record<number, string>
const verdictTxt = (v: Verdict | null) =>
  v == null ? '…' : v === 'bull' ? 'Bullish' : v === 'bear' ? 'Bearish' : 'Neutral'
const sgn = (v: number, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d)

/** The raw number behind one indicator's vote on one timeframe (cell tooltip). */
function cellTip(k: IndicatorId, r: ConfluenceRow): string {
  switch (k) {
    case 'ema':
      return `EMA20 is ${sgn(r.emaGapPct)}% vs EMA50 (±0.05% counts as flat)`
    case 'price':
      return `Close ${pfmt(r.close)} is ${sgn(r.trendPct)}% from EMA20 (±0.05% counts as flat)`
    case 'macd':
      return `MACD(12,26,9) histogram ${sgn(r.macdHist, 4)}`
    case 'rsi':
      return `RSI(14) ${r.rsi.toFixed(1)} (above 55 bullish, below 45 bearish)`
    case 'st':
      return `SuperTrend(10, 3) ${r.stDir === 1 ? 'up' : 'down'}`
  }
}

function MultiTimeframe() {
  useBump(onConfluenceChange)
  useBump(onOverlayTogglesChange)
  if (!getShowConfluence()) return null
  const rows = getConfluenceRows()
  const c = consensus(rows)
  const sym = getConfluenceSymbol()
  return (
    <Card
      title="Multi-Timeframe Analysis"
      icon="overview"
      className="rd-mtf"
      right={
        <span className="rd-head-r">
          <span
            className={'rd-tag ' + (c.signal === 'bull' ? 'up' : c.signal === 'bear' ? 'dn' : 'dim')}
            title={`A signal needs ${c.need} of ${Math.max(c.loaded, 3)} timeframes to agree`}
          >
            {c.loaded < 3
              ? 'Loading…'
              : c.signal
                ? `${c.signal === 'bull' ? 'Long' : 'Short'} · ${c.signal === 'bull' ? c.bulls : c.bears}/${c.loaded} agree`
                : `No signal · ${Math.max(c.bulls, c.bears)}/${c.loaded} agree`}
          </span>
        </span>
      }
    >
      <p className="rd-sub">
        {sym ? sym.replace(/USDT$/, '') + ' · ' : ''}closed bars only; higher timeframes weigh more
      </p>
      {rows.length ? (
        <div className="table-scroll">
          <table className="rd-mtf-heat">
            <thead>
              <tr>
                <th scope="col">Indicator</th>
                {rows.map((r) => (
                  <th key={r.tf} scope="col" className="mono" title={'Weight ' + Math.round((c.weights[r.tf] ?? 0) * 100) + '%'}>
                    {r.tf === '1d' ? '1D' : r.tf === '1w' ? '1W' : r.tf === '3d' ? '3D' : r.tf}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {INDICATORS.map((k) => (
                <tr key={k}>
                  <th scope="row">{INDICATOR_LABEL[k]}</th>
                  {rows.map((r) => (
                    <td
                      key={r.tf}
                      className={'rd-cell ' + (r.loading ? 'dim' : VOTE_CLS[r.votes[k]])}
                      title={r.loading ? 'Loading…' : r.tf + ': ' + cellTip(k, r)}
                    >
                      {r.loading ? '…' : k === 'rsi' ? r.rsi.toFixed(0) : VOTE_TXT[r.votes[k]]}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="rd-mtf-tf">
                <th scope="row">Timeframe read</th>
                {rows.map((r) => {
                  const v = r.loading ? null : r.verdict
                  return (
                    <td
                      key={r.tf}
                      className={'rd-cell ' + (v === 'bull' ? 'up' : v === 'bear' ? 'dn' : 'dim')}
                      title={
                        r.loading
                          ? 'Loading…'
                          : `Net vote ${sgn(r.score * 5, 0)} of 5 on the bar that opened ${new Date(r.barTime).toLocaleString()}` +
                            (r.forming ? ` · forming bar reads ${verdictTxt(r.forming)} (can still change)` : '')
                      }
                    >
                      {verdictTxt(v)}
                      {r.forming && v && r.forming !== v ? <sup className="rd-forming">*</sup> : null}
                    </td>
                  )
                })}
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <Loading className="rd-empty">Loading timeframes…</Loading>
      )}
      <div className="rd-mtf-cons">
        <span>Weighted consensus</span>
        <span className="rd-mtf-bar" aria-hidden="true">
          <i
            className={c.pct >= 0 ? 'up' : 'dn'}
            style={{ left: c.pct >= 0 ? '50%' : 50 + c.pct / 2 + '%', width: Math.abs(c.pct) / 2 + '%' }}
          />
        </span>
        <b className={c.verdict === 'bull' ? 'up' : c.verdict === 'bear' ? 'dn' : 'dim'}>
          {c.loaded ? sgn(c.pct, 0) + '%' : '—'}
        </b>
      </div>
      <small className="rd-foot">
        ▲ bullish · ▼ bearish · • flat. * the still-forming bar reads differently. The five reads all come from the
        same closes, so they overlap: agreement is one opinion said several ways, not independent confirmation.
      </small>
    </Card>
  )
}

function MarketWatch({ now }: { now: number }) {
  useFavorites()
  const WATCH = watchList()
  const key = WATCH.join()
  useEffect(() => {
    key.split(',').forEach((k) => COINS[k] && void refreshSeries(COINS[k].sym, '1D'))
  }, [now, key])
  return (
    <Card
      title="Market Watch"
      icon="bubbles"
      className="rd-watch"
      right={
        <button type="button" className="rd-link" onClick={() => go('market')}>
          View All →
        </button>
      }
    >
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Symbol</th>
              <th>Price</th>
              <th>24h Change</th>
              <th>Volume</th>
              <th>Trend</th>
              <th aria-label="Open chart" />
            </tr>
          </thead>
          <tbody>
            {WATCH.filter((k) => COINS[k]).map((k, i) => {
              const sym = COINS[k].sym
              const t = state.tickers[sym] as
                { last?: number; pct?: number; qvol?: number } | undefined
              return (
                <tr key={k}>
                  <td className="dim">{i + 1}</td>
                  <td>
                    <span className="rd-coin">
                      <CoinBadge sym={sym} size={20} />
                      {k}
                    </span>
                  </td>
                  <td className="mono">{t?.last ? '$' + pfmt(t.last) : '—'}</td>
                  <td className={'mono ' + ((t?.pct ?? 0) >= 0 ? 'up' : 'dn')}>{pct(t?.pct)}</td>
                  <td className="mono">{t?.qvol ? cfmt(t.qvol).replace('$', '') : '—'}</td>
                  <td className="rd-trendcell">
                    <Spark sym={sym} />
                  </td>
                  <td>
                    <button type="button" className="rd-go" onClick={() => open(sym)}>
                      Chart
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

export function RadarLower() {
  const now = useTick(3000, RADAR)
  return (
    <div className="rd-lower">
      <div className="rd-row rd-row-2">
        <TradeSummary />
        <DirectionModel />
      </div>
      <MultiTimeframe />
      <MarketWatch now={now} />
    </div>
  )
}
