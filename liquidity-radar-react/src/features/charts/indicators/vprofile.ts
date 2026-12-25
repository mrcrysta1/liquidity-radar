// Volume Profile as an indicator: a lightweight-charts custom series on the
// price pane that bins its bars' volume by price (../volumeProfile, the same
// binning as the chart overlay and the side list) and draws the histogram,
// the value area and the Point of Control.
//
// Data points: { time, o, h, l, c, v } — the chart's own candles. The range
// profiled follows the `mode` option:
//  0 visible range: the bars on screen, anchored to the right edge;
//  1 session: one profile per UTC day in view, each from its day's start;
//  2 fixed lookback: the newest `lookback` bars;
//  3 periodic: one profile per day / week / month (`period`) in view;
//  4 auto anchor: from the visible range's highest high, lowest low or
//    busiest bar (`anchorBy`) to the last bar.
// Being drawn by the series renderer, a visible-range profile follows every
// scroll and zoom with no extra wiring. With `tpo` set the same series draws
// a (simplified) TPO / market profile: each row counts the bars that traded
// through it instead of summing their volume, so the POC is the price with
// the most time at it. TradingView's letters per 30-minute block are not
// drawn; the histogram, value area and POC are.
import type { CandleFlat } from '../../../services/market'
import { buildVolumeProfile, clampRows } from '../volumeProfile.ts'
import type { VolumeProfile } from '../volumeProfile.ts'
import { vwapPeriod } from '../../../utils/indicators.ts'

type Any = any

export interface VProfileOptions {
  mode: number
  lookback: number
  rows: number
  /** Value area, percent. */
  va: number
  /** Histogram length at the busiest row, percent of the range's width. */
  width: number
  /** Periodic mode: 0 day, 1 week, 2 month. */
  period: number
  /** Auto mode: anchor at the 0 highest high, 1 lowest low, 2 largest volume. */
  anchorBy: number
  /** Count bars per row (time at price) instead of volume. */
  tpo: number
  upColor: string
  downColor: string
  pocColor: string
  vaLineColor: string
}

const DEFAULTS: VProfileOptions = {
  mode: 0,
  lookback: 200,
  rows: 48,
  va: 70,
  width: 30,
  period: 0,
  anchorBy: 0,
  tpo: 0,
  upColor: 'rgba(41,98,255,.42)',
  downColor: 'rgba(251,192,45,.42)',
  pocColor: '#F23645',
  vaLineColor: 'rgba(41,98,255,.9)',
}

const MAX_SESSIONS = 40

/** What the auto anchor needs of each bar. */
export type RangeBar = { h: number; l: number; v: number }

/** The bar index ranges a profile is drawn for, by mode. Exported for tests. */
export function profileRanges(
  times: number[],
  mode: number,
  visible: { from: number; to: number } | null,
  lookback: number,
  extra: { period?: number; anchorBy?: number; bars?: RangeBar[] } = {},
): Array<[number, number]> {
  const n = times.length
  if (!n) return []
  if (mode === 2) return [[Math.max(0, n - Math.max(1, Math.floor(lookback))), n - 1]]
  const from = visible ? Math.max(0, Math.floor(visible.from)) : 0
  const to = visible ? Math.min(n - 1, Math.ceil(visible.to)) : n - 1
  if (to < from) return []
  if (mode === 4) {
    // Anchor at the extreme of the bars on screen, run to the newest bar.
    const bars = extra.bars
    if (!bars) return [[from, n - 1]]
    const by = extra.anchorBy ?? 0
    let best = from
    for (let i = from + 1; i <= to; i++) {
      const c = bars[i]
      const k = bars[best]
      if (by === 0 ? c.h > k.h : by === 1 ? c.l < k.l : c.v > k.v) best = i
    }
    return [[best, n - 1]]
  }
  if (mode !== 1 && mode !== 3) return [[from, to]]
  // Sessions / periods: each UTC day (week, month) touching the view, from its first bar.
  const out: Array<[number, number]> = []
  let s = from
  const anchor = mode === 3 ? (extra.period ?? 0) + 1 : 1
  const key = (i: number) => vwapPeriod(times[i], anchor)
  while (s > 0 && key(s - 1) === key(s)) s--
  for (let i = s; i <= to; i++) {
    if (i === to || key(i + 1) !== key(i)) {
      out.push([s, i])
      s = i + 1
    }
  }
  return out.slice(-MAX_SESSIONS)
}

/**
 * Time-at-price profile of these bars: a row's count is how many bars
 * traded through it (one per bar, however many rows the bar spans), the
 * buy share how many of those closed up. Same shape as a volume profile so
 * the POC and value area come from the same code.
 */
export function buildTpoProfile(w: CandleFlat[], rows: number, valueArea: number): VolumeProfile | null {
  if (!w.length) return null
  rows = clampRows(rows)
  let lo = Infinity
  let hi = -Infinity
  for (const c of w) {
    if (c.l < lo) lo = c.l
    if (c.h > hi) hi = c.h
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null
  const binSize = (hi - lo || 1) / rows
  const row = (p: number) => Math.max(0, Math.min(rows - 1, Math.floor((p - lo) / binSize)))
  // Each bar's "volume" is the number of rows it touches: buildVolumeProfile
  // spreads it evenly, so every row it crosses counts exactly one.
  const counted = w.map((c) => {
    const span = row(c.h) - row(c.l) + 1
    return { ...c, v: span, tb: c.c >= c.o ? span : 0 }
  })
  return buildVolumeProfile(counted, rows, valueArea)
}

export function vprofileView(): Any {
  let data: Any = null
  let opts: VProfileOptions = { ...DEFAULTS }
  return {
    priceValueBuilder: (d: Any) => [d.c],
    isWhitespace: (d: Any) => d.v === undefined,
    defaultOptions: () => ({ ...DEFAULTS }),
    update(d: Any, o: Any) {
      data = d
      opts = { ...DEFAULTS, ...(o || {}) }
    },
    renderer() {
      return {
        draw(target: Any, priceToCoordinate: (p: number) => number | null) {
          target.useBitmapCoordinateSpace((scope: Any) => {
            const { context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr } = scope
            if (!data || !data.bars.length) return
            const bars = data.bars
            const times = bars.map((b: Any) => (b.originalData?.time ?? 0) * 1000)
            const extra =
              opts.mode === 4
                ? { anchorBy: opts.anchorBy, bars: bars.map((b: Any) => b.originalData || { h: 0, l: 0, v: 0 }) }
                : { period: opts.period }
            const ranges = profileRanges(times, opts.mode, data.visibleRange, opts.lookback, extra)
            ranges.forEach(([a, b]) => {
              const w: CandleFlat[] = []
              for (let i = a; i <= b; i++) {
                const d = bars[i].originalData
                if (d && d.v !== undefined)
                  w.push({ t: times[i], o: d.o, h: d.h, l: d.l, c: d.c, v: d.v })
              }
              const vp = opts.tpo
                ? buildTpoProfile(w, opts.rows, opts.va / 100)
                : buildVolumeProfile(w, opts.rows, opts.va / 100)
              if (!vp || !vp.totalVol) return
              const x0 = bars[a].x * hr
              const x1 = bars[b].x * hr
              const span = Math.max(x1 - x0, 24 * hr)
              const len = (span * Math.min(100, Math.max(1, opts.width))) / 100
              // Visible range hugs the right edge, as TradingView's VPVR.
              const right = opts.mode === 0
              for (let r = 0; r < vp.buckets.length; r++) {
                const vol = vp.buckets[r]
                if (!vol) continue
                const yTop = priceToCoordinate(vp.lo + (r + 1) * vp.binSize)
                const yBot = priceToCoordinate(vp.lo + r * vp.binSize)
                if (yTop == null || yBot == null) continue
                const top = Math.round(Math.min(yTop, yBot) * vr) + 1
                const h = Math.max(1, Math.round(Math.abs(yBot - yTop) * vr) - 1)
                const total = (len * vol) / vp.maxVol
                const up = (total * vp.buy[r]) / vol
                const inVa = r >= vp.valIdx && r <= vp.vahIdx
                ctx.globalAlpha = inVa ? 1 : 0.45
                ctx.fillStyle = opts.upColor
                ctx.fillRect(right ? x1 - total : x0, top, up, h)
                ctx.fillStyle = opts.downColor
                ctx.fillRect(right ? x1 - total + up : x0 + up, top, total - up, h)
              }
              ctx.globalAlpha = 1
              const line = (price: number, color: string, dash: number[]) => {
                const y = priceToCoordinate(price)
                if (y == null) return
                const yy = Math.round(y * vr) + 0.5
                ctx.strokeStyle = color
                ctx.lineWidth = Math.max(1, Math.round(hr))
                ctx.setLineDash(dash.map((d) => d * hr))
                ctx.beginPath()
                ctx.moveTo(x0, yy)
                ctx.lineTo(Math.max(x1, x0 + span), yy)
                ctx.stroke()
              }
              line(vp.lo + (vp.vahIdx + 1) * vp.binSize, opts.vaLineColor, [4, 3])
              line(vp.lo + vp.valIdx * vp.binSize, opts.vaLineColor, [4, 3])
              line(vp.lo + (vp.pocIdx + 0.5) * vp.binSize, opts.pocColor, [])
              ctx.setLineDash([])
            })
          })
        },
      }
    },
  }
}
