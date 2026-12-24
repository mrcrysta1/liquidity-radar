// Pine Screener — the pure part. A Pine indicator or strategy runs over many
// symbols (features/screener/pineRun.ts fetches the klines and drives the
// worker); this module decides, from one run's PineResult, whether a symbol
// matches and what its columns show, builds the symbol universe, sorts the
// rows, writes the CSV and keeps the saved configurations sane. Nothing here
// touches the network, the DOM or the clock, so it runs under vitest and in
// scripts/test-engines.mjs.
import type { InputValue, PineBar, PineResult, RunOptions } from '../charts/pine/runtime'

export const PS_TFS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d'] as const
export type PsTf = (typeof PS_TFS)[number]
export const TF_MS: Record<PsTf, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
}

/** The most symbols one run covers (one klines call each). */
export const MAX_UNIVERSE = 100
/** Plot values shown as extra columns. */
export const MAX_COLUMNS = 3
export const MAX_SAVED_CONFIGS = 20
export const MIN_BARS = 50
export const MAX_BARS = 1000

export type PlotOp = 'gt' | 'lt' | 'crossAbove' | 'crossBelow' | 'truthy'
export const PLOT_OPS: Array<{ op: PlotOp; label: string; rhs: boolean }> = [
  { op: 'gt', label: 'is above', rhs: true },
  { op: 'lt', label: 'is below', rhs: true },
  { op: 'crossAbove', label: 'crosses above', rhs: true },
  { op: 'crossBelow', label: 'crosses below', rhs: true },
  { op: 'truthy', label: 'is true (non-zero)', rhs: false },
]

export type PsRhs = { kind: 'plot'; plot: string } | { kind: 'value'; value: number }
export type PsCondition =
  /** The script's n-th alertcondition() is true on the evaluated bar. */
  | { kind: 'alert'; index: number }
  /** A plot compared with another plot or a number on the evaluated bar. */
  | { kind: 'plot'; plot: string; op: PlotOp; rhs: PsRhs }
  /** A strategy() entered a trade in this direction within the last `within` bars. */
  | { kind: 'strategy'; dir: 'long' | 'short' | 'any'; within: number }

export type PsUniverse =
  | { kind: 'watchlist'; id: string }
  | { kind: 'perps'; n: number }
  | { kind: 'spot'; n: number }
  | { kind: 'custom'; symbols: string[] }

export type PsMarket = 'spot' | 'perp'

export interface PsConfig {
  id: string
  name: string
  /** Where the source came from, for the picker; the script itself is kept inline. */
  source: { kind: 'saved' | 'example' | 'paste'; id?: string }
  script: string
  /** Input overrides, keyed as the chart keys them (PineInput.key). */
  inputs: Record<string, InputValue>
  universe: PsUniverse
  /** Which Binance market the klines come from. */
  market: PsMarket
  tf: PsTf
  condition: PsCondition
  /** Plot keys shown as columns (at most MAX_COLUMNS). */
  columns: string[]
  /** Judge the last closed bar (true) rather than the still-forming one. */
  closedBar: boolean
  /** Per-symbol script budget, ms. */
  maxMs: number
  /** Klines per symbol. */
  bars: number
  /** Re-run every N minutes while the tab is open; 0 = off. */
  everyMin: number
}

export interface PsTicker {
  symbol: string
  last: number
  pct: number
  qvol: number
}

export interface PsRow {
  symbol: string
  price: number | null
  pct: number | null
  match: boolean
  /** Strategies: the direction of the last entry ('long' / 'short'), else undefined. */
  signal?: 'long' | 'short'
  /** Bars since the condition was last true (0 = on the evaluated bar); null = never. */
  barsSince: number | null
  /** One value per configured column, at the evaluated bar. */
  values: Array<number | null>
  /** The script failed on this symbol: the message. */
  error?: string
  ms?: number
}

export interface PsEval {
  match: boolean
  signal?: 'long' | 'short'
  barsSince: number | null
  values: Array<number | null>
}

export const uid = () => 'ps' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

export function defaultConfig(): PsConfig {
  return {
    id: uid(),
    name: '',
    source: { kind: 'example', id: 'ex_rsi_signals' },
    script: '',
    inputs: {},
    universe: { kind: 'perps', n: 40 },
    market: 'perp',
    tf: '1h',
    condition: { kind: 'alert', index: 0 },
    columns: [],
    closedBar: true,
    maxMs: 2000,
    bars: 300,
    everyMin: 0,
  }
}

// ---- condition evaluation ---------------------------------------------------

/** Which bar a run is judged on: the last closed one, or the forming one. */
export function evalBar(bars: number, closedBar: boolean): number {
  return closedBar ? bars - 2 : bars - 1
}

const plotValues = (r: PineResult, key: string): Array<number | null> | undefined =>
  r.plots.find((p) => p.key === key)?.values

const num = (v: number | null | undefined): number | null => (v != null && Number.isFinite(v) ? v : null)

/** The condition on bar `i`: true, false, or null where it cannot be told (na). */
export function truthAt(r: PineResult, cond: PsCondition, i: number): boolean | null {
  if (i < 0) return null
  if (cond.kind === 'alert') {
    const ac = r.alertconditions?.[cond.index]
    if (!ac) return null
    const v = ac.values[i]
    return v == null ? null : v === true
  }
  if (cond.kind === 'plot') {
    const a = plotValues(r, cond.plot)
    if (!a) return null
    const av = num(a[i])
    if (av == null) return null
    if (cond.op === 'truthy') return av !== 0
    const b = cond.rhs.kind === 'value' ? null : plotValues(r, cond.rhs.plot)
    const bv = cond.rhs.kind === 'value' ? cond.rhs.value : b ? num(b[i]) : null
    if (bv == null || !Number.isFinite(bv)) return null
    if (cond.op === 'gt') return av > bv
    if (cond.op === 'lt') return av < bv
    // Crosses need the previous bar too.
    if (i === 0) return null
    const ap = num(a[i - 1])
    const bp = cond.rhs.kind === 'value' ? cond.rhs.value : b ? num(b[i - 1]) : null
    if (ap == null || bp == null) return null
    return cond.op === 'crossAbove' ? ap <= bp && av > bv : ap >= bp && av < bv
  }
  // strategy: an entry on this very bar, in the asked direction
  const trades = r.strategy?.trades
  if (!trades) return null
  return trades.some((t) => t.entryBar === i && (cond.dir === 'any' || t.dir === cond.dir))
}

/**
 * Judge one run. `bars` is how many candles it ran over (the last may be the
 * forming bar). Strategies match when their last entry in the asked direction
 * is fewer than `within` bars old; everything else is read on the evaluated
 * bar, and "bars since" walks back to the last true bar.
 */
export function evaluateResult(r: PineResult, bars: number, cond: PsCondition, columns: string[], closedBar: boolean): PsEval {
  const at = evalBar(bars, closedBar)
  const values = columns.map((k) => (at >= 0 ? num(plotValues(r, k)?.[at]) : null))
  if (at < 0) return { match: false, barsSince: null, values }
  if (cond.kind === 'strategy') {
    const trades = r.strategy?.trades ?? []
    let lastBar = -1
    let signal: 'long' | 'short' | undefined
    for (const t of trades) {
      if (t.entryBar > at || t.entryBar < lastBar) continue
      if (cond.dir !== 'any' && t.dir !== cond.dir) continue
      lastBar = t.entryBar
      signal = t.dir
    }
    const barsSince = lastBar < 0 ? null : at - lastBar
    return { match: barsSince != null && barsSince < Math.max(1, cond.within), signal, barsSince, values }
  }
  const match = truthAt(r, cond, at) === true
  let barsSince: number | null = null
  for (let i = at; i >= 0; i--) {
    if (truthAt(r, cond, i) === true) {
      barsSince = at - i
      break
    }
  }
  return { match, barsSince, values }
}

/** 24h change from the candles themselves, when the series reaches back a day. */
export function pctFromCandles(candles: PineBar[], tf: PsTf, closedBar: boolean): number | null {
  const at = evalBar(candles.length, closedBar)
  const back = Math.round(86_400_000 / TF_MS[tf])
  const i = at - back
  if (at < 0 || i < 0) return null
  const a = candles[i]?.c
  const b = candles[at]?.c
  return a && b && Number.isFinite(a) && Number.isFinite(b) && a > 0 ? ((b - a) / a) * 100 : null
}

export type PineRunner = (
  script: string,
  candles: PineBar[],
  inputs: Record<string, InputValue>,
  opts: RunOptions,
) => PineResult

/**
 * One symbol through the screener: run the script (with `run`, the real
 * runPine or a worker stand-in) and judge the result. A script error becomes
 * an error row rather than a throw, so one bad symbol never stops the scan.
 */
export function screenSymbol(
  run: PineRunner,
  cfg: Pick<PsConfig, 'script' | 'inputs' | 'condition' | 'columns' | 'closedBar' | 'maxMs' | 'tf'>,
  symbol: string,
  candles: PineBar[],
  ticker?: PsTicker | null,
  opts: RunOptions = {},
): PsRow {
  const at = evalBar(candles.length, cfg.closedBar)
  const price = ticker?.last ?? num(candles[at]?.c)
  const pct = ticker ? ticker.pct : pctFromCandles(candles, cfg.tf, cfg.closedBar)
  const base = { symbol, price, pct, values: cfg.columns.map(() => null) as Array<number | null> }
  if (candles.length < 3) return { ...base, match: false, barsSince: null, error: 'Not enough candles' }
  try {
    const r = run(cfg.script, candles, cfg.inputs, { ...opts, maxMs: cfg.maxMs, ticker: symbol, period: pinePeriod(cfg.tf) })
    return { ...base, ...evaluateResult(r, candles.length, cfg.condition, cfg.columns, cfg.closedBar) }
  } catch (e) {
    return { ...base, match: false, barsSince: null, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Judge a run that already happened (the worker's answer). */
export function rowFromResult(
  cfg: Pick<PsConfig, 'condition' | 'columns' | 'closedBar' | 'tf'>,
  symbol: string,
  candles: PineBar[],
  r: PineResult,
  ticker?: PsTicker | null,
): PsRow {
  const at = evalBar(candles.length, cfg.closedBar)
  return {
    symbol,
    price: ticker?.last ?? num(candles[at]?.c),
    pct: ticker ? ticker.pct : pctFromCandles(candles, cfg.tf, cfg.closedBar),
    ...evaluateResult(r, candles.length, cfg.condition, cfg.columns, cfg.closedBar),
  }
}

/** Pine's spelling of a timeframe id (same rule as charts/pine/indicator.ts pinePeriod). */
export function pinePeriod(tf: string): string {
  const m = /^(\d+)([mhd])$/.exec(tf)
  if (!m) return ''
  const n = Number(m[1])
  return m[2] === 'm' ? String(n) : m[2] === 'h' ? String(n * 60) : n === 1 ? 'D' : n + 'D'
}

// ---- universe ---------------------------------------------------------------

/** "BTC" → "BTCUSDT"; a full pair stays as it is. */
export const pairOf = (s: string): string => {
  const u = s.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '')
  return !u ? '' : /USDT$/.test(u) ? u : u + 'USDT'
}

export function parseSymbolList(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(/[\s,;]+/)) {
    const p = pairOf(part)
    if (p && !out.includes(p)) out.push(p)
    if (out.length >= MAX_UNIVERSE) break
  }
  return out
}

export interface UniverseSources {
  watchlists: Array<{ id: string; symbols: string[] }>
  /** Binance USDT perps by 24h quote volume (null when the ticker never loaded). */
  perps: PsTicker[] | null
  /** Tracked spot pairs with a live ticker. */
  spot: PsTicker[]
}

const byVolume = (rows: PsTicker[], n: number): string[] =>
  rows
    .slice()
    .sort((a, b) => b.qvol - a.qvol)
    .slice(0, Math.max(1, Math.min(MAX_UNIVERSE, n)))
    .map((r) => r.symbol)

/** The symbols a configuration covers, in scan order, at most MAX_UNIVERSE. */
export function buildUniverse(u: PsUniverse, src: UniverseSources): string[] {
  if (u.kind === 'watchlist') {
    const l = src.watchlists.find((w) => w.id === u.id) ?? src.watchlists[0]
    const out: string[] = []
    for (const s of l?.symbols ?? []) {
      const p = pairOf(s)
      if (p && !out.includes(p)) out.push(p)
    }
    return out.slice(0, MAX_UNIVERSE)
  }
  if (u.kind === 'perps') return byVolume(src.perps ?? [], u.n)
  if (u.kind === 'spot') return byVolume(src.spot, u.n)
  return u.symbols.slice(0, MAX_UNIVERSE)
}

// ---- rows: sort, csv --------------------------------------------------------

export type PsSortKey = 'symbol' | 'price' | 'pct' | 'match' | 'barsSince' | 'c0' | 'c1' | 'c2'
export interface PsSort {
  key: PsSortKey
  dir: 'asc' | 'desc'
}
export const DEFAULT_PS_SORT: PsSort = { key: 'match', dir: 'desc' }

export function sortValue(r: PsRow, key: PsSortKey): number | string | null {
  switch (key) {
    case 'symbol':
      return r.symbol
    case 'price':
      return r.price
    case 'pct':
      return r.pct
    case 'match':
      // Matches first, then the most recent signal, errors last.
      return r.error ? -2 : r.match ? 1 + 1 / (2 + (r.barsSince ?? 0)) : r.barsSince == null ? -1 : 0
    case 'barsSince':
      return r.barsSince
    default:
      return r.values[Number(key.slice(1))] ?? null
  }
}

/** Stable sort; nulls (and errors) sink to the bottom whatever the direction. */
export function sortRows(rows: PsRow[], s: PsSort): PsRow[] {
  const m = s.dir === 'asc' ? 1 : -1
  return rows
    .map((r, i) => ({ r, i, v: sortValue(r, s.key) }))
    .sort((a, b) => {
      if (a.v == null && b.v == null) return a.i - b.i
      if (a.v == null) return 1
      if (b.v == null) return -1
      if (typeof a.v === 'string' || typeof b.v === 'string') return m * String(a.v).localeCompare(String(b.v)) || a.i - b.i
      return m * (a.v - b.v) || a.i - b.i
    })
    .map((x) => x.r)
}

export function nextSort(cur: PsSort, key: PsSortKey): PsSort {
  if (cur.key !== key) return { key, dir: key === 'symbol' ? 'asc' : 'desc' }
  return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
}

const csvCell = (v: unknown): string => {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** The results as CSV (header row first); `columns` are the plot column labels. */
export function toCsv(rows: PsRow[], columns: string[]): string {
  const head = ['symbol', 'price', 'change_24h_pct', 'match', 'signal', 'bars_since', ...columns, 'error']
  const lines = [head.map(csvCell).join(',')]
  for (const r of rows) {
    lines.push(
      [r.symbol, r.price, r.pct == null ? '' : r.pct.toFixed(2), r.match ? 'true' : 'false', r.signal ?? '', r.barsSince, ...columns.map((_, i) => r.values[i] ?? null), r.error ?? '']
        .map(csvCell)
        .join(','),
    )
  }
  return lines.join('\n') + '\n'
}

// ---- saved configurations ---------------------------------------------------

export const PS_CONFIGS_KEY = 'lr-pineScreeners'

const isTf = (v: unknown): v is PsTf => typeof v === 'string' && (PS_TFS as readonly string[]).includes(v)
const clampInt = (v: unknown, lo: number, hi: number, def: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def
}

export function sanitizeCondition(raw: unknown): PsCondition {
  const c = (raw ?? {}) as Record<string, unknown>
  if (c.kind === 'plot' && typeof c.plot === 'string') {
    const op = PLOT_OPS.some((o) => o.op === c.op) ? (c.op as PlotOp) : 'gt'
    const rr = (c.rhs ?? {}) as Record<string, unknown>
    const rhs: PsRhs =
      rr.kind === 'plot' && typeof rr.plot === 'string'
        ? { kind: 'plot', plot: rr.plot }
        : { kind: 'value', value: Number.isFinite(Number(rr.value)) ? Number(rr.value) : 0 }
    return { kind: 'plot', plot: c.plot, op, rhs }
  }
  if (c.kind === 'strategy') {
    const dir = c.dir === 'long' || c.dir === 'short' ? c.dir : 'any'
    return { kind: 'strategy', dir, within: clampInt(c.within, 1, 500, 3) }
  }
  return { kind: 'alert', index: clampInt(c.index, 0, 50, 0) }
}

export function sanitizeUniverse(raw: unknown): PsUniverse {
  const u = (raw ?? {}) as Record<string, unknown>
  if (u.kind === 'watchlist') return { kind: 'watchlist', id: typeof u.id === 'string' ? u.id : 'fav' }
  if (u.kind === 'spot') return { kind: 'spot', n: clampInt(u.n, 1, MAX_UNIVERSE, 30) }
  if (u.kind === 'custom')
    return { kind: 'custom', symbols: Array.isArray(u.symbols) ? parseSymbolList(u.symbols.filter((s) => typeof s === 'string').join(' ')) : [] }
  return { kind: 'perps', n: clampInt(u.n, 1, MAX_UNIVERSE, 40) }
}

export function sanitizeConfig(raw: unknown, maxScript = 96000): PsConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  if (typeof c.script !== 'string') return null
  const d = defaultConfig()
  const src = (c.source ?? {}) as Record<string, unknown>
  const inputs: Record<string, InputValue> = {}
  if (c.inputs && typeof c.inputs === 'object')
    for (const [k, v] of Object.entries(c.inputs as Record<string, unknown>))
      if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') inputs[k.slice(0, 80)] = v
  return {
    id: typeof c.id === 'string' && c.id ? c.id.slice(0, 40) : d.id,
    name: typeof c.name === 'string' ? c.name.slice(0, 60) : '',
    source: {
      kind: src.kind === 'saved' || src.kind === 'paste' ? src.kind : 'example',
      id: typeof src.id === 'string' ? src.id.slice(0, 60) : undefined,
    },
    script: c.script.slice(0, maxScript),
    inputs,
    universe: sanitizeUniverse(c.universe),
    market: c.market === 'spot' ? 'spot' : 'perp',
    tf: isTf(c.tf) ? c.tf : d.tf,
    condition: sanitizeCondition(c.condition),
    columns: Array.isArray(c.columns) ? c.columns.filter((k): k is string => typeof k === 'string').slice(0, MAX_COLUMNS) : [],
    closedBar: c.closedBar !== false,
    maxMs: clampInt(c.maxMs, 200, 20_000, d.maxMs),
    bars: clampInt(c.bars, MIN_BARS, MAX_BARS, d.bars),
    everyMin: clampInt(c.everyMin, 0, 240, 0),
  }
}

/** A stored list: well-formed entries only, unique ids, at most MAX_SAVED_CONFIGS. */
export function sanitizeConfigs(raw: unknown): PsConfig[] {
  if (!Array.isArray(raw)) return []
  const out: PsConfig[] = []
  const seen = new Set<string>()
  for (const r of raw) {
    const c = sanitizeConfig(r)
    if (!c || seen.has(c.id)) continue
    seen.add(c.id)
    out.push(c)
    if (out.length >= MAX_SAVED_CONFIGS) break
  }
  return out
}

/** Save or overwrite (by id); null when the list is full and `c` is new. */
export function upsertConfig(list: PsConfig[], c: PsConfig): PsConfig[] | null {
  const i = list.findIndex((x) => x.id === c.id)
  if (i === -1) {
    if (list.length >= MAX_SAVED_CONFIGS) return null
    return [c, ...list]
  }
  return list.map((x) => (x.id === c.id ? c : x))
}
