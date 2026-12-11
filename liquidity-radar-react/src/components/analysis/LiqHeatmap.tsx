// Liquidation heatmap for the Analysis tab — the Pro terminal's panel, wired
// to this app's data layer, styled after CoinGlass's liquidation heatmap:
// deep-purple floor, blue → cyan → yellow intensity, price drawn in white and
// grey over it, a USD colour bar beside it and a crosshair tooltip.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  COLORMAPS,
  MODELS,
  RANGES,
  buildHeatmap,
  clipLevel,
} from '../../features/analysis/liqHeatmap/engine'
import { fmtUsd } from '../../utils/format'
import { Empty, ErrorState, Loading } from '../common/State'
import type { ColormapId, Heatmap, OiPoint } from '../../features/analysis/liqHeatmap/engine'
import { HeatRaster, buildLut, niceTicks, rampCss, timeTicks, tickUsd } from '../../features/analysis/liqHeatmap/render'
import { loadCandleWindow } from '../../services/marketData'
import type { CandleFlat } from '../../services/market'
import { state } from '../../services/store'
import './LiqHeatmap.css'
import { instrumentOf } from '../../constants/instruments'
import { baseOf } from '../../utils/coins'
import { poll } from '../../services/pollScheduler'
import { canvasDpr } from '../../features/charts/canvasDpr'
import {
  getRange,
  getTools,
  getView,
  publishHeat,
  setRange,
  setTools,
  setView,
  useHeatShared,
} from '../../features/analysis/liqHeatmap/shared'
import type { HeatView } from '../../features/analysis/liqHeatmap/shared'

const VIEWS: Array<[HeatView, string, string]> = [
  ['heat', 'Heatmap', 'Estimated liquidation density'],
  ['liq', 'Liquidity', 'Mark the strongest live clusters'],
  ['lev', 'Leverage', 'Choose the leverage mix the estimate assumes'],
  ['fvg', 'FVG', 'Fair value gaps: three-bar imbalances not yet traded back through'],
]

type Mode = 'cum' | 'inst'
const MODES: Array<[Mode, string, string]> = [
  ['cum', 'Cumulative', 'Levels pile up and persist until price sweeps them'],
  ['inst', 'Instant', 'Only the levels each bar opened, nothing carried over'],
]
const RANGE_SHORT: Record<string, string> = { '12h': '12h', '24h': '24h', '3d': '3d', '1w': '1W', '1m': '1M', '4mo': '4M' }

type Gap = { from: number; lo: number; hi: number; up: boolean }
/** Three-bar imbalances: bar i-1 and bar i+1 do not overlap. Kept while unfilled. */
function fairValueGaps(cs: CandleFlat[]): Gap[] {
  const out: Gap[] = []
  for (let i = 1; i < cs.length - 1; i++) {
    const a = cs[i - 1]
    const c = cs[i + 1]
    let g: Gap | null = null
    if (c.l > a.h) g = { from: i - 1, lo: a.h, hi: c.l, up: true }
    else if (c.h < a.l) g = { from: i - 1, lo: c.h, hi: a.l, up: false }
    if (!g) continue
    const gap = g
    const filled = cs.slice(i + 2).some((k) => (gap.up ? k.l <= gap.lo : k.h >= gap.hi))
    if (!filled) out.push(gap)
  }
  return out.slice(-12)
}

// Plot inset inside the canvas: price axis on the right, time axis below.
const PAD = { l: 0, r: 64, t: 10, b: 24 }
/** < 1 lifts the faint end of the ramp so thin bands still show. */
const GAMMA = 0.72
const BG = '#0C0A1A'
const AXIS_TXT = '#9AA3B8'
const FONT = '500 10.5px "JetBrains Mono", ui-monospace, monospace'
const FONT_B = '700 10.5px "JetBrains Mono", ui-monospace, monospace'
const CANDLE_UP = '#F2F4F8'
const CANDLE_DN = '#8E95A8'

const NF0 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const NF2 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const NF5 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 5 })
const fmtPrice = (p: number, span: number) =>
  (span >= 500 ? NF0 : span >= 2 ? NF2 : NF5).format(p)
const T_DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const T_HM = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
const T_FULL = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

interface Hover {
  x: number
  y: number
  touch: boolean
}

export function LiqHeatmap() {
  const [symbol, setSymbol] = useState<string>(() => String(state.symbol || 'BTCUSDT'))
  useHeatShared()
  const range = getRange()
  const view = getView()
  const tools = getTools()
  const [modelId, setModelId] = useState('m1')
  const [cmap, setCmap] = useState<ColormapId>('coinglass')
  const [mode, setMode] = useState<Mode>('cum')
  const [threshold, setThreshold] = useState(0.97)
  const [showCandles, setShowCandles] = useState(true)
  const [full, setFull] = useState(false)
  const [candles, setCandles] = useState<CandleFlat[]>([])
  const [loadedKey, setLoadedKey] = useState('')
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading')
  const [err, setErr] = useState<string>()
  // Open interest is refreshed by the engine; re-read it whenever candles land.
  const [oi, setOi] = useState<OiPoint[]>([])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const rasterRef = useRef<HeatRaster | null>(null)
  const hoverRef = useRef<Hover | null>(null)
  const overlayRef = useRef<() => void>(() => {})

  const r = RANGES.find((x) => x.id === range) ?? RANGES[1]
  const model = MODELS.find((m) => m.id === modelId) ?? MODELS[0]
  const key = symbol + '|' + r.tf + '|' + r.bars

  // The engine owns the selected symbol; poll it rather than reach into it.
  // (pollScheduler: stands down while the page is hidden, checks once on return.)
  useEffect(
    () =>
      poll(() => {
        const s = String(state.symbol || 'BTCUSDT')
        setSymbol((prev) => (prev === s ? prev : s))
      }, 1500),
    [],
  )

  useEffect(() => {
    let alive = true
    const load = () =>
      loadCandleWindow(symbol, r.tf, r.bars)
        .then((c) => {
          if (!alive) return
          setCandles(c)
          setLoadedKey(key)
          // oiHist belongs to whichever crypto symbol was last charted. Using
          // it here would scale gold's notional by Bitcoin's open interest.
          const raw = instrumentOf(symbol)
            ? null
            : (state.oiHist as Array<{ ts: number; openInterest: number }> | null)
          setOi(Array.isArray(raw) ? raw.map((x) => ({ ts: x.ts, value: x.openInterest })) : [])
          setStatus('ok')
          setErr(undefined)
        })
        .catch((e) => {
          if (!alive) return
          setStatus('error')
          setErr(e instanceof Error ? e.message : String(e))
        })
    load()
    // Was a raw setInterval — kept firing this REST fetch every 60s even
    // with the tab backgrounded while this panel happened to be open.
    const stop = poll(load, 60000)
    return () => {
      alive = false
      stop()
    }
  }, [symbol, r.tf, r.bars, key])

  // Funding is the one public number that says which side is actually crowded,
  // so the model uses it instead of assuming a balanced book. It is re-read
  // when the candles refresh rather than on its own timer — the engine already
  // polls it every 30s, and a heatmap rebuilt on a funding tick alone would
  // redraw for a number that barely moves.
  const funding = useMemo(() => {
    const fr = state.fr as { lastFundingRate?: string | number } | null
    const v = fr?.lastFundingRate
    const n = v == null ? NaN : Number(v)
    return isFinite(n) ? n : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, symbol])

  const heat: Heatmap | null = useMemo(
    () => (candles.length ? buildHeatmap(candles, { bins: full ? 260 : 180, model, oi, funding }) : null),
    [candles, model, oi, full, funding],
  )

  // The zone, level and profile cards read this exact map.
  useEffect(() => {
    publishHeat(heat, symbol)
  }, [heat, symbol])

  const lut = useMemo(() => buildLut(COLORMAPS[cmap] ?? COLORMAPS.coinglass, GAMMA), [cmap])
  const clip = useMemo(() => {
    if (!heat) return 1
    return mode === 'inst'
      ? clipLevel(heat, threshold, heat.instant, heat.instantMax)
      : clipLevel(heat, threshold)
  }, [heat, mode, threshold])
  const legend = useMemo(() => {
    // No map yet → no scale, rather than a meaningless 0…$1.
    const ticks = heat ? niceTicks(0, clip, 4).filter((v) => v <= clip) : []
    return {
      ticks,
      style: {
        '--liq-ramp-v': rampCss(lut, 'to top'),
        '--liq-ramp-h': rampCss(lut, 'to right'),
      } as CSSProperties,
    }
  }, [clip, lut, heat])

  // Escape leaves full screen, and the page behind must not scroll under it.
  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setFull(false)
    }
    document.addEventListener('keydown', onKey, true)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = prev
    }
  }, [full])

  useEffect(() => {
    const cv = canvasRef.current
    const ov = overRef.current
    const el = wrapRef.current
    const tip = tipRef.current
    if (!cv || !ov || !el || !tip) return
    const grid = heat ? (mode === 'inst' ? heat.instant : heat.grid) : null
    let W = 0
    let H = 0
    let dpr = 1
    let gw = 0
    let gh = 0
    const span = heat ? heat.priceMax - heat.priceMin : 1
    const yOf = (p: number) => (heat ? PAD.t + gh - ((p - heat.priceMin) / span) * gh : 0)
    const priceAt = (y: number) => (heat ? heat.priceMin + (1 - (y - PAD.t) / gh) * span : 0)
    const tipTime = tip.querySelector<HTMLElement>('[data-k="t"]')
    const tipPrice = tip.querySelector<HTMLElement>('[data-k="p"]')
    const tipSide = tip.querySelector<HTMLElement>('[data-k="s"]')
    const tipVal = tip.querySelector<HTMLElement>('[data-k="v"]')
    const tipSw = tip.querySelector<HTMLElement>('[data-k="sw"]')

    const drawBase = () => {
      W = el.clientWidth
      H = el.clientHeight
      if (!W || !H) return
      // Capped on phones (features/charts/canvasDpr): both layers repaint live.
      dpr = canvasDpr(W, H)
      const bw = Math.round(W * dpr)
      const bh = Math.round(H * dpr)
      if (cv.width !== bw || cv.height !== bh) {
        cv.width = bw
        cv.height = bh
      }
      if (ov.width !== bw || ov.height !== bh) {
        ov.width = bw
        ov.height = bh
      }
      const ctx = cv.getContext('2d')
      if (!ctx) return
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = BG
      ctx.fillRect(0, 0, bw, bh)
      gw = W - PAD.l - PAD.r
      gh = H - PAD.t - PAD.b
      if (!heat || !grid || gw <= 0 || gh <= 0) return

      // Heat cells: painted at device resolution vertically, one pixel per
      // bar horizontally, then stretched without smoothing so bars stay crisp.
      const x0 = Math.round(PAD.l * dpr)
      const x1 = Math.round((PAD.l + gw) * dpr)
      const y0 = Math.round(PAD.t * dpr)
      const y1 = Math.round((PAD.t + gh) * dpr)
      const raster = (rasterRef.current ??= new HeatRaster())
      const img = raster.paint(grid, heat.cols, heat.bins, y1 - y0, clip, lut)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const colW = gw / heat.cols
      const ticks = niceTicks(heat.priceMin, heat.priceMax, Math.max(3, Math.floor(gh / 46)))

      // Faint price grid, under the candles.
      ctx.strokeStyle = 'rgba(255,255,255,.06)'
      ctx.lineWidth = 1
      ctx.beginPath()
      for (const p of ticks) {
        const y = Math.round(yOf(p)) + 0.5
        ctx.moveTo(PAD.l, y)
        ctx.lineTo(PAD.l + gw, y)
      }
      ctx.stroke()

      if (showCandles) {
        // Two passes per colour (wicks, then bodies), one path each.
        const bodyW = Math.max(1, Math.min(9, colW * 0.62))
        for (let pass = 0; pass < 2; pass++) {
          const up = pass === 0
          ctx.strokeStyle = ctx.fillStyle = up ? CANDLE_UP : CANDLE_DN
          ctx.lineWidth = 1
          ctx.beginPath()
          for (let i = 0; i < heat.candles.length; i++) {
            const k = heat.candles[i]
            if (k.c >= k.o !== up) continue
            const x = Math.round(PAD.l + (i + 0.5) * colW) + 0.5
            ctx.moveTo(x, yOf(k.h))
            ctx.lineTo(x, yOf(k.l))
          }
          ctx.stroke()
          ctx.beginPath()
          for (let i = 0; i < heat.candles.length; i++) {
            const k = heat.candles[i]
            if (k.c >= k.o !== up) continue
            const x = PAD.l + (i + 0.5) * colW
            const ya = yOf(Math.max(k.o, k.c))
            const yb = yOf(Math.min(k.o, k.c))
            ctx.rect(x - bodyW / 2, ya, bodyW, Math.max(1, yb - ya))
          }
          ctx.fill()
        }
      }

      if (view === 'fvg') {
        for (const g of fairValueGaps(heat.candles)) {
          const x = PAD.l + g.from * colW
          const ya = yOf(g.hi)
          const yb = yOf(g.lo)
          ctx.fillStyle = g.up ? 'rgba(34,224,138,.22)' : 'rgba(255,77,94,.22)'
          ctx.fillRect(x, ya, PAD.l + gw - x, Math.max(2, yb - ya))
          ctx.strokeStyle = g.up ? 'rgba(34,224,138,.8)' : 'rgba(255,77,94,.8)'
          ctx.lineWidth = 1
          ctx.strokeRect(x, ya, PAD.l + gw - x, Math.max(2, yb - ya))
        }
      }
      if (view === 'liq') {
        ctx.font = FONT_B
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        // Strongest first; a label that would sit on one already drawn is
        // skipped (its line still shows).
        const taken: number[] = []
        heat.levels.slice(0, 5).forEach((l, i) => {
          const y = Math.round(yOf(l.price)) + 0.5
          ctx.strokeStyle = i === 0 ? '#FFEC28' : 'rgba(255,255,255,.75)'
          ctx.lineWidth = i === 0 ? 2 : 1
          ctx.setLineDash([6, 4])
          ctx.beginPath()
          ctx.moveTo(PAD.l, y)
          ctx.lineTo(PAD.l + gw, y)
          ctx.stroke()
          ctx.setLineDash([])
          if (taken.some((t) => Math.abs(t - y) < 16)) return
          taken.push(y)
          const txt = '$' + fmtUsd(l.value)
          ctx.fillStyle = 'rgba(12,10,26,.85)'
          ctx.fillRect(PAD.l + 6, y - 15, ctx.measureText(txt).width + 10, 14)
          ctx.fillStyle = '#fff'
          ctx.fillText(txt, PAD.l + 11, y - 8)
        })
      }

      // Price axis.
      const last = heat.candles[heat.candles.length - 1].c
      const yl = Math.round(yOf(last)) + 0.5
      ctx.font = FONT
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = AXIS_TXT
      for (const p of ticks) {
        const y = Math.round(yOf(p))
        if (Math.abs(y - yl) < 12 || y < PAD.t + 5 || y > PAD.t + gh - 4) continue
        ctx.fillText(fmtPrice(p, span), PAD.l + gw + 8, y)
      }

      // Last price: dashed line and a tag on the axis.
      ctx.strokeStyle = 'rgba(255,255,255,.7)'
      ctx.setLineDash([4, 3])
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(PAD.l, yl)
      ctx.lineTo(PAD.l + gw, yl)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(PAD.l + gw + 2, yl - 8.5, PAD.r - 4, 17)
      ctx.fillStyle = BG
      ctx.font = FONT_B
      ctx.fillText(fmtPrice(last, span), PAD.l + gw + 6, yl)

      // Time axis.
      ctx.font = FONT
      ctx.fillStyle = AXIS_TXT
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      const tz = new Date(heat.times[0]).getTimezoneOffset() * 60000
      for (const [i, day] of timeTicks(heat.times, gw, gw < 420 ? 58 : 84, tz)) {
        const x = PAD.l + i * colW
        if (x < 22 || x > PAD.l + gw - 22) continue
        ctx.fillText((day ? T_DAY : T_HM).format(heat.times[i]), Math.round(x), H - 8)
      }
    }

    const drawOverlay = () => {
      const octx = ov.getContext('2d')
      if (!octx) return
      octx.setTransform(1, 0, 0, 1, 0, 0)
      octx.clearRect(0, 0, ov.width, ov.height)
      const h = hoverRef.current
      if (!h || !heat || !grid || gw <= 0 || gh <= 0) {
        tip.style.visibility = 'hidden'
        return
      }
      const colW = gw / heat.cols
      const col = Math.max(0, Math.min(heat.cols - 1, Math.floor((h.x - PAD.l) / colW)))
      const y = Math.max(PAD.t, Math.min(PAD.t + gh, h.y))
      const price = priceAt(y)
      // Same interpolation as the raster, so the tooltip reads the colour under the cursor.
      const pos = ((price - heat.priceMin) / span) * heat.bins - 0.5
      const b0 = Math.max(0, Math.min(heat.bins - 1, Math.floor(pos)))
      const b1 = Math.min(heat.bins - 1, b0 + 1)
      const f = Math.max(0, Math.min(1, pos - b0))
      const base = col * heat.bins
      const value = grid[base + b0] + (grid[base + b1] - grid[base + b0]) * f
      const cx = Math.round(PAD.l + (col + 0.5) * colW) + 0.5
      const cy = Math.round(y) + 0.5

      octx.setTransform(dpr, 0, 0, dpr, 0, 0)
      octx.strokeStyle = 'rgba(255,255,255,.55)'
      octx.lineWidth = 1
      octx.setLineDash([3, 3])
      octx.beginPath()
      octx.moveTo(PAD.l, cy)
      octx.lineTo(PAD.l + gw, cy)
      octx.moveTo(cx, PAD.t)
      octx.lineTo(cx, PAD.t + gh)
      octx.stroke()
      octx.setLineDash([])
      // Axis tags for the crosshair.
      octx.font = FONT_B
      octx.textBaseline = 'middle'
      octx.textAlign = 'left'
      octx.fillStyle = '#3A3F5C'
      octx.fillRect(PAD.l + gw + 2, cy - 8.5, PAD.r - 4, 17)
      octx.fillStyle = '#FFFFFF'
      octx.fillText(fmtPrice(price, span), PAD.l + gw + 6, cy)
      const tl = T_FULL.format(heat.times[col])
      const tw = octx.measureText(tl).width + 12
      const tx = Math.max(PAD.l, Math.min(PAD.l + gw - tw, cx - tw / 2))
      octx.fillStyle = '#3A3F5C'
      octx.fillRect(tx, H - PAD.b + 3, tw, 17)
      octx.fillStyle = '#FFFFFF'
      octx.textAlign = 'center'
      octx.fillText(tl, tx + tw / 2, H - PAD.b + 11.5)

      const k = Math.max(0, Math.min(255, ((value / clip) * 255) | 0)) * 3
      if (tipTime) tipTime.textContent = tl
      if (tipPrice) tipPrice.textContent = fmtPrice(price, span)
      if (tipSide) tipSide.textContent = price < heat.candles[col].c ? 'Long liq. est.' : 'Short liq. est.'
      if (tipVal) tipVal.textContent = '$' + fmtUsd(value)
      if (tipSw) tipSw.style.background = 'rgb(' + lut[k] + ',' + lut[k + 1] + ',' + lut[k + 2] + ')'
      tip.style.visibility = 'visible'
      const tw2 = tip.offsetWidth
      const th2 = tip.offsetHeight
      const gap = h.touch ? 26 : 14
      let left = cx + gap
      if (left + tw2 > PAD.l + gw) left = cx - gap - tw2
      let top = cy - th2 - (h.touch ? 30 : 10)
      if (top < 4) top = Math.min(H - th2 - 4, cy + (h.touch ? 30 : 14))
      tip.style.transform = 'translate(' + Math.max(4, Math.round(left)) + 'px,' + Math.round(top) + 'px)'
    }

    let raf = 0
    const schedule = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        drawBase()
        drawOverlay()
      })
    }
    drawBase()
    drawOverlay()
    overlayRef.current = drawOverlay
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    return () => {
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
      overlayRef.current = () => {}
    }
  }, [heat, lut, clip, mode, showCandles, view])

  const pointAt = (e: React.PointerEvent) => {
    const el = wrapRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const inside = x >= PAD.l && x <= rect.width - PAD.r && y >= PAD.t && y <= rect.height - PAD.b
    hoverRef.current = inside ? { x, y, touch: e.pointerType !== 'mouse' } : null
    overlayRef.current()
  }
  const clearHover = () => {
    hoverRef.current = null
    overlayRef.current()
  }

  const busy = status !== 'error' && loadedKey !== key
  const empty = status === 'ok' && !busy && !heat

  return (
    <div className={'card liqhm' + (full ? ' liqhm-full' : '')} id="anHeatmap">
      <div className="liqhm-head">
        <h3>
          <span className="liqhm-fire" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2s5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 1-3.5S9 11 11 11c0-4 1-9 1-9z" /></svg>
          </span>
          <span>
            {instrumentOf(symbol) ? symbol : (
              <>
                {baseOf(symbol)}
                <span className="liqhm-quote">/USDT</span>
              </>
            )}{' '}
            Liquidation Heatmap
          </span>
        </h3>
        <div className="liqhm-views" role="tablist" aria-label="Heatmap view">
          {VIEWS.map(([v, l, t]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} title={t}
              className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {l}
            </button>
          ))}
        </div>
        <button type="button" className={'liqhm-icon' + (tools ? ' on' : '')} title="Heatmap settings"
          aria-label="Heatmap settings" aria-pressed={tools} onClick={() => setTools(!tools)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
        </button>
        <button
          type="button"
          className="liqhm-icon"
          title={full ? 'Exit full screen [Esc]' : 'Full screen'}
          aria-label={full ? 'Exit full screen' : 'Full screen'}
          aria-pressed={full}
          onClick={() => setFull((f) => !f)}
        >
          {full ? '✕' : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          )}
        </button>
      </div>
      <div className="liqhm-bar">
        <div className="liqhm-pills" role="group" aria-label="Time range">
          {RANGES.map((x) => (
            <button key={x.id} type="button" className={range === x.id ? 'on' : ''}
              title={x.label + ' of ' + x.tf + ' candles'} aria-pressed={range === x.id}
              onClick={() => setRange(x.id)}>
              {RANGE_SHORT[x.id] ?? x.id}
            </button>
          ))}
        </div>
        <div className="liqhm-pills" role="group" aria-label="Heatmap style">
          {MODES.map(([m, l, t]) => (
            <button key={m} type="button" className={mode === m ? 'on' : ''} title={t}
              aria-pressed={mode === m} onClick={() => setMode(m)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      {view === 'lev' && (
        <div className="liqhm-lev">
          <span>Leverage mix</span>
          {MODELS.map((m) => (
            <button key={m.id} type="button" className={modelId === m.id ? 'on' : ''} title={m.description}
              onClick={() => setModelId(m.id)}>
              {m.name} <i>{m.tiers.map((t) => t.lev + 'x').join(' · ')}</i>
            </button>
          ))}
        </div>
      )}
      {tools && (
        <div className="liqhm-tools">
          <div className="liqhm-seg">
            {MODELS.map((m) => (
              <button
                key={m.id}
                type="button"
                className={modelId === m.id ? 'on' : ''}
                title={m.description}
                onClick={() => setModelId(m.id)}
              >
                {m.name}
              </button>
            ))}
          </div>
          <div className="liqhm-cmaps">
            {(Object.keys(COLORMAPS) as ColormapId[]).map((k) => {
              const m = COLORMAPS[k]
              return (
                <button
                  key={k}
                  type="button"
                  className={'liqhm-cmap' + (cmap === k ? ' on' : '')}
                  title={k}
                  aria-label={'Colour map ' + k}
                  onClick={() => setCmap(k)}
                  style={{
                    background:
                      'linear-gradient(to top, rgb(' +
                      m[0].join(',') +
                      '), rgb(' +
                      m[Math.floor(m.length / 2)].join(',') +
                      '), rgb(' +
                      m[m.length - 1].join(',') +
                      '))',
                  }}
                />
              )
            })}
          </div>
          <label className="liqhm-thr">
            Threshold {threshold.toFixed(2)}
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
          </label>
          <label className="liqhm-chk">
            <input
              type="checkbox"
              checked={showCandles}
              onChange={(e) => setShowCandles(e.target.checked)}
            />
            Price
          </label>
        </div>
      )}

      <div className="liqhm-stage">
        <div
          className="liqhm-wrap"
          ref={wrapRef}
          onPointerMove={pointAt}
          onPointerDown={pointAt}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') clearHover()
          }}
          onPointerCancel={clearHover}
        >
          <canvas ref={canvasRef} />
          <canvas ref={overRef} className="liqhm-over" aria-hidden="true" />
          <div className="liqhm-tip" ref={tipRef} role="status">
            <span className="liqhm-tip-t" data-k="t" />
            <span className="liqhm-tip-r">
              <i>Price</i>
              <b data-k="p" />
            </span>
            <span className="liqhm-tip-r">
              <i>
                <em className="liqhm-sw" data-k="sw" />
                <span data-k="s" />
              </i>
              <b data-k="v" />
            </span>
          </div>
          {(busy || status === 'error' || empty) && (
            <div className={'liqhm-state' + (heat ? ' over' : '')}>
              {status === 'error' ? (
                <ErrorState as="p" className="err">
                  Heatmap unavailable: {err}
                  <small>Retrying every minute.</small>
                </ErrorState>
              ) : empty ? (
                <Empty as="p">
                  Not enough {r.tf} history to model liquidations for this market yet.
                </Empty>
              ) : (
                <Loading as="p">
                  <span className="liqhm-spin" aria-hidden="true" />
                  Loading {r.label} of {r.tf} candles…
                </Loading>
              )}
            </div>
          )}
        </div>
        <div className="liqhm-legend" style={legend.style} aria-label="Colour scale, estimated liquidation USD">
          <span className="liqhm-legend-u">USD</span>
          <div className="liqhm-ramp">
            {legend.ticks.map((v) => (
              <span key={v} className="liqhm-tick" style={{ '--p': v / clip } as CSSProperties}>
                {v ? '$' + tickUsd(v) : '0'}
              </span>
            ))}
          </div>
        </div>
      </div>

      {tools ? (<div className="disclaimer">
        Estimated from {r.tf} candles{oi.length ? ' + open-interest changes' : ''} using leverage
        tiers {model.tiers.map((t) => t.lev + 'x').join('/')} — {model.description}.{' '}
        {funding != null ? (
          <>
            Long/short split skewed by live funding ({(funding * 100).toFixed(4)}%) rather than
            assumed even.{' '}
          </>
        ) : (
          <>No funding published for this market, so the split is the model&rsquo;s own. </>
        )}
        Positions are spread across each bar&rsquo;s range, not pinned to its close; bands persist
        until price trades through them, and what sat inside a bar&rsquo;s body is cleared harder
        than what a wick merely grazed. Colours above the scale&rsquo;s top value saturate. This is
        a model, not exchange position data.
      </div>) : (
        <p className="liqhm-note">
          {r.label} of {r.tf} candles · {mode === 'cum' ? 'cumulative levels, kept until price sweeps them' : 'instant: levels opened by each bar'} · modelled from price, volume{oi.length ? ', open interest' : ''} and funding: an estimate, not exchange position data.
        </p>
      )}
    </div>
  )
}
