// Whale bubble display settings: how close in time same-side orders must be to
// merge into one sweep, and the bubble size slider. Saved per browser.
import { storageGet, storageSet } from '../../services/storage'

export const CLUSTER_STEPS = [0, 50, 100, 250, 500] as const
export const SIZE_MIN = 0.5
export const SIZE_MAX = 2

export interface WhaleSettings {
  /** Same-side orders within this many ms merge into one bubble (0 = off). */
  clusterMs: number
  /** Bubble size multiplier. */
  size: number
}

const KEY = 'lr-whaleSettings'
export const WHALE_DEFAULTS: WhaleSettings = { clusterMs: 100, size: 1 }

export function normalizeWhaleSettings(raw: Partial<WhaleSettings> | null | undefined): WhaleSettings {
  const r = raw || {}
  const ms = Number(r.clusterMs)
  const size = Number(r.size)
  return {
    clusterMs: (CLUSTER_STEPS as readonly number[]).includes(ms) ? ms : WHALE_DEFAULTS.clusterMs,
    size: Number.isFinite(size) ? Math.max(SIZE_MIN, Math.min(SIZE_MAX, Math.round(size * 10) / 10)) : WHALE_DEFAULTS.size,
  }
}

let settings = normalizeWhaleSettings(storageGet<Partial<WhaleSettings> | null>(KEY, null))
const listeners = new Set<() => void>()

export function getWhaleSettings(): WhaleSettings {
  return settings
}

export function setWhaleSettings(patch: Partial<WhaleSettings>): void {
  const next = normalizeWhaleSettings({ ...settings, ...patch })
  if (next.clusterMs === settings.clusterMs && next.size === settings.size) return
  settings = next
  storageSet(KEY, next)
  listeners.forEach((fn) => fn())
}

export function onWhaleSettingsChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
