// Legend for the whale bubbles on the price chart, CoinGlass-style: the size
// tiers as buy/sell circles with their dollar floors (tap one to hide or show
// that tier), the minimum order size, and exactly how much of the tape has
// been scanned — so a quiet stretch of chart is never mistaken for one with
// no whales in it.
import { useEffect, useState, type CSSProperties } from 'react'
import { cfmt } from '../../utils/format'
import {
  WHALE_MULTS,
  canScanFurther,
  getWhaleClusters,
  getWhaleView,
  onWhaleFlowChange,
  scanFurther,
  setWhaleMult,
} from '../../features/whales/whaleFlow'
import { collectorState, whaleLegendCompact } from '../../features/whales/whaleMath'
import { fmtUsdShort, legendRadius, tierOf, tierThresholds } from '../../features/whales/whaleDisplay'
import { getShowWhaleBubbles, onOverlayTogglesChange } from '../../features/charts/overlayToggles'
import {
  CLUSTER_STEPS,
  SIZE_MAX,
  SIZE_MIN,
  getWhaleSettings,
  onWhaleSettingsChange,
  setWhaleSettings,
  toggleWhaleTier,
} from '../../features/whales/whaleSettings'
import { chartPalette } from '../../features/charts/chartPalette'
import { scaleNavSnapshot, subscribeScaleNav } from '../../features/charts/scaleNav'
import { chartDayKey, fmtChartDate } from '../../features/charts/timezone'

// Narrow charts: sit above the zoom/reset buttons (time axis + 8px + button row).
const CHIP_BTN = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  minHeight: 24,
  padding: '0 4px',
  background: 'transparent',
  border: 'none',
  color: 'var(--txt)',
  font: 'inherit',
  fontWeight: 700,
  whiteSpace: 'nowrap',
  cursor: 'pointer',
} as const

function since(t: number): string {
  const hm = fmtChartDate(t, { hour: '2-digit', minute: '2-digit' })
  return chartDayKey(t) === chartDayKey(Date.now())
    ? hm
    : fmtChartDate(t, { month: 'short', day: 'numeric' }) + ' ' + hm
}

/**
 * The size tiers as toggle buttons: a circle half buy-green, half sell-red at
 * the tier's bubble size (capped at `maxR` in the chip), and its dollar floor.
 */
function TierChips({ min, maxR }: { min: number; maxR: number }) {
  const ws = getWhaleSettings()
  const th = tierThresholds(min)
  // The chart's own buy / sell colours (TradingView palette or the theme's).
  const pal = chartPalette()
  const colors = { '--wl-buy': pal.up, '--wl-sell': pal.dn } as CSSProperties
  return (
    <span className="wl-tiers" role="group" aria-label="Bubble size tiers" style={colors}>
      {th.map((usd, i) => {
        const r = Math.min(maxR, legendRadius(i, ws.size))
        const d = Math.ceil(r * 2 + 2)
        const c = d / 2
        const on = ws.tiers[i]
        const label = fmtUsdShort(usd) + (i === th.length - 1 ? '+' : '')
        return (
          <button
            key={i}
            type="button"
            className={'wl-tier' + (on ? '' : ' off')}
            aria-pressed={on}
            title={(on ? 'Hide' : 'Show') + ' orders of ' + label + (i < th.length - 1 ? ' to ' + fmtUsdShort(th[i + 1]) : '')}
            onClick={() => toggleWhaleTier(i)}
          >
            <svg width={d} height={d} aria-hidden="true">
              <path className="wl-half buy" d={`M${c} ${c - r} A${r} ${r} 0 0 0 ${c} ${c + r} Z`} />
              <path className="wl-half sell" d={`M${c} ${c - r} A${r} ${r} 0 0 1 ${c} ${c + r} Z`} />
            </svg>
            {label}
          </button>
        )
      })}
    </span>
  )
}

export function WhaleLegend() {
  const [, force] = useState(0)
  // Clock for the collector-heartbeat check, ticked rather than read in render.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    const a = onWhaleFlowChange(() => force((n) => n + 1))
    const b = onOverlayTogglesChange(() => force((n) => n + 1))
    // Indicator panes sit between the candles and the time axis: follow
    // their height so the legend stays over the price pane.
    const c = subscribeScaleNav(() => force((n) => n + 1))
    const d = onWhaleSettingsChange(() => force((n) => n + 1))
    return () => {
      a()
      b()
      c()
      d()
    }
  }, [])
  const below = scaleNavSnapshot().tsH
  const place = (compact: boolean) => ({ bottom: below + (compact ? 48 : 4) })

  // The full legend covered about 40% of the plot's lower left (candles, the
  // VAH/POC/VAL labels): it starts as a one-line chip everywhere and expands on
  // tap. On a narrow chart the chip is also lifted above the zoom buttons.
  const [chartW, setChartW] = useState(0)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const wrap = document.getElementById('chartWrap')
    if (!wrap || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setChartW(wrap.clientWidth))
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])
  const compact = whaleLegendCompact(chartW)
  // Touch screens keep the zoom bar hidden until the chart is touched, and it
  // then lifts itself over this chip (ScaleNav), so the chip stays low in the
  // corner instead of floating over the middle of the candles.
  const touch = typeof matchMedia === 'function' && matchMedia('(hover:none)').matches

  const v = getWhaleView()
  if (!getShowWhaleBubbles() || !v.auto) return null

  const first = v.coverage.length ? Math.min(...v.coverage.map((c) => c.t0)) : 0
  // Holes under a minute are a reconnect being refilled, not a real gap.
  const cov = v.coverage.slice().sort((x, y) => x.t0 - y.t0)
  let gaps = 0
  for (let i = 1; i < cov.length; i++) if (cov[i].t0 - cov[i - 1].t1 > 60_000) gaps++
  const ws = getWhaleSettings()
  // Bubbles, not raw orders: same-side sweeps within the cluster window count once.
  const th = tierThresholds(v.min)
  const shown = getWhaleClusters(ws.clusterMs).filter((o) => o.usd >= v.min && ws.tiers[tierOf(o.usd, th)]).length
  const mkt = v.market === 'perp' ? 'Perp' : 'Spot'
  // The collector writes a heartbeat every ~10s; two minutes of silence means
  // it stopped. Days of silence is "history unavailable", with no stale date.
  const srv = collectorState(!!v.server, v.serverUpdated, now)
  const stale = srv === 'offline'

  if (!open)
    return (
      <div
        className="whale-legend"
        role="group"
        aria-label="Whale orders legend"
        style={{ ...place(compact && !touch), padding: '2px 6px 2px 4px', maxWidth: 'calc(100% - 90px)', flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <button
          type="button"
          style={CHIP_BTN}
          aria-expanded={false}
          title="Show the whale orders legend"
          onClick={() => setOpen(true)}
        >
          {v.loading ? <i className="wl-spin" aria-hidden="true" /> : null}
          <span>Whales{compact ? '' : ' · ' + mkt}</span>
          {compact ? <span style={{ color: 'var(--dim)' }}>· {shown}</span> : null}
          {/* The collector being down is a small dot here, not a banner. */}
          {stale ? (
            <i
              aria-label="collector offline"
              title={'History collector last seen ' + since(v.serverUpdated)}
              style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--amber)', display: 'inline-block' }}
            />
          ) : null}
        </button>
        {compact ? null : (
          <>
            <TierChips min={v.min} maxR={7} />
            <span className="wl-count" title="Whale orders in the shown tiers (a sweep within the cluster window counts once)">
              {shown}
            </span>
          </>
        )}
      </div>
    )

  return (
    <div
      className="whale-legend"
      role="group"
      aria-label="Whale orders legend"
      style={place(compact)}
    >
      <div className="wl-row">
        <button
          type="button"
          style={{ ...CHIP_BTN, padding: '0 4px', marginLeft: 'auto', order: 9 }}
          aria-expanded={true}
          aria-label="Collapse the whale orders legend"
          title="Collapse"
          onClick={() => setOpen(false)}
        >
          ×
        </button>
        <b className="wl-title" title={'Binance ' + (v.market === 'perp' ? 'USDⓈ-M perpetual' : 'spot') + ' aggTrades'}>
          Whale orders · {mkt}
        </b>
        <span className="wl-key buy">Buy</span>
        <span className="wl-key sell">Sell</span>
        <label className="wl-min">
          <span className="sr-only">Minimum order size</span>
          <select value={v.mult} onChange={(e) => setWhaleMult(Number(e.target.value))}>
            {WHALE_MULTS.map((m) => (
              <option key={m} value={m}>
                ≥ {cfmt(v.auto * m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="wl-row wl-scale">
        <TierChips min={v.min} maxR={compact ? 9 : 14} />
      </div>
      <div className="wl-row wl-opts">
        <label title="Same-side orders fired within this window merge into one sweep bubble (totals are exact sums)">
          <span>Cluster</span>
          <select
            value={ws.clusterMs}
            onChange={(e) => setWhaleSettings({ clusterMs: Number(e.target.value) })}
            aria-label="Cluster window"
          >
            {CLUSTER_STEPS.map((ms) => (
              <option key={ms} value={ms}>
                {ms ? ms + ' ms' : 'Off'}
              </option>
            ))}
          </select>
        </label>
        <label title="Bubble size: scales every tier's circle">
          <span>Size</span>
          <input
            type="range"
            min={SIZE_MIN}
            max={SIZE_MAX}
            step={0.1}
            value={ws.size}
            aria-label="Bubble size"
            onChange={(e) => setWhaleSettings({ size: Number(e.target.value) })}
          />
        </label>
      </div>
      <div className="wl-row wl-cov">
        {v.loading ? <i className="wl-spin" aria-hidden="true" /> : null}
        {v.server && (
          <i
            className={'wl-srv' + (srv !== 'live' ? ' off' : '')}
            title={
              stale
                ? 'History collector last seen ' + since(v.serverUpdated)
                : srv === 'unavailable'
                  ? 'Older whale history is unavailable; showing trades scanned here'
                  : 'History from the 24/7 collector'
            }
          >
            {stale ? 'collector offline' : srv === 'unavailable' ? 'history unavailable' : 'server'}
          </i>
        )}
        <span>
          {first ? 'Scanned from ' + since(first) : 'Scanning trades…'}
          {gaps ? ' · ' + gaps + (gaps === 1 ? ' gap' : ' gaps') : ''}
          {' · '}
          {shown} orders
        </span>
        {canScanFurther() && (
          <button
            type="button"
            className="wl-more"
            title="Fetch older trades from Binance (about 16 MB of data)"
            onClick={scanFurther}
          >
            Scan <span className="wl-more-long">further </span>back
          </button>
        )}
      </div>
    </div>
  )
}
