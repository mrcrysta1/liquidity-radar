import { useEffect, useState } from 'react'
import { storageSet } from '../../services/storage'
import { LEGEND_OPEN_KEY as KEY, LEGEND_REVEAL_EVENT as REVEAL, isLegendOpen } from '../../features/charts/legendState'

/**
 * The chart legend (market name, O/H/L/C, change, indicator values) is folded
 * away by default: it sat over the candles. This dotted pill at the chart's
 * top-left opens it; the choice is remembered. index.css hides `.legend` and
 * the pane legends inside #chartWrap unless it carries `legend-open`.
 */
export function LegendToggle() {
  const [open, setOpen] = useState(isLegendOpen)
  useEffect(() => {
    document.getElementById('chartWrap')?.classList.toggle('legend-open', open)
  }, [open])
  useEffect(() => {
    const on = () => setOpen(true)
    window.addEventListener(REVEAL, on)
    return () => window.removeEventListener(REVEAL, on)
  }, [])
  const label = open ? 'Hide chart details' : 'Show chart details'
  return (
    <button
      type="button"
      className={'leg-toggle' + (open ? ' open' : '')}
      aria-expanded={open}
      aria-controls="legendOHLC"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = !open
        storageSet(KEY, next)
        setOpen(next)
      }}
    >
      <i aria-hidden="true" />
    </button>
  )
}
