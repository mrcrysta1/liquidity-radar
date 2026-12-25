// Pine scripts as indicators on the price-action chart.
//
// A Pine instance lives in the indicator store like any other (type 'pine')
// and carries its source and input values. Its IndicatorDef is not in the
// static catalogue: it is built from the script's own output — one output
// per plot(), a marker output for plotshape/plotchar/plotarrow, and its
// hline()s — so render.ts draws it through the same paths as a built-in,
// and its plots can feed other indicators (indicator-on-indicator).
//
// Two ways to evaluate a script:
//  - pineMeta: a probe run over a small synthetic series, cached by source +
//    inputs. Enough to know the inputs, the plots and overlay/pane without a
//    chart — the store validates sources with it, the settings UI lists
//    inputs from it.
//  - pineLive: the real run over the chart's candles. Full history once;
//    after that a new bar (or new history) recomputes straight away, while
//    ticks on the forming bar are throttled (at least 1s apart, longer for
//    slow scripts). Errors are caught per script and reported, never thrown
//    into the chart.
import type { CandleFlat } from '../../../services/market'
import type { IndicatorDef, OutputDef, PlotDisplay, ValueFormat } from '../indicators/registry'
import type { Series } from '../indicators/math'
import { isSourceRef } from '../indicators/graph.ts'
import { runPine } from './runtime.ts'
import type { InputValue, PineInput, PineResult, PineShape, RunOptions, StrategyReport } from './runtime.ts'
import { onSecurityData, requestSecurity, securityData } from './securityFeed.ts'
import { clearPineLogs, pushPineLogs } from './logs.ts'
import { isLibraryLoading, librariesFor, loadLibraries, onLibrariesLoaded } from './libraries.ts'
import { tfMs } from './security.ts'
import { getChartStyle } from '../chartStyle.ts'
import { heikinAshiOf } from '../series/heikinAshi.ts'

export const PINE_TYPE = 'pine'
/** Longest script kept (characters) — it is persisted with the chart. 32000 → 48000 for
 *  the Mamona script (~34 KB), then 96000 when the Candle King toolkit grew to ~55 KB
 *  (headroom for its next versions); alerts/rules.ts keeps the same cap. */
export const MAX_SCRIPT = 96000

export interface PineInstance {
  uid: string
  type: string
  script?: string
  title?: string
  pineInputs?: Record<string, InputValue>
}

export interface PineStatus {
  title: string
  overlay: boolean
  inputs: PineInput[]
  warnings: string[]
  error?: string
  /** Where the error is, when known (1-based). */
  errorLine?: number
  errorCol?: number
  /** A strategy() script: trades, equity and summary (Strategy Tester). */
  strategy?: StrategyReport
  /** alertcondition() series of the last run. */
  alertconditions?: PineResult['alertconditions']
  /** Time of the last full run, ms. */
  ms?: number
  /** indicator(precision= / format=) for the legend's number formatting. */
  precision?: number
  format?: string
}

interface Built {
  def: IndicatorDef
  status: PineStatus
  /** The run itself and the candles it ran over (drawings, bgcolor, barcolor). */
  result?: PineResult
  candles?: CandleFlat[]
}

/** Titles end up in legend HTML: keep them plain text. */
export const cleanTitle = (t: string) =>
  t
    .replace(/[<>&"'`]/g, '')
    .trim()
    .slice(0, 60) || 'Pine script'

/** The script's own title, read without running it. */
export function scriptTitle(src: string): string {
  const m = /(?:indicator|study|strategy)\s*\(\s*(?:title\s*=\s*)?["']([^"']+)/.exec(src)
  return cleanTitle(m ? m[1] : 'Pine script')
}

/** Bumped when TradingView libraries arrive: scripts that import them run again. */
let libGen = 0
const hasImports = (src: string) => /^[ \t]*import[ \t]/m.test(src)
const signature = (inst: PineInstance) =>
  (inst.script || '') +
  '\u0000' +
  JSON.stringify(inst.pineInputs || {}) +
  (hasImports(inst.script || '') ? '\u0000' + libGen : '')

/** Other indicators' outputs a script's input.source values name, by `uid.key` (../indicators/graph). */
export type PineSources = Record<string, ArrayLike<number | null | undefined>>

/**
 * The input overrides a run gets: a source input bound to an indicator that
 * is not on the chart any more (or sits on a cycle) is dropped, so the
 * script falls back to the source its code declares instead of failing.
 */
export function bindInputs(inst: PineInstance, sources?: PineSources): Record<string, InputValue> {
  const raw = inst.pineInputs || {}
  let out: Record<string, InputValue> | null = null
  for (const k in raw) {
    const v = raw[k]
    if (isSourceRef(v) && !sources?.[v]) {
      out ??= { ...raw }
      delete out[k]
    }
  }
  return out ?? raw
}
/** What of the bound sources a run depends on: their length, a middle value and the last. */
const sourcesShape = (sources?: PineSources): [string, string] => {
  if (!sources) return ['', '']
  let shape = ''
  let last = ''
  for (const k in sources) {
    const s = sources[k]
    const n = s.length
    shape += '|' + k + ':' + n + ':' + (n > 1 ? s[n - 2] : '')
    last += '|' + (n ? s[n - 1] : '')
  }
  return [shape, last]
}

const PLOT_DISPLAYS: PlotDisplay[] = ['all', 'none', 'pane', 'data_window', 'status_line', 'price_scale']
/** The display= of a plot, when the runtime reports one. */
const plotDisplay = (p: unknown): PlotDisplay | undefined => {
  const d = (p as { display?: unknown }).display
  return typeof d === 'string' && PLOT_DISPLAYS.includes(d as PlotDisplay) && d !== 'all'
    ? (d as PlotDisplay)
    : undefined
}
/** indicator(precision=, format=) of a run, when the runtime reports them. */
function resultFormat(r: unknown): { precision?: number; format?: ValueFormat } {
  const x = r as { precision?: unknown; format?: unknown }
  const out: { precision?: number; format?: ValueFormat } = {}
  if (typeof x.precision === 'number' && Number.isInteger(x.precision) && x.precision >= 0 && x.precision <= 10)
    out.precision = x.precision
  if (x.format === 'volume' || x.format === 'percent' || x.format === 'price') out.format = x.format
  return out
}
/**
 * indicator(precision=, format=) read off the script's header line, for a
 * runtime that does not report them (the run's own values win when it does).
 */
export function scriptFormat(src: string): { precision?: number; format?: ValueFormat } {
  const out: { precision?: number; format?: ValueFormat } = {}
  const head = /(?:indicator|study|strategy)\s*\(([^\n]*)/.exec(src)?.[1]
  if (!head) return out
  const p = /\bprecision\s*=\s*(\d{1,2})\b/.exec(head)
  if (p && Number(p[1]) <= 10) out.precision = Number(p[1])
  const f = /\bformat\s*=\s*format\.(price|volume|percent)\b/.exec(head)
  if (f) out.format = f[1] as ValueFormat
  return out
}

function outputKind(style: string): OutputDef['kind'] {
  if (style === 'histogram' || style === 'columns') return 'histogram'
  if (style === 'circles' || style === 'cross') return 'dots'
  if (style === 'stepline') return 'step'
  return 'line'
}

/** Turn a run into an IndicatorDef whose compute hands back its series. */
/**
 * Series computed over `run` candles, re-indexed onto `cs`. Same candles: as
 * is. A bar both share with a different close means another coin's run: no
 * values at all, rather than its line on these bars.
 */
export function alignByTime(
  series: Record<string, Series>,
  run: CandleFlat[],
  cs: CandleFlat[],
): Record<string, Series> {
  const n = run.length
  if (!n || !cs.length) return series
  if (cs.length === n && cs[0].t === run[0].t && cs[0].c === run[0].c && cs[n - 1].t === run[n - 1].t)
    return series
  const at = new Map<number, number>()
  for (let i = 0; i < n; i++) at.set(run[i].t, i)
  let checked = false
  for (let k = 0; k < cs.length - 1 && !checked; k++) {
    const j = at.get(cs[k].t)
    if (j == null || j === n - 1) continue
    if (run[j].c !== cs[k].c) {
      const empty: Record<string, Series> = {}
      for (const key in series) empty[key] = new Array(cs.length).fill(null)
      return empty
    }
    checked = true
  }
  const out: Record<string, Series> = {}
  for (const key in series) {
    const src = series[key]
    out[key] = cs.map((c) => {
      const j = at.get(c.t)
      return j == null ? null : (src[j] ?? null)
    })
  }
  return out
}

const plotKey = (k: string) => 'p' + k.replace(/\W+/g, '_')

/**
 * Strategy fills as chart markers: an arrow at each entry (up below the bar
 * for a long, down above it for a short) and at each exit, labelled with
 * the order id as TradingView labels them.
 */
export function tradeShapes(rep: StrategyReport): PineShape[] {
  const out: PineShape[] = []
  for (const t of rep.trades) {
    const long = t.dir === 'long'
    out.push({
      bar: t.entryBar,
      text: t.entryId,
      color: long ? '#2962ff' : '#f23645',
      position: long ? 'below' : 'above',
      shape: long ? 'arrowUp' : 'arrowDown',
    })
    if (t.exitBar != null)
      out.push({
        bar: t.exitBar,
        text: t.exitId,
        color: '#9c27b0',
        position: long ? 'above' : 'below',
        shape: long ? 'arrowDown' : 'arrowUp',
      })
  }
  return out
}

function build(inst: PineInstance, r: PineResult, candles: CandleFlat[], ms?: number): Built {
  const outputs: OutputDef[] = []
  const series: Record<string, Series> = {}
  // fill(): a cloud between the two plots (or two hlines, as flat series).
  // First, so the lines draw over the shading.
  // display=none keeps an output out of the pane (its series stays, so a
  // fill() between hidden plots still shades).
  const hidden = (d?: string) => d === 'none'
  r.fills?.forEach((f, i) => {
    if (hidden(f.display)) return
    const side = (ref: string, tag: string) => {
      if (!ref.startsWith('hline:')) return plotKey(ref)
      const h = r.hlines[Number(ref.slice(6))]
      const k = 'fill' + i + tag
      series[k] = new Array(candles.length).fill(h ? h.price : null)
      return k
    }
    const color = f.color || 'rgba(41,98,255,0.15)'
    outputs.push({
      key: 'fill' + i,
      label: cleanTitle(f.title || 'Fill'),
      color,
      colorDown: color,
      kind: 'cloud',
      between: [side(f.plot1, 'a'), side(f.plot2, 'b')],
      colors: f.colors,
    })
  })
  // trackprice=true: a dotted line across the pane at the plot's last value.
  const tracked: NonNullable<IndicatorDef['hlines']> = []
  r.plots.forEach((p) => {
    const key = plotKey(p.key)
    series[key] = p.values
    // The track line shows even for a display=none plot (TradingView's
    // "level only" idiom).
    if (p.trackprice) {
      const lastV = p.values.findLast((v) => v != null && isFinite(v))
      if (lastV != null) tracked.push({ price: lastV, color: p.color, title: '', style: 'dotted' })
    }
    if (hidden(p.display)) return
    // pane / data_window / status_line / price_scale: the output stays, the
    // legend, Data Window and pane each decide from `display` (render.ts).
    const display = plotDisplay(p)
    outputs.push({
      key,
      label: cleanTitle(p.title),
      color: p.color,
      kind: outputKind(p.style),
      width: Math.max(1, Math.min(4, Math.round(p.linewidth))),
      colors: p.colors,
      ...(display ? { display } : {}),
    })
  })
  // plotcandle() / plotbar(): the script's own bars, drawn as candles; the
  // close stands in as the output's value (legend, sources).
  r.candles?.forEach((p, i) => {
    const key = 'pc' + i
    outputs.push({
      key,
      label: cleanTitle(p.title),
      color: p.color,
      kind: 'candles',
      ohlc: p.values,
      colors: p.colors,
    })
    series[key] = p.values.map((v) => (v ? v.c : null))
  })
  const shapes = r.strategy ? r.shapes.concat(tradeShapes(r.strategy)) : r.shapes
  if (shapes.length) {
    // Markers need a value to sit against: the bar's high/low on the price
    // pane; in a pane of its own, the script's first plot (so the hidden
    // carrier series never stretches the pane's scale).
    const first = r.plots[0]?.values
    const guide = r.hlines[0]?.price ?? 0
    const vals: Series = new Array(candles.length).fill(null)
    const markers: NonNullable<OutputDef['markers']> = []
    shapes.forEach((s) => {
      const c = candles[s.bar]
      if (!c) return
      // location.absolute carries its own value; else the bar's high/low.
      const v = s.price ?? (r.overlay ? (s.position === 'above' ? c.h : c.l) : (first?.[s.bar] ?? guide))
      if (v == null || !isFinite(v)) return
      if (vals[s.bar] == null) vals[s.bar] = v
      markers.push({
        i: s.bar,
        t: c.t,
        position: s.position === 'above' ? 'aboveBar' : 'belowBar',
        shape: s.shape,
        color: s.color,
        text: s.text ? cleanTitle(s.text).slice(0, 12) : undefined,
      })
    })
    outputs.push({ key: 'shapes', label: 'Shapes', color: '#2962ff', kind: 'signal', markers })
    series.shapes = vals
  }
  // A script that only draws (bgcolor, labels, lines, boxes, tables) still
  // needs a series for its drawings to hang off (./overlay): an invisible
  // carrier — the closes on the price pane, a flat line in a pane. Also when
  // every plot is na (a script whose plotting parts are switched off): an
  // empty series draws nothing hung off it either.
  const draws = r.drawings
  const valued = (v: ArrayLike<unknown>) => Array.prototype.some.call(v, (x) => typeof x === 'number' && isFinite(x))
  const plotsEmpty =
    !r.plots.some((p) => valued(p.values)) && !r.candles?.some((p) => p.values.some((v) => v && isFinite(v.c)))
  if ((!outputs.length || (plotsEmpty && !shapes.length)) && (r.bgcolors || draws)) {
    const ys = draws
      ? [...draws.labels.map((l) => l.y), ...draws.lines.flatMap((l) => [l.y1, l.y2]), ...draws.boxes.flatMap((b) => [b.top, b.bottom])]
      : []
    const flat = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0
    outputs.push({ key: 'draw', label: 'Drawings', color: '#2962ff', kind: 'signal', markers: [] })
    series.draw = candles.map((c) => (r.overlay ? c.c : flat))
  }
  const title = cleanTitle(inst.title || r.title)
  const def: IndicatorDef = {
    id: PINE_TYPE,
    name: title,
    group: 'Oscillators',
    params: [],
    outputs,
    placement: r.overlay ? 'overlay' : 'pane',
    sourced: false,
    ...scriptFormat(inst.script || ''),
    ...resultFormat(r),
    hlines: r.hlines
      .filter((h) => !hidden(h.display))
      .map((h) => ({ ...h, title: cleanTitle(h.title || '').slice(0, 24) }))
      .concat(tracked),
    // Results come from a worker, so the chart may already hold different
    // candles (history paged in, the 5000-bar cap, another coin): line them
    // up by time rather than by index.
    compute: (_src, cs) => alignByTime(series, candles, cs),
  }
  return {
    def,
    status: {
      title,
      overlay: r.overlay,
      inputs: r.inputs,
      warnings: r.warnings,
      strategy: r.strategy,
      alertconditions: r.alertconditions,
      ms,
      precision: r.precision,
      format: r.format,
    },
    result: r,
    candles,
  }
}

/**
 * The IndicatorDef a finished run gives — the same outputs (plot keys,
 * labels) the chart draws and the legend lists. For callers that run
 * runPine themselves, such as the server-side alert evaluator
 * (radar-worker/src/push/pine.ts), so an alert's "indicator output" operand
 * resolves to the very series the chart would show.
 */
export function pineDefOf(inst: PineInstance, result: PineResult, candles: CandleFlat[]): IndicatorDef {
  return build(inst, result, candles).def
}

function failed(inst: PineInstance, e: unknown, overlay: boolean, inputs: PineInput[]): Built {
  const title = cleanTitle(inst.title || scriptTitle(inst.script || ''))
  const def: IndicatorDef = {
    id: PINE_TYPE,
    name: title,
    group: 'Oscillators',
    params: [],
    outputs: [],
    placement: overlay ? 'overlay' : 'pane',
    sourced: false,
    compute: () => ({}),
  }
  const error = e instanceof Error ? e.message : String(e)
  const at = e as { line?: unknown; col?: unknown } | null
  const errorLine = typeof at?.line === 'number' ? at.line : undefined
  const errorCol = typeof at?.col === 'number' ? at.col : undefined
  return { def, status: { title, overlay, inputs, warnings: [], error, errorLine, errorCol } }
}

// ---- probe runs (no chart needed) ----
let probeBars: CandleFlat[] | null = null
function probeCandles(): CandleFlat[] {
  if (probeBars) return probeBars
  probeBars = Array.from({ length: 160 }, (_, i) => {
    const o = 100 + Math.sin(i / 7) * 10 + i * 0.05
    const c = o + Math.cos(i / 3) * 2
    return {
      t: Date.UTC(2024, 0, 1) + i * 3600000,
      o,
      h: Math.max(o, c) + 1,
      l: Math.min(o, c) - 1,
      c,
      v: 100 + (i % 9) * 10,
    }
  })
  return probeBars
}
const meta = new Map<string, Built>()
/** What a script declares (inputs, plots, overlay), from a probe run. */
export function pineMeta(inst: PineInstance): Built {
  const sig = signature(inst) + '\u0000' + (inst.title || '')
  const hit = meta.get(sig)
  if (hit) return hit
  let b: Built
  // Library-based scripts (pattern scanners) are heavy: a short probe is
  // enough to learn their inputs and outputs, and it runs on the page.
  const probe = hasImports(inst.script || '') ? probeCandles().slice(-40) : probeCandles()
  try {
    // A source input bound to another indicator has no series here: the
    // probe runs on the script's own default (bindInputs drops the binding),
    // so the inputs and plots are still learnt and the legend shows no error.
    b = build(
      inst,
      runPine(inst.script || '', probe, bindInputs(inst), {
        maxMs: hasImports(inst.script || '') ? 2000 : 600,
        libraries: librariesFor(inst.script || ''),
      }),
      probe,
    )
  } catch (e) {
    b = failed(inst, e, /overlay\s*=\s*true/.test(inst.script || ''), [])
  }
  if (meta.size > 64) meta.clear()
  meta.set(sig, b)
  return b
}

/**
 * Compile + probe-run a source: null when it runs, else the error text.
 * `loading` is set while the TradingView libraries it imports download:
 * check again when it resolves.
 */
export function checkScript(src: string): {
  error: string | null
  result?: PineResult
  loading?: Promise<void>
} {
  try {
    const libraries = librariesFor(src)
    return {
      error: null,
      result: runPine(src, probeCandles(), {}, { maxMs: libraries ? 4000 : 1500, libraries }),
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    return isLibraryLoading(e) ? { error, loading: loadLibraries(src) } : { error }
  }
}

// ---- live runs over the chart's candles ----
interface Live extends Built {
  sig: string
  /** Everything but the forming bar: length, ends, and a couple of closes. */
  shape: string
  last: string
  at: number
  throttle: number
  /** request.security() bars arrived since this run: run again. */
  stale?: boolean
}
const live = new Map<string, Live>()
const statusListeners: Array<() => void> = []
export function subscribePine(fn: () => void): () => void {
  statusListeners.push(fn)
  return () => {
    const i = statusListeners.indexOf(fn)
    if (i !== -1) statusListeners.splice(i, 1)
  }
}
const statusKey = (s: PineStatus) =>
  (s.error || '') +
  '|' +
  s.warnings.join(',') +
  '|' +
  s.inputs.map((i) => i.key).join(',') +
  // A strategy's results change with the bars: the tester listens here too.
  (s.strategy ? '|' + s.strategy.trades.length + ':' + s.strategy.summary.netProfit : '')

// ---- the chart a script runs on (syminfo / timeframe) ----
let chartSym = ''
let chartPeriod = ''
/** The chart's symbol and interval id ("1h", "1d"…), as live runs report them. */
export function setPineChart(symbol: string, tf: string): void {
  chartSym = symbol
  chartPeriod = pinePeriod(tf)
}
/** Pine's spelling of an interval: minutes as a number, then S / D / W / M. */
export function pinePeriod(tf: string): string {
  const m = /^(\d+)([smhdwM])$/.exec(tf || '')
  if (!m) return ''
  const n = Number(m[1])
  switch (m[2]) {
    case 's':
      return n + 'S'
    case 'm':
      return String(n)
    case 'h':
      return String(n * 60)
    case 'd':
      return n === 1 ? 'D' : n + 'D'
    case 'w':
      return n === 1 ? 'W' : n + 'W'
    default:
      return n === 1 ? 'M' : n + 'M'
  }
}
/** The price step for these candles: one unit of the last close's last decimal. */
export function mintickOf(candles: CandleFlat[]): number {
  const c = candles[candles.length - 1]?.c
  if (!c || !isFinite(c)) return 0.01
  const a = Math.abs(c)
  const d = a >= 100 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : a >= 0.0001 ? 6 : 8
  return Number((10 ** -d).toFixed(d))
}
// ---- the live edge: barstate.* and chart.is_* (RunOptions forming / liveFirstBar / chartStyle) ----
type LiveOpts = Pick<RunOptions, 'forming' | 'liveFirstBar' | 'chartStyle'>
/** Derived styles whose last bar is always in progress (synthetic times, no clock interval). */
const DERIVED_STYLES = new Set(['range', 'renko', 'linebreak', 'kagi', 'pnf', 'tick'])
/** Whether a bar opened at `lastT` is still forming: its close time is ahead of the clock. */
export function isForming(lastT: number, periodMs: number, now = Date.now()): boolean {
  return periodMs > 0 && lastT + periodMs > now
}
/**
 * Index of the first bar at or after time `t` — where this chart session's
 * realtime bars start; the last bar when `t` is past them all. By time, not
 * index: history paging in shifts indices, and so does the newest-bars window.
 */
export function liveFirstIndex(bars: ArrayLike<{ t: number }>, t: number): number {
  let i = bars.length - 1
  while (i > 0 && bars[i - 1].t >= t) i--
  return i
}
/** Per instance: the chart it ran on and the time of the first bar it saw live. */
const liveStart = new Map<string, { sym: string; period: string; t: number }>()
function liveOpts(uid: string, bars: CandleFlat[], style: string): LiveOpts {
  const n = bars.length
  const last = bars[n - 1]
  let s = liveStart.get(uid)
  // First run on this chart (or the chart changed under the instance): realtime starts at the last bar.
  if (!s || s.sym !== chartSym || s.period !== chartPeriod || s.t > last.t) {
    s = { sym: chartSym, period: chartPeriod, t: last.t }
    liveStart.set(uid, s)
  }
  const periodMs = tfMs(chartPeriod) || (n > 1 ? last.t - bars[n - 2].t : 0)
  // Derived bars have no clock: their last bar is in progress until the price moves on.
  const forming = DERIVED_STYLES.has(style) || isForming(last.t, periodMs)
  return { forming, liveFirstBar: liveFirstIndex(bars, s.t), chartStyle: style }
}
/**
 * The bars a script runs over on this chart style: Heikin Ashi is derived
 * here (the chart derives it at draw time), range/renko/line break/kagi/pnf
 * bars already arrive derived (series/rangeView displayCandles), as on
 * TradingView where a script sees the chart's bars.
 */
const styleBars = (style: string, candles: CandleFlat[]): CandleFlat[] =>
  style === 'heikin' ? heikinAshiOf(candles) : candles

function runOpts(
  candles: CandleFlat[],
  uid?: string,
  script = '',
  sources?: PineSources,
  live?: LiveOpts,
): RunOptions {
  const keys = uid ? secKeys.get(uid) : undefined
  const security =
    keys && candles.length ? securityData(keys, candles[0].t, candles[candles.length - 1].t) : undefined
  // Throws while an imported library is still downloading (see ./libraries).
  const libraries = librariesFor(script)
  // uid: two copies of one script keep separate varip / barstate.isnew state (runtime varipKey).
  return { ticker: chartSym, period: chartPeriod, mintick: mintickOf(candles), security, libraries, sources, uid, ...live }
}
/**
 * Worker budget: scripts built on TradingView libraries (pattern scanners
 * and the like) do far more per bar than a plain indicator; they run off
 * the page, so they get more room before the newest-bars window kicks in.
 */
const workerMs = (script: string) => (hasImports(script) ? WORKER_MAX_MS * 2 : WORKER_MAX_MS)

// Libraries arrived: forget probe results that failed for want of them and redraw.
onLibrariesLoaded(() => {
  libGen++
  meta.clear()
  resultListeners.slice().forEach((fn) => fn())
  queueMicrotask(() => statusListeners.slice().forEach((fn) => fn()))
})

// ---- request.security(): bars fetched on the page (./securityFeed) ----
/** The keys each instance's last run asked for. */
const secKeys = new Map<string, string[]>()
function afterRun(uid: string, r: PineResult | undefined, candles: CandleFlat[]): void {
  if (!r) return
  // alert() / log.* of this run replace the script's earlier entries (a
  // re-run per tick would otherwise repeat the whole history each time).
  if (r.logs?.length) {
    clearPineLogs(r.title)
    pushPineLogs(r.logs)
  }
  if (r.securityKeys) secKeys.set(uid, r.securityKeys)
  else secKeys.delete(uid)
  if (r.securityNeeds?.length && candles.length)
    requestSecurity(r.securityNeeds, candles[0].t, candles[candles.length - 1].t)
}
// New bars for a key: every script that reads it runs again.
onSecurityData((key) => {
  let any = false
  live.forEach((l, uid) => {
    if (secKeys.get(uid)?.includes(key)) {
      l.stale = true
      any = true
    }
  })
  if (any) resultListeners.slice().forEach((fn) => fn())
})

// ---- the worker: live runs happen off the main thread ----
// Each changed candle set posts one run; the chart keeps drawing the last
// result until the answer arrives, then redraws (onPineResult). Where there
// is no Worker (tests under Node, old browsers) runs stay synchronous.
interface Job {
  inst: PineInstance
  sig: string
  shape: string
  last: string
  candles: CandleFlat[]
  /** The bars the script ran over: `candles`, or their Heikin Ashi form (styleBars). */
  bars: CandleFlat[]
  live: LiveOpts
  /** The input overrides as bound (bindInputs) and the indicator outputs they name. */
  inputs: Record<string, InputValue>
  sources?: PineSources
  /** The run covers only the last N bars (the full history was over budget). */
  window?: number
}
/**
 * A heavy script that ran out of time on the full history is re-run on the
 * newest half, down to 500 bars, and remembered at that window (per script
 * signature) so every later bar does not pay for a failed full run first.
 */
const WINDOW_MIN = 500
const windowOf = new Map<string, { sig: string; n: number }>()
const TOO_LONG = /took too long/i
/** Worker runs get more room than the main thread: a slow script only delays its own lines there. */
const WORKER_MAX_MS = 4000
let worker: Worker | null | undefined
let jobSeq = 0
const jobs = new Map<number, Job>()
/** The newest job per instance; an older answer is dropped. */
const inFlight = new Map<string, number>()
/** Instances removed while a run was in flight. */
const removed = new Set<string>()
const resultListeners: Array<() => void> = []
/** Called when a worker run finishes, so the chart can redraw with it. */
export function onPineResult(fn: () => void): () => void {
  resultListeners.push(fn)
  return () => {
    const i = resultListeners.indexOf(fn)
    if (i !== -1) resultListeners.splice(i, 1)
  }
}

function pineWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker =
      typeof Worker === 'function'
        ? new Worker(new URL('./pine.worker.ts', import.meta.url), { type: 'module' })
        : null
  } catch {
    worker = null
  }
  if (worker) {
    worker.onmessage = (e: MessageEvent) => onWorkerResult(e.data)
    // A worker that cannot start: fall back to running on the page.
    worker.onerror = () => {
      worker?.terminate()
      worker = null
      jobs.clear()
      inFlight.clear()
    }
  }
  return worker
}

function store(inst: PineInstance, b: Built, ms: number, job: Pick<Job, 'sig' | 'shape' | 'last'>): void {
  b.status.ms = ms
  const prev = live.get(inst.uid)
  live.set(inst.uid, {
    ...b,
    sig: job.sig,
    shape: job.shape,
    last: job.last,
    at: Date.now(),
    throttle: Math.min(10000, Math.max(1000, ms * 10)),
  })
  if (!prev || statusKey(prev.status) !== statusKey(b.status)) {
    // Told after the draw that found it, not during it.
    queueMicrotask(() => statusListeners.slice().forEach((fn) => fn()))
  }
}

function onWorkerResult(msg: {
  id: number
  result?: PineResult
  error?: string
  line?: number
  col?: number
  ms: number
}): void {
  const job = jobs.get(msg.id)
  jobs.delete(msg.id)
  if (!job) return
  if (inFlight.get(job.inst.uid) === msg.id) inFlight.delete(job.inst.uid)
  // Removed meanwhile (forgetPine): nothing to store. A result for an edited
  // script is stored but not drawn — pineLive checks the signature.
  if (removed.delete(job.inst.uid)) return
  let b: Built
  if (msg.error != null || !msg.result) {
    // Over the time budget on this many bars: try the newest half.
    const w = pineWorker()
    if (w && TOO_LONG.test(msg.error || '') && job.candles.length > WINDOW_MIN) {
      const n = Math.max(WINDOW_MIN, Math.floor(job.candles.length / 2))
      windowOf.set(job.inst.uid, { sig: job.sig, n })
      const slice = job.candles.slice(-n)
      const bars = job.bars.slice(-n)
      const edge = liveOpts(job.inst.uid, bars, job.live.chartStyle ?? getChartStyle())
      const id = ++jobSeq
      const sources = job.sources ? sliceSources(job.sources, job.candles.length - n) : undefined
      jobs.set(id, { ...job, candles: slice, bars, live: edge, sources, window: n })
      inFlight.set(job.inst.uid, id)
      w.postMessage({
        id,
        script: job.inst.script || '',
        candles: bars.map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v })),
        inputs: job.inputs,
        opts: { ...runOpts(slice, job.inst.uid, job.inst.script, sources, edge), maxMs: workerMs(job.inst.script || '') },
      })
      return
    }
    const m = pineMeta(job.inst)
    const err = Object.assign(new Error(msg.error || 'Script failed'), { line: msg.line, col: msg.col })
    b = failed(job.inst, err, m.status.overlay, m.status.inputs)
  } else {
    try {
      if (job.window)
        msg.result.warnings.push('Ran on the last ' + job.window + ' bars: the full history was over the time budget')
      b = build(job.inst, msg.result, job.candles)
      afterRun(job.inst.uid, msg.result, job.candles)
    } catch (e) {
      const m = pineMeta(job.inst)
      b = failed(job.inst, e, m.status.overlay, m.status.inputs)
    }
  }
  store(job.inst, b, Math.round(msg.ms), job)
  resultListeners.slice().forEach((fn) => fn())
}

/** Bound sources cut to a run's newest-bars window, so indices keep lining up. */
function sliceSources(sources: PineSources, from: number): PineSources {
  const out: PineSources = {}
  for (const k in sources) out[k] = Array.prototype.slice.call(sources[k], from)
  return out
}

/**
 * The def to draw with, computed over `candles` (cached/throttled).
 * `sources`: the indicator outputs the script's input.source values name
 * (a change in them re-runs the script like a change in the candles).
 */
export function pineLive(inst: PineInstance, candles: CandleFlat[], sources?: PineSources): IndicatorDef {
  const n = candles.length
  if (!n) return pineMeta(inst).def
  const sig = signature(inst) + '\u0000' + (inst.title || '')
  const lc = candles[n - 1]
  const [srcShape, srcLast] = sourcesShape(sources)
  // The chart style is part of the shape: Heikin Ashi runs over other bars, chart.is_* changes.
  const style = getChartStyle()
  const shape = [n, candles[0].t, candles[0].c, lc.t, n > 1 ? candles[n - 2].c : '', style].join(':') + srcShape
  const last = [lc.o, lc.h, lc.l, lc.c, lc.v].join(':') + srcLast
  const inputs = bindInputs(inst, sources)
  const prev = live.get(inst.uid)
  const now = Date.now()
  if (prev && prev.sig === sig && prev.shape === shape && !prev.stale) {
    if (prev.last === last) return prev.def
    // Only the forming bar moved: a slow script is not re-run on every tick.
    if (now - prev.at < prev.throttle) return prev.def
  }
  const w = pineWorker()
  if (w) {
    // Until the worker answers, draw the last result for this script (or its
    // declared outputs, empty, for a script never run yet).
    const shown = prev && prev.sig === sig ? prev.def : pineMeta(inst).def
    // One run at a time per script: a live chart changes its last bar on
    // every tick, and re-posting each time superseded every run before it
    // could land. When this one answers, the next draw sends the latest bars.
    if (inFlight.has(inst.uid)) return shown
    const id = ++jobSeq
    // A script known to be over budget on the full history runs on its window.
    const win = windowOf.get(inst.uid)
    if (win && win.sig !== sig) windowOf.delete(inst.uid)
    const windowed = !!win && win.sig === sig && candles.length > win.n
    const run = windowed ? candles.slice(-win!.n) : candles
    const runSources = windowed && sources ? sliceSources(sources, candles.length - win!.n) : sources
    const runBars = styleBars(style, run)
    const edge = liveOpts(inst.uid, runBars, style)
    const bars = runBars.map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }))
    let opts: RunOptions
    try {
      opts = runOpts(run, inst.uid, inst.script, runSources, edge)
    } catch (e) {
      // An imported library is still downloading (or failed): say so until it lands.
      const m = pineMeta(inst)
      store(inst, failed(inst, e, m.status.overlay, m.status.inputs), 0, { sig, shape, last })
      return live.get(inst.uid)!.def
    }
    jobs.set(id, {
      inst,
      sig,
      shape,
      last,
      candles: run,
      bars: runBars,
      live: edge,
      inputs,
      sources: runSources,
      window: run.length < candles.length ? run.length : undefined,
    })
    inFlight.set(inst.uid, id)
    w.postMessage({
      id,
      script: inst.script || '',
      candles: bars,
      inputs,
      opts: { ...opts, maxMs: workerMs(inst.script || '') },
    })
    return shown
  }
  const t0 = Date.now()
  let b: Built
  try {
    // The script sees the style's bars; the result is kept against the chart's candles (alignByTime).
    const bars = styleBars(style, candles)
    const r = runPine(inst.script || '', bars, inputs, runOpts(candles, inst.uid, inst.script, sources, liveOpts(inst.uid, bars, style)))
    b = build(inst, r, candles)
    afterRun(inst.uid, r, candles)
  } catch (e) {
    const m = pineMeta(inst)
    b = failed(inst, e, m.status.overlay, m.status.inputs)
  }
  store(inst, b, Date.now() - t0, { sig, shape, last })
  return live.get(inst.uid)!.def
}

/** Latest known status for an instance: its live run, else a probe run. */
export function pineStatus(inst: PineInstance): PineStatus {
  const l = live.get(inst.uid)
  if (l && l.sig === signature(inst) + '\u0000' + (inst.title || '')) return l.status
  return pineMeta(inst).status
}

/** Drop the cached run for an instance (it was removed). */
export function forgetPine(uid: string): void {
  live.delete(uid)
  liveStart.delete(uid)
  windowOf.delete(uid)
  secKeys.delete(uid)
  if (inFlight.delete(uid)) removed.add(uid)
}

/**
 * What an instance's last live run drew besides its plots — drawings,
 * bgcolor, barcolor — and the candles it ran over (./overlay maps them by
 * time onto whatever the chart now shows). null before its first run.
 */
export function pineDrawState(uid: string): { result: PineResult; candles: CandleFlat[] } | null {
  const l = live.get(uid)
  return l?.result && l.candles ? { result: l.result, candles: l.candles } : null
}
