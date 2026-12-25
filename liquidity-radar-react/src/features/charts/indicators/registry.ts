// Indicator catalogue for the price-action chart — the Pro terminal's set
// (core/indicators/registry.ts and the scripts in core/pine/library.ts),
// plus Williams %R and MFI.
//
// `placement: 'overlay'` draws on the price scale; `'pane'` gets its own price
// scale stacked under the candles. Colours come from the palette at render
// time where a theme colour fits, so indicators re-tint with the rest of the app.
import type { CandleFlat } from '../../../services/market'
import type { Series } from './math'
import { tscLines, tscSignals } from '../../../services/tscMath.ts'
import {
  FIB_RATIOS,
  PATTERN_KINDS,
  PATTERN_LABELS,
  aroon,
  atr,
  autoTrendlines,
  coppock,
  dpo,
  elderRay,
  linregChannel,
  massIndex,
  autoFib,
  chandelier,
  chartPatterns,
  fisher,
  kst,
  patternSeries,
  pivotPoints,
  zigzag,
  zigzagLine,
  awesome,
  bollinger,
  bollingerPctB,
  bollingerWidth,
  cci,
  choppiness,
  cmf,
  cmo,
  crosses,
  dmi,
  donchian,
  ema,
  histVol,
  hma,
  ichimoku,
  keltner,
  vwapBands,
  linreg,
  macd,
  mfi,
  momentum,
  obv,
  pivots,
  psar,
  rma,
  roc,
  rsi,
  sma,
  stochRsi,
  stochastic,
  supertrend,
  trix,
  tsi,
  ultimate,
  vortex,
  vwma,
  williamsR,
  wma,
  zscore,
} from './math.ts'
import {
  SESSIONS,
  boxSlots,
  equalLevels,
  eqSeries,
  fairValueGaps,
  latestZones,
  premiumDiscount,
  sessionSeries,
  structure,
} from './smc.ts'
import {
  MA_KINDS,
  RATING_TEXTS,
  accDist,
  alignExt,
  alligator,
  alma,
  autoPitchfork,
  balanceOfPower,
  bbTrend,
  chaikinOsc,
  chandeKroll,
  chopZone,
  connorsRsi,
  cvd,
  dema,
  easeOfMovement,
  elderForce,
  envelopes,
  fractals,
  klinger,
  maOf,
  mcginley,
  median,
  netVolume,
  ppo,
  pvt,
  rvi,
  smi,
  smiErgodic,
  technicalRatings,
  tema,
  trendStrength,
  upDownVolume,
  vixFix,
  volumeOsc,
  vwapAnchored,
  woodiesCci,
} from './mathExtra.ts'
import type { ExtData } from './mathExtra'
import { CANDLE_LABELS, CANDLE_TREND_RULES, candlePatterns } from './candlePatterns.ts'

/** TSC indicator: the "Show grades" choices and the minimum grade of each. */
const TSC_SHOW = ['100% only', '100% and 50%', 'All (incl. weak)']
const TSC_MIN = [100, 50, 1]
const TSC_TEXTS = ['WEAK', '50%', '100%']
/** Series per side for the candle lines (neighbouring signals take turns). */
const TSC_SLOTS = 4
const tscLineOutputs = (key: string, label: string, color: string, dim: string): OutputDef[] =>
  Array.from({ length: TSC_SLOTS }, (_, k) => [
    { key: key + 'E' + k, label: label + ' entry line', color, gaps: true, width: 2 },
    { key: key + 'O' + k, label: label + ' normal-bar end', color: dim, gaps: true, width: 1, dashed: true },
  ]).flat()

export type SourceKey = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4' | 'volume'
/**
 * Where a plot shows (Pine's display.*): 'all' (default) everywhere; 'none'
 * nowhere; 'pane' the line only; 'data_window' / 'status_line' only those
 * read-outs, no line; 'price_scale' the line and its axis label.
 */
export type PlotDisplay = 'all' | 'none' | 'pane' | 'data_window' | 'status_line' | 'price_scale'
export type DisplayPlace = 'pane' | 'status_line' | 'data_window' | 'price_scale'
/** Is this output shown at `where`? Unset display = 'all'. */
export function showsIn(out: { display?: PlotDisplay }, where: DisplayPlace): boolean {
  const d = out.display
  if (!d || d === 'all') return true
  if (d === 'none') return false
  // A plot kept only for its axis label still needs its line to hang on.
  if (where === 'pane') return d === 'pane' || d === 'price_scale'
  return d === where
}
/** Value format of an indicator (Pine format.*): counts read as 1.2M, percents get a %. */
export type ValueFormat = 'price' | 'volume' | 'percent'
/** Volume Profile's range choices, by `mode` param value (see ./vprofile). */
export const VP_RANGE_MODES = ['Visible range', 'Session', 'Fixed lookback', 'Periodic', 'Auto anchor']
const VP_PERIODS = ['Day', 'Week', 'Month']
const VP_ANCHORS = ['Highest high', 'Lowest low', 'Largest volume']

export const SOURCES: Array<{ key: SourceKey; label: string }> = [
  { key: 'close', label: 'Close' },
  { key: 'open', label: 'Open' },
  { key: 'high', label: 'High' },
  { key: 'low', label: 'Low' },
  { key: 'hl2', label: 'HL/2' },
  { key: 'hlc3', label: 'HLC/3' },
  { key: 'ohlc4', label: 'OHLC/4' },
  { key: 'volume', label: 'Volume' },
]

export interface ParamDef {
  key: string
  label: string
  default: number
  min: number
  max: number
  step: number
  /** A choice rather than a number: the value is an index into these. */
  options?: string[]
}
export interface OutputDef {
  key: string
  label: string
  color: string
  /**
   * line (default) · histogram · dots (points, no line) · step (stepped line)
   * · cloud (fill between the outputs named in `between`, drawn by a custom
   * series) · signal (a marker at each bar the series has a value).
   */
  kind?: 'line' | 'histogram' | 'dots' | 'step' | 'cloud' | 'signal' | 'vprofile' | 'candles'
  /** Dashed, for band edges. */
  dashed?: boolean
  /** histogram: tint by sign (default) or by bar-to-bar slope. */
  colorBy?: 'sign' | 'slope'
  /** cloud: the two outputs to fill between; `color` when the first is above. */
  between?: [string, string]
  /** cloud: fill when the second output is above the first. */
  colorDown?: string
  /** signal: marker placement relative to the series value. */
  marker?: { shape: 'arrowUp' | 'arrowDown' | 'circle'; position: 'aboveBar' | 'belowBar' }
  /** line width in px (default 2, 1 when dashed). */
  width?: number
  /** Null bars break the line (whitespace) instead of being skipped, so one
   *  series can draw separate segments: pivot periods, pattern outlines. */
  gaps?: boolean
  /** Where the output shows (see PlotDisplay); unset = everywhere. */
  display?: PlotDisplay
  /** Price-pane line that still shows its value (and label) on the axis. */
  axisLabel?: boolean
  /** signal: marker text read per bar from another (undrawn) output of the
   *  compute result, as an index into `texts`. */
  labelFrom?: { key: string; texts: string[] }
  /** Per-bar colour overriding `color` (Pine plots coloured by condition). */
  colors?: Array<string | undefined>
  /** candles: the bars to draw (Pine plotcandle / plotbar); the series value is the close. */
  ohlc?: Array<{ o: number; h: number; l: number; c: number } | null>
  /** signal: individual markers (Pine plotshape) instead of one per value. */
  markers?: Array<{
    i: number
    /** Bar open time (ms), when set: placed by time rather than index. */
    t?: number
    shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square'
    position: 'aboveBar' | 'belowBar'
    color: string
    text?: string
  }>
}
/** Outputs that hold a plain value per bar — legend rows and valid sources. */
export const valueOutputs = (def: IndicatorDef): OutputDef[] =>
  def.outputs.filter((o) => o.kind !== 'cloud' && o.kind !== 'signal' && o.kind !== 'vprofile')
export interface IndicatorDef {
  id: string
  name: string
  group: 'Moving averages' | 'Bands & channels' | 'Trend' | 'Oscillators' | 'Volatility' | 'Volume' | 'Price action'
  params: ParamDef[]
  outputs: OutputDef[]
  placement: 'overlay' | 'pane'
  /** Horizontal guides drawn in the indicator's own pane. */
  guides?: number[]
  /** Styled horizontal lines (Pine hline), drawn as price lines. */
  hlines?: Array<{
    price: number
    color: string
    title: string
    style: 'solid' | 'dashed' | 'dotted'
  }>
  /** true when the indicator reads a configurable price source. */
  sourced: boolean
  /** Decimals for the legend, data window and axis (Pine indicator(precision=)); unset = fitted. */
  precision?: number
  /** How values read (Pine indicator(format=)); unset = price. */
  format?: ValueFormat
  /** No higher-timeframe input: drawings tied to the chart's own bars
   *  (ZigZag turns, patterns, trendlines, the volume profile). */
  noMtf?: boolean
  /** An external series this indicator reads (./extFeed): 'oi' = open interest. */
  ext?: 'oi'
  compute(src: number[], candles: CandleFlat[], p: Record<string, number>, ext?: ExtData): Record<string, Series>
}

const L = (key: string, label: string, def: number, min = 1, max = 500): ParamDef => ({
  key,
  label,
  default: def,
  min,
  max,
  step: 1,
})
const M = (key: string, label: string, def: number, min = 0.5, max = 10): ParamDef => ({
  key,
  label,
  default: def,
  min,
  max,
  step: 0.1,
})
const F = (key: string, label: string, def: number, min: number, max: number, step: number) => ({
  key,
  label,
  default: def,
  min,
  max,
  step,
})
const RIBBON = [
  '#90CAF9',
  '#7DBDF7',
  '#6AB0F5',
  '#57A3F3',
  '#4496F0',
  '#3189EE',
  '#1E7CEC',
  '#0B6FEA',
]

/** Sessions indicator: fill, high/low lines and label colours per session. */
const SESSION_COLORS: Record<string, [string, string]> = {
  as: ['rgba(171,71,188,.10)', 'rgba(171,71,188,.75)'],
  ld: ['rgba(41,98,255,.10)', 'rgba(41,98,255,.75)'],
  ny: ['rgba(255,152,0,.10)', 'rgba(255,152,0,.8)'],
  lk: ['rgba(0,188,212,.12)', 'rgba(0,188,212,.8)'],
  nk: ['rgba(242,54,69,.10)', 'rgba(242,54,69,.75)'],
}
const ON_OFF = ['Off', 'On']
const sessionOutputs = (): OutputDef[] =>
  SESSIONS.flatMap((s) => {
    const [fill, line] = SESSION_COLORS[s.key]
    return [
      { key: s.key + 'F', label: s.label + ' box', color: fill, kind: 'cloud', between: [s.key + 'H', s.key + 'L'] },
      { key: s.key + 'H', label: s.label + ' high', color: line, gaps: true, width: 1, dashed: true },
      { key: s.key + 'L', label: s.label + ' low', color: line, gaps: true, width: 1, dashed: true },
      {
        key: s.key + 'T',
        label: s.label + ' label',
        color: line,
        kind: 'signal',
        marker: { shape: 'circle', position: 'aboveBar' },
        labelFrom: { key: 'lbl', texts: [s.label] },
      },
    ] as OutputDef[]
  })

/** Smart-money boxes: series slots per side (the per-side count's maximum). */
const SMC_SLOTS = 6
const smcBoxes = (key: string, label: string, color: string): OutputDef[] =>
  Array.from({ length: SMC_SLOTS }, (_, s) => ({
    key: key + s,
    label: label + ' ' + (s + 1),
    color,
    kind: 'cloud' as const,
    between: [key + 'T' + s, key + 'B' + s] as [string, string],
  }))

/** Auto Fib levels, 0 → 1, in TradingView's default colours. */
const FIB_COLORS = ['#787B86', '#F23645', '#FF9800', '#4CAF50', '#089981', '#00BCD4', '#787B86']

export const INDICATORS: IndicatorDef[] = [
  {
    id: 'sma',
    name: 'SMA',
    group: 'Moving averages',
    params: [L('length', 'Length', 20)],
    outputs: [{ key: 'v', label: 'SMA', color: '#64B5F6' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: sma(s, p.length) }),
  },
  {
    id: 'ema',
    name: 'EMA',
    group: 'Moving averages',
    params: [L('length', 'Length', 20)],
    outputs: [{ key: 'v', label: 'EMA', color: '#FFD54F' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: ema(s, p.length) }),
  },
  {
    id: 'wma',
    name: 'WMA',
    group: 'Moving averages',
    params: [L('length', 'Length', 20)],
    outputs: [{ key: 'v', label: 'WMA', color: '#C084FC' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: wma(s, p.length) }),
  },
  {
    id: 'vwap',
    name: 'VWAP (anchored)',
    group: 'Moving averages',
    params: [
      {
        ...L('anchor', 'Anchor', 1, 1, 7),
        options: ['', 'Session', 'Week', 'Month', 'Quarter', 'Year', 'Decade', 'Bar (date below)'],
      },
      // A date as a plain number so the settings panel can take it: 20251201.
      L('date', 'Anchor date (YYYYMMDD)', 0, 0, 21000000),
      M('bands', 'Bands (σ, 0 = off)', 0, 0, 4),
    ],
    outputs: [
      { key: 'v', label: 'VWAP', color: '#FF5252' },
      { key: 'u', label: 'Upper', color: 'rgba(255,82,82,.55)', dashed: true },
      { key: 'l', label: 'Lower', color: 'rgba(255,82,82,.55)', dashed: true },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) =>
      (p.anchor ?? 1) <= 3
        ? vwapBands(c, p.anchor ?? 1, p.bands ?? 0)
        : vwapAnchored(c, p.anchor, p.bands ?? 0, p.date ?? 0),
  },
  {
    id: 'bb',
    name: 'Bollinger Bands',
    group: 'Bands & channels',
    params: [L('length', 'Length', 20), M('mult', 'Std dev', 2, 0.5, 5)],
    outputs: [
      { key: 'u', label: 'Upper', color: '#B388FF', dashed: true },
      { key: 'm', label: 'Basis', color: 'rgba(179,136,255,.55)' },
      { key: 'l', label: 'Lower', color: '#B388FF', dashed: true },
    ],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => {
      const b = bollinger(s, p.length, p.mult)
      return { u: b.upper, m: b.mid, l: b.lower }
    },
  },
  {
    id: 'keltner',
    name: 'Keltner Channels',
    group: 'Bands & channels',
    params: [L('length', 'Length', 20), M('mult', 'Multiplier', 2, 0.5, 5), L('atr', 'ATR length', 10)],
    outputs: [
      { key: 'u', label: 'Upper', color: '#5BA8F5', dashed: true },
      { key: 'm', label: 'Mid', color: 'rgba(91,168,245,.5)' },
      { key: 'l', label: 'Lower', color: '#5BA8F5', dashed: true },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => {
      const k = keltner(c, p.length, p.mult, p.atr ?? 10)
      return { u: k.upper, m: k.mid, l: k.lower }
    },
  },
  {
    id: 'supertrend',
    name: 'Supertrend',
    group: 'Bands & channels',
    params: [L('length', 'ATR length', 10), M('mult', 'Multiplier', 3, 0.5, 10)],
    outputs: [{ key: 'v', label: 'Supertrend', color: '#34C38F' }],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => ({ v: supertrend(c, p.length, p.mult).line }),
  },
  {
    id: 'rsi',
    name: 'RSI',
    group: 'Oscillators',
    params: [L('length', 'Length', 14)],
    outputs: [{ key: 'v', label: 'RSI', color: '#B388FF' }],
    placement: 'pane',
    guides: [30, 70],
    sourced: true,
    compute: (s, _c, p) => ({ v: rsi(s, p.length) }),
  },
  {
    id: 'macd',
    name: 'MACD',
    group: 'Oscillators',
    params: [L('fast', 'Fast', 12), L('slow', 'Slow', 26), L('signal', 'Signal', 9)],
    outputs: [
      { key: 'h', label: 'Histogram', color: 'rgba(52,195,143,.6)', kind: 'histogram' },
      { key: 'm', label: 'MACD', color: '#00E5FF' },
      { key: 's', label: 'Signal', color: '#FFD54F' },
    ],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => {
      const m = macd(s, p.fast, p.slow, p.signal)
      return { h: m.hist, m: m.line, s: m.signal }
    },
  },
  {
    id: 'stoch',
    name: 'Stochastic',
    group: 'Oscillators',
    params: [L('k', '%K', 14), L('d', '%D', 3)],
    outputs: [
      { key: 'k', label: '%K', color: '#5BA8F5' },
      { key: 'd', label: '%D', color: '#FFD54F' },
    ],
    placement: 'pane',
    guides: [20, 80],
    sourced: false,
    compute: (_s, c, p) => {
      const st = stochastic(c, p.k, p.d)
      return { k: st.k, d: st.d }
    },
  },
  {
    id: 'cci',
    name: 'CCI',
    group: 'Oscillators',
    params: [L('length', 'Length', 20)],
    outputs: [{ key: 'v', label: 'CCI', color: '#C084FC' }],
    placement: 'pane',
    guides: [-100, 100],
    sourced: false,
    compute: (_s, c, p) => ({ v: cci(c, p.length) }),
  },
  {
    id: 'willr',
    name: 'Williams %R',
    group: 'Oscillators',
    params: [L('length', 'Length', 14)],
    outputs: [{ key: 'v', label: '%R', color: '#F0A04B' }],
    placement: 'pane',
    guides: [-80, -20],
    sourced: false,
    compute: (_s, c, p) => ({ v: williamsR(c, p.length) }),
  },
  {
    id: 'roc',
    name: 'Rate of Change',
    group: 'Oscillators',
    params: [L('length', 'Length', 12)],
    outputs: [{ key: 'v', label: 'ROC', color: '#F0A04B' }],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => ({ v: roc(s, p.length) }),
  },
  {
    id: 'atr',
    name: 'ATR',
    group: 'Oscillators',
    params: [L('length', 'Length', 14)],
    outputs: [{ key: 'v', label: 'ATR', color: '#A7B3C0' }],
    placement: 'pane',
    sourced: false,
    compute: (_s, c, p) => ({ v: atr(c, p.length) }),
  },
  {
    id: 'volume',
    name: 'Volume',
    group: 'Volume',
    params: [],
    outputs: [{ key: 'v', label: 'Volume', color: 'rgba(91,168,245,.5)', kind: 'histogram' }],
    format: 'volume',
    placement: 'pane',
    sourced: false,
    compute: (_s, c) => ({ v: c.map((k) => k.v) }),
  },
  {
    id: 'obv',
    name: 'OBV',
    group: 'Volume',
    params: [],
    outputs: [{ key: 'v', label: 'OBV', color: '#5BA8F5' }],
    format: 'volume',
    placement: 'pane',
    sourced: false,
    compute: (_s, c) => ({ v: obv(c) }),
  },
  {
    id: 'mfi',
    name: 'Money Flow Index',
    group: 'Volume',
    params: [L('length', 'Length', 14)],
    outputs: [{ key: 'v', label: 'MFI', color: '#34C38F' }],
    placement: 'pane',
    guides: [20, 80],
    sourced: false,
    compute: (_s, c, p) => ({ v: mfi(c, p.length) }),
  },

  // ------------------------------------------------ Pro library, natively
  {
    id: 'hma',
    name: 'Hull MA',
    group: 'Moving averages',
    params: [L('length', 'Length', 20)],
    outputs: [{ key: 'v', label: 'HMA', color: '#4DD0E1' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: hma(s, p.length) }),
  },
  {
    id: 'vwma',
    name: 'VWMA',
    group: 'Moving averages',
    params: [L('length', 'Length', 20)],
    outputs: [{ key: 'v', label: 'VWMA', color: '#FF8A65' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, c, p) => ({ v: vwma(s, c, p.length) }),
  },
  {
    id: 'rma',
    name: 'RMA (SMMA)',
    group: 'Moving averages',
    params: [L('length', 'Length', 14)],
    outputs: [{ key: 'v', label: 'RMA', color: '#AED581' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: rma(s, p.length) }),
  },
  {
    // TradingView's MA Ribbon: one MA type, eight lengths (the old EMA
    // Ribbon's 20 + 5·k defaults; a length of 0 leaves that line out).
    id: 'ribbon',
    name: 'MA Ribbon',
    group: 'Moving averages',
    params: [
      { key: 'kind', label: 'MA type', default: 1, min: 0, max: MA_KINDS.length - 1, step: 1, options: MA_KINDS },
      ...RIBBON.map((_, i) => L('l' + i, 'Length ' + (i + 1), 20 + i * 5, 0, 1000)),
    ],
    outputs: RIBBON.map((color, i) => ({ key: 'e' + i, label: 'MA ' + (i + 1), color })),
    placement: 'overlay',
    sourced: true,
    compute: (s, c, p) => {
      const out: Record<string, Series> = {}
      RIBBON.forEach((_, i) => {
        const len = p['l' + i] ?? 20 + i * 5
        out['e' + i] = len > 0 ? maOf(p.kind ?? 1, s, c, len) : Array(s.length).fill(null)
      })
      return out
    },
  },
  {
    id: 'linreg',
    name: 'Linear Regression',
    group: 'Moving averages',
    params: [L('length', 'Length', 50, 2)],
    outputs: [{ key: 'v', label: 'LinReg', color: '#5BA8F5' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: linreg(s, p.length) }),
  },
  {
    id: 'emacross',
    name: 'EMA Cross (signals)',
    group: 'Moving averages',
    params: [L('short', 'Short', 9), L('long', 'Long', 21)],
    outputs: [
      { key: 's', label: 'Short', color: '#34C38F' },
      { key: 'l', label: 'Long', color: '#FF5252' },
      {
        key: 'up',
        label: 'Golden cross',
        color: '#00E676',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
      },
      {
        key: 'dn',
        label: 'Death cross',
        color: '#FF1744',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
      },
    ],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => {
      const sh = ema(s, p.short)
      const lo = ema(s, p.long)
      const x = crosses(sh, lo)
      // Markers sit on the short EMA, so they follow it into whichever pane
      // the source lives in.
      return {
        s: sh,
        l: lo,
        up: sh.map((v, i) => (x.up[i] ? v : null)),
        dn: sh.map((v, i) => (x.down[i] ? v : null)),
      }
    },
  },
  {
    id: 'donchian',
    name: 'Donchian Channels',
    group: 'Bands & channels',
    params: [L('length', 'Length', 20)],
    outputs: [
      { key: 'u', label: 'Upper', color: '#5BA8F5' },
      { key: 'm', label: 'Basis', color: '#F0A04B' },
      { key: 'l', label: 'Lower', color: '#5BA8F5' },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => {
      const d = donchian(c, p.length)
      return { u: d.upper, m: d.mid, l: d.lower }
    },
  },
  {
    id: 'ichimoku',
    name: 'Ichimoku Cloud',
    group: 'Trend',
    params: [
      L('conv', 'Conversion', 9),
      L('base', 'Base', 26),
      L('spanB', 'Span B', 52),
      L('disp', 'Displacement', 26, 1, 200),
    ],
    outputs: [
      {
        key: 'cloud',
        label: 'Cloud',
        color: 'rgba(52,195,143,.16)',
        colorDown: 'rgba(255,82,82,.16)',
        kind: 'cloud',
        between: ['a', 'b'],
      },
      { key: 'conv', label: 'Conversion', color: '#5BA8F5' },
      { key: 'base', label: 'Base', color: '#FF5252' },
      { key: 'a', label: 'Span A', color: 'rgba(52,195,143,.8)' },
      { key: 'b', label: 'Span B', color: 'rgba(255,82,82,.8)' },
      { key: 'lag', label: 'Lagging', color: 'rgba(167,179,192,.7)', dashed: true },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => {
      const k = ichimoku(c, p.conv, p.base, p.spanB, p.disp)
      return { conv: k.conversion, base: k.base, a: k.spanA, b: k.spanB, lag: k.lagging }
    },
  },
  {
    id: 'psar',
    name: 'Parabolic SAR',
    group: 'Trend',
    params: [
      F('start', 'Start', 0.02, 0.001, 1, 0.001),
      F('inc', 'Increment', 0.02, 0.001, 1, 0.001),
      F('max', 'Max', 0.2, 0.01, 1, 0.01),
    ],
    outputs: [{ key: 'v', label: 'SAR', color: '#5BA8F5', kind: 'dots' }],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => ({ v: psar(c, p.start, p.inc, p.max) }),
  },
  {
    id: 'pivots',
    name: 'Pivot High/Low',
    group: 'Trend',
    params: [L('left', 'Left bars', 5, 1, 100), L('right', 'Right bars', 5, 1, 100)],
    outputs: [
      { key: 'lh', label: 'Last high', color: 'rgba(255,82,82,.6)', kind: 'step' },
      { key: 'll', label: 'Last low', color: 'rgba(52,195,143,.6)', kind: 'step' },
      {
        key: 'ph',
        label: 'Pivot high',
        color: '#FF5252',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
      },
      {
        key: 'pl',
        label: 'Pivot low',
        color: '#34C38F',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
      },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => {
      const pv = pivots(c, p.left, p.right)
      return { lh: pv.lastHigh, ll: pv.lastLow, ph: pv.high, pl: pv.low }
    },
  },
  {
    id: 'pivotpts',
    name: 'Pivot Points',
    group: 'Trend',
    params: [
      { ...L('kind', 'Type', 1, 1, 4), options: ['', 'Traditional', 'Fibonacci', 'Woodie', 'Camarilla'] },
      { ...L('anchor', 'Period', 1, 1, 3), options: ['', 'Daily', 'Weekly', 'Monthly'] },
    ],
    outputs: [
      { key: 'p', label: 'P', color: '#F0A04B', gaps: true, width: 1 },
      { key: 'r1', label: 'R1', color: 'rgba(255,82,82,.8)', gaps: true, width: 1 },
      { key: 'r2', label: 'R2', color: 'rgba(255,82,82,.65)', gaps: true, width: 1 },
      { key: 'r3', label: 'R3', color: 'rgba(255,82,82,.5)', gaps: true, width: 1 },
      { key: 'r4', label: 'R4', color: 'rgba(255,82,82,.4)', gaps: true, width: 1 },
      { key: 's1', label: 'S1', color: 'rgba(52,195,143,.8)', gaps: true, width: 1 },
      { key: 's2', label: 'S2', color: 'rgba(52,195,143,.65)', gaps: true, width: 1 },
      { key: 's3', label: 'S3', color: 'rgba(52,195,143,.5)', gaps: true, width: 1 },
      { key: 's4', label: 'S4', color: 'rgba(52,195,143,.4)', gaps: true, width: 1 },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => pivotPoints(c, p.kind ?? 1, p.anchor ?? 1),
  },
  {
    id: 'adx',
    name: 'ADX / DMI',
    group: 'Trend',
    params: [L('len', 'DI length', 14), L('adx', 'ADX smoothing', 14, 1, 100)],
    outputs: [
      { key: 'adx', label: 'ADX', color: '#FF5252' },
      { key: 'p', label: '+DI', color: '#5BA8F5' },
      { key: 'm', label: '−DI', color: '#F0A04B' },
    ],
    placement: 'pane',
    guides: [25],
    sourced: false,
    compute: (_s, c, p) => {
      const d = dmi(c, p.len, p.adx)
      return { adx: d.adx, p: d.plus, m: d.minus }
    },
  },
  {
    id: 'aroon',
    name: 'Aroon',
    group: 'Trend',
    params: [L('length', 'Length', 14)],
    outputs: [
      { key: 'u', label: 'Up', color: '#F0A04B' },
      { key: 'd', label: 'Down', color: '#5BA8F5' },
    ],
    placement: 'pane',
    guides: [30, 70],
    sourced: false,
    compute: (_s, c, p) => {
      const a = aroon(c, p.length)
      return { u: a.up, d: a.down }
    },
  },
  {
    id: 'vortex',
    name: 'Vortex',
    group: 'Trend',
    params: [L('length', 'Period', 14, 2)],
    outputs: [
      { key: 'p', label: 'VI+', color: '#5BA8F5' },
      { key: 'm', label: 'VI−', color: '#FF5252' },
    ],
    placement: 'pane',
    guides: [1],
    sourced: false,
    compute: (_s, c, p) => {
      const v = vortex(c, p.length)
      return { p: v.plus, m: v.minus }
    },
  },
  {
    id: 'stochrsi',
    name: 'Stoch RSI',
    group: 'Oscillators',
    params: [
      L('k', 'K', 3, 1, 100),
      L('d', 'D', 3, 1, 100),
      L('rsi', 'RSI length', 14),
      L('stoch', 'Stoch length', 14),
    ],
    outputs: [
      { key: 'k', label: 'K', color: '#5BA8F5' },
      { key: 'd', label: 'D', color: '#F0A04B' },
    ],
    placement: 'pane',
    guides: [20, 80],
    sourced: true,
    compute: (s, _c, p) => {
      const st = stochRsi(s, p.rsi, p.stoch, p.k, p.d)
      return { k: st.k, d: st.d }
    },
  },
  {
    id: 'ao',
    name: 'Awesome Oscillator',
    group: 'Oscillators',
    params: [],
    outputs: [
      { key: 'v', label: 'AO', color: 'rgba(52,195,143,.6)', kind: 'histogram', colorBy: 'slope' },
    ],
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c) => ({ v: awesome(c) }),
  },
  {
    id: 'mom',
    name: 'Momentum',
    group: 'Oscillators',
    params: [L('length', 'Length', 10)],
    outputs: [{ key: 'v', label: 'MOM', color: '#5BA8F5' }],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => ({ v: momentum(s, p.length) }),
  },
  {
    id: 'trix',
    name: 'TRIX',
    group: 'Oscillators',
    params: [L('length', 'Length', 18)],
    outputs: [{ key: 'v', label: 'TRIX', color: '#FF5252' }],
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => ({ v: trix(c, p.length) }),
  },
  {
    id: 'uo',
    name: 'Ultimate Oscillator',
    group: 'Oscillators',
    params: [L('fast', 'Fast', 7), L('mid', 'Middle', 14), L('slow', 'Slow', 28)],
    outputs: [{ key: 'v', label: 'UO', color: '#FF5252' }],
    placement: 'pane',
    guides: [30, 70],
    sourced: false,
    compute: (_s, c, p) => ({ v: ultimate(c, p.fast, p.mid, p.slow) }),
  },
  {
    id: 'cmo',
    name: 'Chande Momentum',
    group: 'Oscillators',
    params: [L('length', 'Length', 9)],
    outputs: [{ key: 'v', label: 'CMO', color: '#5BA8F5' }],
    placement: 'pane',
    guides: [-50, 50],
    sourced: true,
    compute: (s, _c, p) => ({ v: cmo(s, p.length) }),
  },
  {
    id: 'tsi',
    name: 'True Strength Index',
    group: 'Oscillators',
    params: [L('long', 'Long', 25), L('short', 'Short', 13), L('signal', 'Signal', 13)],
    outputs: [
      { key: 'v', label: 'TSI', color: '#5BA8F5' },
      { key: 's', label: 'Signal', color: '#FF5252' },
    ],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => {
      const t = tsi(s, p.short, p.long, p.signal)
      return { v: t.line, s: t.signal }
    },
  },
  {
    id: 'zscore',
    name: 'Z-Score',
    group: 'Oscillators',
    params: [L('length', 'Length', 20, 2)],
    outputs: [{ key: 'v', label: 'Z', color: '#5BA8F5' }],
    placement: 'pane',
    guides: [-2, 0, 2],
    sourced: true,
    compute: (s, _c, p) => ({ v: zscore(s, p.length) }),
  },
  {
    id: 'bbpct',
    name: 'Bollinger %B',
    group: 'Volatility',
    params: [L('length', 'Length', 20), M('mult', 'Std dev', 2, 0.5, 5)],
    outputs: [{ key: 'v', label: '%B', color: '#26A69A' }],
    placement: 'pane',
    guides: [0, 1],
    sourced: true,
    compute: (s, _c, p) => ({ v: bollingerPctB(s, p.length, p.mult) }),
  },
  {
    id: 'bbw',
    name: 'Bollinger Bandwidth',
    group: 'Volatility',
    params: [L('length', 'Length', 20), M('mult', 'Std dev', 2, 0.5, 5)],
    outputs: [{ key: 'v', label: 'BBW', color: '#26A69A' }],
    placement: 'pane',
    sourced: true,
    compute: (s, _c, p) => ({ v: bollingerWidth(s, p.length, p.mult) }),
  },
  {
    id: 'chop',
    name: 'Choppiness Index',
    group: 'Volatility',
    params: [L('length', 'Length', 14, 2)],
    outputs: [{ key: 'v', label: 'CHOP', color: '#5BA8F5' }],
    placement: 'pane',
    guides: [38.2, 61.8],
    sourced: false,
    compute: (_s, c, p) => ({ v: choppiness(c, p.length) }),
  },
  {
    id: 'hv',
    name: 'Historical Volatility',
    group: 'Volatility',
    params: [L('length', 'Length', 10, 2), L('annual', 'Periods / year', 365, 1, 600000)],
    outputs: [{ key: 'v', label: 'HV', color: '#5BA8F5' }],
    placement: 'pane',
    sourced: false,
    compute: (_s, c, p) => ({ v: histVol(c, p.length, p.annual) }),
  },
  {
    id: 'cmf',
    name: 'Chaikin Money Flow',
    group: 'Volume',
    params: [L('length', 'Length', 20)],
    outputs: [{ key: 'v', label: 'CMF', color: '#34C38F' }],
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => ({ v: cmf(c, p.length) }),
  },
  {
    id: 'zigzag',
    name: 'ZigZag',
    group: 'Trend',
    params: [M('dev', 'Deviation %', 5, 0.1, 50), L('depth', 'Depth', 10, 1, 200)],
    outputs: [{ key: 'v', label: 'ZigZag', color: '#F0A04B' }],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => ({ v: zigzagLine(c, p.dev, p.depth) }),
  },
  {
    id: 'autofib',
    name: 'Auto Fib Retracement',
    group: 'Trend',
    params: [M('dev', 'Deviation %', 5, 0.1, 50), L('depth', 'Depth', 10, 1, 200)],
    // One horizontal line per ratio, from the swing's first pivot onward.
    outputs: FIB_RATIOS.map((r, k) => ({
      key: 'f' + k,
      label: String(r),
      color: FIB_COLORS[k],
      width: 1,
      axisLabel: true,
    })),
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => {
      const out: Record<string, Series> = {}
      autoFib(c, p.dev, p.depth).series.forEach((s, k) => (out['f' + k] = s))
      return out
    },
  },
  {
    id: 'chandelier',
    name: 'Chandelier Exit',
    group: 'Bands & channels',
    params: [L('length', 'ATR period', 22), M('mult', 'ATR multiplier', 3, 0.5, 10)],
    outputs: [
      { key: 'l', label: 'Long stop', color: '#34C38F', kind: 'step', width: 1 },
      { key: 's', label: 'Short stop', color: '#FF5252', kind: 'step', width: 1 },
      {
        key: 'buy',
        label: 'Buy',
        color: '#00E676',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
      },
      {
        key: 'sell',
        label: 'Sell',
        color: '#FF1744',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
      },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => {
      const x = chandelier(c, p.length, p.mult)
      return { l: x.long, s: x.short, buy: x.buy, sell: x.sell }
    },
  },
  {
    id: 'fisher',
    name: 'Fisher Transform',
    group: 'Oscillators',
    params: [L('length', 'Length', 9, 2)],
    outputs: [
      { key: 'v', label: 'Fisher', color: '#5BA8F5' },
      { key: 't', label: 'Trigger', color: '#F0A04B', width: 1 },
    ],
    placement: 'pane',
    guides: [-1.5, -0.75, 0, 0.75, 1.5],
    sourced: false,
    compute: (_s, c, p) => {
      const f = fisher(c, p.length)
      return { v: f.fisher, t: f.trigger }
    },
  },
  {
    id: 'kst',
    name: 'Know Sure Thing',
    group: 'Oscillators',
    params: [
      L('r1', 'ROC 1', 10),
      L('r2', 'ROC 2', 15),
      L('r3', 'ROC 3', 20),
      L('r4', 'ROC 4', 30),
      L('s1', 'SMA 1', 10),
      L('s2', 'SMA 2', 10),
      L('s3', 'SMA 3', 10),
      L('s4', 'SMA 4', 15),
      L('sig', 'Signal', 9),
    ],
    outputs: [
      { key: 'v', label: 'KST', color: '#26A69A' },
      { key: 's', label: 'Signal', color: '#FF5252' },
    ],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => {
      const k = kst(s, p.r1, p.r2, p.r3, p.r4, p.s1, p.s2, p.s3, p.s4, p.sig)
      return { v: k.line, s: k.signal }
    },
  },
  {
    id: 'patterns',
    name: 'Auto Chart Patterns',
    group: 'Trend',
    params: [
      M('dev', 'ZigZag deviation %', 3, 0.1, 50),
      L('depth', 'ZigZag depth', 5, 1, 200),
      M('tol', 'Level tolerance %', 1.5, 0.1, 10),
    ],
    // Two slots of two lines (see patternSeries), so neighbouring patterns
    // stay separate outlines; the markers name each pattern.
    outputs: [
      { key: 'a0', label: 'Outline', color: '#F0A04B', gaps: true, width: 2 },
      { key: 'b0', label: 'Neckline', color: 'rgba(240,160,75,.7)', gaps: true, width: 1, dashed: true },
      { key: 'a1', label: 'Outline 2', color: '#F0A04B', gaps: true, width: 2 },
      { key: 'b1', label: 'Neckline 2', color: 'rgba(240,160,75,.7)', gaps: true, width: 1, dashed: true },
      {
        key: 'bull',
        label: 'Bullish pattern',
        color: '#00E676',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
        labelFrom: { key: 'code', texts: PATTERN_LABELS },
      },
      {
        key: 'bear',
        label: 'Bearish pattern',
        color: '#FF1744',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
        labelFrom: { key: 'code', texts: PATTERN_LABELS },
      },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => {
      const pats = chartPatterns(zigzag(c, p.dev, p.depth).pivots, p.tol)
      const [a0, b0, a1, b1] = patternSeries(c.length, pats)
      const bull: Series = Array(c.length).fill(null)
      const bear: Series = Array(c.length).fill(null)
      // `code` is not an output: it only feeds the markers' text.
      const code: Series = Array(c.length).fill(null)
      pats.forEach((x) => {
        ;(x.bullish ? bull : bear)[x.at] = x.bullish ? c[x.at].l : c[x.at].h
        code[x.at] = PATTERN_KINDS.indexOf(x.kind)
      })
      return { a0, b0, a1, b1, bull, bear, code }
    },
  },
  {
    // The owner's MT5 TSC scanner (services/tscMath): outside bars graded
    // 100% / 50% / weak. Every signal draws its candle lines from the normal
    // bar: the entry level (solid) and N's other end (dashed), green for a
    // buy, red for a sell.
    id: 'tsc',
    name: 'TSC Outside Bar (grades)',
    group: 'Trend',
    params: [
      { key: 'min', label: 'Show grades', default: 2, min: 0, max: 2, step: 1, options: TSC_SHOW },
      L('len', 'Line length (bars, 0 = off)', 20, 0, 500),
    ],
    outputs: [
      ...tscLineOutputs('buy', 'Buy', '#00E676', 'rgba(0,230,118,.55)'),
      ...tscLineOutputs('sell', 'Sell', '#FF1744', 'rgba(255,23,68,.55)'),
      {
        key: 'buy',
        label: 'TSC buy (long)',
        color: '#00E676',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
        labelFrom: { key: 'code', texts: TSC_TEXTS },
      },
      {
        key: 'sell',
        label: 'TSC sell (short)',
        color: '#FF1744',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
        labelFrom: { key: 'code', texts: TSC_TEXTS },
      },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => {
      const n = c.length
      const buy: Series = Array(n).fill(null)
      const sell: Series = Array(n).fill(null)
      // `code` only feeds the markers' text (an index into TSC_TEXTS).
      const code: Series = Array(n).fill(null)
      // Closed bars only: the forming bar can still change its grade.
      const hits = tscSignals(c.slice(0, -1), TSC_MIN[p.min] ?? 1)
      for (const h of hits) {
        if (h.side === 'BUY') buy[h.i] = c[h.i].l
        else sell[h.i] = c[h.i].h
        code[h.i] = h.grade === 100 ? 2 : h.grade === 50 ? 1 : 0
      }
      const ln = tscLines(n, hits, p.len ?? 20, TSC_SLOTS)
      const out: Record<string, Series> = { buy, sell, code }
      for (let k = 0; k < TSC_SLOTS; k++) {
        out['buyE' + k] = ln.buyEntry[k]
        out['buyO' + k] = ln.buyOpp[k]
        out['sellE' + k] = ln.sellEntry[k]
        out['sellO' + k] = ln.sellOpp[k]
      }
      return out
    },
  },
  // ---- r4-indicators2
  {
    id: 'vprofile',
    name: 'Volume Profile',
    group: 'Volume',
    params: [
      { key: 'mode', label: 'Range', default: 0, min: 0, max: VP_RANGE_MODES.length - 1, step: 1, options: VP_RANGE_MODES },
      L('lookback', 'Fixed lookback (bars)', 200, 10, 5000),
      { key: 'period', label: 'Periodic: period', default: 0, min: 0, max: 2, step: 1, options: VP_PERIODS },
      { key: 'anchorBy', label: 'Auto: anchor at', default: 0, min: 0, max: 2, step: 1, options: VP_ANCHORS },
      L('rows', 'Rows', 48, 8, 200),
      L('va', 'Value area %', 70, 10, 99),
      L('width', 'Width %', 30, 5, 100),
    ],
    // Drawn by a custom series over the chart's bars (see ./vprofile): no
    // per-bar values, so nothing for the legend or as a source.
    outputs: [
      {
        key: 'vp',
        label: 'Profile',
        color: 'rgba(41,98,255,.42)',
        colorDown: 'rgba(251,192,45,.42)',
        kind: 'vprofile',
      },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: () => ({}),
  },
  {
    // Market profile by time: the same custom series counting bars per row
    // (./vprofile buildTpoProfile), one profile per session by default.
    id: 'tpo',
    name: 'TPO (Market Profile)',
    group: 'Volume',
    params: [
      { key: 'mode', label: 'Range', default: 1, min: 0, max: VP_RANGE_MODES.length - 1, step: 1, options: VP_RANGE_MODES },
      L('lookback', 'Fixed lookback (bars)', 200, 10, 5000),
      { key: 'period', label: 'Periodic: period', default: 0, min: 0, max: 2, step: 1, options: VP_PERIODS },
      { key: 'anchorBy', label: 'Auto: anchor at', default: 0, min: 0, max: 2, step: 1, options: VP_ANCHORS },
      L('rows', 'Rows', 24, 8, 200),
      L('va', 'Value area %', 70, 10, 99),
      L('width', 'Width %', 30, 5, 100),
    ],
    outputs: [
      {
        key: 'vp',
        label: 'TPO',
        color: 'rgba(171,71,188,.45)',
        colorDown: 'rgba(171,71,188,.22)',
        kind: 'vprofile',
      },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: () => ({}),
  },
  {
    id: 'autotrend',
    name: 'Auto Trendlines',
    group: 'Trend',
    params: [
      M('dev', 'ZigZag deviation %', 3, 0.1, 50),
      L('depth', 'ZigZag depth', 5, 1, 200),
      F('tol', 'Touch tolerance %', 0.5, 0, 5, 0.1),
    ],
    outputs: [
      { key: 'res', label: 'Resistance', color: '#F23645', width: 2 },
      { key: 'sup', label: 'Support', color: '#089981', width: 2 },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => {
      const t = autoTrendlines(c, p.dev, p.depth, p.tol)
      return { res: t.res, sup: t.sup }
    },
  },
  {
    // Trading sessions by UTC clock (no DST): a box per day spanning each
    // session's high and low, with its edges as dashed lines and a label.
    // Time-of-day boxes mean nothing on daily and longer bars: empty there.
    id: 'sessions',
    name: 'Sessions / Killzones',
    group: 'Trend',
    params: [
      { ...L('as', 'Asia 00-08 UTC', 1, 0, 1), options: ON_OFF },
      { ...L('ld', 'London 07-16 UTC', 1, 0, 1), options: ON_OFF },
      { ...L('ny', 'New York 12-21 UTC', 1, 0, 1), options: ON_OFF },
      { ...L('lk', 'London open KZ 07-10 UTC', 0, 0, 1), options: ON_OFF },
      { ...L('nk', 'NY open KZ 12-15 UTC', 0, 0, 1), options: ON_OFF },
    ],
    outputs: sessionOutputs(),
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => {
      // `lbl` only feeds the labels' text (index 0 of each session's texts).
      const out: Record<string, Series> = { lbl: Array(c.length).fill(0) }
      for (const s of SESSIONS) {
        const on = (p[s.key] ?? 1) > 0
        const r = on ? sessionSeries(c, s) : null
        const none: Series = Array(c.length).fill(null)
        out[s.key + 'H'] = r ? r.hi : none
        out[s.key + 'L'] = r ? r.lo : none
        out[s.key + 'T'] = r ? r.tag : none
      }
      return out
    },
  },
  {
    // Smart-money structure (./smc): order blocks left by breaks of the last
    // swing and three-candle fair value gaps, each box running right until a
    // close goes through it; BOS / CHoCH marked at the breaking bar.
    id: 'smc',
    name: 'Order Blocks + FVG (Smart Money)',
    group: 'Trend',
    params: [
      L('len', 'Swing length', 5, 2, 50),
      L('obs', 'Order blocks per side', 5, 0, SMC_SLOTS),
      L('fvgs', 'FVGs per side', 5, 0, SMC_SLOTS),
      F('fvgMin', 'Min FVG size %', 0.1, 0, 5, 0.01),
      { ...L('mit', 'Show mitigated', 0, 0, 1), options: ON_OFF },
      { ...L('labels', 'BOS / CHoCH labels', 1, 0, 1), options: ON_OFF },
      { ...L('eq', 'Equal highs / lows', 1, 0, 1), options: ON_OFF },
      F('eqTol', 'EQH / EQL tolerance %', 0.1, 0.01, 2, 0.01),
      { ...L('pd', 'Premium / discount zones', 0, 0, 1), options: ON_OFF },
    ],
    outputs: [
      ...smcBoxes('obu', 'Bullish OB', 'rgba(8,153,129,.22)'),
      ...smcBoxes('obd', 'Bearish OB', 'rgba(242,54,69,.22)'),
      ...smcBoxes('fvu', 'Bullish FVG', 'rgba(0,188,212,.16)'),
      ...smcBoxes('fvd', 'Bearish FVG', 'rgba(255,152,0,.16)'),
      { key: 'eqh', label: 'EQH', color: 'rgba(242,54,69,.8)', kind: 'step', gaps: true, width: 1, dashed: true },
      { key: 'eql', label: 'EQL', color: 'rgba(8,153,129,.8)', kind: 'step', gaps: true, width: 1, dashed: true },
      { key: 'pdP', label: 'Premium', color: 'rgba(242,54,69,.10)', kind: 'cloud', between: ['pdT', 'pdE'] },
      { key: 'pdD', label: 'Discount', color: 'rgba(8,153,129,.10)', kind: 'cloud', between: ['pdE', 'pdB'] },
      { key: 'pdE', label: 'Equilibrium', color: 'rgba(120,123,134,.7)', gaps: true, width: 1, dashed: true },
      {
        key: 'bosU',
        label: 'Bullish break',
        color: '#089981',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
        labelFrom: { key: 'scode', texts: ['BOS', 'CHoCH'] },
      },
      {
        key: 'bosD',
        label: 'Bearish break',
        color: '#F23645',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
        labelFrom: { key: 'scode', texts: ['BOS', 'CHoCH'] },
      },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => {
      const n = c.length
      const mit = (p.mit ?? 0) > 0
      const st = structure(c, p.len ?? 5)
      const fvg = fairValueGaps(c, p.fvgMin ?? 0.1)
      const out: Record<string, Series> = {}
      const put = (key: string, boxes: ReturnType<typeof latestZones>) => {
        const sl = boxSlots(n, boxes, SMC_SLOTS)
        for (let s = 0; s < SMC_SLOTS; s++) {
          out[key + 'T' + s] = sl.top[s]
          out[key + 'B' + s] = sl.bot[s]
        }
      }
      put('obu', latestZones(st.blocks, true, p.obs ?? 5, mit))
      put('obd', latestZones(st.blocks, false, p.obs ?? 5, mit))
      put('fvu', latestZones(fvg, true, p.fvgs ?? 5, mit))
      put('fvd', latestZones(fvg, false, p.fvgs ?? 5, mit))
      const bosU: Series = Array(n).fill(null)
      const bosD: Series = Array(n).fill(null)
      // `scode` only feeds the markers' text: 0 BOS, 1 CHoCH.
      const scode: Series = Array(n).fill(null)
      if ((p.labels ?? 1) > 0)
        for (const b of st.breaks) {
          ;(b.bullish ? bosU : bosD)[b.i] = b.level
          scode[b.i] = b.choch ? 1 : 0
        }
      out.bosU = bosU
      out.bosD = bosD
      out.scode = scode
      // Equal highs / lows (liquidity) and the swing range's premium / discount halves.
      const none: Series = Array(n).fill(null)
      const eq = (p.eq ?? 1) > 0 ? eqSeries(n, equalLevels(c, p.len ?? 5, p.eqTol ?? 0.1)) : null
      out.eqh = eq ? eq.hi : none
      out.eql = eq ? eq.lo : none
      const pd = (p.pd ?? 0) > 0 ? premiumDiscount(c, p.len ?? 5) : null
      out.pdT = pd ? pd.top : none
      out.pdE = pd ? pd.eq : none
      out.pdB = pd ? pd.bot : none
      return out
    },
  },
  {
    id: 'lrc',
    name: 'Linear Regression Channel',
    group: 'Bands & channels',
    params: [L('length', 'Length', 100, 2, 5000), M('dev', 'Deviations', 2, 0.1, 10)],
    outputs: [
      { key: 'u', label: 'Upper', color: '#F23645', width: 1 },
      { key: 'm', label: 'LinReg', color: '#2962FF', width: 1, dashed: true },
      { key: 'l', label: 'Lower', color: '#089981', width: 1 },
    ],
    placement: 'overlay',
    sourced: true,
    noMtf: true,
    compute: (s, _c, p) => {
      const r = linregChannel(s, p.length, p.dev)
      return { u: r.upper, m: r.mid, l: r.lower }
    },
  },
  {
    id: 'elder',
    name: 'Elder-Ray',
    group: 'Oscillators',
    params: [L('length', 'Length', 13)],
    outputs: [
      { key: 'bull', label: 'Bull power', color: '#26A69A', kind: 'histogram' },
      { key: 'bear', label: 'Bear power', color: '#EF5350', kind: 'histogram' },
    ],
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => elderRay(c, p.length),
  },
  {
    id: 'massindex',
    name: 'Mass Index',
    group: 'Volatility',
    params: [L('ema', 'EMA length', 9), L('sum', 'Sum length', 25)],
    outputs: [{ key: 'v', label: 'Mass', color: '#AB47BC' }],
    placement: 'pane',
    guides: [27, 26.5],
    sourced: false,
    compute: (_s, c, p) => ({ v: massIndex(c, p.ema, p.sum) }),
  },
  {
    id: 'coppock',
    name: 'Coppock Curve',
    group: 'Oscillators',
    params: [L('wma', 'WMA length', 10), L('long', 'Long RoC', 14), L('short', 'Short RoC', 11)],
    outputs: [{ key: 'v', label: 'Coppock', color: '#2962FF' }],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => ({ v: coppock(s, p.wma, p.long, p.short) }),
  },
  {
    id: 'dpo',
    name: 'Detrended Price Osc',
    group: 'Oscillators',
    params: [L('length', 'Length', 21, 2)],
    outputs: [{ key: 'v', label: 'DPO', color: '#43A047' }],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => ({ v: dpo(s, p.length) }),
  },

  // ------------------------------------------ TradingView built-in parity
  // Names and defaults follow TradingView's built-ins so the picker's search
  // finds them under the names traders know. Maths in ./mathExtra.
  {
    id: 'dema',
    name: 'DEMA',
    group: 'Moving averages',
    params: [L('length', 'Length', 9)],
    outputs: [{ key: 'v', label: 'DEMA', color: '#43A047' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: dema(s, p.length) }),
  },
  {
    id: 'tema',
    name: 'TEMA',
    group: 'Moving averages',
    params: [L('length', 'Length', 9)],
    outputs: [{ key: 'v', label: 'TEMA', color: '#7E57C2' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: tema(s, p.length) }),
  },
  {
    id: 'alma',
    name: 'ALMA (Arnaud Legoux)',
    group: 'Moving averages',
    params: [L('window', 'Window', 9, 1, 1000), F('offset', 'Offset', 0.85, 0, 1, 0.01), M('sigma', 'Sigma', 6, 0.1, 50)],
    outputs: [{ key: 'v', label: 'ALMA', color: '#26A69A' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: alma(s, p.window, p.offset, p.sigma) }),
  },
  {
    id: 'mcginley',
    name: 'McGinley Dynamic',
    group: 'Moving averages',
    params: [L('length', 'Length', 14)],
    outputs: [{ key: 'v', label: 'MD', color: '#FF7043' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: mcginley(s, p.length) }),
  },
  {
    id: 'median',
    name: 'Median',
    group: 'Moving averages',
    params: [L('length', 'Length', 3, 1, 1000)],
    outputs: [{ key: 'v', label: 'Median', color: '#FFA726' }],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => ({ v: median(s, p.length) }),
  },
  {
    id: 'envelopes',
    name: 'Envelopes',
    group: 'Bands & channels',
    params: [L('length', 'Length', 20), M('pct', 'Percent', 10, 0.1, 100), { ...L('exp', 'Exponential', 0, 0, 1), options: ON_OFF }],
    outputs: [
      { key: 'u', label: 'Upper', color: '#2962FF', width: 1 },
      { key: 'm', label: 'Basis', color: '#FF6D00', width: 1 },
      { key: 'l', label: 'Lower', color: '#2962FF', width: 1 },
    ],
    placement: 'overlay',
    sourced: true,
    compute: (s, _c, p) => {
      const e = envelopes(s, p.length, p.pct, (p.exp ?? 0) > 0)
      return { u: e.upper, m: e.basis, l: e.lower }
    },
  },
  {
    id: 'chandekroll',
    name: 'Chande Kroll Stop',
    group: 'Bands & channels',
    params: [L('p', 'ATR length', 10), M('x', 'ATR coefficient', 1, 0.1, 10), L('q', 'Stop length', 9)],
    outputs: [
      { key: 'l', label: 'Long stop', color: '#089981', width: 1 },
      { key: 's', label: 'Short stop', color: '#F23645', width: 1 },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => {
      const k = chandeKroll(c, p.p, p.x, p.q)
      return { l: k.long, s: k.short }
    },
  },
  {
    id: 'alligator',
    name: 'Williams Alligator',
    group: 'Trend',
    params: [
      L('jaw', 'Jaw length', 13),
      L('jawOff', 'Jaw offset', 8, 0, 100),
      L('teeth', 'Teeth length', 8),
      L('teethOff', 'Teeth offset', 5, 0, 100),
      L('lips', 'Lips length', 5),
      L('lipsOff', 'Lips offset', 3, 0, 100),
    ],
    outputs: [
      { key: 'jaw', label: 'Jaw', color: '#2962FF' },
      { key: 'teeth', label: 'Teeth', color: '#E91E63' },
      { key: 'lips', label: 'Lips', color: '#66BB6A' },
    ],
    placement: 'overlay',
    sourced: false,
    compute: (_s, c, p) => alligator(c, p.jaw, p.jawOff, p.teeth, p.teethOff, p.lips, p.lipsOff),
  },
  {
    id: 'fractals',
    name: 'Williams Fractals',
    group: 'Price action',
    params: [L('n', 'Periods', 2, 1, 50)],
    outputs: [
      { key: 'up', label: 'Up fractal', color: '#F23645', kind: 'signal', marker: { shape: 'arrowUp', position: 'aboveBar' } },
      { key: 'down', label: 'Down fractal', color: '#089981', kind: 'signal', marker: { shape: 'arrowDown', position: 'belowBar' } },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => fractals(c, p.n),
  },
  {
    id: 'pitchfork',
    name: 'Auto Pitchfork',
    group: 'Price action',
    params: [M('dev', 'ZigZag deviation %', 3, 0.1, 50), L('depth', 'ZigZag depth', 5, 1, 200)],
    outputs: [
      { key: 'u', label: 'Upper', color: 'rgba(242,54,69,.8)', width: 1 },
      { key: 'm', label: 'Median', color: '#2962FF', width: 1 },
      { key: 'l', label: 'Lower', color: 'rgba(8,153,129,.8)', width: 1 },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => {
      const f = autoPitchfork(c, p.dev, p.depth)
      return { u: f.upper, m: f.median, l: f.lower }
    },
  },
  {
    id: 'sweeps',
    name: 'Liquidity Sweeps',
    group: 'Price action',
    params: [L('len', 'Swing length', 5, 2, 50), F('tol', 'Equal-level tolerance %', 0.1, 0.01, 2, 0.01)],
    outputs: [
      { key: 'hi', label: 'Equal highs', color: 'rgba(242,54,69,.7)', kind: 'step', gaps: true, width: 1, dashed: true },
      { key: 'lo', label: 'Equal lows', color: 'rgba(8,153,129,.7)', kind: 'step', gaps: true, width: 1, dashed: true },
      {
        key: 'sweepHi',
        label: 'Sweep of highs',
        color: '#F23645',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
        labelFrom: { key: 'scode', texts: ['Sweep'] },
      },
      {
        key: 'sweepLo',
        label: 'Sweep of lows',
        color: '#089981',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
        labelFrom: { key: 'scode', texts: ['Sweep'] },
      },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => ({ ...eqSeries(c.length, equalLevels(c, p.len, p.tol)), scode: Array(c.length).fill(0) }),
  },
  {
    id: 'candles',
    name: 'Candlestick Patterns',
    group: 'Price action',
    params: [{ key: 'trend', label: 'Trend rule', default: 0, min: 0, max: 2, step: 1, options: CANDLE_TREND_RULES }],
    outputs: [
      {
        key: 'bull',
        label: 'Bullish',
        color: '#089981',
        kind: 'signal',
        marker: { shape: 'arrowUp', position: 'belowBar' },
        labelFrom: { key: 'code', texts: CANDLE_LABELS },
      },
      {
        key: 'bear',
        label: 'Bearish',
        color: '#F23645',
        kind: 'signal',
        marker: { shape: 'arrowDown', position: 'aboveBar' },
        labelFrom: { key: 'code', texts: CANDLE_LABELS },
      },
      {
        key: 'neutral',
        label: 'Neutral',
        color: '#787B86',
        kind: 'signal',
        marker: { shape: 'circle', position: 'aboveBar' },
        labelFrom: { key: 'code', texts: CANDLE_LABELS },
      },
    ],
    placement: 'overlay',
    sourced: false,
    noMtf: true,
    compute: (_s, c, p) => candlePatterns(c, p.trend ?? 0),
  },
  {
    id: 'ratings',
    name: 'Technical Ratings',
    group: 'Trend',
    params: [],
    outputs: [
      { key: 'v', label: 'Rating', color: 'rgba(41,98,255,.6)', kind: 'histogram' },
      { key: 'ma', label: 'MAs', color: '#FF9800', width: 1 },
      { key: 'osc', label: 'Oscillators', color: '#AB47BC', width: 1 },
      {
        key: 'tag',
        label: 'Verdict',
        color: '#2962FF',
        kind: 'signal',
        marker: { shape: 'circle', position: 'aboveBar' },
        labelFrom: { key: 'code', texts: RATING_TEXTS },
      },
    ],
    placement: 'pane',
    guides: [-0.5, -0.1, 0.1, 0.5],
    precision: 2,
    sourced: false,
    compute: (_s, c) => {
      const r = technicalRatings(c)
      // The verdict as text at the newest bar only.
      const tag: Series = Array(c.length).fill(null)
      const n = c.length
      if (n && r.total[n - 1] != null) tag[n - 1] = r.total[n - 1]
      return { v: r.total, ma: r.ma, osc: r.osc, tag, code: r.code }
    },
  },
  {
    id: 'bop',
    name: 'Balance of Power',
    group: 'Oscillators',
    params: [],
    outputs: [{ key: 'v', label: 'BOP', color: '#F23645' }],
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c) => ({ v: balanceOfPower(c) }),
  },
  {
    id: 'crsi',
    name: 'Connors RSI',
    group: 'Oscillators',
    params: [L('rsi', 'RSI length', 3), L('streak', 'UpDown length', 2), L('rank', 'ROC length', 100)],
    outputs: [{ key: 'v', label: 'CRSI', color: '#2962FF' }],
    placement: 'pane',
    guides: [30, 70],
    sourced: true,
    compute: (s, _c, p) => ({ v: connorsRsi(s, p.rsi, p.streak, p.rank) }),
  },
  {
    id: 'ppo',
    name: 'Price Oscillator (PPO)',
    group: 'Oscillators',
    params: [L('fast', 'Short length', 12), L('slow', 'Long length', 26), L('signal', 'Signal', 9)],
    outputs: [
      { key: 'h', label: 'Histogram', color: 'rgba(52,195,143,.6)', kind: 'histogram' },
      { key: 'v', label: 'PPO', color: '#2962FF' },
      { key: 's', label: 'Signal', color: '#FF6D00' },
    ],
    placement: 'pane',
    guides: [0],
    format: 'percent',
    sourced: true,
    compute: (s, _c, p) => {
      const r = ppo(s, p.fast, p.slow, p.signal)
      return { h: r.hist, v: r.line, s: r.signal }
    },
  },
  {
    id: 'rvi',
    name: 'Relative Vigor Index',
    group: 'Oscillators',
    params: [L('length', 'Length', 10)],
    outputs: [
      { key: 'v', label: 'RVI', color: '#089981' },
      { key: 's', label: 'Signal', color: '#F23645' },
    ],
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => {
      const r = rvi(c, p.length)
      return { v: r.rvi, s: r.signal }
    },
  },
  {
    id: 'smi',
    name: 'SMI (Stochastic Momentum)',
    group: 'Oscillators',
    params: [L('k', '%K length', 10), L('d', '%D length', 3), L('ema', 'EMA length', 3)],
    outputs: [
      { key: 'v', label: 'SMI', color: '#2962FF' },
      { key: 's', label: 'Signal', color: '#FF6D00' },
    ],
    placement: 'pane',
    guides: [-40, 40],
    sourced: false,
    compute: (_s, c, p) => {
      const r = smi(c, p.k, p.d, p.ema)
      return { v: r.smi, s: r.signal }
    },
  },
  {
    id: 'smierg',
    name: 'SMI Ergodic Indicator',
    group: 'Oscillators',
    params: [L('long', 'Long length', 20), L('short', 'Short length', 5), L('signal', 'Signal length', 5)],
    outputs: [
      { key: 'v', label: 'Ergodic', color: '#2962FF' },
      { key: 's', label: 'Signal', color: '#FF6D00' },
    ],
    placement: 'pane',
    guides: [0],
    precision: 3,
    sourced: true,
    compute: (s, _c, p) => {
      const r = smiErgodic(s, p.long, p.short, p.signal)
      return { v: r.erg, s: r.signal }
    },
  },
  {
    id: 'woodies',
    name: 'Woodies CCI',
    group: 'Oscillators',
    params: [L('length', 'CCI length', 14), L('turbo', 'Turbo length', 6)],
    outputs: [
      { key: 'v', label: 'CCI', color: 'rgba(41,98,255,.55)', kind: 'histogram' },
      { key: 't', label: 'Turbo', color: '#FF6D00', width: 1 },
    ],
    placement: 'pane',
    guides: [-100, 0, 100],
    sourced: false,
    compute: (_s, c, p) => {
      const w = woodiesCci(c, p.length, p.turbo)
      return { v: w.cci, t: w.turbo }
    },
  },
  {
    id: 'chopzone',
    name: 'Chop Zone',
    group: 'Oscillators',
    params: [L('periods', 'Periods', 30, 2), L('ema', 'EMA length', 34)],
    // TV paints a constant bar in nine colours; here the EMA angle itself
    // is the bar, green rising and red falling.
    outputs: [{ key: 'v', label: 'EMA angle °', color: 'rgba(38,198,218,.7)', kind: 'histogram' }],
    placement: 'pane',
    guides: [0],
    precision: 0,
    sourced: false,
    compute: (_s, c, p) => ({ v: chopZone(c, p.periods, p.ema) }),
  },
  {
    id: 'bbtrend',
    name: 'Bollinger Bands Trend',
    group: 'Trend',
    params: [L('short', 'Short length', 20), L('long', 'Long length', 50), M('mult', 'Std dev', 2, 0.5, 5)],
    outputs: [{ key: 'v', label: 'BBTrend', color: 'rgba(41,98,255,.6)', kind: 'histogram' }],
    placement: 'pane',
    guides: [0],
    sourced: true,
    compute: (s, _c, p) => ({ v: bbTrend(s, p.short, p.long, p.mult) }),
  },
  {
    id: 'trendstrength',
    name: 'Trend Strength Index',
    group: 'Trend',
    params: [L('length', 'Length', 14, 2)],
    outputs: [{ key: 'v', label: 'TSI', color: '#2962FF' }],
    placement: 'pane',
    guides: [-1, -0.5, 0, 0.5, 1],
    precision: 2,
    sourced: true,
    compute: (s, _c, p) => ({ v: trendStrength(s, p.length) }),
  },
  {
    id: 'vixfix',
    name: 'Williams Vix Fix',
    group: 'Volatility',
    params: [
      L('pd', 'Lookback (std dev high)', 22),
      L('bbl', 'Bollinger length', 20),
      M('mult', 'Bollinger std dev', 2, 0.5, 5),
      L('lb', 'Lookback (% high)', 50),
      F('ph', 'Highest % (0.85 = 85 %)', 0.85, 0.1, 1, 0.01),
    ],
    outputs: [
      { key: 'hot', label: 'Vix Fix (signal)', color: '#00E676', kind: 'histogram' },
      { key: 'cold', label: 'Vix Fix', color: 'rgba(120,123,134,.6)', kind: 'histogram' },
      { key: 'u', label: 'Upper band', color: 'rgba(41,98,255,.6)', width: 1, dashed: true },
      { key: 'r', label: 'Range high', color: 'rgba(255,109,0,.6)', width: 1, dashed: true },
    ],
    placement: 'pane',
    sourced: false,
    compute: (_s, c, p) => {
      const w = vixFix(c, p.pd, p.bbl, p.mult, p.lb, p.ph)
      return { hot: w.hot, cold: w.cold, u: w.upper, r: w.rangeHigh }
    },
  },
  {
    id: 'ad',
    name: 'Accumulation/Distribution',
    group: 'Volume',
    params: [],
    outputs: [{ key: 'v', label: 'A/D', color: '#2962FF' }],
    format: 'volume',
    placement: 'pane',
    sourced: false,
    compute: (_s, c) => ({ v: accDist(c) }),
  },
  {
    id: 'chaikinosc',
    name: 'Chaikin Oscillator',
    group: 'Volume',
    params: [L('fast', 'Fast length', 3), L('slow', 'Slow length', 10)],
    outputs: [{ key: 'v', label: 'Chaikin Osc', color: '#F23645' }],
    format: 'volume',
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => ({ v: chaikinOsc(c, p.fast, p.slow) }),
  },
  {
    id: 'eom',
    name: 'Ease of Movement',
    group: 'Volume',
    params: [L('length', 'Length', 14), L('div', 'Divisor', 10000, 1, 1000000000)],
    outputs: [{ key: 'v', label: 'EOM', color: '#2962FF' }],
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => ({ v: easeOfMovement(c, p.length, p.div) }),
  },
  {
    id: 'efi',
    name: 'Elder Force Index',
    group: 'Volume',
    params: [L('length', 'Length', 13)],
    outputs: [{ key: 'v', label: 'EFI', color: '#F23645' }],
    format: 'volume',
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => ({ v: elderForce(c, p.length) }),
  },
  {
    id: 'netvol',
    name: 'Net Volume',
    group: 'Volume',
    params: [],
    outputs: [{ key: 'v', label: 'Net volume', color: 'rgba(41,98,255,.6)', kind: 'histogram' }],
    format: 'volume',
    placement: 'pane',
    sourced: false,
    compute: (_s, c) => ({ v: netVolume(c) }),
  },
  {
    id: 'pvt',
    name: 'Price Volume Trend',
    group: 'Volume',
    params: [],
    outputs: [{ key: 'v', label: 'PVT', color: '#2962FF' }],
    format: 'volume',
    placement: 'pane',
    sourced: false,
    compute: (_s, c) => ({ v: pvt(c) }),
  },
  {
    id: 'volosc',
    name: 'Volume Oscillator',
    group: 'Volume',
    params: [L('short', 'Short length', 5), L('long', 'Long length', 10)],
    outputs: [{ key: 'v', label: 'Vol Osc', color: '#2962FF' }],
    format: 'percent',
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => ({ v: volumeOsc(c, p.short, p.long) }),
  },
  {
    id: 'klinger',
    name: 'Klinger Oscillator',
    group: 'Volume',
    params: [L('fast', 'Fast EMA', 34), L('slow', 'Slow EMA', 55), L('signal', 'Signal EMA', 13)],
    outputs: [
      { key: 'v', label: 'KVO', color: '#2962FF' },
      { key: 's', label: 'Signal', color: '#43A047' },
    ],
    format: 'volume',
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => {
      const k = klinger(c, p.fast, p.slow, p.signal)
      return { v: k.kvo, s: k.signal }
    },
  },
  {
    id: 'updown',
    name: 'Up/Down Volume',
    group: 'Volume',
    params: [],
    // Taker buy above zero, taker sell below (the kline's taker-buy volume;
    // an up / down bar's whole volume where the feed has none), delta as a line.
    outputs: [
      { key: 'up', label: 'Up volume', color: 'rgba(8,153,129,.6)', kind: 'histogram' },
      { key: 'down', label: 'Down volume', color: 'rgba(242,54,69,.6)', kind: 'histogram' },
      { key: 'delta', label: 'Delta', color: '#787B86', width: 1 },
    ],
    format: 'volume',
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c) => upDownVolume(c),
  },
  {
    id: 'voldelta',
    name: 'Volume Delta',
    group: 'Volume',
    params: [],
    outputs: [{ key: 'v', label: 'Delta', color: 'rgba(8,153,129,.6)', kind: 'histogram' }],
    format: 'volume',
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c) => ({ v: upDownVolume(c).delta }),
  },
  {
    id: 'cvd',
    name: 'Cumulative Volume Delta',
    group: 'Volume',
    params: [{ ...L('reset', 'Reset', 1, 0, 3), options: ['None', 'Daily', 'Weekly', 'Monthly'] }],
    outputs: [{ key: 'v', label: 'CVD', color: '#2962FF' }],
    format: 'volume',
    placement: 'pane',
    guides: [0],
    sourced: false,
    compute: (_s, c, p) => ({ v: cvd(c, p.reset ?? 1) }),
  },
  {
    // Open interest of the matching perpetual (Binance USDⓈ-M, else Bybit
    // linear) from ./extFeed, aligned to the bars: the level as a line, the
    // bar-to-bar change as a histogram. Spot-only coins get a note instead.
    id: 'oi',
    name: 'Open Interest',
    group: 'Volume',
    params: [],
    outputs: [
      { key: 'h', label: 'OI change', color: 'rgba(41,98,255,.5)', kind: 'histogram' },
      { key: 'v', label: 'Open interest', color: '#FF9800' },
      {
        key: 'msg',
        label: 'Note',
        color: '#787B86',
        kind: 'signal',
        marker: { shape: 'circle', position: 'aboveBar' },
        labelFrom: { key: 'mcode', texts: ['No open interest: perpetuals only'] },
      },
    ],
    format: 'volume',
    placement: 'pane',
    sourced: false,
    noMtf: true,
    ext: 'oi',
    compute: (_s, c, _p, ext) => {
      const n = c.length
      const s = ext?.oi
      const msg: Series = Array(n).fill(null)
      const mcode: Series = Array(n).fill(null)
      if (s?.none && n) {
        msg[n - 1] = 0
        mcode[n - 1] = 0
      }
      const v = alignExt(c, s)
      const h: Series = v.map((x, i) => (x != null && i && v[i - 1] != null ? x - (v[i - 1] as number) : null))
      return { h, v, msg, mcode }
    },
  },
]

export const INDICATOR_GROUPS: Array<IndicatorDef['group']> = [
  'Moving averages',
  'Bands & channels',
  'Trend',
  'Oscillators',
  'Volatility',
  'Volume',
  'Price action',
]

const BY_ID: Record<string, IndicatorDef> = {}
INDICATORS.forEach((d) => {
  BY_ID[d.id] = d
})
export function indicatorDef(id: string): IndicatorDef | null {
  return BY_ID[id] || null
}

export function sourceSeries(key: SourceKey, c: CandleFlat[]): number[] {
  switch (key) {
    case 'open':
      return c.map((k) => k.o)
    case 'high':
      return c.map((k) => k.h)
    case 'low':
      return c.map((k) => k.l)
    case 'hl2':
      return c.map((k) => (k.h + k.l) / 2)
    case 'hlc3':
      return c.map((k) => (k.h + k.l + k.c) / 3)
    case 'ohlc4':
      return c.map((k) => (k.o + k.h + k.l + k.c) / 4)
    case 'volume':
      return c.map((k) => k.v)
    default:
      return c.map((k) => k.c)
  }
}

/** Does an instance's def take a higher-timeframe input? */
export const takesMtf = (def: IndicatorDef): boolean => !def.noMtf

export function defaultParams(def: IndicatorDef): Record<string, number> {
  const p: Record<string, number> = {}
  def.params.forEach((x) => {
    p[x.key] = x.default
  })
  return p
}

/**
 * TradingView's argument summary: "14, close" for RSI(14) on close — the
 * params in order, then the source for a sourced indicator (`sourceLabel`,
 * when the caller knows it: "RSI 14" for an RSI of another indicator).
 */
export function instanceArgs(
  def: IndicatorDef,
  params: Record<string, number>,
  sourceLabel?: string,
): string {
  const parts = def.params.map((x) => {
    const v = params[x.key] ?? x.default
    return String(x.options ? (x.options[v] ?? v) : v)
  })
  if (def.sourced && sourceLabel) parts.push(sourceLabel)
  return parts.join(', ')
}

/** "EMA 20", "MACD 12/26/9" — the label shown on the chip and in the legend. */
export function instanceLabel(def: IndicatorDef, params: Record<string, number>): string {
  if (!def.params.length) return def.name
  return (
    def.name +
    ' ' +
    def.params
      .map((x) => {
        const v = params[x.key] ?? x.default
        return x.options ? (x.options[v] ?? v) : v
      })
      .join('/')
  )
}
