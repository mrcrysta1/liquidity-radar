// Live bid/ask imbalance strip on the deep local order book
// (features/orderbook/bookSignals): (bids − asks) / (bids + asks) in USD
// within the chosen band of mid (±0.5 / 1 / 2 / 5 %), EMA-smoothed, with
// young liquidity and outsized single levels filtered out (anti-spoof), and
// a sparkline of the last five minutes. Until the deep book is live it falls
// back to the REST / stream book and says so.
import { useEffect, useState } from 'react'
import { state } from '../../services/store'
import { getActiveTab } from '../../features/actions/userActions'
import { bookMetrics } from '../../features/charts/sidePanels/metrics'
import type { Level } from '../../features/charts/sidePanels/metrics'
import { getShowOBGauge, onOverlayTogglesChange, setShowOBGauge } from '../../features/charts/overlayToggles'
import { getImbalance, initBookSignals } from '../../features/orderbook/bookSignals'
import { IMB_BANDS } from '../../features/orderbook/imbalance'
import { fmtUsd } from '../../utils/format'
import { storageGet, storageSet } from '../../services/storage'

const POLL_MS = 500
const BAND_KEY = 'lr-obBand'
const bandLabel = (b: number): string => '±' + +(b * 100).toFixed(1) + '%'

interface Read {
  ratio: number
  raw: number
  /** Everything resting in the band (USD). */
  bidUsd: number
  askUsd: number
  /** What the filtered read counted. */
  fBidUsd: number
  fAskUsd: number
  partial: boolean
  deep: boolean
  market: string
  spark: number[]
}

function toLevels(rows: number[][] | undefined): Level[] {
  if (!rows) return []
  return rows.map((r) => ({ price: r[0], size: r[1] }))
}

function readNow(band: number): Read | null {
  const r = getImbalance()
  const i = IMB_BANDS.indexOf(band as (typeof IMB_BANDS)[number])
  if (r && i >= 0 && r.bands[i]) {
    const b = r.bands[i]
    return {
      ratio: b.ema,
      raw: b.raw,
      bidUsd: b.rawBidUsd,
      askUsd: b.rawAskUsd,
      fBidUsd: b.bidUsd,
      fAskUsd: b.askUsd,
      partial: b.partial,
      deep: true,
      market: r.market,
      spark: r.history.map((p) => p.v[i]),
    }
  }
  // Fallback: the 500-level REST book, else the stream's top levels.
  const deep = state.deepOb
  const ob = state.ob as { bids: number[][]; asks: number[][] } | null
  const m =
    deep && deep.bids.length
      ? bookMetrics(deep.bids, deep.asks, band)
      : ob
        ? bookMetrics(toLevels(ob.bids), toLevels(ob.asks), band)
        : null
  if (!m) return null
  return {
    ratio: m.imbalance1,
    raw: m.imbalance1,
    bidUsd: m.bidDepth1,
    askUsd: m.askDepth1,
    fBidUsd: m.bidDepth1,
    fAskUsd: m.askDepth1,
    partial: true,
    deep: false,
    market: '',
    spark: [],
  }
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const W = 90
  const H = 22
  const pts = values.map((v, i) => (i / (values.length - 1)) * W + ',' + ((1 - (v + 1) / 2) * H).toFixed(1)).join(' ')
  const last = values[values.length - 1]
  return (
    <svg className="ob-spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--border2)" strokeDasharray="2 3" />
      <polyline points={pts} fill="none" stroke={last >= 0 ? 'var(--green)' : 'var(--red)'} strokeWidth="1.4" />
    </svg>
  )
}

export function OBImbalanceGauge() {
  const [read, setRead] = useState<Read | null>(null)
  const [show, setShow] = useState(getShowOBGauge())
  const [band, setBandState] = useState<number>(() => {
    const b = storageGet<number>(BAND_KEY, 0.01)
    return (IMB_BANDS as readonly number[]).includes(b) ? b : 0.01
  })
  const setBand = (b: number): void => {
    setBandState(b)
    storageSet(BAND_KEY, b)
  }

  useEffect(() => onOverlayTogglesChange(() => setShow(getShowOBGauge())), [])

  useEffect(() => {
    if (!show) return
    initBookSignals()
    const tick = () => {
      // It lives on the Radar tab: nothing to draw while that is not on screen.
      if (document.hidden || getActiveTab() !== 'radar') return
      setRead(readNow(band))
    }
    tick()
    const id = setInterval(tick, POLL_MS)
    return () => clearInterval(id)
  }, [show, band])

  if (!show) return null
  const imbalance = read ? read.ratio : null
  const pct = imbalance == null ? 50 : ((imbalance + 1) / 2) * 100
  const label =
    imbalance == null
      ? '—'
      : Math.abs(imbalance) < 0.08
        ? 'Balanced'
        : imbalance > 0
          ? 'Bid-heavy'
          : 'Ask-heavy'
  const color = imbalance == null ? 'var(--muted)' : imbalance > 0.08 ? 'var(--green)' : imbalance < -0.08 ? 'var(--red)' : 'var(--muted)'
  const src = !read ? '' : read.deep ? (read.market === 'perp' ? 'perp' : 'spot') + ' book' : 'top of book'
  const title = read
    ? `Bid vs ask USD within ${bandLabel(band)} of mid, ${read.deep ? 'from the deep local order book (' + src + '), smoothed; orders younger than 3 s are left out and no single level counts for more than the band’s 95th percentile or 5% of the band' : 'from the REST / stream book only (the deep book is not live yet)'}.\n` +
      `Bids $${fmtUsd(read.bidUsd)} · Asks $${fmtUsd(read.askUsd)}` +
      (read.deep
        ? ` · unfiltered ${(read.raw * 100).toFixed(0)}%\nCounted after the filters: bids $${fmtUsd(read.fBidUsd)} · asks $${fmtUsd(read.fAskUsd)}`
        : '') +
      (read.partial ? `\nThe book does not reach the full ${bandLabel(band)} band: the read covers what it holds.` : '') +
      '\nA spoofing / absorption read, not a directional signal on its own.'
    : 'Waiting for the order book…'

  return (
    <div
      className="card ob-gauge"
      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', marginBottom: 10, flexWrap: 'wrap' }}
      title={title}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 100 }}>
        <span className="sec-title" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
          Book Imbalance
        </span>
        <span style={{ fontSize: 'var(--text-xs)', color, fontWeight: 700 }}>
          {label}
          {imbalance != null ? ' · ' + (imbalance > 0 ? '+' : '') + (imbalance * 100).toFixed(0) + '%' : ''}
        </span>
      </div>
      <div
        style={{
          flex: 1,
          minWidth: 80,
          height: 8,
          borderRadius: 5,
          background: 'linear-gradient(90deg, rgb(var(--rRGB) / .35), var(--sunk-2) 48%, var(--sunk-2) 52%, rgb(var(--gRGB) / .35))',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -2,
            left: `calc(${pct}% - 5px)`,
            width: 10,
            height: 12,
            borderRadius: 3,
            background: color,
            transition: 'left .25s ease',
          }}
        />
      </div>
      {read && <Spark values={read.spark} />}
      <select
        aria-label="Depth band"
        value={band}
        onChange={(e) => setBand(Number(e.target.value))}
        className="chart-tool-btn"
        style={{ fontSize: 'var(--text-xs)', padding: '2px 4px' }}
        title="Depth band used for the imbalance read"
      >
        {IMB_BANDS.map((b) => (
          <option key={b} value={b}>
            {bandLabel(b)}
          </option>
        ))}
      </select>
      <span className="ob-gauge-usd" style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', textAlign: 'right', whiteSpace: 'nowrap' }}>
        {read ? (
          <>
            <span style={{ color: 'var(--green)' }}>${fmtUsd(read.bidUsd)}</span>
            {' / '}
            <span style={{ color: 'var(--red)' }}>${fmtUsd(read.askUsd)}</span>
            {' · ' + src + (read.partial ? '*' : '')}
          </>
        ) : (
          ''
        )}
      </span>
      <button
        type="button"
        className="chart-tool-btn"
        title="Hide order-book imbalance gauge"
        onClick={() => setShowOBGauge(false)}
      >
        ✕
      </button>
    </div>
  )
}
