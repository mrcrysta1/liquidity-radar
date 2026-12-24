// The "Data window" side panel: TradingView's read-out of the bar under the
// crosshair (or the live bar) — date and time, O H L C, change, volume, then
// every indicator's and Pine script's values grouped by indicator, each with
// its colour swatch. Plots a script marks display.none / pane stay out, ones
// marked data_window show only here (features/charts/indicators/dataWindow).
//
// Cheap on purpose: it redraws when the crosshair moves to another bar, when
// a worker result lands or the indicator set changes, and at most four times
// a second for live ticks (only when the bar actually changed).
import { useEffect, useRef, useState } from 'react'
import { chartHoverState, subscribeChartHover } from '../../features/charts/chartRender'
import { indicatorDataWindow, onIndicatorResult } from '../../features/charts/indicators/render'
import { subscribeIndicators } from '../../features/charts/indicators/store'
import { barRows, formatValue } from '../../features/charts/indicators/dataWindow'
import type { DataGroup } from '../../features/charts/indicators/dataWindow'
import { nfmt, pfmt } from '../../utils/format'

const TICK_MS = 250

const when = (t: number): string => {
  const d = new Date(t)
  return (
    d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' }) +
    ' ' +
    d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  )
}
const signed = (v: number, s: string) => (v >= 0 ? '+' : '−') + s

export function DataWindowPanel() {
  const [, force] = useState(0)
  const bump = () => force((n) => n + 1)
  // Live ticks: look every 250 ms, redraw only when the shown bar changed.
  const sig = useRef('')
  useEffect(() => {
    const offs = [subscribeChartHover(bump), onIndicatorResult(bump), subscribeIndicators(bump)]
    const id = setInterval(() => {
      const { bars, index } = chartHoverState()
      const c = bars[index ?? bars.length - 1]
      const next = c ? bars.length + ':' + c.t + ':' + c.c + ':' + c.v : ''
      if (next !== sig.current) {
        sig.current = next
        bump()
      }
    }, TICK_MS)
    return () => {
      offs.forEach((off) => off())
      clearInterval(id)
    }
  }, [])

  const { bars, candles, index } = chartHoverState()
  const i = index ?? bars.length - 1
  const bar = bars[i]
  if (!bar) return <div className="cs-empty">No bars loaded yet.</div>
  const b = barRows(bar, bars[i - 1])
  const col = b.up ? 'var(--green)' : 'var(--red)'
  const groups: DataGroup[] = indicatorDataWindow(candles, index ?? undefined)
  return (
    <div className="dw" aria-live="off">
      <div className="dw-time">
        {when(bar.t)}
        {index == null && <small> live</small>}
      </div>
      <Row k="Open" v={pfmt(b.open)} color={col} />
      <Row k="High" v={pfmt(b.high)} color={col} />
      <Row k="Low" v={pfmt(b.low)} color={col} />
      <Row k="Close" v={pfmt(b.close)} color={col} />
      <Row
        k="Change"
        v={signed(b.change, pfmt(Math.abs(b.change))) + ' (' + signed(b.changePct, Math.abs(b.changePct).toFixed(2)) + '%)'}
        color={b.change >= 0 ? 'var(--green)' : 'var(--red)'}
      />
      <Row k="Volume" v={nfmt(b.volume)} />
      {!groups.length && <div className="cs-note">Indicators you add show their values here.</div>}
      {groups.map((g) => (
        <section key={g.uid} className={'dw-grp' + (g.hidden ? ' off' : '')} aria-label={g.name}>
          <div className="dw-head">
            {g.name}
            {g.args && <small>({g.args})</small>}
            {g.hidden && <small>hidden</small>}
          </div>
          {g.rows.map((r, k) => (
            <Row
              key={k}
              k={r.label}
              swatch={r.color}
              v={formatValue(r.value, r, pfmt, nfmt)}
              na={r.value == null}
            />
          ))}
        </section>
      ))}
    </div>
  )
}

function Row({ k, v, color, swatch, na }: { k: string; v: string; color?: string; swatch?: string; na?: boolean }) {
  return (
    <div className="dw-row">
      <span className="dw-k">
        {swatch && <i style={{ background: swatch }} aria-hidden="true" />}
        {k}
      </span>
      <span className={'dw-v' + (na ? ' dw-na' : '')} style={color ? { color } : undefined}>
        {v}
      </span>
    </div>
  )
}
