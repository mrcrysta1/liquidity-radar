// Pine Script (v5 subset) — bar-by-bar interpreter, ported from the Pro
// terminal (pro-terminal/src/core/pine/runtime.ts) and extended.
//
// The script runs once per bar, oldest first, exactly like Pine: every
// series is a per-bar history, `x[n]` reads n bars back, `var` keeps its
// value across bars, and each ta.* call site keeps its own state (so two
// `ta.ema(close, 9)` calls in different places do not share a buffer).
//
// Output: plots (per-bar values + optional per-bar colours), hlines,
// plotshape/plotchar/plotarrow markers, fill() between two plots/hlines,
// bgcolor/barcolor per bar, alertcondition() series, the declared inputs,
// drawing objects (label/line/box/table, ./drawings), request.security()
// values (./security) and — for a strategy() script — the broker
// emulator's trades and equity (./strategy).
//
// Kept free of app imports (Node runs it directly in the engine tests).
import { parse, PineError } from './parser.ts'
import { linkProgram } from './link.ts'
import type { Expr, FnParam, Stmt } from './parser.ts'
import { createBroker, DEFAULT_STRATEGY, STRATEGY_VARS, TRADE_FIELDS } from './strategy.ts'
import type { Broker, StrategyConfig, StrategyReport, TradeField } from './strategy.ts'
import { createDrawings, DrawRef, NOT_DRAWING } from './drawings.ts'
import type { DrawKind, PineDrawingsOut } from './drawings.ts'
import { alignSecurity, normSymbol, normTf, securityKey, tfMs } from './security.ts'
import { withAlpha as withAlphaCss } from '../series/lineFamily.ts'

/** One bar — the same shape as the app's CandleFlat (time in ms). */
export interface PineBar {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
}
export type PlotStyle = 'line' | 'histogram' | 'columns' | 'area' | 'circles' | 'stepline' | 'cross'
export interface PinePlot {
  key: string
  title: string
  style: PlotStyle
  color: string
  /** Per-bar colour where it differs from `color`. */
  colors?: Array<string | undefined>
  linewidth: number
  values: Array<number | null>
}
/** plotcandle() / plotbar(): the script's own bars, one per chart bar. */
export interface PineCandlePlot {
  key: string
  title: string
  color: string
  colors?: Array<string | undefined>
  values: Array<{ o: number; h: number; l: number; c: number } | null>
}
export interface PineHLine {
  title: string
  price: number
  color: string
  style: 'solid' | 'dashed' | 'dotted'
}
export type ShapeKind = 'arrowUp' | 'arrowDown' | 'circle' | 'square'
export interface PineShape {
  bar: number
  text?: string
  color: string
  position: 'above' | 'below'
  shape: ShapeKind
}
export type InputValue = number | boolean | string
export interface PineInput {
  key: string
  title: string
  type: 'int' | 'float' | 'bool' | 'string' | 'source' | 'color'
  def: InputValue
  min?: number
  max?: number
  step?: number
  options?: string[]
  /** The input's group= (shown as a section heading in the settings). */
  group?: string
}
export interface PineResult {
  title: string
  shortTitle: string
  overlay: boolean
  plots: PinePlot[]
  /** plotcandle() / plotbar() outputs, when the script has any. */
  candles?: PineCandlePlot[]
  hlines: PineHLine[]
  shapes: PineShape[]
  inputs: PineInput[]
  /** Functions the script calls that this engine accepts but ignores. */
  warnings: string[]
  /** fill(): shade between two plots (keys of `plots`) or two hlines ('hline:<index>'). */
  fills?: PineFill[]
  /** bgcolor() per bar (undefined = none). */
  bgcolors?: Array<string | undefined>
  /** barcolor() per bar (undefined = the chart's own colour). */
  barcolors?: Array<string | undefined>
  /** alertcondition(): one entry per call, its condition on every bar (null = na). */
  alertconditions?: Array<{ title: string; message: string; values: (boolean | null)[] }>
  /** A strategy() script: what the broker emulator did. */
  strategy?: StrategyReport
  /** label/line/box/table objects alive at the end of the run (x as times). */
  drawings?: PineDrawingsOut
  /** request.security() bars this run needed but was not given (fetch, then re-run). */
  securityNeeds?: Array<{ key: string; symbol: string; tf: string }>
  /** Every request.security() key the script asked for. */
  securityKeys?: string[]
}
export interface PineFill {
  plot1: string
  plot2: string
  color: string
  /** Per-bar colour where it differs from `color` (a transparent one where na). */
  colors?: Array<string | undefined>
  title: string
}
export type {
  PineDrawingsOut,
  PineLabelOut,
  PineLineOut,
  PineBoxOut,
  PineTableOut,
  PineTableCell,
} from './drawings.ts'
export type { StrategyReport, StrategyTrade, StrategySummary } from './strategy.ts'
export interface RunOptions {
  /** Wall-clock budget; a script over it stops with an error. */
  maxMs?: number
  /** The chart's symbol and interval, as Pine spells them ("BTCUSDT", "60", "D"). */
  ticker?: string
  period?: string
  /** The instrument's price step; 0.01 left round_to_mintick at 0 on cheap coins. */
  mintick?: number
  /**
   * request.security() bars by key (security.ts securityKey: "ETHUSDT|240"),
   * fetched by the page before the run.
   */
  security?: Record<string, PineBar[]>
  /** Internal: this run evaluates request.security() expressions for `key`. */
  securityCtx?: { key: string; captures: Map<string, unknown[]> }
  /** Sources of the TradingView libraries the script imports, by path ("Author/Library/7"). */
  libraries?: Record<string, string>
}

type Val =
  | number
  | boolean
  | string
  | Val[]
  | FnRef
  | PineArray
  | PineMap
  | PineObj
  | DrawRef
  | null
  | undefined
/** An instance of a user-defined `type` — a reference, like Pine's objects. */
class PineObj {
  type: string
  f: Record<string, Val>
  constructor(type: string, f: Record<string, Val>) {
    this.type = type
    this.f = f
  }
}
/** A member of an `enum`: one shared object per member, so `==` is identity. */
class PineEnum extends PineObj {
  key: string
  title: string
  constructor(type: string, key: string, title: string) {
    super(type, {})
    this.key = key
    this.title = title
  }
}
/** break / continue unwind to the innermost loop. */
class LoopSignal {
  loop: string
  constructor(loop: string) {
    this.loop = loop
  }
}
const BREAK = new LoopSignal('break')
const CONTINUE = new LoopSignal('continue')
/**
 * A Pine array — a reference type: `var a = array.new_float()` is one array
 * for the whole run, mutated in place. (Plain JS arrays are tuples here.)
 */
class PineArray {
  items: Val[]
  /** The element type when the script said it (`array.new<Pivot>`, `array.new_float`). */
  elem?: string
  constructor(items: Val[], elem?: string) {
    this.items = items
    this.elem = elem
  }
}
/** A Pine map — a reference type, like arrays (`map.new<string, float>()`). */
class PineMap {
  m = new Map<string | number | boolean, Val>()
}
/** Ids plot()/hline() return, so fill() can name what it shades between. */
const PLOT_REF = '\u0001plot:'
const HLINE_REF = '\u0001hline:'
interface FnRef {
  fn: true
  name: string
  params: string[]
  defaults?: Array<Expr | undefined>
  method?: boolean
  /** Declared parameter types, by position (see pickFn). */
  types?: Array<string | undefined>
  body: Stmt[]
  /** Every declaration sharing this name, this one included (overloads). */
  alts?: FnRef[]
}
const NA = NaN
/**
 * True when `t` (ms, UTC) is inside a Pine session string: "0930-1600",
 * "0930-1200,1300-1600", "2200-0400" (overnight), "0930-1600:23456" (days,
 * 1 = Sunday), "24x7".
 */
export function inSession(t: number, session: string): boolean {
  const sp = session.trim()
  if (!sp || /^24x7$/i.test(sp)) return true
  const [ranges, days] = sp.split(':')
  const d = new Date(t)
  if (days && !days.includes(String(d.getUTCDay() + 1))) return false
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes()
  return ranges.split(',').some((r) => {
    const m = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/.exec(r.trim())
    if (!m) return false
    const a = +m[1] * 60 + +m[2]
    const b = +m[3] * 60 + +m[4]
    return a < b ? mins >= a && mins < b : a === b ? true : mins >= a || mins < b
  })
}
/** Which `tf` period the time `t` (ms, UTC) falls in — for timeframe.change. */
function tfBucket(t: number, tf: string): number {
  const m = /^(\d*)([SDWM]?)$/.exec(tf)
  const k = m && m[1] ? Number(m[1]) : 1
  const day = t / 86400000
  switch (m?.[2]) {
    case 'D':
      return Math.floor(day / k)
    case 'W':
      // Weeks start on Monday (1970-01-01 was a Thursday).
      return Math.floor((day + 3) / (7 * k))
    case 'M': {
      const d = new Date(t)
      return Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / k)
    }
    default:
      return Math.floor(t / (tfMs(tf) || 60000))
  }
}
/** Window ta.* functions whose first argument is the source series (see backfill). */
const BACKFILL = new Set([
  'sma',
  'wma',
  'swma',
  'alma',
  'change',
  'mom',
  'roc',
  'highest',
  'lowest',
  'highestbars',
  'lowestbars',
  'sum',
  'stdev',
  'variance',
  'dev',
  'rising',
  'falling',
  'linreg',
  'percentrank',
  'percentile_nearest_rank',
  'percentile_linear_interpolation',
  'median',
  'mode',
  'range',
])
const num = (v: Val): number =>
  typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : NaN
const isNa = (v: Val) => v == null || (typeof v === 'number' && Number.isNaN(v))
const truthy = (v: Val) =>
  typeof v === 'boolean' ? v : typeof v === 'number' ? !Number.isNaN(v) && v !== 0 : !!v

const COLORS: Record<string, string> = {
  'color.red': '#f23645',
  'color.green': '#089981',
  'color.blue': '#2962ff',
  'color.orange': '#ff9800',
  'color.purple': '#9c27b0',
  'color.yellow': '#fdd835',
  'color.white': '#ffffff',
  'color.black': '#000000',
  'color.gray': '#787b86',
  'color.silver': '#b2b5be',
  'color.aqua': '#00bcd4',
  'color.lime': '#00e676',
  'color.maroon': '#880e4f',
  'color.navy': '#311b92',
  'color.olive': '#808000',
  'color.teal': '#00897b',
  'color.fuchsia': '#e040fb',
}
const CONSTS: Record<string, Val> = {
  true: true,
  false: false,
  na: NA,
  'math.pi': Math.PI,
  'math.e': Math.E,
  'math.phi': 1.618033988749895,
  'plot.style_line': 'line',
  'plot.style_linebr': 'line',
  'plot.style_histogram': 'histogram',
  'plot.style_columns': 'columns',
  'plot.style_area': 'area',
  'plot.style_areabr': 'area',
  'plot.style_circles': 'circles',
  'plot.style_cross': 'cross',
  'plot.style_stepline': 'stepline',
  'plot.style_stepline_diamond': 'stepline',
  'location.abovebar': 'above',
  'location.belowbar': 'below',
  'location.top': 'above',
  'location.bottom': 'below',
  'location.absolute': 'above',
  'shape.triangleup': 'arrowUp',
  'shape.triangledown': 'arrowDown',
  'shape.arrowup': 'arrowUp',
  'shape.arrowdown': 'arrowDown',
  'shape.labelup': 'arrowUp',
  'shape.labeldown': 'arrowDown',
  'shape.circle': 'circle',
  'shape.square': 'square',
  'shape.flag': 'square',
  'shape.cross': 'circle',
  'shape.xcross': 'circle',
  'shape.diamond': 'circle',
  'size.tiny': 'tiny',
  'size.small': 'small',
  'size.normal': 'normal',
  'size.large': 'large',
  'size.huge': 'huge',
  'size.auto': 'auto',
  'display.all': 'all',
  'display.none': 'none',
  'display.data_window': 'data_window',
  'display.pane': 'pane',
  'display.price_scale': 'price_scale',
  'display.status_line': 'status_line',
  'format.price': 'price',
  'format.volume': 'volume',
  'format.percent': 'percent',
  'format.inherit': 'inherit',
  'timeframe.period': '',
  'syminfo.tickerid': '',
  'syminfo.ticker': '',
  'syminfo.mintick': 0.01,
  'barmerge.gaps_off': 0,
  'barmerge.gaps_on': 1,
  'barmerge.lookahead_off': 0,
  'barmerge.lookahead_on': 1,
  'extend.none': 'none',
  'extend.both': 'both',
  'extend.left': 'left',
  'extend.right': 'right',
  'hline.style_solid': 'solid',
  'hline.style_dashed': 'dashed',
  'hline.style_dotted': 'dotted',
  'line.style_solid': 'solid',
  'line.style_dashed': 'dashed',
  'line.style_dotted': 'dotted',
  'line.style_arrow_left': 'arrow_left',
  'line.style_arrow_right': 'arrow_right',
  'line.style_arrow_both': 'arrow_both',
  'xloc.bar_index': 'bar_index',
  'xloc.bar_time': 'bar_time',
  'yloc.price': 'price',
  'yloc.abovebar': 'abovebar',
  'yloc.belowbar': 'belowbar',
  ...Object.fromEntries(
    [
      'none',
      'xcross',
      'cross',
      'triangleup',
      'triangledown',
      'flag',
      'circle',
      'arrowup',
      'arrowdown',
      'square',
      'diamond',
      'label_up',
      'label_down',
      'label_left',
      'label_right',
      'label_lower_left',
      'label_lower_right',
      'label_upper_left',
      'label_upper_right',
      'label_center',
      'text_outline',
    ].map((s) => ['label.style_' + s, s]),
  ),
  ...Object.fromEntries(
    ['top', 'middle', 'bottom'].flatMap((v) =>
      ['left', 'center', 'right'].map((h) => ['position.' + v + '_' + h, v + '_' + h]),
    ),
  ),
  'text.align_left': 'left',
  'text.align_center': 'center',
  'text.align_right': 'right',
  'text.align_top': 'top',
  'text.align_bottom': 'bottom',
  'text.wrap_auto': 'auto',
  'text.wrap_none': 'none',
  'font.family_default': 'default',
  'font.family_monospace': 'monospace',
  'format.mintick': 'mintick',
  'strategy.long': 'long',
  'strategy.short': 'short',
  'strategy.direction.long': 'long',
  'strategy.direction.short': 'short',
  'strategy.direction.all': 'all',
  'strategy.fixed': 'fixed',
  'strategy.cash': 'cash',
  'strategy.percent_of_equity': 'percent_of_equity',
  'strategy.commission.percent': 'percent',
  'strategy.commission.cash_per_contract': 'cash_per_contract',
  'strategy.commission.cash_per_order': 'cash_per_order',
  'strategy.oca.none': 'none',
  'strategy.oca.cancel': 'cancel',
  'strategy.oca.reduce': 'reduce',
  'currency.USD': 'USD',
  'currency.USDT': 'USDT',
  'currency.NONE': '',
  // The dark chart's own colours (TradingView's defaults).
  'chart.bg_color': '#131722',
  'chart.fg_color': '#d1d4dc',
  ...COLORS,
}
/** Accepted and ignored — the script still runs, the user is told. */
const IGNORED = new Set([
  'alert',
  'max_bars_back',
  'runtime.error',
  'log.info',
  'log.warning',
  'log.error',
])
/** Built-in ta.* series usable without parentheses (`ta.tr`, `ta.obv`, …). */
const TA_VARS = [
  'ta.tr',
  'ta.obv',
  'ta.vwap',
  'ta.accdist',
  'ta.pvt',
  'ta.nvi',
  'ta.pvi',
  'ta.iii',
  'ta.wad',
  'ta.wvad',
]
const SHAPES: ShapeKind[] = ['arrowUp', 'arrowDown', 'circle', 'square']

/** Per call-site state: the argument history plus whatever the function keeps. */
class CS {
  hist: number[] = []
  st: Record<string, any> = {}
  subs = new Map<string, CS>()
  sub(k: string): CS {
    let c = this.subs.get(k)
    if (!c) {
      c = new CS()
      this.subs.set(k, c)
    }
    return c
  }
}

/** Pine colours carry a clamped, two-decimal alpha (series/lineFamily does the parsing). */
function withAlpha(c: string, alpha: number): string {
  return withAlphaCss(c, Math.max(0, Math.min(1, alpha)).toFixed(2))
}
/** #RRGGBBAA → rgba(); anything else passes through. */
function normColor(c: string): string {
  if (/^#[0-9a-f]{8}$/i.test(c)) return withAlpha(c.slice(0, 7), parseInt(c.slice(7, 9), 16) / 255)
  return c
}
/** [r, g, b, a] of a #RRGGBB / #RRGGBBAA / rgb() / rgba() colour, or null. */
function rgbaOf(c: string): [number, number, number, number] | null {
  const n = normColor(c)
  if (/^#[0-9a-f]{6}$/i.test(n))
    return [parseInt(n.slice(1, 3), 16), parseInt(n.slice(3, 5), 16), parseInt(n.slice(5, 7), 16), 1]
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(n)
  return m ? [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]] : null
}
/** Pine's color.from_gradient: the colour `v` reaches between lo and hi, blended. */
export function gradientColor(v: number, lo: number, hi: number, c0: string, c1: string): string {
  const a = rgbaOf(c0)
  const b = rgbaOf(c1)
  if (!a || !b || !isFinite(v)) return v <= (lo + hi) / 2 ? c0 : c1
  const t = hi === lo ? 1 : Math.max(0, Math.min(1, (v - lo) / (hi - lo)))
  const mix = (i: number) => a[i] + (b[i] - a[i]) * t
  return `rgba(${Math.round(mix(0))},${Math.round(mix(1))},${Math.round(mix(2))},${mix(3).toFixed(2)})`
}
const isColor = (v: Val): v is string => typeof v === 'string' && /^(#|rgba?\()/.test(v)

/** Built-in series names (for "did you mean"; values come from seriesAt). */
const SERIES_NAMES = [
  'open',
  'high',
  'low',
  'close',
  'volume',
  'time',
  'time_close',
  'hl2',
  'hlc3',
  'ohlc4',
  'hlcc4',
  'bar_index',
  'last_bar_index',
  'barstate.islast',
  'barstate.isrealtime',
  'barstate.isfirst',
  'barstate.ishistory',
  'barstate.isconfirmed',
  'barstate.isnew',
  'barstate.islastconfirmedhistory',
  'year',
  'month',
  'dayofmonth',
  'dayofweek',
  'hour',
  'minute',
]
/** Functions handled outside the ta./math. tables (for "did you mean"). */
const OTHER_FNS = [
  'indicator',
  'study',
  'strategy',
  'plot',
  'hline',
  'plotshape',
  'plotchar',
  'plotarrow',
  'fill',
  'bgcolor',
  'barcolor',
  'alertcondition',
  'input',
  'input.int',
  'input.float',
  'input.bool',
  'input.string',
  'input.source',
  'input.color',
  'input.timeframe',
  'na',
  'nz',
  'fixnan',
  'color.new',
  'color.rgb',
  'color.from_gradient',
  'str.tostring',
  'str.format',
  'str.contains',
  'str.length',
  'int',
  'float',
  'bool',
  'color',
  'string',
  'math.sum',
  'strategy.entry',
  'strategy.order',
  'strategy.exit',
  'strategy.close',
  'strategy.close_all',
  'strategy.cancel',
  'strategy.cancel_all',
  'strategy.convert_to_account',
  'strategy.convert_to_symbol',
  'strategy.default_entry_qty',
  'strategy.risk.allow_entry_in',
  'strategy.risk.max_drawdown',
  'strategy.risk.max_intraday_loss',
  'strategy.risk.max_position_size',
  'strategy.risk.max_cons_loss_days',
  'strategy.risk.max_intraday_filled_orders',
  'strategy.closedtrades.entry_price',
  'strategy.closedtrades.exit_price',
  'strategy.closedtrades.profit',
  'strategy.opentrades.entry_price',
  'strategy.opentrades.size',
  'request.security',
  'label.new',
  'line.new',
  'box.new',
  'table.new',
  'table.cell',
  'str.upper',
  'str.lower',
]
const ARRAY_FNS = [
  'new_float',
  'new_int',
  'new_bool',
  'new_string',
  'new_color',
  'from',
  'push',
  'pop',
  'get',
  'set',
  'size',
  'sum',
  'avg',
  'min',
  'max',
  'shift',
  'unshift',
  'clear',
  'includes',
  'slice',
  'first',
  'last',
  'indexof',
  'lastindexof',
  'insert',
  'remove',
  'reverse',
  'sort',
  'copy',
  'concat',
  'fill',
  'join',
  'stdev',
  'median',
].map((f) => 'array.' + f)

/** Edit distance with adjacent swaps counted as one edit ("clsoe" → "close"). */
/** Edit distance with adjacent swaps counted as one edit ("clsoe" -> "close"). */
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  return d[a.length][b.length]
}
/** The closest known name — a typo's likely meaning — or '' when none is close. */
export function didYouMean(name: string, known: Iterable<string>): string {
  const lower = name.toLowerCase()
  let best = ''
  let bestD = Math.max(1, Math.floor(name.length / 3)) + 1
  for (const k of known) {
    if (k === name) continue
    // A missing namespace ("sma" for "ta.sma") is the commonest slip.
    const d = k.endsWith('.' + name) ? 1 : editDistance(lower, k.toLowerCase())
    if (d < bestD) {
      best = k
      bestD = d
    }
  }
  return best
}
const hint = (s: string) => (s ? ` — did you mean '${s}'?` : '')

export function runPine(
  source: string,
  candles: PineBar[],
  inputOverrides: Record<string, InputValue> = {},
  opts: RunOptions = {},
): PineResult {
  const prog = linkProgram(parse(source), opts.libraries)
  const n = candles.length
  const res: PineResult = {
    title: 'Pine script',
    shortTitle: '',
    overlay: false,
    plots: [],
    hlines: [],
    shapes: [],
    inputs: [],
    warnings: [],
  }
  const plotsByKey = new Map<string, PinePlot & { offset: number }>()
  const candlesByKey = new Map<string, PineCandlePlot>()
  const hlineKeys = new Map<string, number>()
  const fillsByKey = new Map<string, PineFill>()
  const alertsByKey = new Map<string, NonNullable<PineResult['alertconditions']>[number]>()
  let bgcolors: Array<string | undefined> | null = null
  let barcolors: Array<string | undefined> | null = null
  // Created by strategy() on the first bar (the cast keeps TS from narrowing it to null).
  let broker = null as Broker | null
  const inputKeys = new Map<string, PineInput>()
  /** input.*() results by call node (see invoke): inputs do not change during a run. */
  const inputMemo = new Map<number, Val>()
  const fns = new Map<string, FnRef>()
  /** Declarations already registered (a declaration runs on every bar). */
  const fnOf = new Map<Stmt, FnRef>()
  const types = new Map<string, FnParam[]>()
  /** enum name → its members by key. */
  const enums = new Map<string, Map<string, PineEnum>>()
  /** Inputs by call node: titles repeat (`''` on every inline input) but keys must not. */
  const inputKeyOf = new Map<number, string>()
  const drawings = createDrawings({
    color: (v) => (isColor(v as Val) ? normColor(v as string) : ''),
    num: (v) => num(v as Val),
    fail: (msg) => {
      throw new PineError(msg, curLine)
    },
  })
  // request.security(): bars by key, their inner runs, what is missing.
  const secNeeds = new Map<string, { key: string; symbol: string; tf: string }>()
  const secKeys = new Set<string>()
  const secRuns = new Map<string, { bars: PineBar[]; captures: Map<string, unknown[]>; align: Map<number, Int32Array> }>()
  const globals = new Map<string, Val[]>()
  const varInit = new Set<string>()
  /** Global `var` names (the ones carry() moves to the next bar). */
  const varGlobals = new Set<string>()
  const nodeBuf = new Map<string, Val[]>()
  const calls = new Map<string, CS>()
  /** Function scopes by caller scope, then loop iteration + call node (see callUser). */
  const scopeKids = new Map<Map<string, Val[]>, Map<string, Map<string, Val[]>>>()
  /** The bar each function scope was last entered on (see callUser). */
  const scopeBar = new Map<Map<string, Val[]>, number>()
  let bar = 0
  let scopePath = ''
  let localScope: Map<string, Val[]> | null = null
  let loopIter = ''
  let curLine = 0
  let depth = 0
  const deadline = Date.now() + (opts.maxMs ?? 2500)
  const mintick = opts.mintick && opts.mintick > 0 ? opts.mintick : 0.01
  const periodTf = normTf(opts.period ?? '') ?? ''
  const periodUnit = /[SDWM]$/.exec(periodTf)?.[0] ?? ''
  const SYMINFO: Record<string, Val> = {
    'timeframe.period': opts.period ?? '',
    'timeframe.multiplier': Number(/^\d+/.exec(periodTf)?.[0] ?? 1),
    'timeframe.isintraday': !periodUnit || periodUnit === 'S',
    'timeframe.isminutes': !!periodTf && !periodUnit,
    'timeframe.isseconds': periodUnit === 'S',
    'timeframe.isdaily': periodUnit === 'D',
    'timeframe.isweekly': periodUnit === 'W',
    'timeframe.ismonthly': periodUnit === 'M',
    'timeframe.isdwm': periodUnit === 'D' || periodUnit === 'W' || periodUnit === 'M',
    'syminfo.ticker': opts.ticker ?? '',
    'syminfo.tickerid': opts.ticker ?? '',
    'syminfo.mintick': mintick,
  }
  let ops = 0
  const tick = () => {
    if ((++ops & 1023) === 0 && Date.now() > deadline)
      throw new PineError('Script took too long to run (loop too large?)', curLine)
  }
  /**
   * The settings key of an input call: its title, unless another input
   * already has it (many inline inputs are titled '') — then title #n.
   */
  const inputKey = (node: Extract<Expr, { k: 'call' }>, titleArg: Val): string => {
    let key = inputKeyOf.get(node.id)
    if (key !== undefined) return key
    // No title at all: "Input N", as before titles could repeat.
    const base = titleArg == null ? `Input ${inputKeyOf.size + 1}` : isNa(titleArg) ? '' : String(titleArg)
    const taken = new Set(inputKeyOf.values())
    key = base && !taken.has(base) ? base : `${base || 'Input'} #${inputKeyOf.size + 1}`
    inputKeyOf.set(node.id, key)
    return key
  }
  const inputTitle = (titleArg: Val, key: string): string =>
    titleArg == null || isNa(titleArg) || String(titleArg).trim() === '' ? key : String(titleArg).trim()
  /** str.tostring's formats: "#.##" / "0.00" patterns, format.mintick / percent / volume. */
  const fmtNum = (v: number, f?: string): string => {
    if (!isFinite(v)) return 'NaN'
    const decs = (s: string) => (s.includes('.') ? s.split('.')[1].length : 0)
    if (f === 'mintick') return v.toFixed(Math.min(10, decs(String(mintick))))
    if (f === 'percent') return v.toFixed(2) + '%'
    if (f === 'integer') return String(Math.round(v))
    if (f === 'volume') {
      const a = Math.abs(v)
      const [d, s] = a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, '']
      return String(Math.round((v / d) * 1000) / 1000) + s
    }
    const m = f ? /^[#0,]*(?:\.([#0]+))?(%?)$/.exec(f) : null
    if (m) {
      const fr = m[1] || ''
      const x = m[2] ? v * 100 : v
      let s = x.toFixed(fr.length)
      // '#' places are optional: their trailing zeros go.
      const opt = fr.length - fr.replace(/#+$/, '').length
      for (let k = 0; k < opt && /\.\d*0$/.test(s); k++) s = s.slice(0, -1)
      return s.replace(/\.$/, '') + m[2]
    }
    return String(Math.round(v * 1e4) / 1e4)
  }

  const O = candles.map((c) => c.o)
  const Hh = candles.map((c) => c.h)
  const Ll = candles.map((c) => c.l)
  const Cc = candles.map((c) => c.c)
  const V = candles.map((c) => c.v)
  const seriesAt = (name: string, i: number): number | undefined => {
    if (i < 0) return NA
    switch (name) {
      case 'open':
        return O[i]
      case 'high':
        return Hh[i]
      case 'low':
        return Ll[i]
      case 'close':
        return Cc[i]
      case 'volume':
        return V[i]
      case 'time':
      case 'time_close':
        return candles[i].t
      case 'hl2':
        return (Hh[i] + Ll[i]) / 2
      case 'hlc3':
        return (Hh[i] + Ll[i] + Cc[i]) / 3
      case 'ohlc4':
        return (O[i] + Hh[i] + Ll[i] + Cc[i]) / 4
      case 'hlcc4':
        return (Hh[i] + Ll[i] + 2 * Cc[i]) / 4
      case 'bar_index':
        return i
      case 'last_bar_index':
        return n - 1
      case 'barstate.islast':
      case 'barstate.isrealtime':
        return i === n - 1 ? 1 : 0
      case 'barstate.isfirst':
        return i === 0 ? 1 : 0
      case 'barstate.ishistory':
        return i === n - 1 ? 0 : 1
      case 'barstate.isconfirmed':
      case 'barstate.isnew':
        return 1
      case 'barstate.islastconfirmedhistory':
        return i === n - 1 ? 1 : 0
      case 'year':
        return new Date(candles[i].t).getUTCFullYear()
      case 'month':
        return new Date(candles[i].t).getUTCMonth() + 1
      case 'dayofmonth':
        return new Date(candles[i].t).getUTCDate()
      case 'dayofweek':
        return new Date(candles[i].t).getUTCDay() + 1
      case 'hour':
        return new Date(candles[i].t).getUTCHours()
      case 'minute':
        return new Date(candles[i].t).getUTCMinutes()
      default:
        return undefined
    }
  }
  const cs = (id: number | string, extra = '') => {
    const k = `${scopePath}${loopIter}/${id}${extra}`
    let c = calls.get(k)
    if (!c) {
      c = new CS()
      calls.set(k, c)
    }
    return c
  }
  const store = (m: Map<string, Val[]>, name: string, v: Val) => {
    let a = m.get(name)
    if (!a) {
      a = []
      m.set(name, a)
    }
    a[bar] = v
  }
  /** A declared variable in scope (not a namespace like `ta` or `color`). */
  const isVar = (name: string) => !!localScope?.has(name) || globals.has(name)
  /** A dotted name split once: `a.b.c` → a, [b, c]; builtin when Pine itself names it. */
  const paths = new Map<string, { head: string; flds: string[]; builtin: boolean }>()
  const pathOf = (name: string, dot: number) => {
    let p = paths.get(name)
    if (!p) {
      p = {
        head: name.slice(0, dot),
        flds: name.slice(dot + 1).split('.'),
        builtin: name in CONSTS || name in SYMINFO || seriesAt(name, 0) !== undefined,
      }
      paths.set(name, p)
    }
    return p
  }
  const lookup =(name: string, back = 0, line?: number, col?: number): Val => {
    const i = bar - back
    if (i < 0) return NA
    if (localScope) {
      const a = localScope.get(name)
      if (a) return a[i] ?? NA
    }
    const g = globals.get(name)
    if (g) return g[i] ?? NA
    // `p.price`: a field of an object held in a variable (`p.a.b` walks on).
    const dot = name.indexOf('.')
    const path = dot > 0 ? pathOf(name, dot) : null
    // A variable that shadows a namespace (`color = …` then `color.red`)
    // still reads the namespace.
    if (path && isVar(path.head) && !path.builtin) {
      let v = lookup(path.head, back, line, col)
      for (const fld of path.flds) {
        if (!(v instanceof PineObj)) {
          if (isNa(v)) throw new PineError(`Cannot access field '${fld}' of an na object`, line ?? curLine, col)
          throw new PineError(`'${name.slice(0, dot)}' has no field '${fld}'`, line ?? curLine, col)
        }
        if (!(fld in v.f))
          throw new PineError(
            `Type '${v.type}' has no field '${fld}'` + hint(didYouMean(fld, Object.keys(v.f))),
            line ?? curLine,
            col,
          )
        v = v.f[fld]
      }
      return v
    }
    if (dot > 0) {
      const last = name.lastIndexOf('.')
      const en = enums.get(name.slice(0, last))
      if (en) {
        const mem = en.get(name.slice(last + 1))
        if (mem) return mem
        throw new PineError(
          `Enum '${name.slice(0, last)}' has no member '${name.slice(last + 1)}'`,
          line ?? curLine,
          col,
        )
      }
    }
    const allOf = name.endsWith('.all') ? /^(label|line|box|table|linefill|polyline)\.all$/.exec(name) : null
    if (allOf) return new PineArray(drawings.all(allOf[1] as DrawKind))
    const s = seriesAt(name, i)
    if (s !== undefined) return s
    if (name in SYMINFO) return SYMINFO[name]
    if (name in CONSTS) return CONSTS[name]
    if (fns.has(name)) return fns.get(name)!
    if (TA_VARS.includes(name)) {
      if (back) return NA
      return taVar(name)
    }
    if (broker && STRATEGY_VARS.includes(name)) return broker.get(name, back) ?? NA
    const known = [
      ...(localScope ? localScope.keys() : []),
      ...globals.keys(),
      ...fns.keys(),
      ...SERIES_NAMES,
      ...Object.keys(CONSTS),
      ...TA_VARS,
      ...(broker ? STRATEGY_VARS : []),
    ]
    throw new PineError(
      `Undeclared identifier '${name}'` + hint(didYouMean(name, known)),
      line ?? curLine,
      col,
    )
  }

  // ---------- ta.* built-ins: all per call-site, incremental where it matters ----------
  const H = (c: CS, v: number) => {
    c.hist[bar] = v
    return c.hist
  }
  const hget = (h: number[], k: number) => (bar - k >= 0 ? (h[bar - k] ?? NA) : NA)
  const win = (h: number[], len: number): number[] | null => {
    len = Math.floor(len)
    if (!(len >= 1) || bar - len + 1 < 0) return null
    const w: number[] = []
    for (let k = 0; k < len; k++) {
      const v = hget(h, k)
      if (v == null || Number.isNaN(v)) return null
      w.push(v)
    }
    return w
  }
  const mean = (w: number[]) => w.reduce((a, b) => a + b, 0) / w.length
  /**
   * ta.highest / ta.lowest in amortised O(1) per bar: a monotonic deque of
   * bar indices over the call site's history. The window used to be rebuilt
   * and scanned on every bar (O(len)); a script with dozens of long lookbacks
   * (a support/resistance ladder up to 1500 bars) blew the time budget.
   * Rebuilt from the history when the call skipped bars or the length moved.
   */
  const extreme = (c: CS, src: number, len: number, sign: 1 | -1): number => {
    len = Math.floor(len)
    const h = H(c, src)
    if (!(len >= 1) || bar - len + 1 < 0) return NA
    const st = c.st
    const key = sign > 0 ? 'hi' : 'lo'
    let dq: number[] = st[key + 'Dq']
    const push = (k: number) => {
      const v = h[k]
      if (v == null || Number.isNaN(v)) {
        st[key + 'Nan'] = k
        return
      }
      while (dq.length) {
        const back = h[dq[dq.length - 1]]
        if (sign > 0 ? v >= back : v <= back) dq.pop()
        else break
      }
      dq.push(k)
    }
    const from = bar - len + 1
    if (!dq || st[key + 'Len'] !== len || st[key + 'Bar'] !== bar - 1) {
      dq = st[key + 'Dq'] = []
      st[key + 'Nan'] = -1
      for (let k = from; k <= bar; k++) push(k)
    } else {
      push(bar)
      while (dq.length && dq[0] < from) dq.shift()
    }
    st[key + 'Len'] = len
    st[key + 'Bar'] = bar
    if ((st[key + 'Nan'] ?? -1) >= from || !dq.length) return NA
    return h[dq[0]]
  }
  /**
   * A window ta.* call that does not run on every bar (inside `if
   * barstate.islast`, a loop, a branch) reads its source's own history, as on
   * TradingView: when that source is a series with a full history (close,
   * hl2, a global variable), the bars the call skipped are filled in from it.
   */
  const backfill = (c: CS, src: Expr | undefined): void => {
    if (!src || src.k !== 'id' || bar === 0 || c.hist[bar - 1] !== undefined) return
    if (localScope?.has(src.v)) return
    const g = globals.get(src.v)
    if (!g && seriesAt(src.v, 0) === undefined) return
    for (let k = bar - 1; k >= 0 && c.hist[k] === undefined; k--)
      c.hist[k] = num(g ? (g[k] ?? NA) : seriesAt(src.v, k)!)
  }
  const T = {
    sma(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      return w ? mean(w) : NA
    },
    ema(c: CS, src: number, len: number) {
      H(c, src)
      const a = 2 / (len + 1)
      if (Number.isNaN(src)) return c.st.prev ?? NA
      if (c.st.prev == null) {
        const w = win(c.hist, len)
        if (!w) return NA
        c.st.prev = mean(w)
        return c.st.prev
      }
      c.st.prev = src * a + c.st.prev * (1 - a)
      return c.st.prev
    },
    rma(c: CS, src: number, len: number) {
      H(c, src)
      const a = 1 / len
      if (Number.isNaN(src)) return c.st.prev ?? NA
      if (c.st.prev == null) {
        const w = win(c.hist, len)
        if (!w) return NA
        c.st.prev = mean(w)
        return c.st.prev
      }
      c.st.prev = src * a + c.st.prev * (1 - a)
      return c.st.prev
    },
    wma(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      let s = 0
      let d = 0
      for (let k = 0; k < w.length; k++) {
        s += w[k] * (w.length - k)
        d += w.length - k
      }
      return s / d
    },
    vwma(c: CS, src: number, len: number) {
      const pv = T.sma(c.sub('pv'), src * V[bar], len)
      const v = T.sma(c.sub('v'), V[bar], len)
      return pv / v
    },
    hma(c: CS, src: number, len: number) {
      const h = Math.max(1, Math.floor(len / 2))
      const r = Math.max(1, Math.round(Math.sqrt(len)))
      const d = 2 * T.wma(c.sub('a'), src, h) - T.wma(c.sub('b'), src, len)
      return T.wma(c.sub('c'), d, r)
    },
    swma(c: CS, src: number) {
      const w = win(H(c, src), 4)
      return w ? w[3] / 6 + (w[2] * 2) / 6 + (w[1] * 2) / 6 + w[0] / 6 : NA
    },
    alma(c: CS, src: number, len: number, offset = 0.85, sigma = 6) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const m = offset * (len - 1)
      const s = len / sigma
      let sum = 0
      let norm = 0
      for (let k = 0; k < len; k++) {
        const wt = Math.exp(-((k - m) ** 2) / (2 * s * s))
        sum += wt * w[len - 1 - k]
        norm += wt
      }
      return sum / norm
    },
    change(c: CS, src: number, len = 1) {
      const h = H(c, src)
      return src - hget(h, len)
    },
    mom(c: CS, src: number, len: number) {
      return T.change(c, src, len)
    },
    roc(c: CS, src: number, len: number) {
      const h = H(c, src)
      const p = hget(h, len)
      return ((src - p) / p) * 100
    },
    highest(c: CS, src: number, len: number) {
      return extreme(c, src, len, 1)
    },
    lowest(c: CS, src: number, len: number) {
      return extreme(c, src, len, -1)
    },
    highestbars(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      let m = 0
      w.forEach((v, k) => {
        if (v > w[m]) m = k
      })
      return -m
    },
    lowestbars(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      let m = 0
      w.forEach((v, k) => {
        if (v < w[m]) m = k
      })
      return -m
    },
    max(c: CS, src: number) {
      if (!Number.isNaN(src)) c.st.m = c.st.m == null ? src : Math.max(c.st.m, src)
      return c.st.m ?? NA
    },
    min(c: CS, src: number) {
      if (!Number.isNaN(src)) c.st.m = c.st.m == null ? src : Math.min(c.st.m, src)
      return c.st.m ?? NA
    },
    sum(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      return w ? w.reduce((a, b) => a + b, 0) : NA
    },
    cum(c: CS, src: number) {
      c.st.s = (c.st.s ?? 0) + (Number.isNaN(src) ? 0 : src)
      return c.st.s
    },
    stdev(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const m = mean(w)
      return Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / w.length)
    },
    variance(c: CS, src: number, len: number) {
      const s = T.stdev(c, src, len)
      return s * s
    },
    dev(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const m = mean(w)
      return w.reduce((a, b) => a + Math.abs(b - m), 0) / w.length
    },
    tr(_c: CS, handleNa = false) {
      if (bar === 0) return handleNa ? Hh[0] - Ll[0] : NA
      const pc = Cc[bar - 1]
      return Math.max(Hh[bar] - Ll[bar], Math.abs(Hh[bar] - pc), Math.abs(Ll[bar] - pc))
    },
    atr(c: CS, len: number) {
      return T.rma(c, T.tr(c, true), len)
    },
    rsi(c: CS, src: number, len: number) {
      const ch = T.change(c.sub('ch'), src, 1)
      const up = T.rma(c.sub('u'), Number.isNaN(ch) ? NA : Math.max(ch, 0), len)
      const dn = T.rma(c.sub('d'), Number.isNaN(ch) ? NA : Math.max(-ch, 0), len)
      if (Number.isNaN(up)) return NA
      return dn === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / dn)
    },
    macd(c: CS, src: number, f: number, s: number, sig: number) {
      const m = T.ema(c.sub('f'), src, f) - T.ema(c.sub('s'), src, s)
      const g = T.ema(c.sub('g'), m, sig)
      return [m, g, m - g]
    },
    stoch(c: CS, src: number, hi: number, lo: number, len: number) {
      const hh = T.highest(c.sub('h'), hi, len)
      const ll = T.lowest(c.sub('l'), lo, len)
      H(c, src)
      return hh === ll ? 50 : ((src - ll) / (hh - ll)) * 100
    },
    bb(c: CS, src: number, len: number, mult: number) {
      const b = T.sma(c.sub('m'), src, len)
      const d = T.stdev(c.sub('s'), src, len) * mult
      return [b, b + d, b - d]
    },
    bbw(c: CS, src: number, len: number, mult: number) {
      const [b, u, l] = T.bb(c, src, len, mult) as number[]
      return (u - l) / b
    },
    kc(c: CS, src: number, len: number, mult: number, useTr = true) {
      const b = T.ema(c.sub('m'), src, len)
      const r = T.rma(c.sub('r'), useTr ? T.tr(c, true) : Hh[bar] - Ll[bar], len) * mult
      return [b, b + r, b - r]
    },
    kcw(c: CS, src: number, len: number, mult: number, useTr = true) {
      const [b, u, l] = T.kc(c, src, len, mult, useTr) as number[]
      return (u - l) / b
    },
    cci(c: CS, src: number, len: number) {
      const m = T.sma(c.sub('m'), src, len)
      const d = T.dev(c.sub('d'), src, len)
      return (src - m) / (0.015 * d)
    },
    cog(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      let nu = 0
      let de = 0
      w.forEach((v, k) => {
        nu += v * (k + 1)
        de += v
      })
      return -nu / de
    },
    wpr(c: CS, len: number) {
      const hh = T.highest(c.sub('h'), Hh[bar], len)
      const ll = T.lowest(c.sub('l'), Ll[bar], len)
      return ((hh - Cc[bar]) / (hh - ll)) * -100
    },
    mfi(c: CS, src: number, len: number) {
      const ch = T.change(c.sub('c'), src, 1)
      const mf = src * V[bar]
      const pos = T.sum(c.sub('p'), ch > 0 ? mf : 0, len)
      const neg = T.sum(c.sub('n'), ch < 0 ? mf : 0, len)
      if (Number.isNaN(ch)) return NA
      return 100 - 100 / (1 + pos / neg)
    },
    obv(c: CS) {
      const ch = T.change(c.sub('c'), Cc[bar], 1)
      return T.cum(c, Number.isNaN(ch) ? 0 : Math.sign(ch) * V[bar])
    },
    pvt(c: CS) {
      const ch = T.change(c.sub('c'), Cc[bar], 1)
      const prev = bar > 0 ? Cc[bar - 1] : NaN
      return T.cum(c, Number.isNaN(ch) ? 0 : (ch / prev) * V[bar])
    },
    accdist(c: CS) {
      const r = Hh[bar] - Ll[bar]
      const mfm = r === 0 ? 0 : (2 * Cc[bar] - Ll[bar] - Hh[bar]) / r
      return T.cum(c, mfm * V[bar])
    },
    iii() {
      const r = Hh[bar] - Ll[bar]
      return r === 0 || V[bar] === 0 ? 0 : (2 * Cc[bar] - Hh[bar] - Ll[bar]) / (r * V[bar])
    },
    nvi(c: CS) {
      c.st.v ??= 1
      if (bar > 0 && V[bar] < V[bar - 1]) c.st.v *= Cc[bar] / Cc[bar - 1]
      return c.st.v
    },
    pvi(c: CS) {
      c.st.v ??= 1
      if (bar > 0 && V[bar] > V[bar - 1]) c.st.v *= Cc[bar] / Cc[bar - 1]
      return c.st.v
    },
    wad(c: CS) {
      if (bar === 0) return T.cum(c, 0)
      const pc = Cc[bar - 1]
      const trh = Math.max(Hh[bar], pc)
      const trl = Math.min(Ll[bar], pc)
      const d = Cc[bar] > pc ? Cc[bar] - trl : Cc[bar] < pc ? Cc[bar] - trh : 0
      return T.cum(c, d)
    },
    wvad() {
      const r = Hh[bar] - Ll[bar]
      return r === 0 ? 0 : ((Cc[bar] - O[bar]) / r) * V[bar]
    },
    /**
     * Session VWAP (resets each UTC day), or anchored: `anchor` true starts a
     * new period. With `mult`, [vwap, upper, lower] bands at mult standard
     * deviations, as ta.vwap(source, anchor, stdev_mult) on TradingView.
     */
    vwap(c: CS, src: number, anchor?: boolean, mult?: number) {
      const d = Math.floor(candles[bar].t / 86400000)
      const reset = anchor === undefined ? c.st.day !== d : anchor || c.st.v == null
      c.st.day = d
      if (reset) {
        c.st.pv = 0
        c.st.v = 0
        c.st.pv2 = 0
      }
      if (!Number.isNaN(src) && V[bar] > 0) {
        c.st.pv += src * V[bar]
        c.st.v += V[bar]
        c.st.pv2 += src * src * V[bar]
      }
      const vw = c.st.v ? c.st.pv / c.st.v : NA
      if (mult === undefined) return vw
      const sd = c.st.v ? Math.sqrt(Math.max(0, c.st.pv2 / c.st.v - vw * vw)) : NA
      return [vw, vw + mult * sd, vw - mult * sd]
    },
    crossover(c: CS, a: number, b: number) {
      const ha = H(c.sub('a'), a)
      const hb = H(c.sub('b'), b)
      return a > b && hget(ha, 1) <= hget(hb, 1)
    },
    crossunder(c: CS, a: number, b: number) {
      const ha = H(c.sub('a'), a)
      const hb = H(c.sub('b'), b)
      return a < b && hget(ha, 1) >= hget(hb, 1)
    },
    cross(c: CS, a: number, b: number) {
      return T.crossover(c.sub('o'), a, b) || T.crossunder(c.sub('u'), a, b)
    },
    barssince(c: CS, cond: boolean) {
      if (cond) c.st.last = bar
      return c.st.last == null ? NA : bar - c.st.last
    },
    valuewhen(c: CS, cond: boolean, src: number, occ: number) {
      c.st.vals ??= []
      if (cond) {
        c.st.vals.unshift(src)
        if (c.st.vals.length > 500) c.st.vals.length = 500
      }
      return c.st.vals[occ] ?? NA
    },
    rising(c: CS, src: number, len: number) {
      const w = win(H(c, src), len + 1)
      if (!w) return false
      for (let k = 0; k < len; k++) if (!(w[k] > w[k + 1])) return false
      return true
    },
    falling(c: CS, src: number, len: number) {
      const w = win(H(c, src), len + 1)
      if (!w) return false
      for (let k = 0; k < len; k++) if (!(w[k] < w[k + 1])) return false
      return true
    },
    pivothigh(c: CS, src: number, l: number, r: number) {
      const h = H(c, src)
      const i = bar - r
      if (i - l < 0) return NA
      const v = h[i]
      for (let k = i - l; k <= i + r; k++) {
        if (k === i) continue
        if (!(h[k] < v)) return NA
      }
      return v
    },
    pivotlow(c: CS, src: number, l: number, r: number) {
      const h = H(c, src)
      const i = bar - r
      if (i - l < 0) return NA
      const v = h[i]
      for (let k = i - l; k <= i + r; k++) {
        if (k === i) continue
        if (!(h[k] > v)) return NA
      }
      return v
    },
    linreg(c: CS, src: number, len: number, off: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const ys = w.slice().reverse()
      const xm = (ys.length - 1) / 2
      const ym = mean(ys)
      let nu = 0
      let de = 0
      ys.forEach((y, x) => {
        nu += (x - xm) * (y - ym)
        de += (x - xm) ** 2
      })
      const slope = de ? nu / de : 0
      return ym - slope * xm + slope * (ys.length - 1 - off)
    },
    percentrank(c: CS, src: number, len: number) {
      const w = win(H(c, src), len + 1)
      if (!w) return NA
      let cnt = 0
      for (let k = 1; k <= len; k++) if (w[k] <= src) cnt++
      return (cnt / len) * 100
    },
    percentile_nearest_rank(c: CS, src: number, len: number, pct: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const s = w.slice().sort((a, b) => a - b)
      const k = Math.max(0, Math.min(s.length - 1, Math.ceil((pct / 100) * s.length) - 1))
      return s[k]
    },
    percentile_linear_interpolation(c: CS, src: number, len: number, pct: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const s = w.slice().sort((a, b) => a - b)
      const pos = (pct / 100) * (s.length - 1)
      const lo = Math.floor(pos)
      const hi = Math.min(s.length - 1, lo + 1)
      return s[lo] + (s[hi] - s[lo]) * (pos - lo)
    },
    median(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const s = w.slice().sort((a, b) => a - b)
      const m = s.length
      return m % 2 ? s[(m - 1) / 2] : (s[m / 2 - 1] + s[m / 2]) / 2
    },
    mode(c: CS, src: number, len: number) {
      const w = win(H(c, src), len)
      if (!w) return NA
      const cnt = new Map<number, number>()
      let best = w[0]
      let bestN = 0
      for (const v of w) {
        const k = (cnt.get(v) ?? 0) + 1
        cnt.set(v, k)
        if (k > bestN || (k === bestN && v < best)) {
          best = v
          bestN = k
        }
      }
      return best
    },
    correlation(c: CS, a: number, b: number, len: number) {
      const wa = win(H(c.sub('a'), a), len)
      const wb = win(H(c.sub('b'), b), len)
      if (!wa || !wb) return NA
      const ma = mean(wa)
      const mb = mean(wb)
      let nu = 0
      let da = 0
      let db = 0
      for (let k = 0; k < wa.length; k++) {
        nu += (wa[k] - ma) * (wb[k] - mb)
        da += (wa[k] - ma) ** 2
        db += (wb[k] - mb) ** 2
      }
      return nu / Math.sqrt(da * db)
    },
    cmo(c: CS, src: number, len: number) {
      const ch = T.change(c.sub('c'), src, 1)
      const u = T.sum(c.sub('u'), ch > 0 ? ch : 0, len)
      const d = T.sum(c.sub('d'), ch < 0 ? -ch : 0, len)
      return ((u - d) / (u + d)) * 100
    },
    tsi(c: CS, src: number, s: number, l: number) {
      const ch = T.change(c.sub('c'), src, 1)
      const a = T.ema(c.sub('a'), T.ema(c.sub('b'), ch, l), s)
      const b = T.ema(c.sub('d'), T.ema(c.sub('e'), Math.abs(ch), l), s)
      return a / b
    },
    dmi(c: CS, len: number, adxLen: number) {
      const up = T.change(c.sub('u'), Hh[bar], 1)
      const dn = -T.change(c.sub('d'), Ll[bar], 1)
      const pdm = Number.isNaN(up) ? NA : up > dn && up > 0 ? up : 0
      const mdm = Number.isNaN(dn) ? NA : dn > up && dn > 0 ? dn : 0
      const tr = T.rma(c.sub('tr'), T.tr(c, true), len)
      const pdi = (T.rma(c.sub('p'), pdm, len) / tr) * 100
      const mdi = (T.rma(c.sub('m'), mdm, len) / tr) * 100
      const dx = (Math.abs(pdi - mdi) / (pdi + mdi)) * 100
      const adx = T.rma(c.sub('x'), Number.isNaN(dx) ? NA : dx, adxLen)
      return [pdi, mdi, adx]
    },
    sar(c: CS, start: number, inc: number, max: number) {
      const s = c.st
      if (bar < 1) return NA
      if (s.sar == null) {
        s.up = Cc[bar] > Cc[bar - 1]
        s.sar = s.up ? Ll[bar - 1] : Hh[bar - 1]
        s.ep = s.up ? Hh[bar] : Ll[bar]
        s.af = start
        return s.sar
      }
      let sar = s.sar + s.af * (s.ep - s.sar)
      if (s.up) {
        sar = Math.min(sar, Ll[bar - 1], Ll[bar - 2] ?? Ll[bar - 1])
        if (Ll[bar] < sar) {
          s.up = false
          sar = s.ep
          s.ep = Ll[bar]
          s.af = start
        } else if (Hh[bar] > s.ep) {
          s.ep = Hh[bar]
          s.af = Math.min(max, s.af + inc)
        }
      } else {
        sar = Math.max(sar, Hh[bar - 1], Hh[bar - 2] ?? Hh[bar - 1])
        if (Hh[bar] > sar) {
          s.up = true
          sar = s.ep
          s.ep = Hh[bar]
          s.af = start
        } else if (Ll[bar] < s.ep) {
          s.ep = Ll[bar]
          s.af = Math.min(max, s.af + inc)
        }
      }
      s.sar = sar
      return sar
    },
    supertrend(c: CS, factor: number, len: number) {
      const a = T.atr(c.sub('atr'), len)
      const hl2 = (Hh[bar] + Ll[bar]) / 2
      let up = hl2 + factor * a
      let lo = hl2 - factor * a
      const s = c.st
      if (Number.isNaN(a)) return [NA, NA]
      const pc = Cc[bar - 1] ?? NaN
      if (s.lo != null && !(lo > s.lo || pc < s.lo)) lo = s.lo
      if (s.up != null && !(up < s.up || pc > s.up)) up = s.up
      let dir: number
      if (s.dir == null) dir = 1
      else if (s.st === s.up) dir = Cc[bar] > up ? -1 : 1
      else dir = Cc[bar] < lo ? 1 : -1
      const st = dir === -1 ? lo : up
      s.lo = lo
      s.up = up
      s.dir = dir
      s.st = st
      return [st, dir]
    },
    range(c: CS, src: number, len: number) {
      return T.highest(c.sub('h'), src, len) - T.lowest(c.sub('l'), src, len)
    },
  }
  const M: Record<string, (...a: number[]) => number> = {
    abs: Math.abs,
    max: Math.max,
    min: Math.min,
    sqrt: Math.sqrt,
    pow: Math.pow,
    log: Math.log,
    log10: Math.log10,
    exp: Math.exp,
    floor: Math.floor,
    ceil: Math.ceil,
    sign: Math.sign,
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    asin: Math.asin,
    acos: Math.acos,
    atan: Math.atan,
    round: (x, p = 0) => {
      const m = 10 ** p
      return Math.round(x * m) / m
    },
    avg: (...a) => a.reduce((x, y) => x + y, 0) / a.length,
    round_to_mintick: (x) => Math.round(x / mintick) * mintick,
    todegrees: (x) => (x * 180) / Math.PI,
    toradians: (x) => (x * Math.PI) / 180,
    random: (lo = 0, hi = 1) => lo + Math.random() * (hi - lo),
  }
  /** math.* by full name: the commonest calls skip callBuiltin's long dispatch. */
  const MATH = new Map(Object.entries(M).map(([k, g]) => ['math.' + k, g]))

  function taVar(name: string): number {
    const c = cs('var:' + name)
    switch (name) {
      case 'ta.tr':
        return T.tr(c, false)
      case 'ta.obv':
        return T.obv(c)
      case 'ta.vwap':
        return T.vwap(c, seriesAt('hlc3', bar)!) as number
      case 'ta.accdist':
        return T.accdist(c)
      case 'ta.pvt':
        return T.pvt(c)
      case 'ta.nvi':
        return T.nvi(c)
      case 'ta.pvi':
        return T.pvi(c)
      case 'ta.iii':
        return T.iii()
      case 'ta.wad':
        return T.wad(c)
      default:
        return T.wvad()
    }
  }

  // ---------- array.* ----------
  // Pine's array API over PineArray. Indexes may be negative (from the end),
  // as in current Pine; out of range is a runtime error, as in Pine. slice()
  // returns a copy rather than Pine's live view (writes through a slice do
  // not reach the source array).
  function mapCall(node: Extract<Expr, { k: 'call' }>, fn: string, args: Val[]): Val {
    if (fn.startsWith('new')) return new PineMap()
    const mp = args[0]
    if (!(mp instanceof PineMap))
      throw new PineError(
        `map.${fn}: ` +
          (isNa(mp) ? 'the map is na (was it created with map.new?)' : 'expects a map'),
        node.line,
        node.col,
      )
    const m = mp.m
    const key = (v: Val) =>
      typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? v : String(v)
    switch (fn) {
      case 'put': {
        const prev = m.get(key(args[1]))
        if (m.size >= 50000 && !m.has(key(args[1])))
          throw new PineError('Map size is over the 50000 limit', node.line, node.col)
        m.set(key(args[1]), args[2])
        return prev ?? NA
      }
      case 'get':
        return m.get(key(args[1])) ?? NA
      case 'contains':
        return m.has(key(args[1]))
      case 'remove': {
        const prev = m.get(key(args[1]))
        m.delete(key(args[1]))
        return prev ?? NA
      }
      case 'size':
        return m.size
      case 'clear':
        m.clear()
        return null
      case 'keys':
        return new PineArray([...m.keys()])
      case 'values':
        return new PineArray([...m.values()])
      case 'copy': {
        const c = new PineMap()
        m.forEach((v, k) => c.m.set(k, v))
        return c
      }
      case 'put_all': {
        if (args[1] instanceof PineMap) args[1].m.forEach((v, k) => m.set(k, v))
        return null
      }
    }
    return UNHANDLED as unknown as Val
  }
  function arrayCall(
    node: Extract<Expr, { k: 'call' }>,
    fn: string,
    args: Val[],
    named: Record<string, Val>,
  ): Val {
    const fail = (msg: string): never => {
      throw new PineError(msg, node.line, node.col)
    }
    if (fn === 'from') return new PineArray(args.slice())
    if (fn.startsWith('new')) {
      // new_float / new_int / … and the generic new<float>.
      const size = Math.max(0, Math.floor(num(args[0] ?? named.size ?? 0)) || 0)
      if (size > 100000) fail('Array size ' + size + ' is over the 100000 limit')
      const init = args[1] !== undefined ? args[1] : (named.initial_value ?? NA)
      const elem = fn.startsWith('new_') ? fn.slice(4) : /^new<(.+)>$/.exec(fn)?.[1]
      return new PineArray(new Array(size).fill(init), elem)
    }
    const arr = args[0] ?? named.id
    if (!(arr instanceof PineArray)) {
      if (isNa(arr)) fail(`array.${fn}: the array is na (was it created with array.new?)`)
      fail(`array.${fn} expects an array as its first argument`)
    }
    const it = (arr as PineArray).items
    const idx = (v: Val, size = it.length): number => {
      let i = Math.trunc(num(v))
      if (i < 0) i += size
      if (!(i >= 0 && i < size))
        fail(`Index ${num(v)} is out of bounds. Array size is ${it.length}`)
      return i
    }
    const nums = () => it.map(num).filter((x) => !Number.isNaN(x))
    switch (fn) {
      case 'size':
        return it.length
      case 'push':
        if (it.length >= 100000) fail('Array size is over the 100000 limit')
        it.push(args[1])
        return null
      case 'unshift':
        it.unshift(args[1])
        return null
      case 'pop':
        if (!it.length) fail('Cannot call array.pop() on an empty array')
        return it.pop()
      case 'shift':
        if (!it.length) fail('Cannot call array.shift() on an empty array')
        return it.shift()
      case 'get':
        return it[idx(args[1] ?? named.index)]
      case 'set':
        it[idx(args[1] ?? named.index)] = args[2] ?? named.value
        return null
      case 'first':
        if (!it.length) fail('Cannot call array.first() on an empty array')
        return it[0]
      case 'last':
        if (!it.length) fail('Cannot call array.last() on an empty array')
        return it[it.length - 1]
      case 'clear':
        it.length = 0
        return null
      case 'insert':
        it.splice(idx(args[1], it.length + 1), 0, args[2])
        return null
      case 'remove':
        return it.splice(idx(args[1]), 1)[0]
      case 'includes':
        return it.some((x) => x === args[1] || (typeof x === 'number' && num(x) === num(args[1] ?? NA)))
      case 'indexof':
        return it.findIndex((x) => x === args[1] || (typeof x === 'number' && num(x) === num(args[1] ?? NA)))
      case 'lastindexof':
        return it.findLastIndex((x) => x === args[1] || (typeof x === 'number' && num(x) === num(args[1] ?? NA)))
      case 'slice': {
        const from = idx(args[1], it.length + 1)
        const to = idx(args[2] ?? it.length, it.length + 1)
        return new PineArray(it.slice(from, Math.max(from, to)), (arr as PineArray).elem)
      }
      case 'copy':
        return new PineArray(it.slice(), (arr as PineArray).elem)
      case 'concat': {
        const b = args[1]
        if (b instanceof PineArray) it.push(...b.items)
        return arr
      }
      case 'reverse':
        it.reverse()
        return null
      case 'sort': {
        const desc = String(args[1] ?? named.order ?? '') === 'descending'
        it.sort((x, y) => (desc ? num(y) - num(x) : num(x) - num(y)))
        return null
      }
      case 'fill': {
        const from = args[2] !== undefined ? idx(args[2], it.length + 1) : 0
        const to = args[3] !== undefined ? idx(args[3], it.length + 1) : it.length
        it.fill(args[1], from, to)
        return null
      }
      case 'join':
        return it.map((x) => (typeof x === 'number' ? String(Math.round(x * 1e4) / 1e4) : String(x))).join(String(args[1] ?? ''))
      case 'sum': {
        const v = nums()
        return v.reduce((s, x) => s + x, 0)
      }
      case 'avg': {
        const v = nums()
        return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NA
      }
      case 'min':
      case 'max': {
        const v = nums().sort((x, y) => x - y)
        if (!v.length) return NA
        const nth = Math.max(0, Math.floor(num(args[1] ?? 0)) || 0)
        return fn === 'min' ? (v[nth] ?? NA) : (v[v.length - 1 - nth] ?? NA)
      }
      case 'stdev': {
        const v = nums()
        if (!v.length) return NA
        const m = mean(v)
        return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length)
      }
      case 'median': {
        const v = nums().sort((x, y) => x - y)
        const m = v.length
        if (!m) return NA
        return m % 2 ? v[(m - 1) / 2] : (v[m / 2 - 1] + v[m / 2]) / 2
      }
    }
    return fail(`Unsupported function 'array.${fn}'` + hint(didYouMean('array.' + fn, ARRAY_FNS)))
  }

  const UNHANDLED = Symbol('unhandled')
  function callBuiltin(
    node: Extract<Expr, { k: 'call' }>,
    args: Val[],
    named: Record<string, Val>,
    f = node.f,
  ): Val | typeof UNHANDLED {
    const a = (i: number, nm?: string, def?: Val): Val =>
      args[i] !== undefined ? args[i] : nm && named[nm] !== undefined ? named[nm] : def
    const an = (i: number, nm?: string, def?: number) => num(a(i, nm, def))
    const colorArg = (i: number, nm: string, def: string) => {
      const v = a(i, nm)
      return isColor(v) ? normColor(v) : def
    }
    // Hot pure built-ins first (loops call them millions of times).
    const mg = MATH.get(f)
    if (mg) return mg(...args.map(num))
    if (f.startsWith('array.')) return arrayCall(node, f.slice(6), args, named)
    if (f === 'na') return isNa(a(0))
    if (f === 'int') return Math.trunc(an(0))
    if (f === 'indicator' || f === 'study' || f === 'strategy') {
      if (bar === 0) {
        res.title = String(a(0, 'title', res.title))
        res.shortTitle = String(a(1, 'shorttitle', ''))
        res.overlay = truthy(a(2, 'overlay', false))
        const lim = (k: string) => (named[k] === undefined ? undefined : num(named[k]))
        drawings.setLimits({
          label: lim('max_labels_count'),
          line: lim('max_lines_count'),
          box: lim('max_boxes_count'),
          polyline: lim('max_polylines_count'),
        })
        if (f === 'strategy' && !broker) {
          const pick = <T extends string>(v: Val, ok: readonly T[], def: T): T =>
            ok.includes(v as T) ? (v as T) : def
          const D = DEFAULT_STRATEGY
          const numOr = (v: Val, def: number) => (isNa(v) || !isFinite(num(v)) ? def : num(v))
          const cfg: StrategyConfig = {
            initialCapital: numOr(named.initial_capital, D.initialCapital),
            qtyType: pick(named.default_qty_type, ['fixed', 'cash', 'percent_of_equity'], D.qtyType),
            qtyValue: numOr(named.default_qty_value, D.qtyValue),
            commissionType: pick(
              named.commission_type,
              ['percent', 'cash_per_contract', 'cash_per_order'],
              D.commissionType,
            ),
            commissionValue: numOr(named.commission_value, D.commissionValue),
            pyramiding: numOr(a(6, 'pyramiding'), D.pyramiding),
            slippage: numOr(named.slippage, D.slippage),
            mintick,
            processOnClose: truthy(named.process_orders_on_close ?? false),
            currency: typeof named.currency === 'string' && named.currency ? named.currency : D.currency,
            marginLong: numOr(named.margin_long, D.marginLong),
            marginShort: numOr(named.margin_short, D.marginShort),
            closeEntriesRule: pick(named.close_entries_rule, ['FIFO', 'ANY'], D.closeEntriesRule),
            calcOnEveryTick: truthy(named.calc_on_every_tick ?? false),
            calcOnOrderFills: truthy(named.calc_on_order_fills ?? false),
            riskFreeRate: numOr(named.risk_free_rate, D.riskFreeRate),
          }
          broker = createBroker(cfg, candles)
        }
      }
      return null
    }
    if (f.startsWith('strategy.')) {
      if (!broker) {
        // Order calls in an indicator(): TradingView rejects them; here the
        // script still runs and the user is told they did nothing.
        if (!res.warnings.includes(f)) res.warnings.push(f)
        return null
      }
      // Pine v4's `when=` argument: the call only counts when it is true.
      if (named.when !== undefined && !truthy(named.when)) return null
      const optNum = (i: number, nm: string) => {
        const v = a(i, nm)
        return isNa(v) || typeof v === 'string' ? undefined : num(v)
      }
      const optStr = (i: number, nm: string) => {
        const v = a(i, nm)
        return typeof v === 'string' && v ? v : undefined
      }
      const side = () => (String(a(1, 'direction', 'long')) === 'short' ? -1 : 1)
      switch (f) {
        case 'strategy.entry':
        case 'strategy.order': {
          const ocaType = optStr(6, 'oca_type')
          broker[f === 'strategy.entry' ? 'entry' : 'order']({
            id: String(a(0, 'id', '')),
            side: side(),
            qty: optNum(2, 'qty'),
            limit: optNum(3, 'limit'),
            stop: optNum(4, 'stop'),
            oca: optStr(5, 'oca_name'),
            ocaType: ocaType === 'cancel' || ocaType === 'reduce' ? ocaType : 'none',
            comment: optStr(7, 'comment'),
          })
          return null
        }
        case 'strategy.exit':
          broker.exit({
            id: String(a(0, 'id', '')),
            from: optStr(1, 'from_entry') ?? '',
            qty: optNum(2, 'qty'),
            qtyPct: optNum(3, 'qty_percent'),
            profit: optNum(4, 'profit'),
            limit: optNum(5, 'limit'),
            loss: optNum(6, 'loss'),
            stop: optNum(7, 'stop'),
            trailPrice: optNum(8, 'trail_price'),
            trailPoints: optNum(9, 'trail_points'),
            trailOffset: optNum(10, 'trail_offset'),
            oca: optStr(11, 'oca_name'),
            comment: optStr(12, 'comment'),
            commentProfit: optStr(13, 'comment_profit'),
            commentLoss: optStr(14, 'comment_loss'),
            commentTrailing: optStr(15, 'comment_trailing'),
          })
          return null
        case 'strategy.convert_to_account':
        case 'strategy.convert_to_symbol':
          // One account currency: the conversion is the identity.
          return a(0, 'value', NA)
        case 'strategy.default_entry_qty':
          return broker.defaultQty(an(0, 'fill_price'))
        case 'strategy.risk.allow_entry_in': {
          const d = String(a(0, 'value', 'all'))
          broker.risk({ kind: 'allow_entry_in', dir: d === 'long' || d === 'short' ? d : 'all' })
          return null
        }
        case 'strategy.risk.max_drawdown':
        case 'strategy.risk.max_intraday_loss':
          broker.risk({
            kind: f === 'strategy.risk.max_drawdown' ? 'max_drawdown' : 'max_intraday_loss',
            value: an(0, 'value'),
            pct: String(a(1, 'type', 'cash')) === 'percent_of_equity',
          })
          return null
        case 'strategy.risk.max_position_size':
          broker.risk({ kind: 'max_position_size', qty: an(0, 'contracts') })
          return null
        case 'strategy.risk.max_cons_loss_days':
          broker.risk({ kind: 'max_cons_loss_days', n: an(0, 'count') })
          return null
        case 'strategy.risk.max_intraday_filled_orders':
          broker.risk({ kind: 'max_intraday_filled_orders', n: an(0, 'count') })
          return null
        case 'strategy.close':
          broker.close(
            String(a(0, 'id', '')),
            optStr(1, 'comment'),
            optNum(2, 'qty'),
            optNum(3, 'qty_percent'),
            truthy(a(5, 'immediately', false)),
          )
          return null
        case 'strategy.close_all':
          broker.closeAll(optStr(0, 'comment'), truthy(a(2, 'immediately', false)))
          return null
        case 'strategy.cancel':
          broker.cancel(String(a(0, 'id', '')))
          return null
        case 'strategy.cancel_all':
          broker.cancelAll()
          return null
      }
      // strategy.closedtrades.entry_price(i), strategy.opentrades.size(i), …
      const tm = /^strategy\.(closedtrades|opentrades)\.(\w+)$/.exec(f)
      if (tm && (TRADE_FIELDS as readonly string[]).includes(tm[2])) {
        const v = broker.trade(tm[1] as 'closedtrades' | 'opentrades', tm[2] as TradeField, Math.trunc(an(0, 'trade_num')))
        return typeof v === 'number' && Number.isNaN(v) ? NA : v
      }
      if (!res.warnings.includes(f)) res.warnings.push(f)
      return null
    }
    if (f.startsWith('array.')) return arrayCall(node, f.slice(6), args, named)
    if (f.startsWith('map.')) return mapCall(node, f.slice(4), args)
    if (f === 'time' || f === 'time_close') {
      // time(timeframe, session): the bar's time, or na outside the session.
      // Sessions are read in UTC, the exchange time of the crypto feeds.
      const t = candles[bar].t + (f === 'time_close' ? tfMs(periodTf) : 0)
      const sess = a(1, 'session')
      if (sess !== undefined && !isNa(sess) && !inSession(candles[bar].t, String(sess))) return NA
      return t
    }
    if (f === 'timeframe.change') {
      const tf = normTf(String(a(0, 'timeframe', '')))
      if (!tf) return false
      return bar > 0 && tfBucket(candles[bar].t, tf) !== tfBucket(candles[bar - 1].t, tf)
    }
    if (f === 'timeframe.in_seconds') {
      const tf = normTf(String(a(0, 'timeframe', opts.period ?? '')))
      return tf ? tfMs(tf) / 1000 : NA
    }
    if (f === 'timeframe.from_seconds') {
      const sec = an(0, 'seconds')
      if (!(sec > 0)) return NA
      if (sec % 604800 === 0) return sec / 604800 === 1 ? 'W' : sec / 604800 + 'W'
      if (sec % 86400 === 0) return sec / 86400 === 1 ? 'D' : sec / 86400 + 'D'
      return sec % 60 === 0 ? String(sec / 60) : sec + 'S'
    }
    if (f === 'fill') {
      const p1 = a(0, 'plot1') ?? a(0, 'hline1')
      const p2 = a(1, 'plot2') ?? a(1, 'hline2')
      const ref = (v: Val) =>
        typeof v === 'string' && v.startsWith(PLOT_REF)
          ? v.slice(PLOT_REF.length)
          : typeof v === 'string' && v.startsWith(HLINE_REF)
            ? 'hline:' + v.slice(HLINE_REF.length)
            : null
      const r1 = ref(p1)
      const r2 = ref(p2)
      if (!r1 || !r2) {
        if (!res.warnings.includes('fill')) res.warnings.push('fill')
        return null
      }
      const key = `${scopePath}/${node.id}`
      const col = a(2, 'color')
      let fl = fillsByKey.get(key)
      if (!fl) {
        fl = { plot1: r1, plot2: r2, color: '', title: String(a(3, 'title', '')) }
        fillsByKey.set(key, fl)
      }
      // The fill's own colour is the first one the script gives; bars that
      // differ (a conditional colour, or na for no fill) are kept per bar.
      if (!fl.color && isColor(col)) fl.color = normColor(col)
      const cv = isColor(col) ? normColor(col) : isNa(col) ? 'rgba(0,0,0,0)' : undefined
      if (cv && cv !== fl.color) (fl.colors ??= [])[bar] = cv
      return null
    }
    if (f === 'bgcolor' || f === 'barcolor') {
      let col = a(0, 'color')
      const arr = f === 'bgcolor' ? (bgcolors ??= []) : (barcolors ??= [])
      const at = bar + (Math.round(num(named.offset ?? 0)) || 0)
      // Pine v4's transp= on bgcolor.
      if (isColor(col) && named.transp !== undefined)
        col = withAlpha(normColor(col), 1 - num(named.transp) / 100)
      if (isColor(col) && at >= 0 && at < n) arr[at] = normColor(col)
      return null
    }
    if (f === 'alertcondition') {
      const key = `${scopePath}/${node.id}`
      let al = alertsByKey.get(key)
      if (!al) {
        al = {
          title: String(a(1, 'title', `Alert ${alertsByKey.size + 1}`)),
          message: String(a(2, 'message', '')),
          values: new Array(n).fill(null),
        }
        alertsByKey.set(key, al)
      }
      const cond = a(0, 'condition')
      al.values[bar] = isNa(cond) ? null : truthy(cond)
      return null
    }
    if (f === 'input.enum') {
      const def = a(0, 'defval')
      if (!(def instanceof PineEnum)) throw new PineError('input.enum needs an enum member as its default', node.line, node.col)
      const members = [...(enums.get(def.type)?.values() ?? [])]
      const listed = a(2, 'options')
      const choices = Array.isArray(listed) ? listed.filter((m): m is PineEnum => m instanceof PineEnum) : members
      const key = inputKey(node, a(1, 'title'))
      if (!inputKeys.has(key)) {
        inputKeys.set(key, {
          key,
          title: inputTitle(a(1, 'title'), key),
          type: 'string',
          def: def.title,
          options: choices.map((m) => m.title),
          group: named.group != null && !isNa(named.group) ? String(named.group) : undefined,
        })
      }
      const ov = inputOverrides[key]
      return (ov != null && choices.find((m) => m.title === String(ov))) || def
    }
    if (f === 'input' || f.startsWith('input.')) {
      const kind: PineInput['type'] =
        f === 'input.int'
          ? 'int'
          : f === 'input.bool'
            ? 'bool'
            : f === 'input.source'
              ? 'source'
              : f === 'input.color'
                ? 'color'
                : f === 'input.string' ||
                    f === 'input.timeframe' ||
                    f === 'input.session' ||
                    f === 'input.symbol'
                  ? 'string'
                  : typeof a(0, 'defval') === 'boolean'
                    ? 'bool'
                    : 'float'
      const def = a(0, 'defval', 0)
      const key = inputKey(node, a(1, 'title'))
      const title = inputTitle(a(1, 'title'), key)
      // TradingView's positional forms: input.int(def, title, options[]) or
      // input.int(def, title, minval, maxval, step); input.string(def, title, options[]).
      const third = a(2)
      const posOptions = Array.isArray(third) ? third : undefined
      const posNum = (i: number) => {
        const v = args[i]
        return (kind === 'int' || kind === 'float') && !posOptions && typeof v === 'number' ? v : undefined
      }
      let inp = inputKeys.get(key)
      if (!inp) {
        const srcArg = node.args[0] ?? node.named.defval
        inp = {
          key,
          title,
          type: kind,
          def:
            kind === 'source'
              ? srcArg?.k === 'id'
                ? srcArg.v
                : 'close'
              : typeof def === 'number' || typeof def === 'boolean' || typeof def === 'string'
                ? def
                : 0,
          min: named.minval != null ? num(named.minval) : posNum(2),
          max: named.maxval != null ? num(named.maxval) : posNum(3),
          step: named.step != null ? num(named.step) : posNum(4),
          options: Array.isArray(named.options)
            ? (named.options as Val[]).map(String)
            : posOptions && kind !== 'bool'
              ? posOptions.map(String)
              : undefined,
          group: named.group != null && !isNa(named.group) ? String(named.group) : undefined,
        }
        inputKeys.set(key, inp)
      }
      const ov = inputOverrides[key]
      if (kind === 'source') {
        const nm = ov != null ? String(ov) : String(inp.def)
        return seriesAt(nm, bar) ?? num(lookup(nm))
      }
      if (ov != null)
        return kind === 'bool'
          ? !!ov
          : kind === 'string' || kind === 'color'
            ? String(ov)
            : Number(ov)
      return def
    }
    if (f === 'plot') {
      const key = `${scopePath}/${node.id}`
      let p = plotsByKey.get(key)
      const col = a(2, 'color')
      if (!p) {
        const style = String(a(4, 'style', 'line')) as PlotStyle
        p = {
          key,
          title: String(a(1, 'title', `Plot ${plotsByKey.size + 1}`)),
          style: style || 'line',
          color: isColor(col) ? normColor(col) : '#2962ff',
          linewidth: an(3, 'linewidth', 1) || 1,
          values: [],
          offset: Math.round(num(named.offset ?? 0)) || 0,
        }
        plotsByKey.set(key, p)
      }
      const v = a(0, 'series')
      p.values[bar] = isNa(v) || typeof v === 'boolean' ? null : num(v)
      const cv = isColor(col) ? normColor(col) : undefined
      if (cv && cv !== p.color) {
        p.colors ??= []
        p.colors[bar] = cv
      } else if (p.colors) p.colors[bar] = cv
      return PLOT_REF + key
    }
    if (f === 'plotcandle' || f === 'plotbar') {
      const key = `${scopePath}/${node.id}`
      let p = candlesByKey.get(key)
      const col = a(5, 'color')
      if (!p) {
        p = {
          key,
          title: String(a(4, 'title', f === 'plotbar' ? 'Bars' : 'Candles')),
          color: isColor(col) ? normColor(col) : '#26a69a',
          values: [],
        }
        candlesByKey.set(key, p)
      }
      const o = a(0, 'open')
      const hi = a(1, 'high')
      const lo = a(2, 'low')
      const cl = a(3, 'close')
      const bad = [o, hi, lo, cl].some((v) => isNa(v) || typeof v === 'boolean')
      p.values[bar] = bad ? null : { o: num(o), h: num(hi), l: num(lo), c: num(cl) }
      const cv = isColor(col) ? normColor(col) : undefined
      if (cv && cv !== p.color) {
        p.colors ??= []
        p.colors[bar] = cv
      } else if (p.colors) p.colors[bar] = cv
      return null
    }
    if (f === 'hline') {
      const key = `${scopePath}/${node.id}`
      if (!hlineKeys.has(key)) {
        hlineKeys.set(key, res.hlines.length)
        const st = String(a(3, 'linestyle', 'dashed'))
        res.hlines.push({
          title: String(a(1, 'title', '')),
          price: an(0, 'price', 0),
          color: colorArg(2, 'color', '#787b86'),
          style: st === 'solid' || st === 'dotted' ? st : 'dashed',
        })
      }
      return HLINE_REF + hlineKeys.get(key)
    }
    if (f === 'plotshape' || f === 'plotchar' || f === 'plotarrow') {
      const cond = a(0, 'series')
      if (f === 'plotarrow') {
        const v = num(cond)
        if (!Number.isNaN(v) && v !== 0)
          res.shapes.push({
            bar,
            color: v > 0 ? colorArg(2, 'colorup', '#089981') : colorArg(3, 'colordown', '#f23645'),
            position: v > 0 ? 'below' : 'above',
            shape: v > 0 ? 'arrowUp' : 'arrowDown',
          })
        return null
      }
      if (truthy(cond)) {
        const loc = String(a(3, 'location', 'above'))
        const styleArg = String(a(2, f === 'plotchar' ? 'char' : 'style', ''))
        const shape = (SHAPES as string[]).includes(styleArg)
          ? (styleArg as ShapeKind)
          : f === 'plotchar'
            ? 'circle'
            : loc === 'below'
              ? 'arrowUp'
              : 'arrowDown'
        const text =
          named.text != null
            ? String(named.text)
            : f === 'plotchar' && styleArg
              ? styleArg
              : undefined
        res.shapes.push({
          bar,
          text,
          color: colorArg(4, 'color', '#2962ff'),
          position: loc === 'below' ? 'below' : 'above',
          shape,
        })
      }
      return null
    }
    if (f.startsWith('chart.point.')) {
      const pt = (time: Val, index: Val, price: Val) =>
        new PineObj('chart.point', { time: num(time), index: num(index), price: num(price) })
      switch (f) {
        case 'chart.point.new':
          return pt(a(0, 'time'), a(1, 'index'), a(2, 'price'))
        case 'chart.point.from_index':
          return pt(NA, a(0, 'index'), a(1, 'price'))
        case 'chart.point.from_time':
          return pt(a(0, 'time'), NA, a(1, 'price'))
        case 'chart.point.now':
          return pt(candles[bar].t, bar, a(0, 'price', Cc[bar]))
        case 'chart.point.copy': {
          const o = a(0, 'id')
          return o instanceof PineObj ? new PineObj(o.type, { ...o.f }) : NA
        }
      }
    }
    if (/^(label|line|box|table|linefill|polyline)\./.test(f)) {
      // chart.point forms: line.new(p1, p2, …), label.new(p, …), polyline.new(points, …).
      let get = (i: number, nm: string): unknown => a(i, nm)
      const isPt = (v: Val): v is PineObj => v instanceof PineObj && v.type === 'chart.point'
      const xOf = (p: PineObj, xloc: Val) => (xloc === 'bar_time' ? p.f.time : p.f.index)
      if (f === 'line.new' && isPt(a(0, 'first_point'))) {
        const p1 = a(0, 'first_point') as PineObj
        const p2 = a(1, 'second_point')
        const xloc = a(2, 'xloc')
        const pos = [
          xOf(p1, xloc),
          p1.f.price,
          isPt(p2) ? xOf(p2, xloc) : NA,
          isPt(p2) ? p2.f.price : NA,
          xloc,
          a(3, 'extend'),
          a(4, 'color'),
          a(5, 'style'),
          a(6, 'width'),
        ]
        get = (i) => pos[i]
      } else if (f === 'label.new' && isPt(a(0, 'point'))) {
        const p = a(0, 'point') as PineObj
        const xloc = a(2, 'xloc')
        const pos = [xOf(p, xloc), p.f.price, a(1, 'text'), xloc, a(3, 'yloc'), a(4, 'color'), a(5, 'style'),
          a(6, 'textcolor'), a(7, 'size'), a(8, 'textalign'), a(9, 'tooltip')]
        get = (i) => pos[i]
      } else if (f === 'polyline.new') {
        const pts = a(0, 'points')
        const xloc = a(3, 'xloc')
        const xy = pts instanceof PineArray
          ? pts.items.filter(isPt).map((p) => ({ x: num(xOf(p, xloc)), y: num(p.f.price) }))
          : []
        const pos = [xy, a(1, 'curved'), a(2, 'closed'), xloc, a(4, 'line_color'), a(5, 'fill_color'),
          a(6, 'line_style'), a(7, 'line_width')]
        get = (i) => pos[i]
      } else if ((f === 'line.set_first_point' || f === 'line.set_second_point') && isPt(a(1, 'point'))) {
        const ln = a(0, 'id')
        const p = a(1, 'point') as PineObj
        const xl = drawings.call('line.get_xloc', () => ln)
        const which = f === 'line.set_first_point' ? '1' : '2'
        drawings.call('line.set_xy' + which, (i) => (i === 0 ? ln : i === 1 ? xOf(p, xl as Val) : p.f.price))
        return null
      } else if (f === 'label.set_point' && isPt(a(1, 'point'))) {
        const lb = a(0, 'id')
        const p = a(1, 'point') as PineObj
        const xl = drawings.call('label.get_xloc', () => lb)
        drawings.call('label.set_xy', (i) => (i === 0 ? lb : i === 1 ? xOf(p, xl as Val) : p.f.price))
        return null
      }
      const r = drawings.call(f, get)
      if (r !== NOT_DRAWING) return r as Val
      if (!res.warnings.includes(f)) res.warnings.push(f)
      return null
    }
    if (IGNORED.has(f)) {
      if (!res.warnings.includes(f)) res.warnings.push(f)
      return null
    }
    if (f === 'na') return isNa(a(0))
    if (f === 'nz') {
      const v = a(0)
      return isNa(v) ? a(1, 'replacement', 0) : v
    }
    if (f === 'fixnan') {
      const c = cs(node.id)
      const v = num(a(0))
      if (!Number.isNaN(v)) c.st.p = v
      return c.st.p ?? NA
    }
    if (f === 'color.new') {
      const c = String(a(0, 'color'))
      return withAlpha(normColor(c), 1 - an(1, 'transp', 0) / 100)
    }
    if (f === 'color.rgb')
      return `rgba(${an(0)},${an(1)},${an(2)},${(1 - an(3, 'transp', 0) / 100).toFixed(2)})`
    if (f === 'color.from_gradient') {
      return gradientColor(an(0), an(1), an(2), String(a(3)), String(a(4)))
    }
    if (f === 'str.tostring') {
      const v = a(0)
      if (v instanceof PineEnum) return v.title
      return typeof v === 'number' ? fmtNum(v, a(1, 'format') as string | undefined) : String(v)
    }
    if (f === 'str.format')
      return String(a(0)).replace(/\{(\d+)(?:,\s*number\s*(?:,\s*([^}]*))?)?\}/g, (_m, k, fm) => {
        const v = args[Number(k) + 1]
        return typeof v === 'number' ? fmtNum(v, fm ? String(fm).trim() : undefined) : String(v ?? '')
      })
    if (f.startsWith('str.')) {
      const sv = String(a(0) ?? '')
      switch (f) {
        case 'str.startswith':
          return sv.startsWith(String(a(1)))
        case 'str.endswith':
          return sv.endsWith(String(a(1)))
        case 'str.pos': {
          const i = sv.indexOf(String(a(1)))
          return i < 0 ? NA : i
        }
        case 'str.substring': {
          const b = an(1, 'begin_pos', 0)
          const en = a(2, 'end_pos')
          return sv.substring(b, en === undefined ? undefined : num(en))
        }
        case 'str.replace': {
          const tg = String(a(1, 'target', ''))
          const rp = String(a(2, 'replacement', ''))
          let occ = an(3, 'occurrence', 0)
          let from = 0
          for (;;) {
            const i = tg ? sv.indexOf(tg, from) : -1
            if (i < 0) return sv
            if (occ-- === 0) return sv.slice(0, i) + rp + sv.slice(i + tg.length)
            from = i + tg.length
          }
        }
        case 'str.replace_all': {
          const tg = String(a(1, 'target', ''))
          return tg ? sv.split(tg).join(String(a(2, 'replacement', ''))) : sv
        }
        case 'str.split':
          return new PineArray(sv.split(String(a(1, 'separator', ''))))
        case 'str.trim':
          return sv.trim()
        case 'str.tonumber': {
          const x = sv.trim() === '' ? NaN : Number(sv)
          return Number.isFinite(x) ? x : NA
        }
        case 'str.repeat': {
          const k = Math.max(0, Math.floor(an(1, 'repeat', 0)))
          return Array(k)
            .fill(sv)
            .join(String(a(2, 'separator', '')))
        }
        case 'str.match': {
          try {
            return new RegExp(String(a(1, 'regex', ''))).exec(sv)?.[0] ?? ''
          } catch {
            return ''
          }
        }
        case 'str.format_time': {
          const d = new Date(an(0, 'time', candles[bar].t))
          const p2 = (x: number) => String(x).padStart(2, '0')
          const fmt = String(a(1, 'format', "yyyy-MM-dd'T'HH:mm:ssZ"))
          return fmt
            .replace(/yyyy/g, String(d.getUTCFullYear()))
            .replace(/MM/g, p2(d.getUTCMonth() + 1))
            .replace(/dd/g, p2(d.getUTCDate()))
            .replace(/HH/g, p2(d.getUTCHours()))
            .replace(/mm/g, p2(d.getUTCMinutes()))
            .replace(/ss/g, p2(d.getUTCSeconds()))
            .replace(/'T'/g, 'T')
            .replace(/Z/g, '+0000')
        }
      }
    }
    if (f === 'str.upper') return String(a(0)).toUpperCase()
    if (f === 'str.lower') return String(a(0)).toLowerCase()
    if (f === 'str.contains') return String(a(0)).includes(String(a(1)))
    if (f === 'str.length') return String(a(0)).length
    if (f === 'int') return Math.trunc(an(0))
    if (f === 'float') return an(0)
    if (f === 'bool') return truthy(a(0))
    // Type casts that only retag a value: `color(na)`, `string(x)`, `box(na)`…
    if (f === 'color' || f === 'string' || f === 'line' || f === 'label' || f === 'box' || f === 'table') {
      const v = a(0)
      return isNa(v) ? NA : f === 'string' ? String(v) : v
    }
    if (f === 'math.sum') return T.sum(cs(node.id), an(0), an(1))
    if (f.startsWith('math.')) {
      const g = M[f.slice(5)]
      if (g) return g(...args.map(num))
    }
    if (f.startsWith('ta.')) {
      const name = f.slice(3)
      if (!(name in T)) return UNHANDLED
      const c = cs(node.id)
      if (BACKFILL.has(name)) backfill(c, node.args[0] ?? node.named.source)
      const hlc3 = seriesAt('hlc3', bar)!
      switch (name) {
        case 'tr':
          return T.tr(c, truthy(a(0, 'handle_na', false)))
        case 'atr':
          return T.atr(c, an(0, 'length', 14))
        case 'obv':
        case 'pvt':
        case 'accdist':
        case 'nvi':
        case 'pvi':
        case 'wad':
          return T[name](c)
        case 'iii':
        case 'wvad':
          return T[name]()
        case 'wpr':
          return T.wpr(c, an(0, 'length', 14))
        case 'vwap': {
          const anc = a(1, 'anchor')
          const mult = a(2, 'stdev_mult')
          return T.vwap(
            c,
            an(0, 'source', hlc3),
            anc === undefined ? undefined : truthy(anc),
            mult === undefined ? undefined : num(mult),
          )
        }
        case 'macd':
          return T.macd(c, an(0), an(1), an(2), an(3))
        case 'stoch':
          return T.stoch(c, an(0), an(1), an(2), an(3))
        case 'bb':
          return T.bb(c, an(0), an(1), an(2))
        case 'bbw':
          return T.bbw(c, an(0), an(1), an(2))
        case 'kc':
          return T.kc(c, an(0), an(1), an(2), truthy(a(3, 'useTrueRange', true)))
        case 'kcw':
          return T.kcw(c, an(0), an(1), an(2), truthy(a(3, 'useTrueRange', true)))
        case 'dmi':
          return T.dmi(c, an(0), an(1))
        case 'sar':
          return T.sar(c, an(0), an(1), an(2))
        case 'supertrend':
          return T.supertrend(c, an(0), an(1))
        case 'crossover':
          return T.crossover(c, an(0), an(1))
        case 'crossunder':
          return T.crossunder(c, an(0), an(1))
        case 'cross':
          return T.cross(c, an(0), an(1))
        case 'barssince':
          return T.barssince(c, truthy(a(0)))
        case 'valuewhen':
          return T.valuewhen(c, truthy(a(0)), an(1), an(2, 'occurrence', 0))
        case 'pivothigh':
          return args.length >= 3
            ? T.pivothigh(c, an(0), an(1), an(2))
            : T.pivothigh(c, Hh[bar], an(0, 'leftbars'), an(1, 'rightbars'))
        case 'pivotlow':
          return args.length >= 3
            ? T.pivotlow(c, an(0), an(1), an(2))
            : T.pivotlow(c, Ll[bar], an(0, 'leftbars'), an(1, 'rightbars'))
        case 'linreg':
          return T.linreg(c, an(0), an(1), an(2, 'offset', 0))
        case 'alma':
          return T.alma(c, an(0), an(1), an(2, 'offset', 0.85), an(3, 'sigma', 6))
        case 'correlation':
          return T.correlation(c, an(0), an(1), an(2))
        case 'tsi':
          return T.tsi(c, an(0), an(1), an(2))
        case 'change':
          return T.change(c, an(0), an(1, 'length', 1))
        case 'swma':
          return T.swma(c, an(0))
        case 'cum':
          return T.cum(c, an(0))
        case 'max':
          return T.max(c, an(0))
        case 'min':
          return T.min(c, an(0))
        case 'rising':
          return T.rising(c, an(0), an(1))
        case 'falling':
          return T.falling(c, an(0), an(1))
        case 'percentile_nearest_rank':
        case 'percentile_linear_interpolation':
          return T[name](c, an(0), an(1), an(2))
        default:
          return (T as any)[name](c, an(0, 'source'), an(1, 'length'), an(2), an(3))
      }
    }
    return UNHANDLED
  }

  /** Pine's ==: strings by text, objects by identity, else as numbers. */
  function valEq(l: Val, r: Val): boolean {
    if (typeof l === 'string' || typeof r === 'string') return l === r
    if (l instanceof DrawRef && r instanceof DrawRef) return l.kind === r.kind && l.id === r.id
    if ((l !== null && typeof l === 'object') || (r !== null && typeof r === 'object')) return l === r
    return num(l) === num(r)
  }

  // ---------- request.security ----------
  const chartTf = normTf(opts.period ?? '') ?? ''
  function security(e: Extract<Expr, { k: 'call' }>): Val {
    const arg = (i: number, nm: string): Expr | undefined => e.args[i] ?? e.named[nm]
    const ex = arg(2, 'expression')
    if (!ex) throw new PineError('request.security needs an expression', e.line, e.col)
    const symE = arg(0, 'symbol')
    const tfE = arg(1, 'timeframe')
    const symV = symE ? evalExpr(symE) : ''
    const tfV = tfE ? evalExpr(tfE) : ''
    const flag = (x: Expr | undefined) => (x ? truthy(evalExpr(x)) : false)
    const gaps = flag(arg(3, 'gaps'))
    const lookahead = flag(arg(4, 'lookahead'))
    const sym = normSymbol(isNa(symV) || !symV ? (opts.ticker ?? '') : String(symV))
    const tf = isNa(tfV) || tfV === '' ? chartTf : normTf(String(tfV))
    const site = `${scopePath}${loopIter}/${e.id}`
    const ctx = opts.securityCtx
    if (ctx) {
      // Inside a request's own run: capture the expression for its key; a
      // nested request for anything else is na.
      if (tf == null || securityKey(sym, tf) !== ctx.key) return NA
      const v = evalExpr(ex)
      let cap = ctx.captures.get(site)
      if (!cap) ctx.captures.set(site, (cap = []))
      cap[bar] = v
      return v
    }
    if (tf == null) {
      const w = `request.security: timeframe '${String(tfV)}' not supported`
      if (!res.warnings.includes(w)) res.warnings.push(w)
      return NA
    }
    // The chart's own symbol and interval: just the expression.
    if (sym === normSymbol(opts.ticker ?? '') && (tf === chartTf || !chartTf)) return evalExpr(ex)
    const key = securityKey(sym, tf)
    secKeys.add(key)
    let run = secRuns.get(key)
    if (!run) {
      const bars = opts.security?.[key]
      if (!bars || !bars.length) {
        secNeeds.set(key, { key, symbol: sym, tf })
        return NA
      }
      const captures = new Map<string, unknown[]>()
      runPine(source, bars, inputOverrides, {
        ...opts,
        ticker: sym,
        period: tf,
        security: undefined,
        securityCtx: { key, captures },
        maxMs: Math.max(200, deadline - Date.now()),
      })
      run = { bars, captures, align: new Map() }
      secRuns.set(key, run)
    }
    const ak = (lookahead ? 1 : 0) + (gaps ? 2 : 0)
    let al = run.align.get(ak)
    if (!al) {
      al = alignSecurity(candles, run.bars, tfMs(tf), lookahead, gaps)
      run.align.set(ak, al)
    }
    const j = al[bar]
    if (j < 0) return NA
    return (run.captures.get(site)?.[j] as Val) ?? NA
  }

  /** `Type.new(…)`: fields by position or name, else their declared defaults. */
  function construct(type: string, fields: FnParam[], e: Extract<Expr, { k: 'call' }>): PineObj {
    const f: Record<string, Val> = {}
    fields.forEach((fd, i) => {
      const x = e.args[i] ?? e.named[fd.name]
      f[fd.name] = x ? evalExpr(x) : fd.def ? evalExpr(fd.def) : NA
    })
    for (const k in e.named)
      if (!fields.some((fd) => fd.name === k))
        throw new PineError(`Type '${type}' has no field '${k}'`, e.line, e.col)
    return new PineObj(type, f)
  }

  function evalExpr(e: Expr): Val {
    tick()
    switch (e.k) {
      case 'num':
        return e.v
      case 'block':
        return exec(e.s)
      case 'str':
        return e.v
      case 'id':
        return lookup(e.v, 0, e.line, e.col)
      case 'tuple':
        return e.items.map(evalExpr)
      case 'get': {
        const o = evalExpr(e.e)
        if (!(o instanceof PineObj)) {
          if (isNa(o))
            throw new PineError(`Cannot access field '${e.name}' of an na object`, e.line, e.col)
          throw new PineError(`No field '${e.name}' on this value`, e.line, e.col)
        }
        if (!(e.name in o.f))
          throw new PineError(
            `Type '${o.type}' has no field '${e.name}'` +
              hint(didYouMean(e.name, Object.keys(o.f))),
            e.line,
            e.col,
          )
        return o.f[e.name]
      }
      case 'un': {
        const v = evalExpr(e.e)
        return e.op === 'not' ? !truthy(v) : -num(v)
      }
      case 'tern':
        return truthy(evalExpr(e.c)) ? evalExpr(e.a) : evalExpr(e.b)
      case 'bin': {
        if (e.op === 'and') return truthy(evalExpr(e.l)) ? truthy(evalExpr(e.r)) : false
        if (e.op === 'or') return truthy(evalExpr(e.l)) ? true : truthy(evalExpr(e.r))
        const l = evalExpr(e.l)
        const r = evalExpr(e.r)
        if (e.op === '+' && (typeof l === 'string' || typeof r === 'string'))
          return String(l) + String(r)
        if (e.op === '==' || e.op === '!=') {
          const same = valEq(l, r)
          return e.op === '==' ? same : !same
        }
        const x = num(l)
        const y = num(r)
        switch (e.op) {
          case '+':
            return x + y
          case '-':
            return x - y
          case '*':
            return x * y
          case '/':
            return x / y
          case '%':
            return x % y
          case '<':
            return x < y
          case '>':
            return x > y
          case '<=':
            return x <= y
          case '>=':
            return x >= y
        }
        throw new PineError(`Bad operator ${e.op}`, curLine)
      }
      case 'idx': {
        const back = Math.max(0, Math.round(num(evalExpr(e.i))))
        if (e.e.k === 'id') return lookup(e.e.v, back, e.e.line, e.e.col)
        const key = `${scopePath}${loopIter}/idx${e.id}`
        let buf = nodeBuf.get(key)
        if (!buf) {
          buf = []
          nodeBuf.set(key, buf)
        }
        buf[bar] = evalExpr(e.e)
        const i = bar - back
        return i < 0 ? NA : (buf[i] ?? NA)
      }
      case 'call': {
        if (e.recv) {
          // A method on an expression's value: `a.last().width()`.
          const rv = evalExpr(e.recv)
          const m = e.f.slice(1)
          // An na field still has its declared type: `this.obj.delete()` on an na line.
          const rt =
            isNa(rv) && e.recv.k === 'get' && plainPath(e.recv.e)
              ? fieldType(evalExpr(e.recv.e), e.recv.name)
              : undefined
          const um = fns.get(m)
          if (um) {
            const argv = [rv, ...e.args.map(evalExpr)]
            const fn = pickFn(um, argv, e.named, true, rt)
            if (fn) return callUser(fn, e, argv, true)
            return builtinMethod(e, m, rv, argv.slice(1), undefined, rt)
          }
          return builtinMethod(e, m, rv, undefined, undefined, rt)
        }
        if (e.f === 'request.security' || e.f === 'security') return security(e)
        const uf = fns.get(e.f)
        if (uf) {
          const argv = e.args.map(evalExpr)
          return callUser(pickFn(uf, argv, e.named, false) ?? uf, e, argv, true)
        }
        const f = e.f
        // Method syntax: `a.push(x)` is array.push(a, x), `lb.set_x(x)` is
        // label.set_x(lb, x), `p.area()` a user method on p; `Type.new(…)`
        // builds an object of a user type.
        const last = f.lastIndexOf('.')
        let recv: Val | typeof UNHANDLED = UNHANDLED
        if (last > 0) {
          const owner = f.slice(0, last)
          const m = f.slice(last + 1)
          const ty = types.get(owner)
          if (ty && m === 'new') return construct(owner, ty, e)
          if (ty && m === 'copy') {
            const o = e.args[0] ? evalExpr(e.args[0]) : NA
            return o instanceof PineObj ? new PineObj(o.type, { ...o.f }) : NA
          }
          const od0 = owner.indexOf('.')
          if (isVar(od0 < 0 ? owner : owner.slice(0, od0))) {
            recv = lookup(owner, 0, e.line, e.col)
            const od = owner.lastIndexOf('.')
            const rt =
              isNa(recv) && od > 0
                ? fieldType(lookup(owner.slice(0, od), 0, e.line, e.col), owner.slice(od + 1))
                : undefined
            const um = fns.get(m)
            if (um) {
              const argv = [recv, ...e.args.map(evalExpr)]
              const fn = pickFn(um, argv, e.named, true, rt)
              if (fn) return callUser(fn, e, argv, true)
              return builtinMethod(e, m, recv, argv.slice(1), f, rt)
            }
            return builtinMethod(e, m, recv, undefined, f, rt)
          }
        }
        return invoke(e, f, recv)
      }
    }
  }
  /** `x.m(…)` with no user method for x: array.m / map.m / line.m …, or copy(). */
  /**
   * `x.m(…)` with no user method for x: array.m / map.m / line.m …, or
   * copy(). `f` (the call as written) is for a variable that shadows a
   * namespace (`color = …` then `color.new(…)`).
   */
  function builtinMethod(
    e: Extract<Expr, { k: 'call' }>,
    m: string,
    rv: Val,
    argv?: Val[],
    f?: string,
    rt?: string,
  ): Val {
    if (rv instanceof PineObj && m === 'copy') return new PineObj(rv.type, { ...rv.f })
    // `obj.delete()` on an na line / label / box is a no-op in Pine.
    if (isNa(rv) && m === 'delete') return NA
    const ns =
      rv instanceof PineArray
        ? 'array'
        : rv instanceof PineMap
          ? 'map'
          : rv instanceof DrawRef
            ? rv.kind
            : rt && /^(line|label|box|table|linefill|polyline)$/.test(rt)
              ? rt
              : ''
    if (!ns) {
      if (f) return invoke(e, f, UNHANDLED, argv)
      if (isNa(rv)) throw new PineError(`Cannot call '${m}()' on an na value`, e.line, e.col)
      throw new PineError(`Unknown method '${m}()'`, e.line, e.col)
    }
    return invoke(e, ns + '.' + m, rv, argv)
  }
  /**
   * How well `v` fits a declared parameter type: -1 does not fit, 0 cannot
   * tell (na, an untyped parameter, an empty array), higher fits better.
   */
  const typeClass = new Map<string, { k: 'array' | 'map' | 'draw' | 'prim' | 'obj'; elem?: string }>()
  function typeScore(v: Val, t: string | undefined): number {
    if (!t || isNa(v)) return 0
    let tc = typeClass.get(t)
    if (!tc) {
      const arr = /^array<(.+)>$/.exec(t)
      tc = arr
        ? { k: 'array', elem: arr[1] }
        : /^(map|matrix)</.test(t)
          ? { k: 'map' }
          : /^(line|label|box|table|linefill|polyline)$/.test(t)
            ? { k: 'draw' }
            : /^(int|float|bool|string|color)$/.test(t)
              ? { k: 'prim' }
              : { k: 'obj' }
      typeClass.set(t, tc)
    }
    if (tc.k === 'array') {
      if (!(v instanceof PineArray)) return -1
      const want = tc.elem!
      if (v.elem) {
        if (v.elem === want) return 3
        const prim = /^(int|float)$/
        return prim.test(v.elem) && prim.test(want) ? 2 : -1
      }
      const first = v.items.find((x) => !isNa(x))
      if (first === undefined) return 1
      const s = typeScore(first, want)
      return s < 0 ? -1 : 1 + s
    }
    if (tc.k === 'map') return v instanceof PineMap ? 1 : -1
    if (tc.k === 'draw') return v instanceof DrawRef && v.kind === t ? 2 : -1
    if (tc.k === 'prim') {
      if (v instanceof PineObj || v instanceof PineArray || v instanceof PineMap || v instanceof DrawRef)
        return -1
      const ok =
        t === 'bool'
          ? typeof v === 'boolean'
          : t === 'string' || t === 'color'
            ? typeof v === 'string'
            : typeof v === 'number'
      return ok ? 1 : 0
    }
    // A user type, an enum, chart.point.
    return v instanceof PineObj && v.type === t ? 2 : -1
  }
  /**
   * The declaration of `fn`'s name that fits these arguments best (by count,
   * names and declared types), or null when none does. A lone declaration
   * not called on a built-in value keeps the old lenient behaviour.
   */
  function pickFn(
    fn: FnRef,
    args: Val[],
    named: Record<string, Expr>,
    method: boolean,
    recvType?: string,
  ): FnRef | null {
    const alts = fn.alts ?? [fn]
    const recv = args[0]
    const builtinRecv = recv instanceof PineArray || recv instanceof PineMap || recv instanceof DrawRef
    // One declaration and nothing to tell apart: the old lenient call.
    if (alts.length === 1 && !recvType && (!method || (fn.method && !builtinRecv))) return fn
    let best: FnRef | null = null
    let bestScore = -1
    for (const c of alts) {
      if (method && !c.method) continue
      if (args.length > c.params.length) continue
      let score = 0
      for (const k in named) if (!c.params.includes(k)) score = -1
      for (let i = args.length; i < c.params.length && score >= 0; i++)
        if (!c.defaults?.[i] && !(c.params[i] in named)) score = -1
      // An na receiver whose declared type is known must match it.
      if (recvType && isNa(args[0]) && c.types?.[0] && c.types[0] !== recvType) score = -1
      for (let i = 0; i < args.length && score >= 0; i++) {
        const t = typeScore(args[i], c.types?.[i])
        score = t < 0 ? -1 : score + t
      }
      if (score > bestScore) {
        best = c
        bestScore = score
      }
    }
    return best
  }
  /** The declared type of field `name` on `obj`'s type, when it is a user type. */
  function fieldType(obj: Val, name: string): string | undefined {
    if (!(obj instanceof PineObj)) return undefined
    return types.get(obj.type)?.find((fd) => fd.name === name)?.type
  }
  /** `a` / `a.b.c`: re-reading it has no side effects. */
  function plainPath(x: Expr): boolean {
    return x.k === 'id' || (x.k === 'get' && plainPath(x.e))
  }
  /** Run built-in `f` for call node `e`, with `recv` (a method's receiver) first. */
  function invoke(
    e: Extract<Expr, { k: 'call' }>,
    f: string,
    recv: Val | typeof UNHANDLED,
    pre?: Val[],
  ): Val {
    // input.int/float/bool/string/color/…: constant for the whole run, so a call site is
    // evaluated once (scripts with many settings paid for every input on every bar).
    // input() and input.source() can return a series (close), so they always run.
    const memoInput = recv === UNHANDLED && f.startsWith('input.') && f !== 'input.source'
    if (memoInput && inputMemo.has(e.id)) return inputMemo.get(e.id)!
    const given = pre ?? e.args.map(evalExpr)
    const args = recv !== UNHANDLED ? [recv, ...given] : given
    const named: Record<string, Val> = {}
    for (const k in e.named) named[k] = evalExpr(e.named[k])
    let r: Val | typeof UNHANDLED
    try {
      r = callBuiltin(e, args, named, f)
    } catch (err) {
      // A slip inside a built-in (bad argument types) still names the call.
      if (err instanceof PineError) throw err
      throw new PineError(
        `${e.f}: ${err instanceof Error ? err.message : String(err)}`,
        e.line,
        e.col,
      )
    }
    if (r === UNHANDLED) {
      const known = [
        ...OTHER_FNS,
        ...ARRAY_FNS,
        ...Object.keys(T).map((k) => 'ta.' + k),
        ...Object.keys(M).map((k) => 'math.' + k),
        ...fns.keys(),
      ]
      throw new PineError(
        `Unsupported function '${e.f}'` + hint(didYouMean(e.f, known)),
        e.line,
        e.col,
      )
    }
    if (memoInput) inputMemo.set(e.id, r)
    return r
  }
  /** Call `fn`; `pre` are leading arguments (a method's receiver) or, with `all`, every positional one. */
  function callUser(fn: FnRef, node: Extract<Expr, { k: 'call' }>, pre: Val[] = [], all = false): Val {
    if (depth > 64) throw new PineError(`Function '${fn.name}' calls itself too deeply`, node.line)
    const args: Val[] = all ? pre.slice() : pre.concat(node.args.map(evalExpr))
    for (const k in node.named) {
      const i = fn.params.indexOf(k)
      if (i < 0) throw new PineError(`'${fn.name}' has no parameter '${k}'`, node.line, node.col)
      args[i] = evalExpr(node.named[k])
    }
    fn.defaults?.forEach((d, i) => {
      if (d && args[i] === undefined) args[i] = evalExpr(d)
    })
    const saveScope = localScope
    const savePath = scopePath
    scopePath = `${scopePath}${loopIter}/${node.id}`
    // Scopes hang off their caller's scope: keyed by the whole path string,
    // every call hashed a long, freshly built key.
    const parent = saveScope ?? globals
    let kids = scopeKids.get(parent)
    if (!kids) {
      kids = new Map()
      scopeKids.set(parent, kids)
    }
    const kidKey = loopIter + '/' + node.id
    let scope = kids.get(kidKey)
    if (!scope) {
      scope = new Map()
      kids.set(kidKey, scope)
    } else {
      // A function's locals carry forward to the bars since its last call
      // here (done on entry: walking every scope on every bar was quadratic
      // for scripts that call functions inside loops).
      const lb = scopeBar.get(scope)!
      if (lb < bar)
        for (const arr of scope.values()) {
          const v = arr[lb]
          if (v !== undefined) for (let k = lb + 1; k <= bar; k++) if (arr[k] === undefined) arr[k] = v
        }
    }
    scopeBar.set(scope, bar)
    localScope = scope
    fn.params.forEach((p, i) => store(scope!, p, args[i] ?? NA))
    let ret: Val = NA
    depth++
    try {
      for (const s of fn.body) ret = exec(s)
    } finally {
      depth--
      localScope = saveScope
      scopePath = savePath
    }
    return ret
  }
  function exec(s: Stmt): Val {
    const saveLine = curLine
    curLine = s.line
    try {
      return execInner(s)
    } catch (err) {
      // An engine slip (a JS TypeError, say) still points at the statement.
      if (err instanceof PineError || err === BREAK || err === CONTINUE) throw err
      throw new PineError(err instanceof Error ? err.message : String(err), s.line)
    } finally {
      curLine = saveLine
    }
  }
  function execInner(s: Stmt): Val {
    switch (s.k) {
      case 'fn': {
        if (fnOf.has(s)) return NA
        const ref: FnRef = {
          fn: true,
          name: s.name,
          params: s.params,
          defaults: s.defaults,
          method: s.method,
          types: s.types,
          body: s.body,
        }
        fnOf.set(s, ref)
        // Same name again: an overload (libraries declare `push` per element type).
        const prev = fns.get(s.name)
        if (prev) {
          const alts = prev.alts ?? [prev]
          alts.push(ref)
          for (const r of alts) r.alts = alts
        } else fns.set(s.name, ref)
        return NA
      }
      case 'enum':
        if (!enums.has(s.name))
          enums.set(s.name, new Map(s.members.map((m) => [m.key, new PineEnum(s.name, m.key, m.title)])))
        return NA
      case 'import':
        return NA
      case 'type':
        types.set(s.name, s.fields)
        return NA
      case 'break':
        throw BREAK
      case 'continue':
        throw CONTINUE
      case 'switch': {
        const subj = s.subj ? evalExpr(s.subj) : undefined
        for (const c of s.cases) {
          const hit = c.c === null || (s.subj ? valEq(subj, evalExpr(c.c)) : truthy(evalExpr(c.c)))
          if (!hit) continue
          let ret: Val = NA
          for (const st of c.body) ret = exec(st)
          return ret
        }
        return NA
      }
      case 'forin': {
        const coll = evalExpr(s.coll)
        const items =
          coll instanceof PineArray ? coll.items.slice() : Array.isArray(coll) ? coll.slice() : null
        if (!items) {
          if (isNa(coll)) return NA
          throw new PineError('for … in needs an array', s.line)
        }
        let ret: Val = NA
        const m = localScope ?? globals
        const saveIter = loopIter
        try {
          for (let k = 0; k < items.length; k++) {
            if (s.idx) store(m, s.idx, k)
            store(m, s.v, items[k])
            loopIter = `${saveIter}#in${s.line}:${k}`
            const r = loopBody(s.body)
            if (r === BREAK) break
            if (!(r instanceof LoopSignal)) ret = r
          }
        } finally {
          loopIter = saveIter
        }
        return ret
      }
      case 'expr':
        return evalExpr(s.e)
      case 'assign': {
        const m = localScope ?? globals
        if (s.mode === 'var' || s.mode === 'varip') {
          const key = `${localScope ? scopePath : ''}:${s.name}`
          if (!varInit.has(key)) {
            varInit.add(key)
            if (!localScope) varGlobals.add(s.name)
            store(m, s.name, evalExpr(s.e))
          }
          return NA
        }
        const fdot = s.name.indexOf('.')
        if (fdot > 0 && isVar(s.name.slice(0, fdot))) {
          // `p.price := x`: set a field of the object in p.
          const path = pathOf(s.name, fdot).flds.slice()
          path.unshift(pathOf(s.name, fdot).head)
          const fld = path.pop()!
          const o = lookup(path.join('.'), 0, s.line)
          if (!(o instanceof PineObj)) throw new PineError(`Cannot set field '${fld}' of ${isNa(o) ? 'an na object' : "'" + path.join('.') + "'"}`, s.line)
          if (!(fld in o.f)) throw new PineError(`Type '${o.type}' has no field '${fld}'`, s.line)
          o.f[fld] = evalExpr(s.e)
          return NA
        }
        if (s.mode === 'reassign') {
          const target = localScope?.has(s.name) ? localScope : globals
          if (!target.has(s.name))
            throw new PineError(`Cannot use ':=' on undeclared variable '${s.name}'`, s.line)
          const v = evalExpr(s.e)
          store(target, s.name, v)
          return NA
        }
        store(m, s.name, evalExpr(s.e))
        return NA
      }
      case 'tassign': {
        const key = `${localScope ? scopePath : ''}:${s.names.join(',')}`
        if (s.mode === 'var' && varInit.has(key)) return NA
        if (s.mode === 'var') {
          varInit.add(key)
          s.names.forEach((nm) => varInit.add(`${localScope ? scopePath : ''}:${nm}`))
          if (!localScope) s.names.forEach((nm) => varGlobals.add(nm))
        }
        const v = evalExpr(s.e)
        const m = localScope ?? globals
        s.names.forEach((nm, i) => store(m, nm, Array.isArray(v) ? v[i] : NA))
        return NA
      }
      case 'if': {
        let ret: Val = NA
        for (const b of s.branches) {
          if (b.c === null || truthy(evalExpr(b.c))) {
            for (const st of b.body) ret = exec(st)
            break
          }
        }
        return ret
      }
      case 'for': {
        const from = num(evalExpr(s.from))
        const to = num(evalExpr(s.to))
        const step = s.step ? Math.abs(num(evalExpr(s.step))) || 1 : 1
        const dirn = from <= to ? 1 : -1
        let ret: Val = NA
        const m = localScope ?? globals
        const saveIter = loopIter
        let guard = 0
        for (let i = from; dirn > 0 ? i <= to : i >= to; i += step * dirn) {
          if (guard++ > 100000) throw new PineError('Loop ran more than 100000 times', s.line)
          store(m, s.v, i)
          loopIter = `${saveIter}#${s.line}:${guard}`
          const r = loopBody(s.body)
          if (r === BREAK) break
          if (!(r instanceof LoopSignal)) ret = r
        }
        loopIter = saveIter
        return ret
      }
      case 'while': {
        let ret: Val = NA
        let guard = 0
        const saveIter = loopIter
        while (truthy(evalExpr(s.c))) {
          if (guard++ > 100000) throw new PineError('Loop ran more than 100000 times', s.line)
          loopIter = `${saveIter}#w${s.line}:${guard}`
          const r = loopBody(s.body)
          if (r === BREAK) break
          if (!(r instanceof LoopSignal)) ret = r
        }
        loopIter = saveIter
        return ret
      }
    }
  }
  /** One pass of a loop body: its value, or the break / continue that ended it. */
  function loopBody(body: Stmt[]): Val | LoopSignal {
    let ret: Val = NA
    try {
      for (const st of body) ret = exec(st)
    } catch (err) {
      if (err instanceof LoopSignal) return err
      throw err
    }
    return ret
  }
  // `var` values carry forward to the next bar (a function's locals: see callUser).
  const carry = () => {
    if (bar === 0) return
    for (const k of varGlobals) {
      const arr = globals.get(k)
      if (arr && arr[bar] === undefined && arr[bar - 1] !== undefined) arr[bar] = arr[bar - 1]
    }
  }
  for (bar = 0; bar < n; bar++) {
    carry()
    // Orders placed on the previous bar fill before this bar's script runs.
    broker?.beginBar(bar)
    try {
      for (const s of prog) exec(s)
    } catch (err) {
      if (err === BREAK || err === CONTINUE)
        throw new PineError(`'${(err as LoopSignal).loop}' outside a loop`, curLine)
      throw err
    }
    broker?.endBar(bar)
  }
  if (broker) res.strategy = broker.report()
  if (fillsByKey.size)
    res.fills = [...fillsByKey.values()].map((f) =>
      f.colors ? { ...f, colors: Array.from({ length: n }, (_, i) => f.colors![i]) } : f,
    )
  const drawn = drawings.output(candles)
  if (drawn) res.drawings = drawn
  if (secNeeds.size) res.securityNeeds = [...secNeeds.values()]
  if (secKeys.size) res.securityKeys = [...secKeys]
  if (bgcolors) res.bgcolors = Array.from({ length: n }, (_, i) => bgcolors![i])
  if (barcolors) res.barcolors = Array.from({ length: n }, (_, i) => barcolors![i])
  if (alertsByKey.size) res.alertconditions = [...alertsByKey.values()]
  if (candlesByKey.size) res.candles = [...candlesByKey.values()]
  res.plots = [...plotsByKey.values()].map(({ offset, ...p }) => {
    const values: Array<number | null> = new Array(n).fill(null)
    const colors = p.colors ? new Array<string | undefined>(n).fill(undefined) : undefined
    for (let i = 0; i < n; i++) {
      const j = i + offset
      if (j < 0 || j >= n) continue
      const v = p.values[i]
      values[j] = v == null || !Number.isFinite(v) ? null : v
      if (colors) colors[j] = p.colors![i]
    }
    return { ...p, values, colors }
  })
  res.inputs = [...inputKeys.values()]
  return res
}

export { PineError }
