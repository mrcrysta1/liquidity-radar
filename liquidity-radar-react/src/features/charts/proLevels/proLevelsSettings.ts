// On/off and options for the Pro-Desk-fed chart overlays (Panes & overlays →
// Liquidation levels / Options levels). Saved per browser. Both start OFF:
// each one costs network calls every five minutes (four Binance futures
// endpoints, or Deribit's ~1k-row option book), so they are opt-in.
import { storageGet, storageSet } from '../../../services/storage'
import { LIQ_TOP_DEFAULT, clampLiqTop, isOptMode, type OptExpiryMode } from './proLevelsConst'

const LIQ_KEY = 'lr-showLiqLevels'
const LIQ_TOP_KEY = 'lr-liqLevelsTop'
const OPT_KEY = 'lr-showOptLevels'
const OPT_MODE_KEY = 'lr-optLevelsMode'

let showLiq = storageGet<boolean>(LIQ_KEY, false) === true
let liqTop = clampLiqTop(Number(storageGet<unknown>(LIQ_TOP_KEY, LIQ_TOP_DEFAULT)))
let showOpt = storageGet<boolean>(OPT_KEY, false) === true
const storedMode = storageGet<unknown>(OPT_MODE_KEY, 'nearest')
let optMode: OptExpiryMode = isOptMode(storedMode) ? storedMode : 'nearest'

const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((fn) => fn())

export function onProLevelsSettingsChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export const getShowLiqLevels = (): boolean => showLiq
export function setShowLiqLevels(v: boolean): void {
  if (v === showLiq) return
  showLiq = v
  storageSet(LIQ_KEY, v)
  emit()
}

export const getLiqLevelsTop = (): number => liqTop
export function setLiqLevelsTop(n: number): void {
  const v = clampLiqTop(n)
  if (v === liqTop) return
  liqTop = v
  storageSet(LIQ_TOP_KEY, v)
  emit()
}

export const getShowOptLevels = (): boolean => showOpt
export function setShowOptLevels(v: boolean): void {
  if (v === showOpt) return
  showOpt = v
  storageSet(OPT_KEY, v)
  emit()
}

export const getOptLevelsMode = (): OptExpiryMode => optMode
export function setOptLevelsMode(m: OptExpiryMode): void {
  if (!isOptMode(m) || m === optMode) return
  optMode = m
  storageSet(OPT_MODE_KEY, m)
  emit()
}
