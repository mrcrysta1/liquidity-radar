// Draws the active indicators onto the price-action chart.
//
// Overlays share the price scale; each pane indicator gets its own scale, and
// the scales are stacked so panes sit under the candles in the order they were
// added. Series are keyed by instance uid + output key, so a param change
// redraws in place rather than tearing every series down.
//
// An indicator reading another indicator's output (see ./graph) draws where
// its source lives when it is an overlay (an SMA of RSI sits in the RSI
// pane), and in a pane of its own when it is a pane indicator.
//
// Pine scripts (../pine) draw through the same paths: their plots are
// outputs, plotshape markers a signal output, hline()s price lines.
//
// createIndicatorRenderer draws one chart's store onto one chart; the main
// price-action chart uses the module-level functions below, and each
// multi-chart panel gets its own renderer over its own store.
//
// An instance's Style tab settings (colour, width, line style and visibility
// per output, axis precision, guide levels) override its def's look here, and
// its Visibility tab hides it on charts of an interval group it is off for.
import { CandlestickSeries, createSeriesMarkers, HistogramSeries, LineSeries } from 'lightweight-charts'
import type { CandleFlat } from '../../../services/market'
import type { IndicatorInstance } from './store'
import {
  barStepMs,
  getIndicators,
  instanceDef,
  pokeIndicatorStores,
  shownOnTf,
  tfGroupFor,
} from './store'
import { indicatorDef, instanceLabel, sourceSeries, takesMtf, valueOutputs } from './registry'
import type { IndicatorDef, OutputDef } from './registry'
import { computeAll } from './graph'
import type { Computed } from './graph'
import { cloudView } from './cloud'
import { vprofileView } from './vprofile'
import { mtfApplies, mtfBarsNeeded, mtfLabel } from './mtf'
import { htfNeeded, makeFramer, readsPine } from './compute'
import { openIndicatorChannel } from './indicatorsClient'
import { mtfCandles, mtfVersion, subscribeMtf } from './mtfFeed'
import { state } from '../../../services/store'
import { narrowPlot, volumeColor } from '../chartPalette'
import { chartSettings } from '../chartSettings'
import { PINE_TYPE, pineLive, pineStatus, subscribePine } from '../pine/indicator'
import { createPineDrawings } from '../pine/overlay'
import { priceFormatFor } from '../../../utils/format'
import { storageGet, storageSet } from '../../../services/storage'
import { COLLAPSED_PX, prunePaneSizes, sanitizePaneSizes } from './paneMath'
import type { PaneSizes } from './paneMath'

type Any = any

interface Held {
  series: Any
  outputKey: string
  scaleId: string
  kind: string
  /** Price lines (Pine hline) on this series, and what they were built from. */
  lines?: Any[]
  linesSig?: string
  /** Decimals last given to a pane series' priceFormat. */
  precision?: number
  /** The instance's fixed precision this series carries, if any. */
  fixedPrec?: number
  /** What applyLook last applied. */
  lookSig?: string
  /** Volume profile: the params last handed to the series. */
  optSig?: string
  /** The markers plugin of a signal series. */
  markers?: Any
  /** What the series last got by setData (count, first time), for pushData. */
  n?: number
  first?: Any
  updates?: number
  /** The output's own visibility (Style tab), as applyLook last saw it. */
  vis?: boolean
  /** Worker-computed outputs: the candles last drawn (count, first and last
   *  open time), whether the last bar had a point, and the channel's answer
   *  version drawn. Undefined when drawn from a page compute. */
  drawnN?: number
  first0?: number
  last0?: number
  lastHad?: boolean
  rev?: number
}

/** An instance to draw: computed, or (`pending`) still in the worker. */
type Active = Computed<IndicatorInstance> & {
  /** Values not ready for these candles yet: keep what is drawn. */
  pending?: boolean
  /** Outputs from the worker, whose per-bar changes the channel tracks. */
  fromWorker?: boolean
}

/**
 * Pane values get decimals that fit their size: at the default precision 2,
 * MACD or ATR on PEPE printed 0.00 on the axis, labels and legend. Large
 * histograms (volume, OBV) keep the abbreviated volume format.
 */
function syncPaneFormat(h: Held, values: ArrayLike<number | null | undefined>, fixed?: number): void {
  if (h.kind === 'signal' || h.kind === 'cloud') return
  // A precision chosen on the Style tab wins, on any pane.
  if (fixed != null) {
    if (h.fixedPrec === fixed) return
    h.fixedPrec = h.precision = fixed
    h.series.applyOptions({
      priceFormat: { type: 'price', precision: fixed, minMove: Math.pow(10, -fixed) },
    })
    return
  }
  if (h.scaleId === 'right') return
  let max = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i] as number
    if (isFinite(v)) max = Math.max(max, Math.abs(v))
  }
  if (!max) return
  if (h.kind === 'histogram' && max >= 1000) return
  const pf = max >= 1 ? { type: 'price' as const, precision: 2, minMove: 0.01 } : priceFormatFor(max)
  if (h.precision === pf.precision) return
  h.precision = pf.precision
  h.series.applyOptions({ priceFormat: pf })
}

const LINE_STYLE = { solid: 0, dotted: 1, dashed: 2 } as const

/** Whether an output's values hold a number anywhere (scanned from the newest). */
function holdsValue(v: ArrayLike<number | null> | undefined): boolean {
  if (!v) return false
  for (let i = v.length - 1; i >= 0; i--) {
    const x = v[i]
    if (x != null && isFinite(x)) return true
  }
  return false
}

/** How one output draws: its def's look with the instance's overrides. */
export function outputLook(inst: IndicatorInstance, out: OutputDef) {
  const st = inst.styles?.[out.key] || {}
  return {
    color: st.color || out.color,
    /** The colour was picked on the Style tab (replaces per-bar tints). */
    custom: !!st.color,
    width: st.width ?? out.width ?? (out.dashed ? 1 : 2),
    lineStyle: st.style ? LINE_STYLE[st.style] : out.dashed ? 2 : 0,
    visible: st.visible !== false,
  }
}

export interface IndicatorRendererOptions {
  /** Lay out the chart's own price scales around `bottom` (the fraction the
   *  indicator panes take). Default: candles on 'right' get the rest. */
  priceLayout?(chart: Any, bottom: number): void
  /** The chart's symbol, for fetching higher-timeframe bars. Without one a
   *  multi-timeframe input folds the chart's own bars instead. */
  symbol?(): string
  /** The main chart: Pine barcolor() recolours its candles. */
  pineBarColors?: boolean
  /** localStorage key under which this chart's pane sizes (divider drags,
   *  folded panes) persist. Without one they last for the session. */
  sizesKey?: string
  /** Worker results landed: redraw (`redraw` renders the last candles
   *  again, which is the default). */
  onResult?(redraw: () => void): void
}

export interface IndicatorRenderer {
  attach(chart: Any): void
  /** Draw over `candles`. `fromResult`: a redraw for a worker answer, which
   *  asks the worker for nothing new (the chart's own refresh does). */
  render(candles: CandleFlat[], fromResult?: boolean): void
  legend(candles: CandleFlat[], at?: number): LegendEntry[]
  refreshColors(): void
  clear(): void
  blank(): void
  /** Clear and stop listening for Pine recompiles: the renderer is going away. */
  dispose(): void
  paneCount(): number
  /** The pane (0 = price) an indicator instance draws in. */
  paneOf(uid: string): number
  /** Every shown output over `candles`, index-aligned (the CSV export). */
  columns(candles: CandleFlat[]): IndicatorColumn[]
  /** The instances owning an indicator pane, in pane order (top to bottom). */
  paneHosts(): string[]
  /** Fold a pane to its title row, or open it again; `on` forces a state. */
  collapsePane(uid: string, on?: boolean): void
  isCollapsed(uid: string): boolean
}

export interface IndicatorColumn {
  label: string
  values: ArrayLike<number | null | undefined>
}

/** A renderer for one chart, drawing whatever `getItems` returns. */
export function createIndicatorRenderer(
  getItems: () => IndicatorInstance[],
  opts: IndicatorRendererOptions = {},
): IndicatorRenderer {
  let chart: Any = null
  const held = new Map<string, Held>()
  /** Price-scale margins recomputed whenever the set of panes changes. */
  let paneOrder: string[] = []
  /** Indicator panes (by scale id) that have had their default size. */
  const sizedPanes = new Set<string>()
  /** The price pane's factor as layoutScales last set it; null before the first. */
  let mainFactor: number | null = null
  /** Pine bgcolor / label / line / box / table (../pine/overlay). */
  const pineDraw = createPineDrawings({ barColors: opts.pineBarColors })
  /** Pane sizes as last saved (or seen): divider drags and folded panes. */
  let sizes: PaneSizes = sanitizePaneSizes(opts.sizesKey ? storageGet<unknown>(opts.sizesKey, null) : null)
  let sizesSig = JSON.stringify(sizes)
  /** Undone when the chart goes (dispose): the pointer-up listener and the
   *  resize watcher that keep folded panes at their title-row height. */
  let unlisten: (() => void) | null = null

  /** How many indicator panes currently occupy the bottom of the chart — used
   * by the Delta pane to stack under them instead of overlapping. */
  function indicatorPaneCount(): number {
    return paneOrder.length
  }

  function attachIndicatorChart(c: Any): void {
    pineDraw.sweep(new Set())
    chart = c
    held.clear()
    paneOrder = []
    sizedPanes.clear()
    mainFactor = null
    if (unlisten) unlisten()
    unlisten = watchSizes(c)
  }

  /**
   * A divider drag (lightweight-charts' own, mouse or touch) ends with a
   * pointer-up somewhere on the page: read the stretch factors then and save
   * what changed. A chart resize keeps folded panes at their title-row
   * height, since the library scales every pane with the container.
   */
  function watchSizes(c: Any): (() => void) | null {
    if (typeof window === 'undefined') return null
    const onUp = () => setTimeout(snapshotSizes, 0)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('touchend', onUp, true)
    let ro: ResizeObserver | null = null
    let el: HTMLElement | null
    try {
      el = c.chartElement?.() ?? null
    } catch (e) {
      el = null
    }
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        // After the library has laid the panes out for the new size.
        if (sizes.collapsed.length) requestAnimationFrame(foldCollapsed)
      })
      ro.observe(el)
    }
    return () => {
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('touchend', onUp, true)
      ro?.disconnect()
    }
  }

  const keyOf = (inst: IndicatorInstance, out: string) => inst.uid + '.' + out
  const scaleOf = (host: string | null) => (host ? 'ind_' + host : 'right')
  const hostOf = (scaleId: string) => scaleId.slice(4)
  const folded = (scaleId: string) => scaleId !== 'right' && sizes.collapsed.includes(hostOf(scaleId))

  /** Live instances that should actually draw. */
  function active(): Array<{ inst: IndicatorInstance; def: IndicatorDef }> {
    const out: Array<{ inst: IndicatorInstance; def: IndicatorDef }> = []
    getItems().forEach((inst) => {
      const def = indicatorDef(inst.type)
      if (def && inst.visible) out.push({ inst, def })
    })
    return out
  }

  /** Every visible instance computed, sources resolved in dependency order. */
  // Drawing the indicators, building their legend and reading it at the
  // crosshair all want the same result over the same candles: compute once.
  // A live tick replaces the last candle object and an indicator edit replaces
  // the item list, so either one misses the cache; a Pine script finishing
  // its compile, or a worker answer landing, clears it.
  let memo: {
    items: IndicatorInstance[]
    candles: CandleFlat[]
    n: number
    last: CandleFlat
    mtf: number
    ver: number
    out: Active[]
  } | null = null
  const offPine = subscribePine(() => (memo = null))
  /** The candles of the last draw, for a redraw when the worker answers. */
  let lastCandles: CandleFlat[] = []
  // Built-in indicators are computed in a worker (./indicatorsClient); this
  // chart's channel tells it what changed and hands back the outputs.
  const chan = openIndicatorChannel(() => {
    memo = null
    if (!chart) return
    const redraw = () => renderIndicators(lastCandles, true)
    if (opts.onResult) opts.onResult(redraw)
    else redraw()
  })
  function computeActive(candles: CandleFlat[]): Active[] {
    const items = getItems()
    const n = candles.length
    const m = memo
    const mtf = mtfVersion()
    if (
      m &&
      m.items === items &&
      m.candles === candles &&
      m.n === n &&
      m.last === candles[n - 1] &&
      m.mtf === mtf &&
      m.ver === chan.version
    )
      return m.out
    const out = computeIn(items, candles)
    memo = { items, candles, n, last: candles[n - 1], mtf, ver: chan.version, out }
    return out
  }

  /** The def for an instance: Pine scripts are built from their run. */
  const defOf = (inst: IndicatorInstance, c: CandleFlat[]) =>
    inst.type === PINE_TYPE ? pineLive(inst, c) : indicatorDef(inst.type)
  /** Everything computed here, on the page: the path without a worker. */
  function computeHere(items: IndicatorInstance[], candles: CandleFlat[]): Active[] {
    return computeAll(items, candles, defOf, sourceSeries, framer(candles))
  }

  /**
   * Catalogue instances from the worker, Pine scripts (whose defs live on the
   * page) here, in the list's order. A catalogue instance reading a script's
   * output can only be computed next to it, so such a set stays on the page;
   * so does everything once the worker is gone.
   */
  /** The catalogue instances the worker computes, or null for none (page only). */
  function workerItems(items: IndicatorInstance[], candles: CandleFlat[]): IndicatorInstance[] | null {
    if (!candles.length || chan.dead) return null
    const builtins = items.filter((i) => i.type !== PINE_TYPE)
    return builtins.length && !readsPine(items) ? builtins : null
  }
  function computeIn(items: IndicatorInstance[], candles: CandleFlat[]): Active[] {
    const builtins = workerItems(items, candles)
    const view = builtins ? chan.view(builtins, candles) : null
    if (!view) return computeHere(items, candles)
    const pines = items.filter((i) => i.type === PINE_TYPE)
    const pineOut = new Map(
      (pines.length ? computeHere(pines, candles) : []).map((c) => [c.inst.uid, c] as const),
    )
    const out: Active[] = []
    for (const inst of items) {
      if (!inst.visible) continue
      if (inst.type === PINE_TYPE) {
        const c = pineOut.get(inst.uid)
        if (c) out.push(c)
        continue
      }
      const def = indicatorDef(inst.type)
      if (!def) continue
      const r = view.results.get(inst.uid)
      if (r) out.push({ inst, def, outputs: r.outputs, host: r.host, fromWorker: true })
      else if (view.pending.has(inst.uid)) out.push({ inst, def, outputs: {}, host: null, pending: true })
    }
    return out
  }

  /** Fetched higher-timeframe bars the worker's instances compute on. */
  function htfFor(items: IndicatorInstance[], candles: CandleFlat[]) {
    const sym = opts.symbol ? opts.symbol() : ''
    const bars: Record<string, CandleFlat[] | null> = {}
    let sig = sym + '|' + mtfVersion()
    for (const tf of htfNeeded(items, candles)) {
      const b = sym ? mtfCandles(sym, tf, mtfBarsNeeded(candles, tf)) : null
      bars[tf] = b
      sig += '|' + tf + ':' + (b ? b.length + ':' + b[0]?.t + ':' + b[b.length - 1]?.t : '-')
    }
    return { sig, bars }
  }

  /**
   * Multi-timeframe inputs (see ./compute makeFramer): fetched bars for this
   * chart's symbol, else the chart's own bars folded.
   */
  function framer(candles: CandleFlat[]) {
    return makeFramer(
      candles,
      opts.symbol
        ? (tf, bars) => {
            const sym = opts.symbol!()
            return sym ? mtfCandles(sym, tf, bars) : null
          }
        : null,
    )
  }

  const GUIDE_COLOR = 'rgba(148,163,184,.5)'
  /**
   * Pine hline()s, or a built-in oscillator's guides (RSI 30/70, Stoch 20/80,
   * MACD 0…), as price lines on the instance's first drawn series.
   */
  function guideLines(
    h: Held,
    def: IndicatorDef,
    inst: IndicatorInstance,
  ): NonNullable<IndicatorDef['hlines']> {
    // Levels edited on the Style tab replace the def's guides (or a script's
    // hlines) outright.
    if (def.hlines && !inst.levels) return def.hlines
    const levels = inst.levels ?? def.guides
    // Guides mark levels on the indicator's own scale; on the price pane they
    // would be meaningless prices.
    if (!levels || h.scaleId === 'right') return []
    return levels.map((price) => ({ price, color: GUIDE_COLOR, title: '', style: 'dashed' as const }))
  }
  function syncPriceLines(h: Held, def: IndicatorDef, inst: IndicatorInstance): void {
    const want = guideLines(h, def, inst)
    const sig = JSON.stringify(want)
    if (h.linesSig === sig) return
    ;(h.lines || []).forEach((l) => {
      try {
        h.series.removePriceLine(l)
      } catch (e) {
        /* series gone */
      }
    })
    h.lines = want
      .filter((x) => isFinite(x.price))
      .map((x) =>
        h.series.createPriceLine({
          price: x.price,
          color: x.color,
          lineWidth: 1,
          lineStyle: LINE_STYLE[x.style] ?? 2,
          axisLabelVisible: false,
          // A folded pane shows its title row only (collapsePane).
          lineVisible: !folded(h.scaleId),
          title: x.title,
        }),
      )
    h.linesSig = sig
    // Price lines do not count towards autoscale: an RSI holding 40–60 left
    // its 30/70 guides off screen. Stretch the pane's range over them.
    // Never on the price pane: a Pine hline(0) there would squash the candles.
    const levels =
      h.scaleId === 'right' ? [] : want.map((x) => x.price).filter((x) => isFinite(x))
    h.series.applyOptions({
      autoscaleInfoProvider: levels.length
        ? (base: () => Any) => {
            const r = base()
            if (!r || !r.priceRange) return r
            return {
              ...r,
              priceRange: {
                minValue: Math.min(r.priceRange.minValue, ...levels),
                maxValue: Math.max(r.priceRange.maxValue, ...levels),
              },
            }
          }
        : undefined,
    })
  }

  /**
   * Stack the price scales: candles keep the top, panes divide the bottom third
   * (or half, once there are two or more) evenly between them.
   */
  function layoutScales(): void {
    if (!chart) return
    const n = paneOrder.length
    // Indicators have their own panes now: the main pane keeps its usual margins.
    try {
      if (opts.priceLayout) opts.priceLayout(chart, 0)
      else chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.08, bottom: 0.04 } })
    } catch (e) {
      /* scale not mounted yet */
    }
    // The candles keep most of the height (about 70% with one pane, 60% with
    // several); every pane can be dragged to another size. Adding a pane used
    // to reset every pane to these defaults, undoing earlier divider drags
    // (audit U6): a pane now gets its size once, when it is created, and the
    // price pane is resized only while it still has the size set here — a
    // drag of its own divider changes its factor, and from then on it stays.
    // A size saved from an earlier session (./paneMath, opts.sizesKey) wins
    // over these defaults, so the chart comes back as it was left.
    try {
      const main = chart.panes()[0]
      const want = sizes.main ?? (n <= 1 ? 2.4 : 1.5 * n)
      if (main && (mainFactor == null || Math.abs(main.getStretchFactor() - mainFactor) < 1e-6)) {
        main.setStretchFactor(want)
        mainFactor = want
      }
      for (const id of [...sizedPanes]) if (!paneOrder.includes(id)) sizedPanes.delete(id)
      let fold = false
      for (const h of held.values()) {
        if (h.scaleId === 'right' || sizedPanes.has(h.scaleId)) continue
        h.series.getPane().setStretchFactor(sizes.panes[hostOf(h.scaleId)] ?? 1)
        sizedPanes.add(h.scaleId)
        if (folded(h.scaleId)) fold = true
      }
      if (fold) foldCollapsed()
    } catch (e) {
      /* pane removed between frames */
    }
  }

  /** The native pane of an indicator pane, by scale id (null when not drawn). */
  function nativePane(scaleId: string): Any {
    for (const h of held.values()) {
      if (h.scaleId !== scaleId) continue
      try {
        return h.series.getPane()
      } catch (e) {
        /* series gone */
      }
    }
    return null
  }

  /**
   * Shrink every folded pane to its title row. Its stretch factor is set
   * directly (30px worth of the chart's height), so the other panes keep
   * theirs and come back exactly as saved; pane.setHeight() would instead
   * hand the freed height to the others and rewrite their factors. Nothing
   * is done while the chart has no height (built behind the Home screen):
   * the resize watcher and each render call back here.
   */
  function foldCollapsed(): void {
    let panes: Any[]
    let total = 0
    try {
      panes = chart.panes()
      for (const p of panes) total += p.getHeight()
    } catch (e) {
      return
    }
    if (total < COLLAPSED_PX * 3) return
    for (const id of paneOrder) {
      if (!folded(id)) continue
      const pane = nativePane(id)
      if (!pane) continue
      try {
        if (Math.abs(pane.getHeight() - COLLAPSED_PX) <= 1) continue
        const idx = pane.paneIndex()
        let others = 0
        for (const p of panes) if (p.paneIndex() !== idx) others += p.getStretchFactor()
        if (!(others > 0)) continue
        pane.setStretchFactor((COLLAPSED_PX * others) / (total - COLLAPSED_PX))
      } catch (e) {
        /* pane not laid out yet */
      }
    }
  }

  /**
   * Put the native panes in the store's order: an indicator moved up or down
   * (legend arrows, a dragged row) reorders the instances, and the panes
   * follow. Panes are moved one at a time from the top, so each step reads
   * the live index. Never past the last indicator pane: the Delta strip
   * (../deltaPane) keeps the bottom.
   */
  function syncPaneOrder(): void {
    paneOrder.forEach((id, k) => {
      const pane = nativePane(id)
      if (!pane) return
      try {
        if (pane.paneIndex() !== k + 1) pane.moveTo(k + 1)
      } catch (e) {
        /* pane gone between frames */
      }
    })
  }

  function paneHosts(): string[] {
    return paneOrder.map(hostOf)
  }

  function isCollapsed(uid: string): boolean {
    return sizes.collapsed.includes(uid)
  }

  function collapsePane(uid: string, on?: boolean): void {
    const was = isCollapsed(uid)
    const next = on ?? !was
    if (next === was) return
    const id = scaleOf(uid)
    const pane = nativePane(id)
    if (next) {
      // Remember the open size, so expanding gives it back.
      try {
        if (pane) sizes.panes[uid] = pane.getStretchFactor()
      } catch (e) {
        /* pane gone */
      }
      sizes = { ...sizes, collapsed: sizes.collapsed.concat([uid]) }
    } else sizes = { ...sizes, collapsed: sizes.collapsed.filter((u) => u !== uid) }
    // Series in a folded pane are hidden rather than squashed into 30px; on
    // expand each gets back the visibility its Style tab gave it.
    try {
      for (const h of held.values()) {
        if (h.scaleId !== id) continue
        h.series.applyOptions({ visible: !next && h.vis !== false })
        // Guide levels (RSI 30/70, MACD 0) go with the series.
        ;(h.lines || []).forEach((l) => l.applyOptions({ lineVisible: !next }))
      }
      if (next) foldCollapsed()
      else if (pane) pane.setStretchFactor(sizes.panes[uid] ?? 1)
    } catch (e) {
      /* pane not mounted */
    }
    saveSizes()
  }

  /**
   * Read the live stretch factors; save the ones a drag has moved off what
   * layoutScales set. An untouched size is never recorded, so the defaults
   * (the price pane growing when a second pane arrives) keep applying.
   */
  function snapshotSizes(): void {
    if (!chart) return
    const moved = (a: number, b: number) => Math.abs(a - b) > 1e-6
    try {
      const main = chart.panes()[0]
      const next: PaneSizes = { ...sizes, panes: { ...sizes.panes } }
      if (main && mainFactor != null && moved(main.getStretchFactor(), mainFactor))
        next.main = main.getStretchFactor()
      for (const id of paneOrder) {
        if (folded(id)) continue
        const pane = nativePane(id)
        if (pane && moved(pane.getStretchFactor(), sizes.panes[hostOf(id)] ?? 1))
          next.panes[hostOf(id)] = pane.getStretchFactor()
      }
      sizes = next
    } catch (e) {
      return
    }
    saveSizes()
    if (sizes.collapsed.length) foldCollapsed()
  }

  function saveSizes(): void {
    const sig = JSON.stringify(sizes)
    if (sig === sizesSig) return
    sizesSig = sig
    if (opts.sizesKey) storageSet(opts.sizesKey, prunePaneSizes(sizes, paneHosts()))
  }

  /**
   * The native pane (lightweight-charts v5) an indicator draws in: the pane
   * its other outputs already use, else a new one at the bottom. Panes used to
   * be faked with price-scale margins inside the main pane, so they had no
   * separators, could not be resized, and squeezed the candles.
   */
  function paneIndexFor(scaleId: string): number {
    for (const h of held.values()) {
      if (h.scaleId !== scaleId) continue
      try {
        return h.series.getPane().paneIndex()
      } catch (e) {
        /* series gone */
      }
    }
    return chart.addPane().paneIndex()
  }

  function makeSeries(out: OutputDef, scaleId: string, inst: IndicatorInstance): Any {
    const inPane = scaleId !== 'right'
    // In its own pane an indicator uses that pane's right scale, with an axis.
    const pane = inPane ? paneIndexFor(scaleId) : 0
    const lk = outputLook(inst, out)
    const common = {
      priceScaleId: 'right',
      // Auto Fib's levels name themselves on the price axis, as TradingView's.
      lastValueVisible: paneLabel(inPane, out),
      priceLineVisible: false,
      crosshairMarkerVisible: false,
      title: inPane || out.axisLabel ? out.label : '',
      // A folded pane (collapsePane) hides its series until it opens again.
      visible: lk.visible && !folded(scaleId),
    }
    if (out.kind === 'cloud')
      return chart.addCustomSeries(cloudView(), {
        ...common,
        lastValueVisible: false,
        title: '',
        upColor: lk.color,
        downColor: lk.custom ? lk.color : out.colorDown || out.color,
      }, pane)
    if (out.kind === 'vprofile')
      return chart.addCustomSeries(vprofileView(), {
        ...common,
        lastValueVisible: false,
        title: '',
        upColor: lk.color,
        downColor: lk.custom ? lk.color : out.colorDown || out.color,
      }, pane)
    if (out.kind === 'signal')
      // Carries markers only: the points exist so markers have a time and a
      // value to sit against; the line itself is never drawn.
      return chart.addSeries(LineSeries, {
        ...common,
        color: lk.color,
        lineVisible: false,
        lastValueVisible: false,
        title: '',
      }, pane)
    if (out.kind === 'candles')
      // Pine plotcandle / plotbar: a candlestick series of the script's own
      // bars (smoothed Heikin Ashi, renko-like studies) over the price pane.
      return chart.addSeries(CandlestickSeries, {
        ...common,
        upColor: lk.color,
        downColor: lk.custom ? lk.color : out.colorDown || '#f23645',
        wickUpColor: lk.color,
        wickDownColor: lk.custom ? lk.color : out.colorDown || '#f23645',
        borderVisible: false,
        lastValueVisible: false,
        title: '',
      }, pane)
    if (out.kind === 'dots')
      return chart.addSeries(LineSeries, {
        ...common,
        color: lk.color,
        lineVisible: false,
        pointMarkersVisible: true,
        pointMarkersRadius: 1.6,
      }, pane)
    if (out.kind === 'histogram')
      return chart.addSeries(HistogramSeries, {
        ...common,
        color: lk.color,
        priceFormat: { type: 'volume' },
      }, pane)
    return chart.addSeries(LineSeries, {
      ...common,
      color: lk.color,
      lineWidth: lk.width,
      lineStyle: lk.lineStyle,
      lineType: out.kind === 'step' ? 1 : 0,
    }, pane)
  }

  /**
   * Bring a held series in line with the instance's Style settings. Cheap to
   * call every refresh: it only touches the series when the look changed.
   */
  function applyLook(h: Held, out: OutputDef, inst: IndicatorInstance, force = false): boolean {
    const lk = outputLook(inst, out)
    const sig = JSON.stringify(lk)
    if (!force && h.lookSig === sig) return false
    h.lookSig = sig
    h.vis = lk.visible
    const vis = lk.visible && !folded(h.scaleId)
    const kind = out.kind || 'line'
    if (kind === 'cloud')
      h.series.applyOptions({
        visible: vis,
        upColor: lk.color,
        downColor: lk.custom ? lk.color : out.colorDown || out.color,
      })
    else if (kind === 'vprofile')
      h.series.applyOptions({
        visible: vis,
        upColor: lk.color,
        downColor: lk.custom ? lk.color : out.colorDown || out.color,
      })
    else if (kind === 'line' || kind === 'step')
      h.series.applyOptions({
        visible: vis,
        color: lk.color,
        lineWidth: lk.width,
        lineStyle: lk.lineStyle,
      })
    else if (kind === 'candles')
      h.series.applyOptions({ visible: vis, upColor: lk.color, wickUpColor: lk.color })
    else h.series.applyOptions({ visible: vis, color: lk.color })
    return true
  }

  function histColor(
    def: IndicatorDef,
    out: OutputDef,
    values: (number | null)[],
    i: number,
    c: CandleFlat,
  ): string {
    if (def.id === 'volume') return volumeColor(c.c >= c.o)
    const v = values[i] as number
    if (out.colorBy === 'slope') {
      const prev = values[i - 1]
      return prev == null || v > prev ? 'rgba(0,230,118,.55)' : 'rgba(255,23,68,.55)'
    }
    return v >= 0 ? 'rgba(0,230,118,.55)' : 'rgba(255,23,68,.55)'
  }

  /**
   * Hand a series its points. A live tick only moves the last bar, so when
   * the point count and first time are unchanged the last point goes through
   * update(); re-sending thousands of points with setData four times a second
   * (once per panel) also rebuilt the time scale each time. A full setData
   * still runs every tenth refresh, for outputs that revise earlier bars
   * (pivots, repainting scripts).
   */
  function pushData(h: Held, data: Any[], force = false): void {
    const n = data.length
    const first = n ? data[0].time : null
    if (!force && n && h.n === n && h.first === first && (h.updates ?? 0) < 10) {
      h.series.update(data[n - 1])
      h.updates = (h.updates ?? 0) + 1
      return
    }
    h.series.setData(data)
    h.n = n
    h.first = first
    h.updates = 0
  }

  const finite = (v: number | null | undefined): v is number => v != null && isFinite(v)

  /**
   * A worker-computed output whose values changed only from bar `from` on
   * (one live bar, or a new one): hand the chart those points with update()
   * instead of rebuilding and re-sending the whole history. True when drawn
   * (or nothing changed); false when it needs the full path below — a point
   * that would have to disappear, a gap that recolours the bar before it,
   * markers, or candles that are not the ones last drawn.
   */
  function drawTail(
    h: Held,
    def: IndicatorDef,
    out: OutputDef,
    inst: IndicatorInstance,
    outs: Record<string, ArrayLike<number | null>>,
    candles: CandleFlat[],
  ): boolean {
    const n = candles.length
    if (h.rev == null || h.drawnN == null || !n || n < h.drawnN || h.first0 !== candles[0].t) return false
    const kind = out.kind || 'line'
    // The volume profile draws the candles themselves, not computed values.
    if (kind === 'vprofile' || kind === 'candles') return false
    const cloud = kind === 'cloud'
    const keys = cloud ? [out.between?.[0] || '', out.between?.[1] || ''] : [out.key]
    let from = Infinity
    for (const k of keys) from = Math.min(from, chan.changedSince(inst.uid, k, h.rev))
    // Volume bars take their colour from the candle: the live one is redrawn.
    if (def.id === 'volume') from = Math.min(from, h.drawnN - 1)
    if (from >= n && h.drawnN === n && h.last0 === candles[n - 1].t) {
      h.rev = chan.version
      return true
    }
    if (kind === 'signal') return false
    from = Math.min(from, n)
    if (from < h.drawnN - 1) return false
    const a = outs[keys[0]] || []
    const b = cloud ? outs[keys[1]] || [] : null
    const has = (i: number) => finite(a[i]) && (!b || finite(b[i]))
    // update() cannot take a point away again.
    if (from === h.drawnN - 1 && h.lastHad && !has(from)) return false
    if (out.gaps) {
      // A gap turns the point before it transparent (see the full path).
      if (from === h.drawnN - 1 && !h.lastHad) return false
      for (let i = from; i < n; i++) if (!has(i)) return false
    }
    const lk = outputLook(inst, out)
    for (let i = from; i < n; i++) {
      if (!has(i)) continue
      const time = Math.floor(candles[i].t / 1000)
      let point: Any
      if (cloud) {
        const own = lk.custom ? undefined : out.colors?.[i]
        point = { time, a: a[i], b: b![i], ...(own ? { color: own } : {}) }
      } else {
        point = { time, value: a[i] }
        const own = out.colors?.[i]
        if (lk.custom) {
          if (kind === 'histogram') point.color = lk.color
        } else if (own) point.color = own
        else if (kind === 'histogram') point.color = histColor(def, out, a as (number | null)[], i, candles[i])
      }
      h.series.update(point)
    }
    h.drawnN = n
    h.last0 = candles[n - 1].t
    h.lastHad = has(n - 1)
    h.rev = chan.version
    // A later page-computed draw must not take the update() shortcut on these counts.
    h.n = undefined
    if (!cloud) syncPaneFormat(h, a, inst.precision)
    return true
  }

  /** Full redraw for the given candles. Cheap enough to run on every data load. */
  function renderIndicators(candles: CandleFlat[], fromResult = false): void {
    if (!chart) return
    lastCandles = candles
    if (!fromResult) {
      // Ask the worker for these candles; what it has now is drawn below.
      const items = getItems()
      const builtins = workerItems(items, candles)
      if (builtins) chan.request(builtins, candles, () => htfFor(builtins, candles))
    }
    const wanted = new Set<string>()
    const panes: string[] = []

    // Visibility tab: instances switched off for this interval group draw
    // nothing (and their series go), though others may still read them.
    const tf = tfGroupFor(barStepMs(candles))
    const pineShown = new Set<string>()
    computeActive(candles).forEach((act) => {
      const { inst, def, outputs: outs, host } = act
      if (!shownOnTf(inst, tf)) return
      if (act.pending) {
        // Still being computed for these candles: its series stay as drawn
        // (and in their panes) until the answer lands and redraws them.
        held.forEach((h, key) => {
          if (!key.startsWith(inst.uid + '.')) return
          wanted.add(key)
          if (h.scaleId !== 'right' && panes.indexOf(h.scaleId) === -1) panes.push(h.scaleId)
        })
        return
      }
      const scaleId = scaleOf(host)
      if (scaleId !== 'right' && def.outputs.length && panes.indexOf(scaleId) === -1)
        panes.push(scaleId)
      let lineHost: Held | null = null
      const pineHost: { h: Held | null; rank: number } = { h: null, rank: -1 }
      def.outputs.forEach((out) => {
        const key = keyOf(inst, out.key)
        wanted.add(key)
        const kind = out.kind || 'line'
        let h = held.get(key)
        // A precision taken off again leaves a series rebuilt rather than
        // guessing the format it had before.
        const unfixed = h?.fixedPrec != null && inst.precision == null
        let restyled = false
        if (!h || h.scaleId !== scaleId || h.kind !== kind || unfixed) {
          if (h) {
            try {
              chart.removeSeries(h.series)
            } catch (e) {
              /* already gone */
            }
          }
          h = { series: makeSeries(out, scaleId, inst), outputKey: out.key, scaleId, kind }
          h.lookSig = JSON.stringify(outputLook(inst, out))
          h.vis = outputLook(inst, out).visible
          held.set(key, h)
        } else restyled = applyLook(h, out, inst)
        const lk = outputLook(inst, out)
        if (!lineHost && kind !== 'signal' && kind !== 'cloud' && kind !== 'vprofile') lineHost = h
        // Pine drawings hang off a plotted series where there is one, and one
        // holding values: a series of only na draws nothing hung off it (a
        // plot switched off by the script's settings).
        const plotted = (k: string) => k !== 'signal' && k !== 'cloud' && k !== 'vprofile'
        if (inst.type === PINE_TYPE) {
          const rank = (plotted(kind) ? 1 : 0) + (holdsValue(outs[out.key]) ? 2 : 0)
          if (!pineHost.h || rank > pineHost.rank) {
            pineHost.h = h
            pineHost.rank = rank
          }
        }
        // Worker outputs: only what changed since the last draw (restyled
        // points carry their colour, so a new look redraws them all).
        if (act.fromWorker && !restyled && drawTail(h, def, out, inst, outs, candles)) return
        const n = candles.length
        if (act.fromWorker) {
          h.drawnN = n
          h.first0 = candles[0]?.t
          h.last0 = candles[n - 1]?.t
          const a = outs[kind === 'cloud' ? out.between?.[0] || '' : out.key] || []
          const b = kind === 'cloud' ? outs[out.between?.[1] || ''] || [] : null
          h.lastHad = finite(a[n - 1]) && (!b || finite(b[n - 1]))
          h.rev = chan.version
        } else h.rev = undefined
        // A full draw of worker values sets every point: they may have
        // changed anywhere (markers keep the old update-the-last-point path).
        const force = !!act.fromWorker && kind !== 'signal'
        const data: Any[] = []
        if (out.kind === 'vprofile') {
          // The bars themselves: the series bins them as it draws (./vprofile).
          for (const c of candles)
            data.push({ time: Math.floor(c.t / 1000), o: c.o, h: c.h, l: c.l, c: c.c, v: c.v })
          pushData(h, data)
          const p = inst.params
          const vpOpts = { mode: p.mode, lookback: p.lookback, rows: p.rows, va: p.va, width: p.width }
          const sig = JSON.stringify(vpOpts)
          if (h.optSig !== sig) {
            h.optSig = sig
            h.series.applyOptions(vpOpts)
          }
          return
        }
        if (out.kind === 'cloud') {
          const a = outs[out.between?.[0] || ''] || []
          const b = outs[out.between?.[1] || ''] || []
          for (let i = 0; i < candles.length; i++) {
            const va = a[i]
            const vb = b[i]
            if (va == null || vb == null || !isFinite(va) || !isFinite(vb)) continue
            // Pine fill() coloured per bar.
            const own = lk.custom ? undefined : out.colors?.[i]
            data.push({ time: Math.floor(candles[i].t / 1000), a: va, b: vb, ...(own ? { color: own } : {}) })
          }
          pushData(h, data, force)
          return
        }
        if (out.kind === 'candles') {
          const oh = out.ohlc || []
          for (let i = 0; i < candles.length; i++) {
            const b = oh[i]
            if (!b || !isFinite(b.o) || !isFinite(b.h) || !isFinite(b.l) || !isFinite(b.c)) continue
            const own = lk.custom ? undefined : out.colors?.[i]
            data.push({
              time: Math.floor(candles[i].t / 1000),
              open: b.o,
              high: b.h,
              low: b.l,
              close: b.c,
              ...(own ? { color: own, wickColor: own, borderColor: own } : {}),
            })
          }
          pushData(h, data)
          return
        }
        const values = outs[out.key] || []
        const markers: Any[] = []
        const codes = out.labelFrom ? outs[out.labelFrom.key] : null
        for (let i = 0; i < candles.length; i++) {
          const v = values[i]
          const time = Math.floor(candles[i].t / 1000)
          if (v == null || !isFinite(v)) {
            if (out.gaps) {
              // The library joins a line across whitespace, drawing each
              // stretch in the colour of the point it starts from — so the
              // last point before a gap goes transparent: the join to the
              // next segment is invisible and the line really breaks.
              const last = data[data.length - 1]
              if (last && last.value != null) last.color = 'transparent'
              data.push({ time })
            }
            continue
          }
          const point: Any = { time, value: v }
          const own = out.colors?.[i]
          if (lk.custom) {
            if (out.kind === 'histogram') point.color = lk.color
          } else if (own) point.color = own
          else if (out.kind === 'histogram')
            point.color =
              def.id === PINE_TYPE ? out.color : histColor(def, out, values, i, candles[i])
          data.push(point)
          if (out.kind === 'signal' && out.marker) {
            const code = codes?.[i]
            markers.push({
              time,
              position: out.marker.position,
              shape: out.marker.shape,
              color: lk.color,
              size: 1,
              ...(code != null && out.labelFrom?.texts[code]
                ? { text: out.labelFrom.texts[code] }
                : {}),
            })
          }
        }
        if (out.markers)
          out.markers.forEach((m) => {
            const c = candles[m.i]
            if (!c && m.t == null) return
            // A Pine result may be one run behind the candles: place by time.
            if (m.t != null && (m.t < candles[0].t || m.t > candles[candles.length - 1].t)) return
            markers.push({
              time: Math.floor((m.t ?? c.t) / 1000),
              position: m.position,
              shape: m.shape,
              color: m.color,
              text: m.text,
              size: 1,
            })
          })
        pushData(h, data, force)
        syncPaneFormat(h, values, inst.precision)
        // lightweight-charts v5: markers are a plugin on the series.
        if (out.kind === 'signal') {
          // The plugin pads the autoscale by a marker's height plus its text
          // (~45px each way): on a phone pane that was another sixth of the
          // candles' room, so there the price-scale margin alone makes room.
          if (!h.markers) h.markers = createSeriesMarkers(h.series, [], { autoScale: !narrowPlot() })
          h.markers.setMarkers(markers)
        }
      })
      // hline()s ride on the first drawn series; when that series is swapped
      // the new one starts without lines, so its signature starts empty.
      if (lineHost) syncPriceLines(lineHost, def, inst)
      if (inst.type === PINE_TYPE && pineHost.h) {
        pineShown.add(inst.uid)
        pineDraw.sync(inst.uid, pineHost.h.series, candles, chart)
      }
    })
    pineDraw.sweep(pineShown)

    held.forEach((h, key) => {
      if (wanted.has(key)) return
      try {
        chart.removeSeries(h.series)
      } catch (e) {
        /* already gone */
      }
      held.delete(key)
    })

    // Panes sit in the store's order (an instance's position in the list),
    // not the order the dependency walk computed them in.
    const rank = new Map<string, number>()
    getItems().forEach((inst, k) => rank.set(inst.uid, k))
    panes.sort((a, b) => (rank.get(hostOf(a)) ?? 0) - (rank.get(hostOf(b)) ?? 0))
    // Pane sizes are set only when panes come or go: re-applying them on
    // every refresh (four times a second) undid a divider drag at once.
    if (panes.join('|') !== paneOrder.join('|')) {
      paneOrder = panes
      syncPaneOrder()
      layoutScales()
    }
    // A folded pane that the chart's own layout has moved off 30px (a
    // divider drag next to it, a resize) is folded again; a no-op otherwise.
    if (sizes.collapsed.length) foldCollapsed()
  }

  function paneOf(uid: string): number {
    for (const [key, h] of held) {
      if (!key.startsWith(uid + '.') || h.scaleId === 'right') continue
      try {
        return h.series.getPane().paneIndex()
      } catch (e) {
        return 0
      }
    }
    return 0
  }

  /** Volume-scale indicators; everything else is a price or an oscillator. */
  const BIG_SCALE = ['volume', 'obv']
  function indicatorLegend(candles: CandleFlat[], at?: number): LegendEntry[] {
    if (!candles.length) return []
    // `at`: the bar under the crosshair; the live bar otherwise.
    const i = at != null && at >= 0 && at < candles.length ? at : candles.length - 1
    const out: LegendEntry[] = []
    const step = barStepMs(candles)
    const tf = tfGroupFor(step)
    computeActive(candles).forEach(({ inst, def, outputs: outs }) => {
      if (!shownOnTf(inst, tf)) return
      const big = BIG_SCALE.indexOf(def.id) !== -1
      const parts = valueOutputs(def)
        .filter((o) => outputLook(inst, o).visible)
        .map((o) => ({
          label: o.label,
          value: outs[o.key]?.[i] as number,
          color: outputLook(inst, o).color,
          big,
          // The Style tab's precision reads the same in the legend.
          ...(inst.precision != null ? { precision: inst.precision } : {}),
        }))
        .filter((p) => p.value != null && isFinite(p.value))
      // A higher-timeframe input names its timeframe ("RSI 14 · 1h").
      const label =
        instanceLabel(def, inst.params) +
        (inst.tf && inst.type !== PINE_TYPE && takesMtf(def) && mtfApplies(inst.tf, step)
          ? ' · ' + mtfLabel(inst.tf)
          : '')
      if (parts.length) out.push({ uid: inst.uid, label, parts })
      // A Pine script that failed shows as a badge rather than disappearing.
      else if (inst.type === PINE_TYPE && pineStatus(inst).error)
        out.push({ uid: inst.uid, label: def.name + ' ⚠ error', parts: [] })
      // No value on this bar (volume profile, ZigZag between turns, a
      // drawings-only Pine script): still listed, for its eye / settings /
      // remove controls. It used to vanish and read as "not working".
      else out.push({ uid: inst.uid, label, parts: [] })
    })
    // Hidden ones stay listed, greyed out, so the legend's eye can bring them back.
    getItems().forEach((inst) => {
      if (inst.visible) return
      const def = instanceDef(inst)
      if (def)
        out.push({ uid: inst.uid, label: instanceLabel(def, inst.params), parts: [], hidden: true })
    })
    return out
  }

  /**
   * A pane indicator's value label on its scale, unless the chart settings'
   * "Indicator labels" is off. Axis-labelled levels (Auto Fib) always keep
   * theirs: the label is the only thing naming the level.
   */
  function paneLabel(inPane: boolean, out: OutputDef): boolean {
    return (inPane && chartSettings().indicatorLabels) || !!out.axisLabel
  }

  function columns(candles: CandleFlat[]): IndicatorColumn[] {
    if (!candles.length) return []
    const tf = tfGroupFor(barStepMs(candles))
    const out: IndicatorColumn[] = []
    // The export wants every value now, not the worker's next answer: an
    // occasional click, computed here.
    computeHere(getItems(), candles).forEach(({ inst, def, outputs: outs }) => {
      if (!inst.visible || !shownOnTf(inst, tf)) return
      const name = instanceLabel(def, inst.params)
      valueOutputs(def)
        .filter((o) => outputLook(inst, o).visible && outs[o.key])
        .forEach((o) => out.push({ label: name + ' · ' + o.label, values: outs[o.key] }))
    })
    return out
  }

  /**
   * Re-tint every series — called when the palette or light/dark mode
   * changes, and on a chart-settings change (which re-themes the chart).
   */
  function refreshIndicatorColors(): void {
    active().forEach(({ inst, def }) => {
      def.outputs.forEach((out) => {
        const h = held.get(keyOf(inst, out.key))
        if (!h) return
        applyLook(h, out, inst, true)
        // Palette colours are baked into some points (volume bars): the
        // next draw sends every point again.
        h.rev = undefined
        // Clouds and signal carriers never show a label.
        if (out.kind !== 'cloud' && out.kind !== 'signal')
          h.series.applyOptions({ lastValueVisible: paneLabel(h.scaleId !== 'right', out) })
      })
    })
  }

  /** Empty every series but keep it, so a new dataset can land on a clean time scale. */
  function blankIndicators(): void {
    held.forEach((h) => {
      h.series.setData([])
      h.n = 0
      h.drawnN = undefined
    })
  }

  function clearIndicators(): void {
    pineDraw.sweep(new Set())
    held.forEach((h) => {
      try {
        chart?.removeSeries(h.series)
      } catch (e) {
        /* already gone */
      }
    })
    held.clear()
    paneOrder = []
  }

  return {
    attach: attachIndicatorChart,
    render: renderIndicators,
    legend: indicatorLegend,
    refreshColors: refreshIndicatorColors,
    clear: clearIndicators,
    blank: blankIndicators,
    dispose() {
      offPine()
      chan.dispose()
      memo = null
      clearIndicators()
      if (unlisten) unlisten()
      unlisten = null
    },
    paneCount: indicatorPaneCount,
    paneOf,
    columns,
    paneHosts,
    collapsePane,
    isCollapsed,
  }
}

/** Values at the last candle, for the chart legend. */
export interface LegendEntry {
  /** The instance, for the legend's show/hide and remove actions. */
  uid: string
  label: string
  /** Switched off: listed without values. */
  hidden?: boolean
  /** `big` marks a count-scale value (volume, OBV) that reads better as 1.2M. */
  /** `precision`: decimals chosen on the instance's Style tab, if any. */
  parts: Array<{ label: string; value: number; color: string; big: boolean; precision?: number }>
}

// ---------------------------------------------------------------- main chart

/** Called when worker-computed indicators land for the main chart. */
const resultListeners: Array<() => void> = []
const main = createIndicatorRenderer(getIndicators, {
  symbol: () => state.symbol,
  pineBarColors: true,
  sizesKey: 'lr-paneSizes',
  // The chart redraws with its legend and panes (chartRender); until it has
  // registered, the renderer redraws on its own.
  onResult: (redraw) => (resultListeners.length ? resultListeners.forEach((fn) => fn()) : redraw()),
})
/** The main chart registers its redraw for worker-computed indicators here. */
export function onIndicatorResult(fn: () => void): () => void {
  resultListeners.push(fn)
  return () => {
    const i = resultListeners.indexOf(fn)
    if (i !== -1) resultListeners.splice(i, 1)
  }
}
// Higher-timeframe bars landing redraw every chart (each renderer's memo is
// keyed on the feed's version, so it recomputes).
subscribeMtf(pokeIndicatorStores)
export const attachIndicatorChart = (c: Any): void => main.attach(c)
/** Full redraw for the given candles. Cheap enough to run on every data load.
 *  `fromResult`: redrawing a worker answer (asks the worker for nothing). */
export const renderIndicators = (candles: CandleFlat[], fromResult = false): void =>
  main.render(candles, fromResult)
export const indicatorLegend = (candles: CandleFlat[], at?: number): LegendEntry[] =>
  main.legend(candles, at)
/** Re-tint every series — called when the palette or light/dark mode changes. */
export const refreshIndicatorColors = (): void => main.refreshColors()
export const clearIndicators = (): void => main.clear()
export const blankIndicators = (): void => main.blank()
/** How many indicator panes currently occupy the bottom of the main chart. */
export const indicatorPaneCount = (): number => main.paneCount()
/** The pane (0 = price) a main-chart indicator draws in. */
export const indicatorPaneOf = (uid: string): number => main.paneOf(uid)
/** The main chart's shown indicator outputs over `candles`, for the CSV export. */
export const indicatorColumns = (candles: CandleFlat[]): IndicatorColumn[] => main.columns(candles)
/** The main chart's pane-owning instances, top to bottom. */
export const indicatorPaneHosts = (): string[] => main.paneHosts()
/** Fold a main-chart pane to its title row, or open it again. */
export const collapseIndicatorPane = (uid: string, on?: boolean): void => main.collapsePane(uid, on)
export const indicatorPaneCollapsed = (uid: string): boolean => main.isCollapsed(uid)
