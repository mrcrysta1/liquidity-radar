// The camera menu's sharing actions: copy the chart as an image, copy a
// link to this chart. Loaded with the menu (components/chart/ShotMenu), not
// with the toolbar; saving the PNG is in ./snapshot, which Alt+S needs on
// the first screen.
import { getChartStyle } from './chartStyle'
import { chartUrlFor } from './chartUrl'
import { saveSnapshotBlob, snapshotBlob, snapshotFileName } from './snapshot'
import { shareChartUrl } from './snapshotMath'
import { getTimeframe } from './timeframes'
import { state } from '../../services/store'
import { showToast } from '../../utils/dom'

/** Copy the image to the clipboard; where the page cannot, save the PNG and say so. */
export async function copyChartSnapshot(): Promise<void> {
  const b = await snapshotBlob()
  if (!b) {
    showToast('Chart is not ready yet')
    return
  }
  try {
    // Chrome / Edge / Safari; Firefox needs a flag, and an insecure origin has no clipboard.
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('unsupported')
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })])
    showToast('Chart image copied')
  } catch {
    saveSnapshotBlob(b, snapshotFileName())
    showToast('Clipboard not available here — saved the PNG instead')
  }
}

/** The address of this chart (coin, interval and style), copied to the clipboard. */
export async function copyChartLink(): Promise<void> {
  const url = shareChartUrl(location.origin, chartUrlFor(state.symbol, getTimeframe(), undefined, getChartStyle()))
  try {
    await navigator.clipboard.writeText(url)
    showToast('Link copied: ' + url.replace(/^https?:\/\//, ''))
  } catch {
    showToast('Could not copy — ' + url)
  }
}
