// Pro Desk section: Liquidation Map. A CoinGlass-style ESTIMATE of where
// leveraged positions opened recently would be liquidated (from Binance open
// interest, candles and taker flow), plus live liquidations across Binance,
// Bybit and OKX.
import { useMemo, useState } from 'react'
import { useRouteCoin } from '../../../features/pro/shared/proRoute'
import { fmtUsd } from '../../../features/pro/derivatives/derivMath'
import { usePoll } from '../../../features/pro/derivatives/usePoll'
import { fetchMapData, type Period } from '../../../features/pro/liqmap/api'
import { DEFAULT_TIERS, bucketize, buildLevels, fmtPx } from '../../../features/pro/liqmap/mapMath'
import { LiveLiqs } from './LiveLiqs'
import { MapChart } from './MapChart'
import './liqmap.css'

const PRESETS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB']
const RANGES = [5, 10, 20]
const PERIODS: { id: Period; label: string; span: string }[] = [
  { id: '5m', label: '5m', span: '~42h' },
  { id: '15m', label: '15m', span: '~5d' },
]
const LEVS = DEFAULT_TIERS.map((t) => t.lev)
const BUCKETS = 80

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function LiqMapCard({ coin }: { coin: string }) {
  const [period, setPeriod] = useState<Period>('15m')
  const [range, setRange] = useState(10)
  const [weights, setWeights] = useState(() => DEFAULT_TIERS.map((t) => Math.round(t.weight * 100)))
  // New OI lands once per period, so polling faster than ~a period wastes weight.
  const st = usePoll(() => fetchMapData(coin, period), period === '5m' ? 60_000 : 120_000, coin + period)
  const tiers = useMemo(() => LEVS.map((lev, k) => ({ lev, weight: weights[k] })), [weights])

  const view = useMemo(() => {
    if (!st.data) return null
    const levels = buildLevels({ ...st.data, tiers })
    return bucketize(levels, st.data.price, range, BUCKETS, LEVS)
  }, [st.data, tiers, range])

  const wSum = weights.reduce((s, v) => s + (v > 0 ? v : 0), 0)
  const split = st.data?.split
  const splitLabel =
    split === 'accounts' ? 'the account long/short ratio' : split === 'none' ? '50/50 (no ratio data answered)' : 'taker buy/sell volume (account long/short ratio where missing)'

  return (
    <section className="card lm-card">
      <header className="lm-head">
        <h3>
          Liquidation map · {coin}
          <span className="lm-est">ESTIMATE</span>
        </h3>
        <span className="lm-src">Binance openInterestHist · klines · takerlongshortRatio · {period} × 500 · USD</span>
      </header>
      <div className="lm-toolbar">
        <div className="lm-seg" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button key={r} type="button" className={r === range ? 'on' : ''} onClick={() => setRange(r)}>
              ±{r}%
            </button>
          ))}
        </div>
        <div className="lm-seg" role="group" aria-label="History period">
          {PERIODS.map((p) => (
            <button key={p.id} type="button" className={p.id === period ? 'on' : ''} onClick={() => setPeriod(p.id)} title={`500 × ${p.label} ≈ ${p.span}`}>
              {p.label} · {p.span}
            </button>
          ))}
        </div>
        {st.loading ? (
          <span className="lm-status">Loading {coin}…</span>
        ) : st.error && !st.data ? (
          <span className="lm-status lm-err">Couldn't load {coin} from Binance futures — retrying</span>
        ) : st.error ? (
          <span className="lm-status lm-stale">Stale — showing {hhmm(st.at)} data</span>
        ) : (
          <span className="lm-status">Updated {hhmm(st.at)}</span>
        )}
      </div>
      <div className="lm-tiers" aria-label="Leverage mix">
        <span className="lm-label">Leverage mix %</span>
        {LEVS.map((lev, k) => (
          <label key={lev} className="lm-tier">
            <span className={'lm-sw lm-t' + k} aria-hidden="true" />
            {lev}x
            <input
              type="number"
              min={0}
              max={100}
              step={5}
              value={weights[k]}
              aria-label={`${lev}x weight percent`}
              onChange={(e) => {
                const v = Math.max(0, Math.min(100, Number(e.target.value) || 0))
                setWeights((w) => w.map((x, i) => (i === k ? v : x)))
              }}
            />
          </label>
        ))}
        {wSum !== 100 && wSum > 0 && <span className="lm-dim lm-label">scaled to 100%</span>}
        <button type="button" className="pro-tab" onClick={() => setWeights(DEFAULT_TIERS.map((t) => Math.round(t.weight * 100)))}>
          Reset
        </button>
      </div>
      {view && st.data && (
        <>
          {wSum <= 0 ? (
            <div className="lm-status">Give at least one leverage tier a weight.</div>
          ) : (
            <MapChart view={view} tierLevs={LEVS} />
          )}
          <div className="lm-legend">
            <span><i className="lm-key lm-key-long" />Cumulative long liquidations (price falling)</span>
            <span><i className="lm-key lm-key-short" />Cumulative short liquidations (price rising)</span>
          </div>
          <div className="lm-callouts">
            <div className="lm-callout">
              <span className="lm-dim">Biggest cluster above</span>
              {view.above ? (
                <>
                  <b className="pro-up">{fmtPx(view.above.price)}</b>
                  {fmtUsd(view.above.usd)} shorts · +{view.above.distPct.toFixed(2)}%
                </>
              ) : (
                <b className="lm-dim">none in range</b>
              )}
            </div>
            <div className="lm-callout">
              <span className="lm-dim">Biggest cluster below</span>
              {view.below ? (
                <>
                  <b className="pro-down">{fmtPx(view.below.price)}</b>
                  {fmtUsd(view.below.usd)} longs · {view.below.distPct.toFixed(2)}%
                </>
              ) : (
                <b className="lm-dim">none in range</b>
              )}
            </div>
            <div className="lm-callout">
              <span className="lm-dim">Estimated in range</span>
              <b>{fmtUsd(view.totalLong + view.totalShort)}</b>
              <span className="pro-down">{fmtUsd(view.totalLong)} L</span> / <span className="pro-up">{fmtUsd(view.totalShort)} S</span>
              <span className="lm-dim"> · OI {fmtUsd(st.data.oiUsd)}</span>
            </div>
          </div>
        </>
      )}
      <p className="pro-note">
        ESTIMATE, not exchange data — nobody outside an exchange knows where positions sit. Method: for each {period} period in the
        last 500, a rise in Binance open interest (contracts × that candle's typical price) is treated as new positions opened at
        that price, split long/short by {splitLabel}, and spread across the leverage mix above. Liquidation price = entry × (1 −
        1/lev + 0.5%) for longs and entry × (1 + 1/lev − 0.5%) for shorts. A later candle trading through a level removes it; a fall in
        open interest shrinks every level by the same fraction. Binance only; positions older than the window are not counted.
      </p>
    </section>
  )
}

export function LiqMapPanel() {
  // From /pro/liqmap?coin=… when given; picks go back to the address.
  const [coin, setCoin] = useRouteCoin('BTC')
  const [draft, setDraft] = useState('')
  const submit = () => {
    // Plain tickers only: they are dropped straight into API symbols.
    const c = draft.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (c) setCoin(c)
    setDraft('')
  }
  return (
    <div className="lm">
      <div className="lm-picker">
        {PRESETS.map((c) => (
          <button key={c} type="button" className={'pro-tab' + (c === coin ? ' active' : '')} onClick={() => setCoin(c)}>
            {c}
          </button>
        ))}
        <form
          className="lm-form"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Other coin, e.g. LINK" aria-label="Coin ticker" maxLength={12} />
          <button type="submit" className="pro-tab">Go</button>
        </form>
        {!PRESETS.includes(coin) && <span className="lm-cur">Showing {coin}</span>}
      </div>
      <LiqMapCard coin={coin} />
      <LiveLiqs />
    </div>
  )
}
