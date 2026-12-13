// Delta / CVD pane settings under its row in the Panes menu (the pane's own
// gear opens the same choices on the chart): per-bar delta, CVD line or
// candles, or spot and perp CVD side by side; where CVD resets; and the
// divergence / absorption marks.
import { useEffect, useState } from 'react'
import {
  PAIR_SHOW_LABEL,
  VIEW_LABEL,
  isPairShow,
  getDeltaSettings,
  onDeltaSettingsChange,
  setDeltaSettings,
  settingsForView,
  viewOf,
} from '../../features/delta/deltaSettings'
import { isCvdReset } from '../../features/delta/cvd'

export function DeltaPaneSettings() {
  const [s, setS] = useState(getDeltaSettings())
  useEffect(() => onDeltaSettingsChange(() => setS(getDeltaSettings())), [])
  const view = viewOf(s)
  return (
    <div className="ind-settings vp-settings">
      <label>
        <span>Show</span>
        <select value={view} onChange={(e) => setDeltaSettings(settingsForView(e.target.value))}>
          <option value="cvd">{VIEW_LABEL.cvd}</option>
          <option value="candles">{VIEW_LABEL.candles}</option>
          <option value="delta">{VIEW_LABEL.delta}</option>
          <option value="spotPerp">{VIEW_LABEL.spotPerp}</option>
        </select>
      </label>
      {view === 'spotPerp' && (
        <label>
          <span>Markets</span>
          <select
            value={s.pairShow}
            onChange={(e) => {
              const v = e.target.value
              if (isPairShow(v)) setDeltaSettings({ pairShow: v })
            }}
          >
            <option value="both">{PAIR_SHOW_LABEL.both}</option>
            <option value="spot">{PAIR_SHOW_LABEL.spot}</option>
            <option value="perp">{PAIR_SHOW_LABEL.perp}</option>
          </select>
        </label>
      )}
      <label>
        <span>CVD reset</span>
        <select
          value={s.reset}
          disabled={s.mode === 'delta'}
          onChange={(e) => {
            if (isCvdReset(e.target.value)) setDeltaSettings({ reset: e.target.value })
          }}
        >
          <option value="session">Session (UTC day)</option>
          <option value="visible">Visible range</option>
          <option value="loaded">All loaded</option>
        </select>
      </label>
      <label>
        <span>Div / abs marks</span>
        <input
          type="checkbox"
          checked={s.markers}
          disabled={view === 'spotPerp'}
          onChange={(e) => setDeltaSettings({ markers: e.target.checked })}
        />
      </label>
      {view === 'spotPerp' && (
        <small className="vp-note">
          Spot and perp CVD in USD notional (taker buy − taker sell quote volume, Binance klines); the forming
          bar refreshes every 5 s. The legend flags perp-led / spot-led when the two disagree over the last 20 bars.
        </small>
      )}
    </div>
  )
}
