// On/off state for the chart overlays this session adds: Delta (CVD) pane,
// Whale-print bubbles, Volume Profile, multi-timeframe confluence strip,
// order-book imbalance gauge, and the ML prediction panel. Kept separate
// from the indicator store on purpose — these aren't user-configurable
// indicators, just layers to show or hide.
import { storageGet, storageSet } from '../../services/storage'
import {
  VP_MODE_DEFAULT,
  VP_PERIOD_BARS_DEFAULT,
  VP_ROWS_DEFAULT,
  VP_VA_DEFAULT,
  clampPeriodBars,
  clampRows,
  clampValueArea,
  isSessionBreakKind,
  isSessionBreakZone,
  isVpAnchorBy,
  isVpDisplay,
  isVpMode,
  isVpPeriod,
  type SessionBreakKind,
  type SessionBreakZone,
  type VpAnchorBy,
  type VpDisplay,
  type VpMode,
  type VpPeriod,
} from './volumeProfile'

const DELTA_KEY = 'lr-showDelta'
const WHALE_KEY = 'lr-showWhaleBubbles'
const VP_KEY = 'lr-showVolumeProfile'
const VP_SETTINGS_KEY = 'lr-vpSettings'
const MTF_KEY = 'lr-showConfluence'
const OB_KEY = 'lr-showObGauge'
const ML_KEY = 'lr-showMLPrediction'
const RL_KEY = 'lr-showRLPolicy'

let showDelta = storageGet<boolean>(DELTA_KEY, true)
let showWhales = storageGet<boolean>(WHALE_KEY, true)
let showVP = storageGet<boolean>(VP_KEY, true)

/**
 * Volume profile look: rows (price buckets), value-area %, row colouring
 * (value area, taker up/down, net delta), naked session POCs, the developing
 * POC (off by default), and which bars it profiles (visible range, today's
 * session, last 24 h, all loaded).
 */
export interface VolumeProfileSettings {
  rows: number
  valueArea: number
  display: VpDisplay
  naked: boolean
  mode: VpMode
  /** Developing POC: the POC bar by bar through the profiled bars. */
  dpoc: boolean
  /** Periodic mode: the period, and the bar count for 'bars'. */
  period: VpPeriod
  periodBars: number
  /** Periodic mode: developing POC / VAH / VAL lines through each period. */
  devLevels: boolean
  /** Auto-anchored mode: the bar the profile anchors to. */
  anchorBy: VpAnchorBy
}
type StoredVP = Partial<VolumeProfileSettings> & { split?: boolean; v?: number }
/**
 * Saved volume-profile settings → current ones. Anything missing or invalid
 * takes its default; settings saved before an option existed keep everything
 * else (the developing POC, added later, starts off).
 */
export function normalizeVPSettings(stored: StoredVP | null | undefined): VolumeProfileSettings {
  const raw = stored || {}
  // Before v2 "All loaded" was the default and really profiled only the last
  // 24 h; nobody chose it for what it now means, so it moves to the new
  // default (visible range). Pick "All loaded" again to keep it.
  const legacyAll = raw.v !== 2 && raw.mode === 'all'
  return {
    rows: clampRows(Number(raw.rows ?? VP_ROWS_DEFAULT)),
    valueArea: clampValueArea(Number(raw.valueArea ?? VP_VA_DEFAULT)),
    display: isVpDisplay(raw.display) ? raw.display : raw.split === true ? 'updown' : 'va',
    naked: raw.naked !== false,
    mode: isVpMode(raw.mode) && !legacyAll ? raw.mode : VP_MODE_DEFAULT,
    dpoc: raw.dpoc === true,
    period: isVpPeriod(raw.period) ? raw.period : 'day',
    periodBars: clampPeriodBars(Number(raw.periodBars ?? VP_PERIOD_BARS_DEFAULT)),
    devLevels: raw.devLevels === true,
    anchorBy: isVpAnchorBy(raw.anchorBy) ? raw.anchorBy : 'high',
  }
}

/**
 * Session breaks: dashed verticals where a new UTC day (the crypto session),
 * week or month starts, on the exchange clock, the browser's or the chart's
 * timezone. Off by default; never drawn from 1d up (volumeProfileOverlay).
 */
export interface SessionBreakSettings {
  on: boolean
  kind: SessionBreakKind
  zone: SessionBreakZone
}
const SESSION_KEY = 'lr-sessionBreaks'
export function normalizeSessionBreaks(raw: Partial<SessionBreakSettings> | null | undefined): SessionBreakSettings {
  const r = raw || {}
  return {
    on: r.on === true,
    kind: isSessionBreakKind(r.kind) ? r.kind : 'day',
    zone: isSessionBreakZone(r.zone) ? r.zone : 'utc',
  }
}
let sessionBreaks = normalizeSessionBreaks(storageGet<Partial<SessionBreakSettings> | null>(SESSION_KEY, null))
export function getSessionBreaks(): SessionBreakSettings {
  return sessionBreaks
}
export function setSessionBreaks(patch: Partial<SessionBreakSettings>): void {
  const next = normalizeSessionBreaks({ ...sessionBreaks, ...patch })
  if (next.on === sessionBreaks.on && next.kind === sessionBreaks.kind && next.zone === sessionBreaks.zone) return
  sessionBreaks = next
  storageSet(SESSION_KEY, next)
  emit()
}
function readVPSettings(): VolumeProfileSettings {
  return normalizeVPSettings(storageGet<StoredVP | null>(VP_SETTINGS_KEY, null))
}
let vpSettings = readVPSettings()
let showConfluence = storageGet<boolean>(MTF_KEY, true)
let showObGauge = storageGet<boolean>(OB_KEY, true)
let showMLPrediction = storageGet<boolean>(ML_KEY, true)
let showRLPolicy = storageGet<boolean>(RL_KEY, false)

type Listener = () => void
const listeners: Listener[] = []
function emit(): void {
  listeners.slice().forEach((fn) => fn())
}
export function onOverlayTogglesChange(fn: Listener): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

export function getShowDelta(): boolean {
  return showDelta
}
export function setShowDelta(v: boolean): void {
  showDelta = v
  storageSet(DELTA_KEY, v)
  emit()
}

export function getShowWhaleBubbles(): boolean {
  return showWhales
}
export function setShowWhaleBubbles(v: boolean): void {
  showWhales = v
  storageSet(WHALE_KEY, v)
  emit()
}

export function getShowVolumeProfile(): boolean {
  return showVP
}
export function setShowVolumeProfile(v: boolean): void {
  showVP = v
  storageSet(VP_KEY, v)
  emit()
}

export function getVolumeProfileSettings(): VolumeProfileSettings {
  return vpSettings
}
export function setVolumeProfileSettings(patch: Partial<VolumeProfileSettings>): void {
  // Normalising the merge validates every field the same way a saved value is.
  const next = normalizeVPSettings({ ...vpSettings, ...patch, v: 2 })
  if ((Object.keys(next) as Array<keyof VolumeProfileSettings>).every((k) => next[k] === vpSettings[k])) return
  vpSettings = next
  storageSet(VP_SETTINGS_KEY, { ...next, v: 2 })
  emit()
}

export function getShowConfluence(): boolean {
  return showConfluence
}
export function setShowConfluence(v: boolean): void {
  showConfluence = v
  storageSet(MTF_KEY, v)
  emit()
}

export function getShowOBGauge(): boolean {
  return showObGauge
}
export function setShowOBGauge(v: boolean): void {
  showObGauge = v
  storageSet(OB_KEY, v)
  emit()
}

export function getShowMLPrediction(): boolean {
  return showMLPrediction
}
export function setShowMLPrediction(v: boolean): void {
  showMLPrediction = v
  storageSet(ML_KEY, v)
  emit()
}

export function getShowRLPolicy(): boolean {
  return showRLPolicy
}
export function setShowRLPolicy(v: boolean): void {
  showRLPolicy = v
  storageSet(RL_KEY, v)
  emit()
}

// Order-book depth heatmap under the candles (orderflow/depthHeatmap). Off by
// default: it is a dense layer that changes how the chart reads.
const DEPTH_KEY = 'lr-showDepthHeatmap'
let showDepthHeatmap = storageGet<boolean>(DEPTH_KEY, false)
export function getShowDepthHeatmap(): boolean {
  return showDepthHeatmap
}
export function setShowDepthHeatmap(v: boolean): void {
  showDepthHeatmap = v
  storageSet(DEPTH_KEY, v)
  emit()
}

// The server bot's open trade / plan as Entry / SL / TP lines (botTradeLines).
// Off by default: only meaningful where the bot's database is configured.
const BOT_KEY = 'lr-showBotTrades'
let showBotTrades = storageGet<boolean>(BOT_KEY, false)
export function getShowBotTrades(): boolean {
  return showBotTrades
}
export function setShowBotTrades(v: boolean): void {
  showBotTrades = v
  storageSet(BOT_KEY, v)
  emit()
}
