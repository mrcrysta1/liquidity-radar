// Settings for the large-order walls layer (chart menu "Panes & overlays" →
// Large orders): on/off, the spoof filter's minimum age, whether ended walls
// stay on the chart, and per-coin size thresholds that override CoinGlass's
// defaults (features/orderbook/walls).
import { storageGet, storageSet } from '../../services/storage'
import type { BookMarket } from '../../services/orderbook/bookCore.ts'
import { defaultWallThreshold } from './walls.ts'

const SHOW_KEY = 'lr-showWalls'
const SET_KEY = 'lr-wallSettings'

export interface WallSettings {
  /** Walls younger than this are hidden (seconds). */
  minAgeSec: number
  /** Keep ended walls on the chart, faded, marked filled / pulled. */
  history: boolean
  /** USD thresholds by "BASE|market" (BTC|spot, ETH|perp). */
  thresholds: Record<string, number>
}

export const MIN_AGE_DEFAULT = 15
export const MIN_AGE_MAX = 600

function read(): WallSettings {
  const raw = storageGet<Partial<WallSettings> | null>(SET_KEY, null) || {}
  const t: Record<string, number> = {}
  if (raw.thresholds && typeof raw.thresholds === 'object')
    for (const [k, v] of Object.entries(raw.thresholds)) if (typeof v === 'number' && v > 0) t[k] = v
  const age = Number(raw.minAgeSec)
  return {
    minAgeSec: isFinite(age) && age >= 0 ? Math.min(MIN_AGE_MAX, age) : MIN_AGE_DEFAULT,
    history: raw.history !== false,
    thresholds: t,
  }
}

let show = storageGet<boolean>(SHOW_KEY, true)
let settings = read()
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((fn) => fn())

export function onWallSettingsChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getShowWalls(): boolean {
  return show
}
export function setShowWalls(v: boolean): void {
  show = v
  storageSet(SHOW_KEY, v)
  emit()
}

export function getWallSettings(): WallSettings {
  return settings
}

export function setWallSettings(patch: Partial<Omit<WallSettings, 'thresholds'>>): void {
  settings = { ...settings, ...patch }
  storageSet(SET_KEY, settings)
  emit()
}

const keyOf = (base: string, market: BookMarket): string => String(base).toUpperCase() + '|' + market

/** The threshold in force for a coin and market: the user's, else CoinGlass's default. */
export function wallThreshold(base: string, market: BookMarket): number {
  return settings.thresholds[keyOf(base, market)] ?? defaultWallThreshold(base, market)
}

/** Set (n > 0) or clear (null) a coin's threshold. */
export function setWallThreshold(base: string, market: BookMarket, n: number | null): void {
  const t = { ...settings.thresholds }
  if (n && n > 0) t[keyOf(base, market)] = n
  else delete t[keyOf(base, market)]
  settings = { ...settings, thresholds: t }
  storageSet(SET_KEY, settings)
  emit()
}
