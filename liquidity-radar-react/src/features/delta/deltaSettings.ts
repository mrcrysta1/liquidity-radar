// How the Delta / CVD pane draws: per-bar delta or cumulative (CVD), CVD as a
// line or as candles, where CVD resets, and whether divergence / absorption
// markers are drawn. Saved per browser.
import { storageGet, storageSet } from '../../services/storage'
import { isCvdReset, type CvdReset } from './cvd'

export type DeltaMode = 'delta' | 'cvd'
export type CvdStyle = 'line' | 'candles'
/**
 * Which markets the CVD reads: the charted one (coin units), or Binance spot
 * and the USDⓈ-M perpetual side by side (two lines, USD notional).
 */
export type CvdMarkets = 'chart' | 'spotPerp'
/** In spot + perp mode, which of the two lines are drawn. */
export type PairShow = 'both' | 'spot' | 'perp'
export function isPairShow(x: unknown): x is PairShow {
  return x === 'both' || x === 'spot' || x === 'perp'
}

export interface DeltaSettings {
  mode: DeltaMode
  style: CvdStyle
  reset: CvdReset
  markers: boolean
  markets: CvdMarkets
  pairShow: PairShow
}

const KEY = 'lr-deltaSettings'
export const DELTA_DEFAULTS: DeltaSettings = { mode: 'cvd', style: 'line', reset: 'session', markers: true, markets: 'chart', pairShow: 'both' }

export function normalizeDeltaSettings(raw: Partial<DeltaSettings> | null | undefined): DeltaSettings {
  const r = raw || {}
  return {
    mode: r.mode === 'delta' || r.mode === 'cvd' ? r.mode : DELTA_DEFAULTS.mode,
    style: r.style === 'candles' || r.style === 'line' ? r.style : DELTA_DEFAULTS.style,
    reset: isCvdReset(r.reset) ? r.reset : DELTA_DEFAULTS.reset,
    markers: typeof r.markers === 'boolean' ? r.markers : DELTA_DEFAULTS.markers,
    // Saved before the option existed: one market, as before. Spot + perp is
    // a CVD view, so per-bar delta always reads the charted market.
    markets: r.markets === 'spotPerp' && r.mode !== 'delta' ? 'spotPerp' : 'chart',
    pairShow: isPairShow(r.pairShow) ? r.pairShow : DELTA_DEFAULTS.pairShow,
  }
}

let settings = normalizeDeltaSettings(storageGet<Partial<DeltaSettings> | null>(KEY, null))
const listeners = new Set<() => void>()

export function getDeltaSettings(): DeltaSettings {
  return settings
}

export function setDeltaSettings(patch: Partial<DeltaSettings>): void {
  const next = normalizeDeltaSettings({ ...settings, ...patch })
  if (
    next.mode === settings.mode &&
    next.style === settings.style &&
    next.reset === settings.reset &&
    next.markers === settings.markers &&
    next.markets === settings.markets &&
    next.pairShow === settings.pairShow
  )
    return
  settings = next
  storageSet(KEY, next)
  listeners.forEach((fn) => fn())
}

export function onDeltaSettingsChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Short names, shared by the pane legend and the Panes menu. */
export const RESET_LABEL: Record<CvdReset, string> = {
  session: 'Session',
  visible: 'Visible range',
  loaded: 'All loaded',
}

/** The pane's "Show" choice, shared by the pane popover and the Panes menu. */
export type DeltaView = 'cvd' | 'candles' | 'delta' | 'spotPerp'
export function viewOf(s: DeltaSettings): DeltaView {
  if (s.mode === 'delta') return 'delta'
  if (s.markets === 'spotPerp') return 'spotPerp'
  return s.style === 'candles' ? 'candles' : 'cvd'
}
export function settingsForView(v: string): Partial<DeltaSettings> {
  if (v === 'delta') return { mode: 'delta', markets: 'chart' }
  if (v === 'spotPerp') return { mode: 'cvd', markets: 'spotPerp' }
  return { mode: 'cvd', markets: 'chart', style: v === 'candles' ? 'candles' : 'line' }
}
export const PAIR_SHOW_LABEL: Record<PairShow, string> = {
  both: 'Spot + perp',
  spot: 'Spot only',
  perp: 'Perp only',
}
export const VIEW_LABEL: Record<DeltaView, string> = {
  cvd: 'CVD line',
  candles: 'CVD candles',
  delta: 'Delta per bar',
  spotPerp: 'Spot + Perp CVD',
}
