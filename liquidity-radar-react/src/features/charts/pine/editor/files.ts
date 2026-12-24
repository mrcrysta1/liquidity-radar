// Getting scripts in and out of the editor: .pine files, the share text and
// "Open in new chart" (a new cell of the multi-chart grid with the script on it).
import { scriptTitle } from '../indicator'

/** A safe file name for a script title: "My RSI (v2)" → "My_RSI_v2.pine". */
export function pineFileName(title: string): string {
  const base = title.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'script'
  return base + '.pine'
}

/** The text copied by "Copy share text": the title as a header comment, then the source. */
export function shareText(title: string, script: string): string {
  const head = '// ' + title.trim()
  return script.trimStart().startsWith(head) ? script : head + '\n' + script
}

/** Downloads `script` as a .pine file (browser only). */
export function exportPine(title: string, script: string): void {
  const blob = new Blob([script], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = pineFileName(title)
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Reads one .pine / .txt file: its text and a title (from indicator("…") or the file name). */
export async function importPine(file: File): Promise<{ script: string; name: string }> {
  const raw = (await file.text()).replace(/\r\n?/g, '\n')
  const script = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw // BOM from Windows editors
  const fromScript = scriptTitle(script)
  const name = fromScript !== 'Pine script' ? fromScript : file.name.replace(/\.(pine|txt)$/i, '') || 'Imported'
  return { script, name }
}

/**
 * Adds a cell to the multi-chart grid on the charted coin and interval, puts
 * the script on it and shows the grid. False when the grid is full.
 */
export async function openInNewChart(script: string, title: string): Promise<boolean> {
  const [mc, panel, { state }, { switchTab }] = await Promise.all([
    import('../../multiCharts'),
    import('../../indicators/panelStore'),
    import('../../../../services/store'),
    import('../../../actions/userActions'),
  ])
  if (!mc.mcCanAdd()) return false
  const tf = String(state.tf || '')
  mc.mcAdd(state.symbol || 'BTCUSDT', (mc.MC_INTERVALS as readonly string[]).includes(tf) ? tf : '1h')
  const store = panel.panelIndicatorStore('mc' + (mc.mcCount() - 1))
  if (!store.addPineIndicator(script, title)) return false
  switchTab('multichart')
  return true
}
