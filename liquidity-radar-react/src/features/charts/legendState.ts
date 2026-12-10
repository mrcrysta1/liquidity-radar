// The chart legend's folded / open state, shared by the toggle pill
// (components/chart/LegendToggle) and whatever adds an indicator.
import { storageGet, storageSet } from '../../services/storage'

export const LEGEND_OPEN_KEY = 'lr-legendOpen'
/** Window event the toggle listens for when something opens the legend. */
export const LEGEND_REVEAL_EVENT = 'lr:legend-open'

export function isLegendOpen(): boolean {
  return storageGet<boolean>(LEGEND_OPEN_KEY, false) === true
}

/**
 * Open the folded legend (and remember it). Adding an indicator calls this:
 * a folded legend showed nothing for a new indicator but its axis pills, so
 * it read as "not working".
 */
export function revealLegend(): void {
  if (isLegendOpen()) return
  storageSet(LEGEND_OPEN_KEY, true)
  window.dispatchEvent(new Event(LEGEND_REVEAL_EVENT))
}
