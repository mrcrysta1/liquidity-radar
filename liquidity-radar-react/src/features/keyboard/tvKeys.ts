// TradingView's default chart hotkeys as pure data and parsing, so the rules
// are testable without a chart. features/keyboard/keyboard.ts wires each
// action to the chart's own functions.

// The pickers listen for these by their literal names (components/chart/
// CoinPicker, IndicatorPicker) so this module stays out of their chunks.
/** Opens the main chart's symbol search; detail.query is the text to start with. */
export const CHART_SYMBOL_SEARCH_EVENT = 'lr:chart-symbol-search'
/** Opens the main chart's indicator picker. */
export const CHART_INDICATORS_EVENT = 'lr:chart-indicators'
/** Opens (or closes) the Data Window side panel of the main chart. */
export const CHART_DATA_WINDOW_EVENT = 'lr:chart-data-window'

/** The parts of a KeyboardEvent the rules read. */
export interface KeyLike {
  key: string
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

/** Alt+letter drawing tools (e.code, so a Mac's Option key works too). */
export const ALT_TOOLS: Record<string, string> = {
  KeyT: 'trend',
  KeyH: 'hline',
  KeyJ: 'hray',
  KeyV: 'vline',
  KeyC: 'cross',
  KeyF: 'fibretr',
}
/** Alt+Shift+letter drawing tools. */
export const ALT_SHIFT_TOOLS: Record<string, string> = {
  KeyR: 'rect',
}

export type ChartAction =
  | { kind: 'tool'; id: string }
  | { kind: 'reset' }
  | { kind: 'invert' }
  | { kind: 'log' }
  | { kind: 'percent' }
  | { kind: 'alert' }
  | { kind: 'watchlist' }
  | { kind: 'snapshot' }
  | { kind: 'maximize' }
  | { kind: 'zoom'; dir: 1 | -1 }
  | { kind: 'scroll'; bars: number }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'save' }
  | { kind: 'symbolSearch' }
  | { kind: 'dataWindow' }

/** Alt+letter (no Shift) actions other than the drawing tools. */
const ALT_ACTIONS: Record<string, ChartAction> = {
  KeyR: { kind: 'reset' },
  KeyI: { kind: 'invert' },
  KeyL: { kind: 'log' },
  KeyP: { kind: 'percent' },
  KeyA: { kind: 'alert' },
  KeyW: { kind: 'watchlist' },
  KeyS: { kind: 'snapshot' },
  KeyD: { kind: 'dataWindow' },
}

/**
 * The chart action a key press asks for, or null. Plain keys that type
 * (letters, digits, "/") are handled separately: see symbolStarter and
 * intervalStarter.
 */
export function chartKeyAction(e: KeyLike): ChartAction | null {
  const mod = e.ctrlKey || e.metaKey
  if (e.altKey && !mod) {
    if (e.key === 'Enter' && !e.shiftKey) return { kind: 'maximize' }
    if (e.shiftKey) return ALT_SHIFT_TOOLS[e.code] ? { kind: 'tool', id: ALT_SHIFT_TOOLS[e.code] } : null
    if (ALT_TOOLS[e.code]) return { kind: 'tool', id: ALT_TOOLS[e.code] }
    return ALT_ACTIONS[e.code] ?? null
  }
  if (mod && !e.altKey) {
    if (e.key === 'ArrowUp' && !e.shiftKey) return { kind: 'zoom', dir: 1 }
    if (e.key === 'ArrowDown' && !e.shiftKey) return { kind: 'zoom', dir: -1 }
    const k = e.key.toLowerCase()
    if (k === 'z') return e.shiftKey ? { kind: 'redo' } : { kind: 'undo' }
    if (k === 'y' && !e.shiftKey) return { kind: 'redo' }
    if (k === 's' && !e.shiftKey) return { kind: 'save' }
    if (k === 'k' && !e.shiftKey) return { kind: 'symbolSearch' }
    return null
  }
  if (!e.altKey && !mod && !e.shiftKey) {
    if (e.key === 'ArrowLeft') return { kind: 'scroll', bars: -1 }
    if (e.key === 'ArrowRight') return { kind: 'scroll', bars: 1 }
  }
  return null
}

/** A plain letter: on the chart it opens symbol search with that letter typed. */
export function symbolStarter(e: KeyLike): boolean {
  return !e.altKey && !e.ctrlKey && !e.metaKey && /^[a-zA-Z]$/.test(e.key)
}

/** A digit or ",": on the chart it opens the interval box (with the digit typed). */
export function intervalStarter(e: KeyLike): boolean {
  return !e.altKey && !e.ctrlKey && !e.metaKey && /^[0-9,]$/.test(e.key)
}

const UNIT: Record<string, string> = {
  s: 's',
  S: 's',
  m: 'm',
  h: 'h',
  H: 'h',
  d: 'd',
  D: 'd',
  w: 'w',
  W: 'w',
  M: 'M',
}

/**
 * A typed interval, TradingView style, as an interval id ("5m", "4h", "1d"):
 * a bare number is minutes ("5", "60" = 1h, "240" = 4h), a unit alone means
 * one of it ("D", "W"), and S/H/D/W/M are seconds, hours, days, weeks and
 * months (lower-case m is minutes). Whole multiples roll up to the larger
 * unit, as TradingView shows them ("120" = 2h, "1440" = 1d, "7D" = 1w).
 * Null when it is not an interval at all.
 */
export function parseTvInterval(text: string): string | null {
  const m = /^(\d*)\s*([a-zA-Z]?)$/.exec(String(text || '').trim())
  if (!m || (!m[1] && !m[2])) return null
  const n = m[1] ? parseInt(m[1], 10) : 1
  if (!(n > 0) || n > 100000) return null
  let unit = m[2] ? UNIT[m[2]] : 'm'
  if (!unit) return null
  let v = n
  if (unit === 's' && v % 60 === 0) {
    v /= 60
    unit = 'm'
  }
  if (unit === 'm' && v % 60 === 0) {
    v /= 60
    unit = 'h'
  }
  if (unit === 'h' && v % 24 === 0) {
    v /= 24
    unit = 'd'
  }
  if (unit === 'd' && v % 7 === 0) {
    v /= 7
    unit = 'w'
  }
  return v + unit
}
