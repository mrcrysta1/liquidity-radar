// Under the "Liquidation levels" and "Options levels" switches in the chart's
// Panes & overlays menu: whether the charted market is supported, the data's
// source and age, a size / expiry control and a one-line reading. The
// overlay itself is features/charts/proLevels/proLevelsOverlay (plain canvas);
// importing it here is what loads it with the chart toolbar.
import { useEffect, useState } from 'react'
import { fmtUsd } from '../../features/pro/derivatives/derivMath'
import { chartLiqSymbol } from '../../features/charts/liqOverlay'
import {
  STALE_MS,
  currentLiqClusters,
  currentOptLevels,
  getLiqLevelsState,
  getOptLevelsState,
  onProLevelsData,
  syncProLevels,
} from '../../features/charts/proLevels/proLevelsData'
import { LIQ_TOP_MAX, LIQ_TOP_MIN, OPT_MODES, isOptMode, optionsCoinOf } from '../../features/charts/proLevels/proLevelsMath'
import {
  getLiqLevelsTop,
  getOptLevelsMode,
  onProLevelsSettingsChange,
  setLiqLevelsTop,
  setOptLevelsMode,
} from '../../features/charts/proLevels/proLevelsSettings'
import '../../features/charts/proLevels/proLevelsOverlay'
import { state } from '../../services/store'
import { pfmt } from '../../utils/format'

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Re-render on data, settings and a slow clock; returns that clock (for the "stale" wording). */
function useProLevels(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    syncProLevels()
    const bump = () => setNow(Date.now())
    const a = onProLevelsData(bump)
    const b = onProLevelsSettingsChange(bump)
    const h = setInterval(bump, 30_000)
    return () => {
      a()
      b()
      clearInterval(h)
    }
  }, [])
  return now
}

function Status({ st, what, now }: { st: { error: string | null; updatedAt: number | null; loading: boolean }; what: string; now: number }) {
  if (st.updatedAt == null) {
    return <span>{st.error ? `Couldn't load ${what} — retrying` : st.loading ? `Loading ${what}…` : ''}</span>
  }
  const stale = now - st.updatedAt > STALE_MS
  return (
    <span>
      {st.error ? 'Refresh failed, showing ' : stale ? 'Stale: ' : 'Updated '}
      {hhmm(st.updatedAt)}
    </span>
  )
}

export function LiqLevelsPanel() {
  const now = useProLevels()
  const perp = chartLiqSymbol()
  const st = getLiqLevelsState()
  const clusters = currentLiqClusters()
  const longs = clusters.filter((c) => c.side === 'long')
  const shorts = clusters.filter((c) => c.side === 'short')
  return (
    <div className="walls-panel liq-panel" data-testid="liq-levels-panel">
      {!perp ? (
        <div className="walls-empty">No Binance USDⓈ-M perpetual for this market</div>
      ) : (
        <div className="liq-sum">
          <Status st={st} what="the liquidation map" now={now} />
          {longs[0] && (
            <b className="dn">
              Longs {pfmt(longs[0].price)} · {fmtUsd(longs[0].usd)}
            </b>
          )}
          {shorts[0] && (
            <b className="up">
              Shorts {pfmt(shorts[0].price)} · {fmtUsd(shorts[0].usd)}
            </b>
          )}
        </div>
      )}
      <div className="ind-settings">
        <label>
          <span>Clusters per side</span>
          <input
            type="number"
            min={LIQ_TOP_MIN}
            max={LIQ_TOP_MAX}
            step={1}
            value={getLiqLevelsTop()}
            onChange={(e) => setLiqLevelsTop(Number(e.target.value))}
          />
        </label>
      </div>
      <small className="vp-note">
        ESTIMATE from the Pro Desk liquidation map: Binance {perp?.sym ?? 'perp'} open-interest changes over ~5 days
        (15m), split long/short by taker flow and spread over 10x/25x/50x/100x. Red bands = where longs would be
        liquidated (below price), green = shorts (above); thicker = bigger, in USD. Refreshes every 5 min.
      </small>
    </div>
  )
}

export function OptLevelsPanel() {
  const now = useProLevels()
  const coin = optionsCoinOf(state.symbol)
  const st = getOptLevelsState()
  const lv = currentOptLevels()
  return (
    <div className="walls-panel liq-panel" data-testid="opt-levels-panel">
      {!coin ? (
        <div className="walls-empty">Deribit lists options for BTC and ETH only</div>
      ) : (
        <div className="liq-sum">
          <Status st={st} what={`Deribit ${coin} options`} now={now} />
          {lv?.maxPain != null && <b style={{ color: '#F59E0B' }}>Max pain {pfmt(lv.maxPain)}</b>}
          {lv?.flip != null && <b style={{ color: '#A855F7' }}>GEX flip {pfmt(lv.flip)}</b>}
          {lv && <span>{lv.expiry === 'all' ? 'all expiries' : lv.expiry}</span>}
        </div>
      )}
      <div className="ind-settings">
        <label>
          <span>Expiry</span>
          <select
            value={getOptLevelsMode()}
            onChange={(e) => {
              if (isOptMode(e.target.value)) setOptLevelsMode(e.target.value)
            }}
          >
            {OPT_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <small className="vp-note">
        Deribit {coin ?? 'BTC/ETH'} option book (open interest in coins, mark IV). Amber = max pain, red = top 3
        call-OI strikes (resistance), green = top 3 put-OI strikes (support), violet = GEX flip (where cumulative
        dealer gamma changes sign, an estimate). Labels on the price scale. Refreshes every 5 min.
      </small>
    </div>
  )
}
