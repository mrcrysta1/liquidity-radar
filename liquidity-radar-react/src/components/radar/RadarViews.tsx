// The Radar tab: a hero with the focused coin, the chart at full width, a
// strip of derivatives metrics, then the direction model's headline and the
// multi-timeframe analysis (this page owns both). Key levels and quick stats
// moved into the chart's own rail (Structure / Chart Intelligence), the
// watchlist to the Market tab and the paper-trade summary to Self Learning,
// so nothing here repeats another page.
//
// Every figure is read from live state the engine already keeps (tickers,
// candles, funding, open interest, long/short, fear & greed, the ML model
// and multi-timeframe confluence). Nothing here is estimated for show: where
// the app has no data for a reference element, the element says what it
// does have instead.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { state } from '../../services/store'
import { coinMeta, venueOf } from '../../utils/coins'
import { cfmt, pfmt } from '../../utils/format'
import { useTick } from '../useTick'
import { synthTicker } from '../../services/synthQuote'
import { currentChip } from '../../features/charts/freshness'
import { AreaChart } from '../home/charts'
import { HomeIcon } from '../home/icons'
import type { HomeIconId } from '../home/icons'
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
import {
  getShowConfluence,
  getShowMLPrediction,
  onOverlayTogglesChange,
} from '../../features/charts/overlayToggles'
import { CoinBadge } from '../common/CoinBadge'
import { Loading } from '../common/State'

const w = window as unknown as { switchTab?: (t: string) => void; setSymbol?: (s: string) => void }
const go = (tab: string) => w.switchTab?.(tab)
const pct = (v: number | undefined | null, d = 2) =>
  v == null || !isFinite(v) ? '—' : (v >= 0 ? '+' : '') + v.toFixed(d) + '%'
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

// ---- below the chart -------------------------------------------------------------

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
        {tr && (
          <small className="rd-foot rd-dm-foot">
            {holdoutSummary({
              accuracy: tr.backtestAccuracy,
              baseline: tr.baselineAccuracy,
              n: tr.backtestN,
              brier: tr.backtestBrier,
              baseRateBrier: tr.baseRateBrier,
            })}{' '}
            Not a guarantee. Not financial advice. Calibration, the holdout window and the rule checklist are
            under Details.
          </small>
        )}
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

export function RadarLower() {
  return (
    <div className="rd-lower">
      <DirectionModel />
      <MultiTimeframe />
    </div>
  )
}
