// Whale orders drawn on the price chart as bubbles — the CoinGlass-style
// "large trade" view. The orders themselves are exact (features/whales/
// whaleFlow.ts: real taker orders rebuilt from Binance aggTrades, same-side
// sweeps within the cluster window merged with exact totals); this file is
// presentation only:
//
// - Size TIERS like CoinGlass's legend (features/whales/whaleDisplay.ts): four
//   dollar floors scaled from the coin's threshold (BTC spot $50K / $250K /
//   $1M / $5M+), each a fixed radius step, capped (22 px desktop, 16 px phone).
//   The legend toggles tiers; the size slider scales every step.
// - Light fill and a thin outline in the side colour (green buy, red sell),
//   a little stronger for bigger tiers; a "$1.2M" tag on top-tier bubbles
//   only where it fits.
// - Drawn BEHIND the candles: a series primitive on the price series with
//   zOrder 'bottom', so candles, the price line, the last-price label and the
//   price scale all stay on top and readable.
// - Merged for display: same-side prints in one bar at nearly the same price
//   become one bubble (summed notional, print count), at most two per bar and
//   side, and a bubble sitting deep inside a bigger same-side one joins it —
//   a burst at the live price is one to three bubbles, not a pile.
//
// Time the tape has not been scanned for is shaded rather than left blank,
// so an empty stretch never passes for "no whales traded here".
import { state } from '../../services/store'
import { cfmt, pfmt } from '../../utils/format'
import { getShowWhaleBubbles } from './overlayToggles'
import { chartPalette, narrowPlot } from './chartPalette'
import { withAlpha } from './series/lineFamily'
import { wrapSize } from './wrapSize'
// Range bars share the chart's time axis, so bubbles place against what is drawn.
import { displayCandles } from './series/rangeView'
import { getWhaleClusters, getWhaleView, onWhaleFlowChange, syncWhaleSymbol } from '../whales/whaleFlow'
import type { WhaleMarket } from '../whales/whaleFlow'
import {
  aggregatePrints,
  fmtUsdShort,
  resolveCollisions,
  tierOf,
  tierRadius,
  tierThresholds,
  type DisplayBubble,
  type PlacedPrint,
} from '../whales/whaleDisplay'
import { getWhaleSettings, onWhaleSettingsChange } from '../whales/whaleSettings'
import { chartRoute } from '../../services/priceSource'
import { fmtChartDate } from './timezone'

type Any = any

/** Same-side prints in one bar within this share of price merge into one bubble. */
const MERGE_PCT = 0.0008
/** ... or within this many pixels vertically. */
const MERGE_PX = 4
const MAX_PER_BAR_SIDE = 2
/** Bubbles merged deeper than this into a bigger same-side one join it. */
const MAX_OVERLAP = 0.4
/** Most bubbles drawn at once (the biggest). */
const MAX_DRAWN = 400
/** Most "$1.2M" tags at once (the biggest bubbles that have room). */
const MAX_TAGS = 4
const FILL_A = [0.14, 0.18, 0.22, 0.28]
const LINE_A = [0.55, 0.7, 0.85, 1]

let chart: Any = null
let series: Any = null
let requestUpdate: (() => void) | null = null
let wrapEl: HTMLElement | null = null
let tip: HTMLDivElement | null = null
let drawn: DisplayBubble[] = []

/** The market the chart shows: the whale book follows it (spot or perp ids). */
export function chartWhaleMarket(): WhaleMarket {
  return chartRoute().tag === 'PERP' ? 'perp' : 'spot'
}

const view = {
  zOrder: () => 'bottom' as const,
  renderer: () => ({ draw }),
}
const primitive = {
  attached(p: Any) {
    requestUpdate = p.requestUpdate
  },
  detached() {
    requestUpdate = null
  },
  updateAllViews() {},
  paneViews: () => (getShowWhaleBubbles() ? [view] : []),
}

export function attachWhaleBubbles(c: Any, s: Any, wrap: HTMLElement): void {
  chart = c
  wrapEl = wrap
  // The price series is rebuilt on a style change: move onto the new one.
  if (s !== series) {
    try {
      series?.detachPrimitive(primitive)
    } catch {
      /* the old series went with the style change */
    }
    series = s
    try {
      s?.attachPrimitive(primitive)
    } catch {
      series = null
    }
  }
  if (!tip) {
    wrap.style.position = 'relative'
    tip = document.createElement('div')
    tip.className = 'whale-tip whale-bubble-tip'
    wrap.appendChild(tip)
    chart.subscribeCrosshairMove(onHover)
  }
}

/** Repaint on every new order or backfill page, coalesced to one per frame. */
export function watchLiveWhales(): () => void {
  const a = onWhaleFlowChange(renderWhaleBubbles)
  const b = onWhaleSettingsChange(renderWhaleBubbles)
  return () => {
    a()
    b()
  }
}

let frame = 0
export function renderWhaleBubbles(): void {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    sync()
    requestUpdate?.()
  })
}

/** Point the whale book at the chart's symbol and first bar (while shown). */
function sync(): void {
  if (!getShowWhaleBubbles()) {
    drawn = []
    if (tip) tip.style.display = 'none'
    if (wrapEl) wrapEl.dataset.whaleBubbles = '0,0,0'
    return
  }
  // Chart on a tab nobody has open (e.g. the Home screen at startup): fetch
  // nothing yet. Opening it resizes the chart, which repaints through here.
  const { w, h } = wrapSize()
  if (!w || !h) return
  const candles = displayCandles()
  if (!candles.length) return
  syncWhaleSymbol(state.symbol, candles[0].t, chartWhaleMarket())
}

/** Index of the last bar starting at or before `t` (-1 before the first). */
function barAt(candles: Array<{ t: number }>, t: number): number {
  let lo = 0
  let hi = candles.length - 1
  if (hi < 0 || t < candles[0].t) return -1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (candles[mid].t <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

function draw(target: Any): void {
  drawn = []
  if (!chart || !series || !getShowWhaleBubbles()) return
  const candles = displayCandles()
  if (candles.length < 2) return
  const v = getWhaleView()
  if (v.sym !== state.symbol) return
  const ws = getWhaleSettings()
  const ts = chart.timeScale()
  const vr = ts.getVisibleLogicalRange()
  if (!vr) return
  const dur = candles[candles.length - 1].t - candles[candles.length - 2].t || 60_000
  const endT = candles[candles.length - 1].t + dur
  const i0 = Math.max(0, Math.floor(vr.from) - 1)
  const i1 = Math.min(candles.length - 1, Math.ceil(vr.to) + 1)
  if (i1 < i0) return
  const tFrom = candles[i0].t
  const tTo = i1 + 1 < candles.length ? candles[i1 + 1].t : endT

  const x0 = ts.logicalToCoordinate(i0)
  const x1 = ts.logicalToCoordinate(i0 + 1)
  const spacing = x0 != null && x1 != null ? x1 - x0 : 6
  // Pixel x of an instant: its bar's centre, nudged across the bar by how far
  // into the bar it traded.
  const xOf = (t: number): number | null => {
    const i = barAt(candles, t)
    if (i < 0) return null
    const x = ts.logicalToCoordinate(i)
    if (x == null) return null
    const span = i + 1 < candles.length ? candles[i + 1].t - candles[i].t : dur
    return x + ((t - candles[i].t) / span - 0.5) * spacing * 0.6
  }

  const thresholds = tierThresholds(v.min)
  const phone = narrowPlot()
  const radiusOf = (usd: number) => tierRadius(usd, thresholds, ws.size, phone)
  const tierFn = (usd: number) => tierOf(usd, thresholds)

  target.useMediaCoordinateSpace((scope: Any) => {
    const { context: ctx, mediaSize } = scope
    const W: number = mediaSize.width
    const H: number = mediaSize.height
    paintCoverage(ctx, v.coverage, candles[0].t, endT, xOf, W, H)

    // Clusters are in time order: start at the first visible one.
    const list = getWhaleClusters(ws.clusterMs)
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (list[mid].t < tFrom) lo = mid + 1
      else hi = mid
    }
    const prints: PlacedPrint[] = []
    let bar = i0
    for (let j = lo; j < list.length; j++) {
      const o = list[j]
      if (o.t >= tTo) break
      if (o.usd < v.min || !ws.tiers[tierFn(o.usd)]) continue
      while (bar + 1 < candles.length && candles[bar + 1].t <= o.t) bar++
      const bx = ts.logicalToCoordinate(bar)
      const y = series.priceToCoordinate(o.p)
      if (bx == null || y == null) continue
      const span = bar + 1 < candles.length ? candles[bar + 1].t - candles[bar].t : dur
      const x = bx + ((o.t - candles[bar].t) / span - 0.5) * spacing * 0.6
      if (x < -30 || x > W + 30 || y < -30 || y > H + 30) continue
      prints.push({ bar, x, y, side: o.side, usd: o.usd, q: o.q, n: o.n, k: o.k, t0: o.t, t1: o.t })
    }
    const bubbles = resolveCollisions(
      aggregatePrints(prints, { pct: MERGE_PCT, px: MERGE_PX, maxPerBarSide: MAX_PER_BAR_SIDE }),
      radiusOf,
      tierFn,
      MAX_OVERLAP,
    ).slice(0, MAX_DRAWN)

    const pal = chartPalette()
    const light = document.documentElement.getAttribute('data-theme') === 'light'
    const fills = { buy: FILL_A.map((a) => withAlpha(pal.up, light ? a + 0.04 : a)), sell: FILL_A.map((a) => withAlpha(pal.dn, light ? a + 0.04 : a)) }
    const lines = { buy: LINE_A.map((a) => withAlpha(pal.up, a)), sell: LINE_A.map((a) => withAlpha(pal.dn, a)) }
    ctx.save()
    // Biggest first, so smaller bubbles stay visible on top of them.
    for (const b of bubbles) {
      if (b.x + b.r < 0 || b.x - b.r > W || b.y + b.r < 0 || b.y - b.r > H) continue
      ctx.beginPath()
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2)
      ctx.fillStyle = fills[b.side][b.tier]
      ctx.fill()
      ctx.lineWidth = b.tier >= 2 ? 1.5 : 1
      ctx.strokeStyle = lines[b.side][b.tier]
      ctx.stroke()
      drawn.push(b)
    }
    // "$1.2M" tags on the top tier, above the bubble, only where they fit.
    const top = thresholds.length - 1
    const tags: Array<[number, number, number, number]> = []
    ctx.font = '600 10px "JetBrains Mono", monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const b of drawn) {
      if (tags.length >= MAX_TAGS) break
      if (b.tier < top || b.r < 10) continue
      const text = fmtUsdShort(b.usd)
      const tw = text.length * 6.2
      const ty = b.y - b.r - 7
      const box: [number, number, number, number] = [b.x - tw / 2 - 2, ty - 6, b.x + tw / 2 + 2, ty + 6]
      if (box[0] < 2 || box[2] > W - 2 || box[1] < 2) continue
      if (tags.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) continue
      // Never written over another bubble.
      if (drawn.some((d) => d !== b && circleHitsBox(d, box))) continue
      tags.push(box)
      ctx.lineWidth = 3
      ctx.strokeStyle = withAlpha(pal.bg, 0.85)
      ctx.strokeText(text, b.x, ty)
      ctx.fillStyle = lines[b.side][top]
      ctx.fillText(text, b.x, ty)
    }
    ctx.restore()
  })
  // Readable from the page for checks: bubbles drawn, their summed notional
  // and how many taker orders they hold.
  if (wrapEl)
    wrapEl.dataset.whaleBubbles =
      drawn.length +
      ',' +
      Math.round(drawn.reduce((t, d) => t + d.usd, 0)) +
      ',' +
      drawn.reduce((t, d) => t + d.k, 0)
}

function circleHitsBox(c: { x: number; y: number; r: number }, b: [number, number, number, number]): boolean {
  const nx = Math.max(b[0], Math.min(c.x, b[2]))
  const ny = Math.max(b[1], Math.min(c.y, b[3]))
  return (c.x - nx) ** 2 + (c.y - ny) ** 2 < c.r * c.r
}

/** Shade the stretches of the visible chart the tape was never scanned for. */
function paintCoverage(
  ctx: CanvasRenderingContext2D,
  cov: Array<{ t0: number; t1: number }>,
  from: number,
  to: number,
  xOf: (t: number) => number | null,
  paneW: number,
  paneH: number,
): void {
  const now = Date.now()
  const gaps: Array<[number, number]> = []
  let cur = from
  const sorted = cov.filter((c) => c.t1 >= from && c.t0 <= to).sort((a, b) => a.t0 - b.t0)
  for (const c of sorted) {
    // Small holes are a reconnect or a page edge, not a real gap.
    if (c.t0 - cur > 60_000) gaps.push([cur, c.t0])
    cur = Math.max(cur, c.t1)
  }
  // Nothing after the last scanned trade yet: only a gap once it is stale.
  if (Math.min(to, now) - cur > 120_000) gaps.push([cur, Math.min(to, now)])
  ctx.save()
  for (const [a, b] of gaps) {
    const x0 = a <= from ? 0 : xOf(a)
    const x1 = xOf(b) ?? paneW
    if (x0 == null) continue
    const l = Math.max(0, x0)
    const w = Math.min(paneW, x1) - l
    if (w < 2) continue
    ctx.fillStyle = 'rgba(143,163,191,.07)'
    ctx.fillRect(l, 0, w, paneH)
    if (x1 < paneW) {
      ctx.strokeStyle = 'rgba(143,163,191,.35)'
      ctx.setLineDash([3, 4])
      ctx.beginPath()
      ctx.moveTo(x1 + 0.5, 0)
      ctx.lineTo(x1 + 0.5, paneH)
      ctx.stroke()
      ctx.setLineDash([])
    }
    // The shading alone marks the gap; the whale legend carries the coverage
    // status in words.
  }
  ctx.restore()
}

const touchScreen = (): boolean => typeof matchMedia === 'function' && matchMedia('(hover:none)').matches

function onHover(param: Any): void {
  if (!tip) return
  const pt = param?.point
  // v5 gives the point relative to the hovered pane: only the price pane's
  // coordinates line up with the bubbles.
  if (!pt || (param.paneIndex ?? 0) !== 0 || !drawn.length || !getShowWhaleBubbles()) {
    tip.style.display = 'none'
    return
  }
  // Closest bubble centre within its radius (a finger gets a bigger target);
  // ties go to the smaller one, drawn on top.
  const minR = touchScreen() ? 14 : 7
  let hit: DisplayBubble | null = null
  let best = Infinity
  for (const d of drawn) {
    const dx = pt.x - d.x
    const dy = pt.y - d.y
    const dist = dx * dx + dy * dy
    const reach = Math.max(d.r + 2, minR)
    if (dist > reach * reach) continue
    const score = dist + d.r
    if (score < best) {
      best = score
      hit = d
    }
  }
  if (!hit) {
    tip.style.display = 'none'
    return
  }
  const o = hit
  const buy = o.side === 'buy'
  const base = state.symbol.replace(/USDT$/, '')
  const opts = { hour: '2-digit', minute: '2-digit', second: '2-digit' } as const
  const t0 = fmtChartDate(o.t0, { month: 'short', day: 'numeric', ...opts })
  const range = o.t1 - o.t0 >= 1000 ? t0 + ' – ' + fmtChartDate(o.t1, opts) : t0
  const mkt = getWhaleView().market === 'perp' ? 'Binance USDⓈ-M perp' : 'Binance spot'
  tip.innerHTML =
    '<b class="' +
    (buy ? 'up' : 'dn') +
    '">' +
    (buy ? 'Market BUY' : 'Market SELL') +
    ' · ' +
    cfmt(o.usd) +
    '</b><span>' +
    o.q.toLocaleString(undefined, { maximumFractionDigits: 4 }) +
    ' ' +
    base +
    ' · avg ' +
    pfmt(o.p) +
    '</span><span>' +
    (o.k > 1 ? o.k + ' orders' : '1 order') +
    ' · ' +
    o.n +
    (o.n === 1 ? ' fill' : ' fills') +
    '</span><small>' +
    range +
    '</small><small>' +
    mkt +
    '</small>'
  tip.style.display = 'flex'
  // Kept inside the price pane: never over the price scale and its labels.
  const paneW: number = chart?.timeScale().width() || wrapSize().w || 0
  const tw = tip.offsetWidth || 220
  const left = hit.x + hit.r + 8
  tip.style.left = (left + tw > paneW - 4 ? Math.max(4, hit.x - hit.r - 8 - tw) : left) + 'px'
  tip.style.top = Math.max(4, hit.y - 24) + 'px'
}
