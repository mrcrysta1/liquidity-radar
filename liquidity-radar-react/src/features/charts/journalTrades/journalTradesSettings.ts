// On/off for the chart's "My journal trades" layer (Panes & overlays). Saved
// per browser, off by default. Kept tiny and dependency-free on purpose: the
// toolbar imports this statically; the drawing code
// (./journalTradesOverlay) loads only once the switch is on.
import { storageGet, storageSet } from '../../../services/storage'

const KEY = 'lr-showJournalTrades'

let show = storageGet<boolean>(KEY, false) === true
const listeners = new Set<() => void>()

export function onJournalTradesSettingsChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export const getShowJournalTrades = (): boolean => show
export function setShowJournalTrades(v: boolean): void {
  if (v === show) return
  show = v
  storageSet(KEY, v)
  listeners.forEach((fn) => fn())
}
