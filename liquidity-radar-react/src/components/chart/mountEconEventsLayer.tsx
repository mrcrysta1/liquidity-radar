// Mount the economic-events layer into #chartWrap, once. The toolbar
// (OverlayTogglePicker bootEconEvents) imports this on demand when the
// "Economic events" switch is on; kept apart from the component file so
// that one only exports components (fast refresh).
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { EconEventsLayer } from './EconEventsLayer'

let root: Root | null = null

export function mountEconEventsLayer(): void {
  if (root || typeof document === 'undefined') return
  const wrap = document.getElementById('chartWrap')
  if (!wrap) return
  const host = document.createElement('div')
  host.className = 'econ-layer'
  wrap.appendChild(host)
  root = createRoot(host)
  root.render(<EconEventsLayer />)
}
