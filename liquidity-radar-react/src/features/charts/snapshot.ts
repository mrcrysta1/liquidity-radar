// TradingView's "Take a snapshot": the main chart, overlays included, saved
// as a PNG — the camera menu's first item and Alt+S. A watermark line,
// "Liquidity Radar · BTCUSDT · 15m · time", goes on the exported image while
// the chart setting shotWatermark is on; its text and drawing (./snapshotMath)
// load with the first snapshot, so this stays as light on the first screen
// as it was. Copying the image or a link lives in ./snapshotShare.
import { chartScreenshot, isLightTheme } from './chartRender'
import { chartSettings } from './chartSettings'
import { getTimeframe, tfLabel } from './timeframes'
import { chartZone, fmtChartDate, tzOffsetLabel } from './timezone'
import { state } from '../../services/store'
import { baseOf } from '../../utils/coins'
import { showToast } from '../../utils/dom'

export function saveSnapshotBlob(b: Blob, name: string): void {
  const url = URL.createObjectURL(b)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** The chart as an image, watermarked when the setting is on; null before the chart is ready. */
export async function snapshotCanvas(): Promise<HTMLCanvasElement | null> {
  const c = chartScreenshot()
  if (!c) return null
  const ctx = chartSettings().shotWatermark ? c.getContext('2d') : null
  if (ctx) {
    const m = await import('./snapshotMath')
    const now = Date.now()
    const when =
      fmtChartDate(now, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) +
      ' ' +
      tzOffsetLabel(chartZone(), now)
    // The screenshot is in device pixels (chartRender.chartScreenshot).
    m.paintWatermark(
      ctx,
      c.width,
      c.height,
      m.watermarkText(state.symbol, tfLabel(getTimeframe()), when),
      window.devicePixelRatio || 1,
      isLightTheme(),
    )
  }
  return c
}

/** The snapshot as a PNG blob; null before the chart is ready. */
export async function snapshotBlob(): Promise<Blob | null> {
  const c = await snapshotCanvas()
  if (!c) return null
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'))
}

/** "BTC-15m-2026-12-25T1403.png" */
export function snapshotFileName(): string {
  const stamp = new Date().toISOString().slice(0, 16).replace(':', '')
  return baseOf(state.symbol) + '-' + state.tf + '-' + stamp + '.png'
}

export function takeChartSnapshot(): void {
  void snapshotBlob().then((b) => {
    if (!b) showToast('Chart is not ready yet')
    else saveSnapshotBlob(b, snapshotFileName())
  })
}
