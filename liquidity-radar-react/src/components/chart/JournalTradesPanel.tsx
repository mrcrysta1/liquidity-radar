// Under the "My journal trades" switch in the chart's Panes & overlays menu:
// how many journal trades sit on the charted market and their net. Importing
// the overlay here is what loads it — the toolbar imports this file lazily,
// only once the switch is on (see OverlayTogglePicker).
import { useEffect, useState } from 'react'
import { journalMarksOnChart } from '../../features/charts/journalTrades/journalTradesOverlay'
import { onJournalChange } from '../../features/pro/tools/journal'
import { legendSymbol } from '../../features/charts/chartRender'
import { state } from '../../services/store'

export function JournalTradesPanel() {
  const [, setTick] = useState(0)
  useEffect(() => onJournalChange(() => setTick((n) => n + 1)), [])
  const marks = journalMarksOnChart()
  const closed = marks.filter((m) => !m.open)
  const net = closed.reduce((a, m) => a + (m.pnl ?? 0), 0)
  const wins = closed.filter((m) => m.win === true).length
  return (
    <div className="ind-settings">
      <small className="vp-note">
        {marks.length === 0
          ? `No journal trades on ${legendSymbol(state.symbol)} yet. Add or import them in Pro Desk → Trader Tools (press p).`
          : `${marks.length} trade${marks.length === 1 ? '' : 's'} on ${legendSymbol(state.symbol)}: ${closed.length} closed, ${wins} won, net ${net < 0 ? '−' : '+'}$${Math.abs(net).toFixed(2)}. Green won, red lost; the tag shows R and PnL.`}{' '}
        Journal data lives in this browser only.
      </small>
    </div>
  )
}
