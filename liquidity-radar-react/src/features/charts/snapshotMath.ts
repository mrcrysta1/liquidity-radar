// The pure half of the chart snapshot (./snapshot): the watermark line on a
// saved or copied image and how it is painted, and the share address. No
// DOM lookups, so vitest runs the text builders as they are.

/** "Liquidity Radar · BTCUSDT · 15m · 25 Dec 2026, 14:03 UTC+5" — empty parts are left out. */
export function watermarkText(symbol: string, tfLabel: string, when: string): string {
  return ['Liquidity Radar', symbol, tfLabel, when].filter((s) => !!s && s.trim()).join(' · ')
}

/**
 * The address to share: the site's origin plus the chart path. A path of
 * '/' (a coin the address scheme cannot name, see chartUrl) still shares
 * the home page rather than nothing.
 */
export function shareChartUrl(origin: string, chartPath: string): string {
  return origin.replace(/\/$/, '') + (chartPath.startsWith('/') ? chartPath : '/' + chartPath)
}

/**
 * Draw the watermark as a small pill in the image's bottom-left corner.
 * `scale` is device pixels per CSS pixel of the exported canvas, so the
 * text is the same size on a 1x and a 3x screen.
 */
export function paintWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  text: string,
  scale: number,
  light: boolean,
): void {
  const k = Math.max(1, scale)
  const font = Math.round(11 * k)
  ctx.save()
  ctx.font = '600 ' + font + 'px -apple-system, "Trebuchet MS", Roboto, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const padX = Math.round(8 * k)
  const w = Math.min(width - 2 * padX, Math.ceil(ctx.measureText(text).width) + 2 * padX)
  const h = Math.round(20 * k)
  const x = Math.round(8 * k)
  const y = height - h - Math.round(8 * k)
  ctx.fillStyle = light ? 'rgba(255,255,255,.82)' : 'rgba(19,23,34,.78)'
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, Math.round(5 * k))
  ctx.fill()
  ctx.fillStyle = light ? '#131722' : '#D1D4DC'
  ctx.fillText(text, x + padX, y + h / 2, w - 2 * padX)
  ctx.restore()
}
