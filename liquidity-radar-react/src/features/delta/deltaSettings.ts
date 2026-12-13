// How the Delta / CVD pane draws: per-bar delta or cumulative (CVD), CVD as a
// line or as candles, where CVD resets, and whether divergence / absorption
// markers are drawn. Saved per browser.
import { storageGet, storageSet } from '../../services/storage'
import { isCvdReset, type CvdReset } from './cvd'

export type DeltaMode = 'delta' | 'cvd'
export type CvdStyle = 'line' | 'candles'

export interface DeltaSettings {
  mode: DeltaMode
  style: CvdStyle
  reset: CvdReset
  markers: boolean
}

const KEY = 'lr-deltaSettings'
export const DELTA_DEFAULTS: DeltaSettings = { mode: 'cvd', style: 'line', reset: 'session', markers: true }

export function normalizeDeltaSettings(raw: Partial<DeltaSettings> | null | undefined): DeltaSettings {
  const r = raw || {}
  return {
    mode: r.mode === 'delta' || r.mode === 'cvd' ? r.mode : DELTA_DEFAULTS.mode,
    style: r.style === 'candles' || r.style === 'line' ? r.style : DELTA_DEFAULTS.style,
    reset: isCvdReset(r.reset) ? r.reset : DELTA_DEFAULTS.reset,
    markers: typeof r.markers === 'boolean' ? r.markers : DELTA_DEFAULTS.markers,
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
    next.markers === settings.markers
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
