// Forced liquidations drawn on the price chart (chart menu "Panes & overlays"
// → Liquidations). The events are exactly what Binance's USDⓈ-M
// `!forceOrder@arr` stream pushed (features/liquidations/liqFeed.ts keeps a
// rolling per-symbol buffer fed by the app's one forceOrder socket); this file
// is presentation only:
//
// - Diamonds, so they never read as whale bubbles: red for liquidated LONGS
//   (a forced sell), green for liquidated SHORTS (a forced buy), at the fill
//   price and in the bar it happened.
// - Sized by USD in four tiers scaled to the coin (liqMath.liqTierThresholds);
//   the panes menu toggles tiers.
// - Drawn BEHIND the candles, like the whale bubbles: a series primitive on
//   the price series with zOrder 'bottom'.
// - Crowded bars merge per side (liqMath.aggregateLiqs) with exact totals.
//
// A 1000-unit contract (1000PEPEUSDT) is restated per spot unit so it lines
// up with the chart's price. Binance keeps no public liquidation history, so
// the layer starts when the stream does (the panes menu says "since HH:MM").
import { state } from '../../services/store'
import { cfmt, pfmt } from '../../utils/format'
import { futuresSymbolOf } from '../../services/symbolScope'
import { perpListed } from '../../services/priceSource'
import { chartPalette, narrowPlot } from './chartPalette'
import { withAlpha } from './series/lineFamily'
import { displayCandles } from './series/rangeView'
import { fmtChartDate } from './timezone'
import { wrapSize } from './wrapSize'
import { getLiqs, onLiqFeed, startLiqFeed } from '../liquidations/liqFeed'
import { LIQ_TIER_R, aggregateLiqs, liqTierOf, liqTierThresholds, type LiqMarker, type PlacedLiq } from '../liquidations/liqMath'
import { getLiqTiers, getShowLiquidations, onLiqSettingsChange } from '../liquidations/liqSettings'

type Any = any

const MAX_PER_BAR_SIDE = 3
const MERGE_PX = 5
/** Bars narrower than this merge each side into one marker. */
const MIN_BAR_PX = 3
const MAX_DRAWN = 300
const FILL_A = [0.35, 0.45, 0.55, 0.65]
const LINE_A = [0.7, 0.8, 0.9, 1]

let chart: Any = null
let series: Any = null
let requestUpdate: (() => void) | null = null
let wrapEl: HTMLElement | null = null
let tip: HTMLDivElement | null = null
let drawn: Array<LiqMarker & { r: number }> = []

/** The USDⓈ-M perpetual the chart's coin liquidates on, or null (none listed / not a coin). */
export function chartLiqSymbol(): { sym: string; mult: number } | null {
  const fut = futuresSymbolOf(state.symbol)
  if (!fut) return null
  return perpListed(fut.sym) === false ? null : fut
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
  paneViews: () => (getShowLiquidations() ? [view] : []),
}

export function attachLiqOverlay(c: Any, s: Any, wrap: HTMLElement): void {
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
    tip = document.createElement('div')
    tip.className = 'whale-tip whale-bubble-tip liq-tip'
    wrap.appendChild(tip)
    chart.subscribeCrosshairMove(onHover)
  }
}

/** Repaint on every liquidation for the charted coin and on settings changes. */
export function watchLiquidations(): () => void {
  const a = onLiqFeed((e) => {
    const s = chartLiqSymbol()
    if (!e || (s && e.sym === s.sym)) renderLiqOverlay()
  })
  const b = onLiqSettingsChange(renderLiqOverlay)
  return () => {
    a()
    b()
  }
}

let frame = 0
export function renderLiqOverlay(): void {
  if (getShowLiquidations()) startLiqFeed()
  else {
    drawn = []
    if (tip) tip.style.display = 'none'
    if (wrapEl) wrapEl.dataset.liqMarkers = '0,0,0'
  }
  if (frame || typeof requestAnimationFrame !== 'function') return
  frame = requestAnimationFrame(() => {
    frame = 0
    requestUpdate?.()
  })
}

function draw(target: Any): void {
  drawn = []
  if (!chart || !series || !getShowLiquidations()) return
  const candles = displayCandles()
  const perp = chartLiqSymbol()
  if (candles.length < 2 || !perp) return
  const list = getLiqs(perp.sym)
  const ts = chart.timeScale()
  const vr = ts.getVisibleLogicalRange()
  if (!vr || !list.length) {
    if (wrapEl) wrapEl.dataset.liqMarkers = '0,0,0'
    return
  }
  const dur = candles[candles.length - 1].t - candles[candles.length - 2].t || 60_000
  const i0 = Math.max(0, Math.floor(vr.from) - 1)
  const i1 = Math.min(candles.length - 1, Math.ceil(vr.to) + 1)
  if (i1 < i0) return
  const tFrom = candles[i0].t
  const tTo = i1 + 1 < candles.length ? candles[i1 + 1].t : candles[candles.length - 1].t + dur
  const x0 = ts.logicalToCoordinate(i0)
  const x1 = ts.logicalToCoordinate(i0 + 1)
  const spacing = x0 != null && x1 != null ? x1 - x0 : 6
  const th = liqTierThresholds(state.symbol)
  const tiers = getLiqTiers()
  const k = narrowPlot() ? 0.8 : 1

  target.useMediaCoordinateSpace((scope: Any) => {
    const { context: ctx, mediaSize } = scope
    const W: number = mediaSize.width
    const H: number = mediaSize.height
    // The buffer is in time order: start at the first visible event.
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (list[mid].t < tFrom) lo = mid + 1
      else hi = mid
    }
    const placed: PlacedLiq[] = []
    let bar = i0
    for (let j = lo; j < list.length; j++) {
      const e = list[j]
      if (e.t >= tTo) break
      if (!tiers[liqTierOf(e.usd, th)]) continue
      while (bar + 1 < candles.length && candles[bar + 1].t <= e.t) bar++
      const price = e.price / perp.mult
      const bx = ts.logicalToCoordinate(bar)
      const y = series.priceToCoordinate(price)
      if (bx == null || y == null) continue
      const span = bar + 1 < candles.length ? candles[bar + 1].t - candles[bar].t : dur
      const x = bx + ((e.t - candles[bar].t) / span - 0.5) * spacing * 0.6
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue
      placed.push({ bar, x, y, side: e.side, usd: e.usd, qty: e.qty * perp.mult, price, t: e.t })
    }
    const markers = aggregateLiqs(placed, {
      maxPerBarSide: MAX_PER_BAR_SIDE,
      px: MERGE_PX,
      barPx: spacing,
      minBarPx: MIN_BAR_PX,
    }).slice(0, MAX_DRAWN)

    const pal = chartPalette()
    ctx.save()
    // Biggest first (aggregateLiqs' order), so smaller ones stay visible on top.
    for (const m of markers) {
      const tier = liqTierOf(m.usd, th)
      const r = LIQ_TIER_R[tier] * k
      if (m.x + r < 0 || m.x - r > W || m.y + r < 0 || m.y - r > H) continue
      const col = m.side === 'long' ? pal.dn : pal.up
      ctx.beginPath()
      ctx.moveTo(m.x, m.y - r)
      ctx.lineTo(m.x + r, m.y)
      ctx.lineTo(m.x, m.y + r)
      ctx.lineTo(m.x - r, m.y)
      ctx.closePath()
      ctx.fillStyle = withAlpha(col, FILL_A[tier])
      ctx.fill()
      ctx.lineWidth = tier >= 2 ? 1.5 : 1
      ctx.strokeStyle = withAlpha(col, LINE_A[tier])
      ctx.stroke()
      drawn.push({ ...m, r })
    }
    ctx.restore()
  })
  // Readable from the page for checks: markers drawn, their summed notional
  // and how many liquidations they hold.
  if (wrapEl)
    wrapEl.dataset.liqMarkers =
      drawn.length + ',' + Math.round(drawn.reduce((t, d) => t + d.usd, 0)) + ',' + drawn.reduce((t, d) => t + d.n, 0)
}

const touchScreen = (): boolean => typeof matchMedia === 'function' && matchMedia('(hover:none)').matches

function onHover(param: Any): void {
  if (!tip) return
  const pt = param?.point
  if (!pt || (param.paneIndex ?? 0) !== 0 || !drawn.length || !getShowLiquidations()) {
    tip.style.display = 'none'
    return
  }
  const minR = touchScreen() ? 14 : 6
  let hit: (LiqMarker & { r: number }) | null = null
  let best = Infinity
  for (const d of drawn) {
    const dist = Math.abs(pt.x - d.x) + Math.abs(pt.y - d.y)
    if (dist > Math.max(d.r + 2, minR)) continue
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
  const m = hit
  const long = m.side === 'long'
  const base = state.symbol.replace(/USDT$/, '')
  const opts = { hour: '2-digit', minute: '2-digit', second: '2-digit' } as const
  const t0 = fmtChartDate(m.t, { month: 'short', day: 'numeric', ...opts })
  const range = m.t1 - m.t >= 1000 ? t0 + ' – ' + fmtChartDate(m.t1, opts) : t0
  const px = m.n > 1 && m.pHi > m.pLo ? pfmt(m.pLo) + ' – ' + pfmt(m.pHi) : pfmt(m.price)
  tip.innerHTML =
    '<b class="' +
    (long ? 'dn' : 'up') +
    '">' +
    (long ? 'Longs liquidated' : 'Shorts liquidated') +
    ' · ' +
    cfmt(m.usd) +
    '</b><span>' +
    m.qty.toLocaleString(undefined, { maximumFractionDigits: 4 }) +
    ' ' +
    base +
    ' · ' +
    px +
    '</span><span>' +
    (m.n > 1 ? m.n + ' liquidations' : '1 liquidation') +
    '</span><small>' +
    range +
    '</small><small>Binance USDⓈ-M forced orders</small>'
  tip.style.display = 'flex'
  const paneW: number = chart?.timeScale().width() || wrapSize().w || 0
  const tw = tip.offsetWidth || 220
  const left = m.x + m.r + 8
  tip.style.left = (left + tw > paneW - 4 ? Math.max(4, m.x - m.r - 8 - tw) : left) + 'px'
  tip.style.top = Math.max(4, m.y - 24) + 'px'
}
