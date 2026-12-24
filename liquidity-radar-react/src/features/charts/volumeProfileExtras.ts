// The volume-profile canvas's optional layers: the periodic profile (one
// profile per day / week / month / N bars, each in its own slot, with
// developing POC / VAH / VAL) and session breaks (dashed verticals where a
// new UTC day, week or month starts). Loaded by volumeProfileOverlay on first
// use — most charts never switch them on, and the chart chunk is near its
// size budget. Pure maths in ./volumeProfile; this file only paints.
import type { CandleFlat } from '../../services/market'
import {
  barMsOf,
  developingLevels,
  periodProfiles,
  rowMid,
  sessionBreakIndices,
  sessionBreaksApply,
  splitPeriods,
  type DevelopingLevels,
  type PeriodSpan,
  type VolumeProfile,
} from './volumeProfile'
import type { SessionBreakSettings, VolumeProfileSettings } from './overlayToggles'
import { chartZone, fmtChartDate, tzOffsetMinutes } from './timezone'

type Any = any

export interface PaintEnv {
  ctx: CanvasRenderingContext2D
  chart: Any
  series: Any
  candles: CandleFlat[]
  /** Right edge of the plot area and height of the main pane, canvas px. */
  cw: number
  ch: number
  light: boolean
}

const FONT = '10px "JetBrains Mono", monospace'
const POC = 'rgba(255,193,7,.9)'
const VA = 'rgba(41,98,255,.85)'
const DEV_POC = 'rgba(255,82,130,.9)'
const DEV_VA = 'rgba(41,98,255,.6)'

// ------------------------------------------------------------- periodic

// Periods change only with the bars, the period and its size; profiles are
// cached per period (volumeProfile.periodProfiles) and the developing levels
// per profile, so a repaint on every pan costs the pixels, not the maths.
let spanKey = ''
let spans: PeriodSpan[] = []
const profileCache = new Map<string, VolumeProfile | null>()
const devCache = new WeakMap<VolumeProfile, DevelopingLevels>()

function periodSpans(candles: CandleFlat[], s: VolumeProfileSettings): PeriodSpan[] {
  const n = candles.length
  const key = n ? [n, candles[0].t, candles[n - 1].t, s.period, s.periodBars].join('|') : ''
  if (key !== spanKey) {
    spanKey = key
    // Exchange sessions: periods roll over at UTC 00:00.
    spans = n ? splitPeriods(candles, s.period, s.periodBars, 0) : []
  }
  return spans
}

/**
 * Row edge → y for one profile with three price-scale calls instead of two
 * per row: the rows are a linear price grid, so on a linear scale y is linear
 * in the row index (checked at the middle row; a log scale falls back to a
 * call per row). Per frame this is what the layer mostly does, and the
 * chart's coordinate calls are not free.
 */
function rowYMapper(series: Any, vp: VolumeProfile): ((edge: number) => number) | null {
  const n = vp.buckets.length
  const yLo = series.priceToCoordinate(vp.lo)
  const yHi = series.priceToCoordinate(vp.hi)
  if (yLo == null || yHi == null) return null
  const yMid = series.priceToCoordinate(vp.lo + (n / 2) * vp.binSize)
  const lin = yMid != null && Math.abs(yMid - (yLo + yHi) / 2) < 0.5
  if (lin) {
    const step = (yHi - yLo) / n
    return (edge) => yLo + edge * step
  }
  return (edge) => series.priceToCoordinate(vp.lo + edge * vp.binSize) ?? NaN
}

/**
 * One profile per period in its slot: rows grow rightwards from the period's
 * first bar, the POC line spans the slot, VAH / VAL dashed; the developing
 * levels step through the period's bars when asked. Off-screen periods are
 * skipped, and a slot too narrow for rows (zoomed far out) keeps its POC only.
 * Returns the levels of the newest period, for the page to read.
 */
export function paintPeriodic(env: PaintEnv, s: VolumeProfileSettings): number[] | null {
  const { ctx, chart, series, candles, cw, ch } = env
  if (!candles.length) return null
  const ts = chart.timeScale()
  const list = periodSpans(candles, s)
  const vps = periodProfiles(candles, list, s.rows, s.valueArea / 100, profileCache)
  const split = s.display === 'updown'
  let lastLevels: number[] | null = null
  ctx.font = FONT
  ctx.textBaseline = 'middle'
  for (let k = 0; k < list.length; k++) {
    const vp = vps[k]
    if (!vp || !vp.maxVol) continue
    const { a, b } = list[k]
    const x0 = ts.timeToCoordinate(Math.floor(candles[a].t / 1000))
    const nextA = k + 1 < list.length ? list[k + 1].a : -1
    const x1 = nextA >= 0 ? ts.timeToCoordinate(Math.floor(candles[nextA].t / 1000)) : cw
    if (x0 == null || x1 == null) continue
    const x1c = Math.min(x1, cw)
    if (x1c < 0 || x0 > cw) continue
    const slot = x1c - x0
    const poc = rowMid(vp, vp.pocIdx)
    const vahP = vp.lo + (vp.vahIdx + 1) * vp.binSize
    const valP = vp.lo + vp.valIdx * vp.binSize
    if (k === list.length - 1) lastLevels = [poc, vahP, valP]
    const rowY = rowYMapper(series, vp)
    if (!rowY) continue
    if (slot >= 6) {
      const maxBar = Math.max(3, slot * 0.6)
      vp.buckets.forEach((vol, i) => {
        if (vol <= 0) return
        const y0 = rowY(i)
        const y1 = rowY(i + 1)
        if (Number.isNaN(y0) || Number.isNaN(y1)) return
        const top = Math.min(y0, y1)
        // Rows off the pane cost nothing.
        if (top > ch || top + Math.abs(y1 - y0) < 0) return
        const h = Math.max(1, Math.abs(y1 - y0) - 1)
        const w = Math.max(1, (vol / vp.maxVol) * maxBar)
        const isPoc = i === vp.pocIdx
        const inVa = i >= vp.valIdx && i <= vp.vahIdx
        if (split) {
          const al = isPoc || inVa ? 0.42 : 0.18
          const wb = w * (vp.buy[i] / vol)
          ctx.fillStyle = 'rgba(34,224,138,' + al + ')'
          ctx.fillRect(x0, top, wb, h)
          ctx.fillStyle = 'rgba(255,77,94,' + al + ')'
          ctx.fillRect(x0 + wb, top, w - wb, h)
          return
        }
        ctx.fillStyle = isPoc ? 'rgba(255,193,7,.55)' : inVa ? 'rgba(41,98,255,.32)' : 'rgba(143,160,181,.18)'
        ctx.fillRect(x0, top, w, h)
      })
    }
    // Slot divider, then the three levels across the slot.
    ctx.strokeStyle = env.light ? 'rgba(60,70,90,.22)' : 'rgba(170,180,200,.18)'
    ctx.setLineDash([2, 4])
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(Math.round(x0) + 0.5, 0)
    ctx.lineTo(Math.round(x0) + 0.5, ch)
    ctx.stroke()
    const level = (price: number, color: string, dash: number[], width: number) => {
      const y = series.priceToCoordinate(price)
      if (y == null || y < 0 || y > ch) return
      ctx.strokeStyle = color
      ctx.setLineDash(dash)
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(Math.max(0, x0), y)
      ctx.lineTo(x1c, y)
      ctx.stroke()
    }
    level(poc, POC, [], 1.2)
    if (slot >= 6) {
      level(vahP, VA, [4, 3], 1)
      level(valP, VA, [4, 3], 1)
    }
    ctx.setLineDash([])
    if (s.devLevels && slot >= 6) {
      let dev = devCache.get(vp)
      if (!dev) {
        dev = developingLevels(candles.slice(a, b), vp, s.valueArea / 100)
        devCache.set(vp, dev)
      }
      // Bars sit at even logical steps, so x is linear in the bar index:
      // two time-scale calls per period rather than one per bar per line.
      const xEnd = b - 1 > a ? ts.timeToCoordinate(Math.floor(candles[b - 1].t / 1000)) : x0
      if (xEnd == null) continue
      const dx = b - 1 > a ? (xEnd - x0) / (b - 1 - a) : 0
      const step = (rows: number[], color: string, width: number) => {
        ctx.strokeStyle = color
        ctx.lineWidth = width
        ctx.beginPath()
        let started = false
        let prevY = 0
        for (let i = a; i < b; i++) {
          const x = x0 + (i - a) * dx
          if (x < -dx) continue
          if (x > cw + dx) break
          const y = rowY(rows[i - a] + 0.5)
          if (Number.isNaN(y)) continue
          if (!started) {
            ctx.moveTo(x, y)
            started = true
          } else {
            ctx.lineTo(x, prevY)
            if (y !== prevY) ctx.lineTo(x, y)
          }
          prevY = y
        }
        if (started) ctx.stroke()
      }
      step(dev.vah, DEV_VA, 1)
      step(dev.val, DEV_VA, 1)
      step(dev.poc, DEV_POC, 1.5)
    }
    // The period's start date, when the slot has room for it.
    if (slot >= 44) {
      const label = fmtChartDate(candles[a].t, s.period === 'month' ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' })
      ctx.textAlign = 'left'
      ctx.fillStyle = env.light ? 'rgba(60,70,90,.7)' : 'rgba(170,180,200,.7)'
      ctx.fillText(label, Math.max(0, x0) + 4, ch - 8)
    }
  }
  return lastLevels
}

// ------------------------------------------------------- session breaks

let breakKey = ''
let breakIdx: number[] = []
let breakTimes: number[] = []

function offsetFor(zone: SessionBreakSettings['zone']): (ms: number) => number {
  if (zone === 'local') return (ms) => -new Date(ms).getTimezoneOffset()
  if (zone === 'chart') {
    const z = chartZone()
    return (ms) => tzOffsetMinutes(z, ms)
  }
  return () => 0
}

/**
 * The new session's date, on the clock that cut it: UTC 00:00 is still the
 * previous evening west of Greenwich, and the chart's own formatter would
 * have dated the break a day early there.
 */
function breakLabel(t: number, sb: SessionBreakSettings): string {
  const opts: Intl.DateTimeFormatOptions =
    sb.kind === 'month' ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' }
  if (sb.zone === 'chart') return fmtChartDate(t, opts)
  try {
    return new Date(t).toLocaleDateString(undefined, sb.zone === 'utc' ? { ...opts, timeZone: 'UTC' } : opts)
  } catch {
    return new Date(t).toISOString().slice(5, 10)
  }
}

/**
 * Dashed verticals between the last bar of one session and the first of the
 * next, with the new session's date along the top. Nothing from 1d up. Returns
 * how many breaks were drawn (the page reads it from the canvas).
 */
export function paintSessionBreaks(env: PaintEnv, sb: SessionBreakSettings): number {
  const { ctx, chart, candles, cw, ch } = env
  const n = candles.length
  if (n < 2 || !sessionBreaksApply(barMsOf(candles))) return 0
  const zone = sb.zone === 'chart' ? chartZone() : sb.zone
  const key = [n, candles[0].t, candles[n - 1].t, sb.kind, zone].join('|')
  if (key !== breakKey) {
    breakKey = key
    breakTimes = candles.map((c) => c.t)
    breakIdx = sessionBreakIndices(breakTimes, sb.kind, offsetFor(sb.zone))
  }
  const ts = chart.timeScale()
  ctx.strokeStyle = env.light ? 'rgba(60,70,90,.38)' : 'rgba(170,180,200,.34)'
  ctx.fillStyle = env.light ? 'rgba(60,70,90,.7)' : 'rgba(170,180,200,.72)'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 3])
  ctx.font = FONT
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  let drawn = 0
  let lastX = -Infinity
  for (const i of breakIdx) {
    const x1 = ts.timeToCoordinate(Math.floor(breakTimes[i] / 1000))
    if (x1 == null) continue
    const x0 = ts.timeToCoordinate(Math.floor(breakTimes[i - 1] / 1000))
    const x = Math.round(x0 == null ? x1 - 3 : (x0 + x1) / 2) + 0.5
    if (x < 0 || x > cw) continue
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, ch)
    ctx.stroke()
    drawn++
    // Labels only where sessions are wide enough apart not to overlap.
    if (x - lastX >= 48) {
      ctx.fillText(breakLabel(breakTimes[i], sb), x + 3, 14)
      lastX = x
    }
  }
  ctx.setLineDash([])
  return drawn
}
