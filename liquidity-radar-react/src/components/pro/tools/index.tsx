// Pro Desk section: Trader Tools. Four calculators and a manual trade
// journal, all client-side — the only market input is the charted symbol's
// live price, offered as a starting entry.
import { Calculators } from './Calculators'
import { Journal } from './Journal'
import './tools.css'

export function ToolsPanel() {
  return (
    <div className="tl-panel">
      <Calculators />
      <Journal />
    </div>
  )
}
