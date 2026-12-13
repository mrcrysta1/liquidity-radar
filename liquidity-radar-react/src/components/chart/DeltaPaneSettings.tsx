// Delta / CVD pane settings under its row in the Panes menu (the pane's own
// gear opens the same choices on the chart): per-bar delta or CVD, CVD line or
// candles, where CVD resets, and the divergence / absorption marks.
import { useEffect, useState } from 'react'
import { getDeltaSettings, onDeltaSettingsChange, setDeltaSettings } from '../../features/delta/deltaSettings'
import { isCvdReset } from '../../features/delta/cvd'

export function DeltaPaneSettings() {
  const [s, setS] = useState(getDeltaSettings())
  useEffect(() => onDeltaSettingsChange(() => setS(getDeltaSettings())), [])
  const view = s.mode === 'delta' ? 'delta' : s.style === 'candles' ? 'candles' : 'cvd'
  return (
    <div className="ind-settings vp-settings">
      <label>
        <span>Show</span>
        <select
          value={view}
          onChange={(e) => {
            const v = e.target.value
            setDeltaSettings(v === 'delta' ? { mode: 'delta' } : { mode: 'cvd', style: v === 'candles' ? 'candles' : 'line' })
          }}
        >
          <option value="cvd">CVD line</option>
          <option value="candles">CVD candles</option>
          <option value="delta">Delta per bar</option>
        </select>
      </label>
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
        <input type="checkbox" checked={s.markers} onChange={(e) => setDeltaSettings({ markers: e.target.checked })} />
      </label>
    </div>
  )
}
