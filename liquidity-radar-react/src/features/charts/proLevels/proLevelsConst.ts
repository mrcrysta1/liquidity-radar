// Settings constants for the Pro levels overlays, kept apart from
// proLevelsMath so the settings module (loaded with the chart toolbar) does
// not pull the Pro Desk's liquidation and options code into the first bundle.
export const LIQ_TOP_DEFAULT = 6
export const LIQ_TOP_MIN = 1
export const LIQ_TOP_MAX = 12
export const clampLiqTop = (n: number): number =>
  Number.isFinite(n) ? Math.min(LIQ_TOP_MAX, Math.max(LIQ_TOP_MIN, Math.round(n))) : LIQ_TOP_DEFAULT

export type OptExpiryMode = 'nearest' | 'monthly' | 'all'
export const OPT_MODES: Array<{ id: OptExpiryMode; label: string }> = [
  { id: 'nearest', label: 'Nearest expiry' },
  { id: 'monthly', label: 'Nearest monthly' },
  { id: 'all', label: 'All expiries' },
]
export const isOptMode = (v: unknown): v is OptExpiryMode => v === 'nearest' || v === 'monthly' || v === 'all'
