// One search index over everything the indicator dialog can add, as
// TradingView's: the built-in catalogue (registry), the bundled Pine
// examples, the owner's TradingView ports and "My scripts". Each entry
// carries a one-line description, the TradingView names and abbreviations
// it answers to ("BB", "DMI", "SMMA", "SMC"…), and the group it is listed
// under. `search` ranks hits — prefix, then word start, then substring, then
// subsequence — and returns the matched character ranges for highlighting.
//
// The index is rebuilt on every change of its sources (a saved script, the
// TradingView ports arriving); ~130 entries, well under a millisecond.
import { INDICATORS, INDICATOR_GROUPS, takesMtf } from './registry'
import type { IndicatorDef } from './registry'
import type { PineExample } from '../pine/examples'
import type { SavedScript } from '../pine/scripts'

export type SearchKind = 'builtin' | 'example' | 'tv' | 'mine'

export interface SearchItem {
  /** Unique across kinds: a built-in's id, or `ex:` / `tv:` / `my:` + id. Recents store it. */
  key: string
  kind: SearchKind
  name: string
  /** Section heading: the registry group, "Pine examples", a TradingView group or "My scripts". */
  group: string
  desc: string
  /** Other names the entry answers to (TradingView's, abbreviations). */
  aliases: string[]
  /** Row tag: overlay · pane · Pine. */
  tag: 'overlay' | 'pane' | 'Pine'
  def?: IndicatorDef
  script?: string
  /** Lower-cased name / aliases, computed once. */
  lname: string
  laliases: string[]
}

export interface SearchHit {
  item: SearchItem
  /** Lower is better: the tier of the best match (name first, then aliases). */
  score: number
  /** Highlight ranges [start, end) on the name; empty when an alias matched. */
  ranges: Array<[number, number]>
  /** The alias that matched when the name did not. */
  via?: string
}

/** TradingView names and common abbreviations, by registry id. */
export const ALIASES: Record<string, string[]> = {
  sma: ['Simple Moving Average', 'MA', 'Moving Average'],
  ema: ['Exponential Moving Average', 'MA'],
  wma: ['Weighted Moving Average'],
  vwap: ['Volume Weighted Average Price', 'Anchored VWAP'],
  bb: ['BB', 'Bollinger', 'BOLL'],
  keltner: ['KC', 'Keltner'],
  supertrend: ['ST', 'Super Trend'],
  rsi: ['Relative Strength Index'],
  macd: ['Moving Average Convergence Divergence'],
  stoch: ['Stoch', 'Stochastic Oscillator', '%K %D'],
  cci: ['Commodity Channel Index'],
  willr: ['%R', 'Williams Percent Range', 'WPR'],
  roc: ['ROC'],
  atr: ['Average True Range', 'Volatility'],
  volume: ['Vol'],
  obv: ['On Balance Volume'],
  mfi: ['MFI'],
  hma: ['HMA', 'Hull Moving Average'],
  vwma: ['Volume Weighted MA'],
  rma: ['SMMA', 'Smoothed Moving Average', 'Wilder MA', 'RMA'],
  ribbon: ['Moving Average Ribbon'],
  linreg: ['LSMA', 'Least Squares MA', 'Linear Regression Curve'],
  emacross: ['MA Cross', 'Golden Cross', 'Death Cross'],
  donchian: ['DC', 'Donchian'],
  ichimoku: ['Ichimoku Kinko Hyo', 'Cloud'],
  psar: ['SAR', 'Parabolic Stop and Reverse'],
  pivots: ['Pivot Points High Low', 'Swing High Low'],
  pivotpts: ['Pivot Points Standard', 'PP', 'Pivots', 'Floor Pivots'],
  adx: ['DMI', 'Directional Movement Index', 'Average Directional Index', 'DI+ DI-'],
  vortex: ['VI'],
  stochrsi: ['Stochastic RSI', 'StochRSI'],
  ao: ['AO', 'Awesome'],
  mom: ['Mom'],
  uo: ['UO', 'Ultimate'],
  cmo: ['CMO', 'Chande Momentum Oscillator'],
  tsi: ['TSI'],
  zscore: ['Z Score', 'Standard Score'],
  bbpct: ['%B', 'Bollinger Bands %B'],
  bbw: ['BBW', 'Bollinger Bands Width'],
  chop: ['CHOP', 'Choppiness'],
  hv: ['HV', 'Historical Volatility'],
  cmf: ['CMF', 'Chaikin'],
  zigzag: ['Zig Zag'],
  autofib: ['Fibonacci', 'Fib Retracement', 'Auto Fib'],
  chandelier: ['CE', 'Chandelier Exit'],
  kst: ['KST'],
  patterns: ['Chart Patterns', 'Head and Shoulders', 'Triangle', 'Wedge', 'Flag'],
  tsc: ['Outside Bar', 'TSC'],
  vprofile: ['VP', 'VRVP', 'Visible Range', 'Fixed Range', 'Session Volume Profile', 'POC'],
  tpo: ['TPO', 'Market Profile', 'Time Price Opportunity'],
  autotrend: ['Trendlines', 'Trend Lines'],
  sessions: ['Killzones', 'London', 'New York', 'Asia', 'ICT'],
  smc: ['SMC', 'Smart Money Concepts', 'Order Blocks', 'Fair Value Gap', 'FVG', 'Market Structure', 'BOS', 'CHoCH', 'ICT'],
  lrc: ['Regression Channel', 'LRC'],
  elder: ['Elder Ray', 'Bull Power', 'Bear Power'],
  dpo: ['DPO', 'Detrended Price Oscillator'],
  dema: ['Double EMA', 'Double Exponential Moving Average'],
  tema: ['Triple EMA', 'Triple Exponential Moving Average'],
  alma: ['ALMA', 'Arnaud Legoux Moving Average'],
  mcginley: ['MD', 'McGinley'],
  median: ['Moving Median'],
  envelopes: ['ENV', 'Envelope', 'MA Envelopes'],
  chandekroll: ['Chande Kroll'],
  alligator: ['Alligator', 'Bill Williams'],
  fractals: ['Fractals', 'Bill Williams'],
  pitchfork: ['Andrews Pitchfork', 'Pitchfork'],
  sweeps: ['Stop Hunt', 'Equal Highs', 'Equal Lows', 'Sweep'],
  candles: ['Doji', 'Engulfing', 'Hammer', 'Pin Bar', 'All Candlestick Patterns'],
  ratings: ['Buy Sell', 'Summary', 'Technicals'],
  bop: ['BOP'],
  crsi: ['CRSI'],
  ppo: ['PPO', 'Percentage Price Oscillator'],
  rvi: ['RVI', 'RVGI'],
  smi: ['SMI', 'Stochastic Momentum Index'],
  smierg: ['SMI Ergodic', 'Ergodic'],
  woodies: ['Woodie'],
  bbtrend: ['BBTrend'],
  trendstrength: ['Trend Strength'],
  vixfix: ['VIX Fix', 'Synthetic VIX'],
  ad: ['A/D', 'Accumulation Distribution', 'Accum/Dist'],
  eom: ['EOM', 'EMV'],
  efi: ['EFI', 'Force Index', 'Elder Force'],
  pvt: ['PVT'],
  volosc: ['Vol Osc'],
  klinger: ['KVO', 'Klinger Volume Oscillator'],
  updown: ['Up Down Volume'],
  voldelta: ['Delta'],
  cvd: ['CVD', 'Delta'],
  oi: ['OI'],
}

/** One line per built-in, as the dialog's row subtitle. */
export const DESCRIPTIONS: Record<string, string> = {
  sma: 'Average of the last N prices; the classic trend baseline.',
  ema: 'Exponentially weighted average — follows price faster than the SMA.',
  wma: 'Linearly weighted average — the newest bars count most.',
  vwap: 'Volume-weighted average price from an anchor, with deviation bands.',
  bb: 'Moving average with ±σ bands; width tracks volatility.',
  keltner: 'EMA with ATR-based bands.',
  supertrend: 'ATR trailing stop that flips with the trend.',
  rsi: 'Momentum 0–100; 70 overbought, 30 oversold.',
  macd: 'Fast − slow EMA, its signal line and the histogram.',
  stoch: '%K / %D: the close within the recent high–low range.',
  cci: 'Deviation of typical price from its average; ±100 extremes.',
  willr: 'Close within the N-bar range, scaled −100…0.',
  roc: 'Percent change over N bars.',
  atr: 'Average true range — bar-to-bar volatility in price units.',
  volume: 'Volume bars coloured by direction, with a moving average.',
  obv: 'Running volume total, signed by price direction.',
  mfi: 'Volume-weighted RSI, 0–100.',
  hma: 'Hull MA — smooth and fast, little lag.',
  vwma: 'MA where each bar is weighted by its volume.',
  rma: "Wilder's smoothed MA (the RSI / ATR smoothing).",
  ribbon: 'Eight MAs fanned out; their spread shows trend strength.',
  linreg: 'Least-squares line value per bar (LSMA).',
  emacross: 'Two EMAs with golden / death cross markers.',
  donchian: 'Highest high and lowest low of N bars.',
  ichimoku: 'Tenkan, Kijun, the cloud (Senkou A/B) and Chikou.',
  psar: 'Parabolic stop-and-reverse dots.',
  pivots: 'Swing highs and lows, confirmed after N bars.',
  pivotpts: 'Daily / weekly floor pivots: P, R1–R3, S1–S3.',
  adx: 'Trend strength (ADX) with +DI / −DI.',
  aroon: 'Bars since the N-period high and low, 0–100.',
  vortex: 'VI+ / VI− trend-direction lines.',
  stochrsi: 'Stochastic applied to RSI, 0–100.',
  ao: '5 / 34 median-price SMA difference, as a histogram.',
  mom: 'Price change over N bars.',
  trix: 'Rate of change of a triple-smoothed EMA.',
  uo: 'Weighted buying pressure over three periods.',
  cmo: 'Up vs down momentum, −100…100.',
  tsi: 'Double-smoothed momentum with a signal line.',
  zscore: 'Distance from the mean in standard deviations.',
  bbpct: 'Where price sits inside the Bollinger Bands, 0–1.',
  bbw: 'Bollinger band width — squeezes and expansions.',
  chop: 'Choppy (high) vs trending (low) market, 0–100.',
  hv: 'Annualised standard deviation of log returns.',
  cmf: 'Money-flow volume over N bars, −1…1.',
  zigzag: 'Swings bigger than a % threshold, joined by lines.',
  autofib: 'Fibonacci retracement drawn on the latest swing.',
  chandelier: 'ATR trailing exit from the highest high / lowest low.',
  fisher: 'Gaussian-normalised price turns; sharp reversals.',
  kst: 'Weighted sum of four smoothed ROCs, with signal.',
  patterns: 'Head & shoulders, triangles, wedges and flags, found automatically.',
  tsc: 'Outside-bar reversal setups graded 100 % / 50 % / weak.',
  vprofile: 'Volume per price level: POC, value area, HVN / LVN.',
  tpo: 'Market Profile letters: time spent per price level.',
  autotrend: 'Trendlines fitted through recent pivots.',
  sessions: 'Asia / London / New York boxes and ICT killzones.',
  smc: 'Order blocks, fair value gaps, BOS / CHoCH, premium / discount.',
  lrc: 'Regression line with a ±σ channel.',
  elder: 'Bull power and bear power against a 13 EMA.',
  massindex: 'Range expansion — a reversal bulge above 27.',
  coppock: 'Long-term momentum: WMA of two ROC sums.',
  dpo: 'Price minus a displaced MA; cycles without the trend.',
  dema: 'Double EMA — less lag than an EMA.',
  tema: 'Triple EMA — even less lag.',
  alma: 'Gaussian-weighted MA with offset and sigma.',
  mcginley: 'Self-adjusting MA that speeds up in fast markets.',
  median: 'Rolling median of the source.',
  envelopes: 'MA with ± percent bands.',
  chandekroll: 'ATR stop lines above and below price.',
  alligator: "Bill Williams' jaw, teeth and lips SMMAs.",
  fractals: 'Five-bar swing highs and lows.',
  pitchfork: 'Andrews pitchfork from the last three pivots.',
  sweeps: 'Runs through equal highs / lows that close back inside.',
  candles: 'Doji, engulfing, hammer and other candle patterns, labelled.',
  ratings: 'TradingView-style Buy / Sell summary of MAs and oscillators.',
  bop: 'Close − open over the bar range, smoothed.',
  crsi: 'RSI + streak RSI + percent rank, averaged.',
  ppo: 'MACD as a percentage of the slow EMA.',
  rvi: 'Close − open vs high − low, smoothed, with signal.',
  smi: 'Stochastic of the distance to the range midpoint.',
  smierg: 'TSI-style ergodic oscillator with a signal line.',
  woodies: 'CCI 14 and turbo CCI 6 with Woodie zones.',
  chopzone: 'Colour-coded EMA slope angle.',
  bbtrend: 'Short vs long Bollinger band distances.',
  trendstrength: 'Price distance from its MA, normalised.',
  vixfix: 'Synthetic VIX for any market — fear spikes mark bottoms.',
  ad: 'Cumulative money-flow volume line.',
  chaikinosc: 'MACD of the A/D line (3 / 10 EMA).',
  eom: 'Price movement per unit of volume.',
  efi: 'Price change × volume, EMA-smoothed.',
  netvol: 'Up volume minus down volume per bar.',
  pvt: 'Volume scaled by percent price change, cumulative.',
  volosc: 'Fast vs slow volume EMA, in percent.',
  klinger: 'Volume force oscillator with a signal line.',
  updown: 'Up and down volume as two histograms.',
  voldelta: 'Buy minus sell volume per bar (aggressor side).',
  cvd: 'Running buy − sell volume, spot and perp.',
  oi: 'Futures open interest with its change.',
}

export const EXAMPLES_GROUP = 'Pine examples'
export const MINE_GROUP = 'My scripts'
/**
 * The Community label for the TradingView ports. The Pine editor's example
 * list files them under the sections they came from ("TradingView ·
 * Favourites", "TradingView · My scripts"); in this dialog those words are
 * its own Favourites and My scripts tabs, so the ports get one plain label.
 */
export const TV_GROUP = 'TradingView ports'
const communityGroup = (g: string | undefined): string => (!g || /^TradingView\b/i.test(g) ? TV_GROUP : g)

/** `indicator(...)`/`strategy(...)` overlay flag, read without running the script. */
export function pineIsOverlay(script: string): boolean {
  return /\b(?:indicator|study|strategy)\s*\([^\n]*overlay\s*=\s*true/.test(script)
}

/** The script's own one-liner: its first comment line after the version tag. */
export function pineDescription(script: string): string {
  const lines = script.split('\n', 12)
  for (const raw of lines) {
    const l = raw.trim()
    if (!l.startsWith('//') || l.startsWith('//@')) continue
    const text = l.replace(/^\/\/\s*/, '').replace(/^This source code.*$/i, '').trim()
    if (text.length > 3) return text.length > 110 ? text.slice(0, 107) + '…' : text
  }
  return pineIsOverlay(script) ? 'Pine script on the price pane.' : 'Pine script in its own pane.'
}

/** Input titles (`input.int(14, "Length")`…) in source order, for the info popover. */
export function pineInputTitles(script: string, max = 10): string[] {
  const out: string[] = []
  const re = /\binput(?:\.\w+)?\s*\(([^\n]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(script)) && out.length < max) {
    const t = /(?:title\s*=\s*)?["']([^"']{1,40})["']/.exec(m[1])
    if (t && out.indexOf(t[1]) === -1) out.push(t[1])
  }
  return out
}

/** A built-in's inputs in one line: "Length 14 · Source · Timeframe". */
export function inputsSummary(def: IndicatorDef): string {
  const parts = def.params.map((p) =>
    p.options ? p.label + ' ' + (p.options[p.default] || '') : p.label + ' ' + p.default,
  )
  if (def.sourced) parts.push('Source')
  if (takesMtf(def)) parts.push('Timeframe')
  return parts.length ? parts.join(' · ') : 'No inputs'
}

const lower = (s: string) => s.toLowerCase()

const builtinItem = (def: IndicatorDef): SearchItem => {
  const aliases = ALIASES[def.id] || []
  return {
    key: def.id,
    kind: 'builtin',
    name: def.name,
    group: def.group,
    desc: DESCRIPTIONS[def.id] || '',
    aliases,
    tag: def.placement,
    def,
    lname: lower(def.name),
    laliases: aliases.map(lower).concat(def.id),
  }
}

const pineItem = (kind: 'example' | 'tv' | 'mine', id: string, name: string, script: string, group: string): SearchItem => ({
  key: (kind === 'example' ? 'ex:' : kind === 'tv' ? 'tv:' : 'my:') + id,
  kind,
  name,
  group,
  desc: pineDescription(script),
  aliases: [],
  tag: 'Pine',
  script,
  lname: lower(name),
  laliases: [],
})

export interface IndexSources {
  examples?: readonly PineExample[]
  tv?: readonly PineExample[]
  mine?: readonly SavedScript[]
}

/** Every entry the dialog can add, in catalogue order. */
export function buildIndex(src: IndexSources = {}): SearchItem[] {
  const out = INDICATORS.map(builtinItem)
  for (const x of src.examples || []) out.push(pineItem('example', x.id, x.name, x.script, x.group || EXAMPLES_GROUP))
  for (const x of src.tv || []) out.push(pineItem('tv', x.id, x.name, x.script, communityGroup(x.group)))
  for (const s of src.mine || []) out.push(pineItem('mine', s.id, s.name, s.script, MINE_GROUP))
  return out
}

/** Word starts: position 0 and every character after a non-alphanumeric. */
const isWordStart = (s: string, i: number) => i === 0 || !/[a-z0-9]/i.test(s[i - 1])

/**
 * How well `q` (lower case, trimmed) matches `text` (lower case): 0 prefix,
 * 1 word start, 2 substring, 3 acronym (letters in order on word starts),
 * null none; plus the matched ranges. A query of several words matches
 * when every word does (the worst word's tier counts).
 */
export function matchText(text: string, q: string): { tier: number; ranges: Array<[number, number]> } | null {
  const words = q.split(/\s+/).filter(Boolean)
  if (!words.length) return { tier: 0, ranges: [] }
  let tier = 0
  const ranges: Array<[number, number]> = []
  for (const w of words) {
    let at = text.indexOf(w)
    if (at !== -1) {
      // The best-placed occurrence: a word start beats a mid-word hit.
      let best = at
      let bestTier = at === 0 ? 0 : isWordStart(text, at) ? 1 : 2
      while (bestTier > 1 && (at = text.indexOf(w, at + 1)) !== -1) {
        const t = isWordStart(text, at) ? 1 : 2
        if (t < bestTier) {
          bestTier = t
          best = at
        }
      }
      tier = Math.max(tier, bestTier)
      ranges.push([best, best + w.length])
      continue
    }
    // Subsequence on word starts — an acronym: "tsi" → True Strength Index,
    // "lrc" → Linear Regression Channel. Any-letter subsequences made "rsi"
    // reach "Price Oscillator", so they are not offered.
    let i = 0
    const pos: number[] = []
    for (const ch of w) {
      while (i < text.length && !(text[i] === ch && isWordStart(text, i))) i++
      if (i === text.length) return null
      pos.push(i++)
    }
    tier = 3
    for (const p of pos) ranges.push([p, p + 1])
  }
  return { tier, ranges }
}

const GROUP_ORDER: string[] = [...INDICATOR_GROUPS]
const KIND_ORDER: Record<SearchKind, number> = { builtin: 0, example: 1, tv: 2, mine: 3 }
const groupRank = (it: SearchItem) => {
  const g = GROUP_ORDER.indexOf(it.group)
  return (g === -1 ? 50 : g) + KIND_ORDER[it.kind] * 100
}

/** Ranked ties: built-in groups as the registry lists them, then examples, TradingView ports, My scripts; then name. */
export function compareItems(a: SearchItem, b: SearchItem): number {
  return groupRank(a) - groupRank(b) || a.name.localeCompare(b.name)
}

/**
 * Rank `items` for `query`. An empty query returns everything in catalogue
 * order (groups in registry order, entries as listed — SMA, EMA, WMA…).
 * Name matches outrank alias matches of the same tier; ties keep group
 * order, then name.
 */
export function search(items: readonly SearchItem[], query: string): SearchHit[] {
  const q = query.trim().toLowerCase()
  if (!q)
    return items
      .map((item) => ({ item, score: 0, ranges: [] }))
      .sort((a, b) => groupRank(a.item) - groupRank(b.item))
  const hits: SearchHit[] = []
  for (const item of items) {
    const m = matchText(item.lname, q)
    if (m && m.tier < 3) {
      hits.push({ item, score: m.tier, ranges: m.ranges })
      continue
    }
    // Aliases: exact / prefix / word-start / substring only (no subsequence
    // — "ma" would otherwise reach half the catalogue through them).
    let best: SearchHit | null = null
    for (let i = 0; i < item.laliases.length; i++) {
      const am = matchText(item.laliases[i], q)
      if (!am || am.tier > 2) continue
      const score = am.tier + 0.5
      if (!best || score < best.score) best = { item, score, ranges: [], via: item.aliases[i] }
    }
    if (best) hits.push(best)
    else if (m) hits.push({ item, score: m.tier, ranges: m.ranges })
  }
  return hits.sort((a, b) => a.score - b.score || compareItems(a.item, b.item))
}

/** The name split into plain and highlighted pieces, for rendering. */
export function highlight(name: string, ranges: Array<[number, number]>): Array<{ text: string; hit: boolean }> {
  if (!ranges.length) return [{ text: name, hit: false }]
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0])
  const out: Array<{ text: string; hit: boolean }> = []
  let at = 0
  for (const [s, e] of sorted) {
    if (s < at) continue
    if (s > at) out.push({ text: name.slice(at, s), hit: false })
    out.push({ text: name.slice(s, e), hit: true })
    at = e
  }
  if (at < name.length) out.push({ text: name.slice(at), hit: false })
  return out
}
