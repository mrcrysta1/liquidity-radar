// TradingView's "Take a snapshot": the main chart, overlays included, saved
// as a PNG. Shared by the toolbar's camera button and Alt+S.
import { chartScreenshot } from './chartRender'
import { state } from '../../services/store'
import { baseOf } from '../../utils/coins'
import { showToast } from '../../utils/dom'

function savePng(canvas: HTMLCanvasElement, name: string): void {
  canvas.toBlob((b) => {
    if (!b) return
    const url = URL.createObjectURL(b)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }, 'image/png')
}

export function takeChartSnapshot(): void {
  const c = chartScreenshot()
  if (!c) {
    showToast('Chart is not ready yet')
    return
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(':', '')
  savePng(c, baseOf(state.symbol) + '-' + state.tf + '-' + stamp + '.png')
}
