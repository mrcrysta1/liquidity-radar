// Settings for the chart's Liquidations layer (chart menu "Panes & overlays"
// → Liquidations): on/off (on by default; it only draws on coins with a
// Binance USDⓈ-M perpetual) and which size tiers are shown. Saved per browser.
import { storageGet, storageSet } from '../../services/storage'
import { LIQ_TIER_COUNT } from './liqMath'

const SHOW_KEY = 'lr-showLiquidations'
const TIERS_KEY = 'lr-liqTiers'

const readTiers = (): boolean[] => {
  const raw = storageGet<unknown>(TIERS_KEY, null)
  const t = Array.isArray(raw) ? raw : []
  return Array.from({ length: LIQ_TIER_COUNT }, (_, i) => t[i] !== false)
}

let show = storageGet<boolean>(SHOW_KEY, true) !== false
let tiers = readTiers()
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((fn) => fn())

export function onLiqSettingsChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function getShowLiquidations(): boolean {
  return show
}
export function setShowLiquidations(v: boolean): void {
  if (v === show) return
  show = v
  storageSet(SHOW_KEY, v)
  emit()
}

export function getLiqTiers(): boolean[] {
  return tiers
}
/** Show or hide one size tier. */
export function toggleLiqTier(i: number): void {
  if (!(i >= 0 && i < LIQ_TIER_COUNT)) return
  tiers = tiers.map((v, j) => (j === i ? !v : v))
  storageSet(TIERS_KEY, tiers)
  emit()
}
