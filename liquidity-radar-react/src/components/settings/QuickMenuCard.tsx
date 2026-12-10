// Settings card for the chart's radial quick menu (features/charts/radialMenu):
// the touch gesture that opens it and the timeframes on its outer ring.
import { useEffect, useState } from 'react'
import {
  RADIAL_DEFAULT_TFS,
  RADIAL_MAX_TFS,
  RADIAL_MIN_TFS,
  getRadialSettings,
  radialTimeframeIds,
  setRadialSettings,
  subscribeRadialSettings,
} from '../../features/charts/radialSettings'
import type { RadialGesture } from '../../features/charts/radialSettings'
import { tfLabel, tfLong } from '../../features/charts/timeframes'

const GESTURES: Array<{ id: RadialGesture; label: string; desc: string }> = [
  { id: 'tap', label: 'One tap', desc: 'One tap on the chart opens the ring. Pans, pinches and long presses stay with the chart.' },
  { id: 'double', label: 'Double tap', desc: 'Two quick taps open the ring; a single tap is left to the chart.' },
  { id: 'off', label: 'Off on touch', desc: 'No touch gesture. A mouse double-click still opens the ring.' },
]

export function QuickMenuCard() {
  const [st, setSt] = useState(getRadialSettings)
  useEffect(() => subscribeRadialSettings(setSt), [])
  const ids = radialTimeframeIds()
  const atMin = st.tfs.length <= RADIAL_MIN_TFS
  const atMax = st.tfs.length >= RADIAL_MAX_TFS
  const toggle = (id: string) => {
    const on = st.tfs.includes(id)
    if (on ? atMin : atMax) return
    setRadialSettings({ tfs: on ? st.tfs.filter((x) => x !== id) : [...st.tfs, id] })
  }
  const gesture = GESTURES.find((g) => g.id === st.gesture) || GESTURES[0]
  return (
    <div className="card qm-card">
      <div className="sec-head">
        <div className="sec-title">Chart quick menu</div>
        <span className="badge b-cyan">{st.tfs.length} ON THE RING</span>
      </div>
      <div className="qm-row">
        <b>Opens with</b>
        <div className="qm-seg" role="radiogroup" aria-label="Touch gesture that opens the quick menu">
          {GESTURES.map((g) => (
            <button
              key={g.id}
              type="button"
              role="radio"
              aria-checked={st.gesture === g.id}
              className={st.gesture === g.id ? 'on' : ''}
              onClick={() => setRadialSettings({ gesture: g.id })}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>
      <div className="fc-note">{gesture.desc}</div>
      <div className="qm-row">
        <b>Timeframes on the ring</b>
        <span className="qm-hint">
          {RADIAL_MIN_TFS}–{RADIAL_MAX_TFS}, shortest first
        </span>
      </div>
      <div className="qm-chips" role="group" aria-label="Timeframes on the ring">
        {ids.map((id) => {
          const on = st.tfs.includes(id)
          return (
            <button
              key={id}
              type="button"
              className={'chip' + (on ? ' on' : '')}
              aria-pressed={on}
              disabled={on ? atMin : atMax}
              title={tfLong(id)}
              onClick={() => toggle(id)}
            >
              {tfLabel(id)}
            </button>
          )
        })}
      </div>
      <div className="qm-actions">
        <button type="button" className="btn-sm" onClick={() => setRadialSettings({ tfs: RADIAL_DEFAULT_TFS })}>
          Reset to default
        </button>
      </div>
      <div className="fc-note">
        The ring also carries Indicators, Draw, Style and Alert; its centre button changes the coin. On a phone in
        full screen it adds Show / Hide tools.
      </div>
    </div>
  )
}
