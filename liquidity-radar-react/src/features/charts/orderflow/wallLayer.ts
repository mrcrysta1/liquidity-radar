// Large resting orders on the price chart, CoinGlass-style: each wall
// (features/orderbook/walls) is a horizontal band at its price from the
// moment it appeared to now — asks red above price, bids green below — in
// five thickness / opacity tiers by size (×1, ×2, ×4, ×8, ×16 the coin's
// threshold), with a compact "$1.2M · 3m" label at its live end. Walls that
// ended stay a while, faded, marked ✓ filled or ✗ pulled. Walls younger than
// the spoof filter's minimum age are not drawn. Hovering a band shows its
// start time, start / peak / current / executed USD and state.
//
// A series primitive on the price series, like the depth heatmap, so it
// lives in the price pane on its scale and follows style changes with it.
import type { CandleFlat } from '../../../services/market'
import { cfmt, pfmt } from '../../../utils/format'
import { fmtChartDate } from '../timezone'
import { xOfTime } from './timeX'
import { getWalls } from '../../orderbook/bookSignals'
import type { WallsRead } from '../../orderbook/bookSignals'
import { getShowWalls, getWallSettings } from '../../orderbook/wallSettings'
import { fmtAge, fmtWallUsd, wallTier } from '../../orderbook/walls'
import type { Wall } from '../../orderbook/walls'

type Any = any

/** Most open walls drawn per side (the biggest), and ended walls drawn. */
const MAX_OPEN_PER_SIDE = 12
const MAX_ENDED = 40
const THICK = [2, 3, 4, 6, 8]
/** Shortest band drawn (px). */
const MIN_BAND_PX = 18

interface Drawn {
  w: Wall
  x0: number
  x1: number
  y: number
  half: number
  labelEnd: number
}

/** The walls to draw now, after the spoof filter and the per-side cap. */
export function visibleWalls(r: WallsRead, now: number, minAgeMs: number, history: boolean): Wall[] {
  const old = (w: Wall): boolean => w.preexisting || (w.endT || now) - w.startT >= minAgeMs
  const open = r.open.filter(old)
  const pick = (side: 'bid' | 'ask'): Wall[] =>
    open
      .filter((w) => w.side === side)
      .sort((a, b) => b.curUsd - a.curUsd)
      .slice(0, MAX_OPEN_PER_SIDE)
  const out = pick('ask').concat(pick('bid'))
  if (history) out.unshift(...r.history.filter(old).slice(-MAX_ENDED))
  return out
}

export function createWallLayer(deps: { chart: Any; bars: () => CandleFlat[] }) {
  let series: Any = null
  let requestUpdate: (() => void) | null = null
  let drawn: Drawn[] = []
  let tip: HTMLDivElement | null = null
  /** Label widths: the layer repaints with every trade, the labels change far less often. */
  const widths = new Map<string, number>()

  function draw(target: Any): void {
    drawn = []
    if (!getShowWalls() || !series) return
    const r = getWalls()
    if (!r) return
    const bars = deps.bars()
    if (bars.length < 2) return
    const now = Date.now()
    const set = getWallSettings()
    const list = visibleWalls(r, now, set.minAgeSec * 1000, set.history)
    if (!list.length) return
    target.useMediaCoordinateSpace((scope: Any) => {
      const { context: ctx, mediaSize } = scope
      const W = mediaSize.width
      const H = mediaSize.height
      const xNow = xOfTime(deps.chart, bars, now) ?? W
      ctx.save()
      ctx.font = '600 10px "JetBrains Mono", monospace'
      ctx.textBaseline = 'middle'
      for (const w of list) {
        const y = series.priceToCoordinate(w.price)
        if (y == null || y < -10 || y > H + 10) continue
        const ended = w.state !== 'open'
        const tier = wallTier(ended ? w.peakUsd : w.curUsd, r.threshold)
        const th = THICK[tier - 1]
        const x0raw = w.startT < bars[0].t ? 0 : (xOfTime(deps.chart, bars, w.startT) ?? 0)
        const x1 = ended ? (xOfTime(deps.chart, bars, w.endT) ?? xNow) : xNow
        // On higher timeframes a wall seen for a minute is a sliver inside
        // the last bar: give every band a readable minimum length.
        const x0 = Math.min(x0raw, x1 - MIN_BAND_PX)
        if (x1 < 0 || x0 > W) continue
        const bid = w.side === 'bid'
        const rgb = bid ? '38,166,154' : '239,83,80'
        const a = ended ? 0.22 : 0.3 + 0.12 * tier
        const top = Math.round(y - th / 2)
        // Already resting when the book was loaded: its real start is
        // unknown, so the stretch before the load is drawn faint and dashed
        // across the view — the level reads as old, not as new.
        if (w.preexisting && x0 > 0) {
          ctx.strokeStyle = 'rgba(' + rgb + ',' + (ended ? 0.18 : 0.28) + ')'
          ctx.lineWidth = Math.max(1, th / 2)
          ctx.setLineDash([4, 4])
          ctx.beginPath()
          ctx.moveTo(0, Math.round(y) + 0.5)
          ctx.lineTo(x0, Math.round(y) + 0.5)
          ctx.stroke()
          ctx.setLineDash([])
        }
        ctx.fillStyle = 'rgba(' + rgb + ',' + a + ')'
        ctx.fillRect(Math.max(0, x0), top, Math.max(2, x1 - Math.max(0, x0)), th)
        // A crisp edge on the live end.
        if (!ended) {
          ctx.fillStyle = 'rgba(' + rgb + ',.95)'
          ctx.fillRect(x1 - 2, top - 1, 2, th + 2)
        }
        const label = ended
          ? (w.state === 'filled' ? '✓ ' : w.state === 'pulled' ? '✗ ' : '… ') + fmtWallUsd(w.peakUsd)
          : fmtWallUsd(w.curUsd) + ' · ' + (w.preexisting ? '>' : '') + fmtAge(now - w.startT)
        const known = widths.get(label)
        const tw: number = known ?? ctx.measureText(label).width
        if (known == null) {
          if (widths.size > 400) widths.clear()
          widths.set(label, tw)
        }
        let lx = x1 + 5
        if (lx + tw + 6 > W) lx = Math.max(2, x0 - tw - 8)
        let labelEnd = x1
        if (!ended || tier >= 2) {
          ctx.fillStyle = ended ? 'rgba(20,24,33,.45)' : 'rgba(20,24,33,.78)'
          ctx.fillRect(lx - 3, Math.round(y) - 7, tw + 6, 14)
          ctx.fillStyle = ended ? 'rgba(' + rgb + ',.7)' : 'rgb(' + rgb + ')'
          ctx.textAlign = 'left'
          ctx.fillText(label, lx, Math.round(y))
          labelEnd = Math.max(x1, lx + tw + 3)
        }
        drawn.push({ w, x0: Math.max(0, Math.min(x0, lx - 3)), x1: x1, y, half: th / 2, labelEnd })
      }
      ctx.restore()
    })
  }

  function onHover(param: Any): void {
    if (!tip) return
    const pt = param?.point
    if (!pt || (param.paneIndex ?? 0) !== 0 || !drawn.length || !getShowWalls()) {
      tip.style.display = 'none'
      return
    }
    let hit: Drawn | null = null
    let best = Infinity
    for (const d of drawn) {
      const dy = Math.abs(pt.y - d.y)
      if (dy > Math.max(5, d.half + 3)) continue
      if (pt.x < d.x0 - 4 || pt.x > Math.max(d.x1, d.labelEnd) + 4) continue
      // Open walls over ended ones, then the closest.
      const score = dy + (d.w.state === 'open' ? 0 : 10)
      if (score < best) {
        best = score
        hit = d
      }
    }
    if (!hit) {
      tip.style.display = 'none'
      return
    }
    const w = hit.w
    const r = getWalls()
    const t = (ms: number): string =>
      fmtChartDate(ms, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    const now = Date.now()
    const dist = r && r.mid > 0 ? ((w.price - r.mid) / r.mid) * 100 : 0
    const state =
      w.state === 'open'
        ? 'Resting'
        : w.state === 'filled'
          ? '✓ Filled'
          : w.state === 'pulled'
            ? '✗ Pulled (cancelled)'
            : 'Ended — reading the tape'
    const rows = [
      '<b class="' + (w.side === 'bid' ? 'up' : 'dn') + '">' + (w.side === 'bid' ? 'Bid wall' : 'Ask wall') + ' · ' + pfmt(w.price) + '</b>',
      '<span>' + state + ' · ' + (dist >= 0 ? '+' : '') + dist.toFixed(2) + '% from mid</span>',
      '<span>Start ' + (w.preexisting ? 'before ' : '') + t(w.startT) + '</span>',
      w.endT ? '<span>End ' + t(w.endT) + ' · lived ' + fmtAge(w.endT - w.startT) + '</span>' : '<span>Age ' + (w.preexisting ? '>' : '') + fmtAge(now - w.startT) + ' · changed ' + fmtAge(now - w.lastChangeT) + ' ago</span>',
      '<span>Start ' + cfmt(w.startUsd) + ' · peak ' + cfmt(w.peakUsd) + '</span>',
      '<span>Now ' + cfmt(w.curUsd) + ' · executed ' + cfmt(w.execUsd) + '</span>',
    ]
    tip.innerHTML = rows.join('')
    const host = tip.parentElement
    const hw = host ? host.clientWidth : 800
    const hh = host ? host.clientHeight : 500
    tip.style.display = 'flex'
    const tw = tip.offsetWidth || 220
    const tH = tip.offsetHeight || 110
    tip.style.left = Math.max(4, Math.min(hw - tw - 4, pt.x + 14)) + 'px'
    tip.style.top = Math.max(4, Math.min(hh - tH - 4, pt.y + 14)) + 'px'
  }

  const view = {
    zOrder: () => 'normal' as const,
    renderer: () => ({ draw }),
  }
  const primitive = {
    attached(p: Any) {
      series = p.series
      requestUpdate = p.requestUpdate
    },
    detached() {
      series = null
      requestUpdate = null
    },
    updateAllViews() {},
    paneViews: () => (getShowWalls() ? [view] : []),
  }

  /** Hover tooltip host: the chart's own container. */
  function mountTip(): void {
    if (tip) return
    const el: HTMLElement | null = deps.chart.chartElement?.()?.parentElement ?? null
    if (!el) return
    tip = document.createElement('div')
    tip.className = 'whale-tip wall-tip'
    el.appendChild(tip)
    deps.chart.subscribeCrosshairMove(onHover)
  }

  return {
    primitive,
    mountTip,
    repaint: () => requestUpdate?.(),
    hideTip: () => {
      if (tip) tip.style.display = 'none'
    },
  }
}
