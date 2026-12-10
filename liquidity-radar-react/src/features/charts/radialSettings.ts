// Settings for the chart's radial quick menu (./radialMenu): which timeframes
// sit on the outer ring and which touch gesture opens it. Persisted; the
// Settings tab's "Chart quick menu" card edits them, the ring reads them on
// every open. The pure sanitising lives in ./radialMenuMath (tested there).
import { storageGet, storageSet } from '../../services/storage'
import { allTimeframes } from './timeframes'
import { sanitizeRadialSettings, type RadialSettings } from './radialMenuMath'

export { RADIAL_DEFAULT_TFS, RADIAL_MAX_TFS, RADIAL_MIN_TFS } from './radialMenuMath'
export type { RadialGesture, RadialSettings } from './radialMenuMath'

const KEY = 'lr-radialMenu'
type Listener = (s: RadialSettings) => void
const listeners = new Set<Listener>()

/** Every interval on offer, shortest first (custom ones included). */
export function radialTimeframeIds(): string[] {
  return allTimeframes().map((t) => t.id)
}

let cached: RadialSettings | null = null

export function getRadialSettings(): RadialSettings {
  if (!cached) cached = sanitizeRadialSettings(storageGet<unknown>(KEY, null), radialTimeframeIds())
  return cached
}

export function setRadialSettings(patch: Partial<RadialSettings>): RadialSettings {
  cached = sanitizeRadialSettings({ ...getRadialSettings(), ...patch }, radialTimeframeIds())
  storageSet(KEY, cached)
  listeners.forEach((fn) => fn(cached!))
  return cached
}

export function subscribeRadialSettings(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
