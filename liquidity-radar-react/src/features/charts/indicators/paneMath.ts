// Pure maths behind moving and sizing indicator panes: the store order after
// a move, which pane a dragged row is over, and the persisted pane sizes.
// DOM-free so scripts/test-engines.mjs can run it under Node.

/** Persisted sizes of one chart's panes: stretch factors (lightweight-charts
 *  v5) of the price pane and of every indicator pane by its host instance's
 *  uid, plus the panes folded to their title row. */
export interface PaneSizes {
  main: number | null
  panes: Record<string, number>
  collapsed: string[]
  /** Per-pane price-scale settings (the pane menu's Scale items), by host uid. */
  scales: Record<string, PaneScale>
}

/** lightweight-charts' PriceScaleMode: Normal, Logarithmic, Percentage, IndexedTo100. */
export type ScaleModeId = 0 | 1 | 2 | 3

/** One pane's scale settings; only what differs from the default is kept. */
export interface PaneScale {
  mode?: ScaleModeId
  invert?: true
  /** Auto-scale switched off from the menu. */
  manual?: true
}

/** A stored scale setting back to a usable one, or null when it is all defaults. */
export function cleanPaneScale(raw: unknown): PaneScale | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const out: PaneScale = {}
  const m = Number(r.mode)
  if (r.mode != null && (m === 1 || m === 2 || m === 3)) out.mode = m
  if (r.invert === true) out.invert = true
  if (r.manual === true) out.manual = true
  return Object.keys(out).length ? out : null
}

/** The 1px divider lightweight-charts draws between panes (not exposed by its API). */
export const SEPARATOR_PX = 1

/** Our own smallest pane after a divider drag (the library allows 30px). */
export const MIN_PANE_PX = 40

/** The stretch factor a pane hidden behind a maximized one gets: the library
 *  draws it at its 2px floor. */
export const HIDDEN_FACTOR = 1e-4

/**
 * Stretch factors that give pane `target` the whole chart: every other pane
 * shrinks to HIDDEN_FACTOR. `n` = how many panes the chart has.
 */
export function maximizedFactors(n: number, target: number): number[] {
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(i === target ? 1 : HIDDEN_FACTOR)
  return out
}

/**
 * The factors to put back on restore: each pane's saved factor, or (a pane
 * that arrived while maximized, so has nothing saved) the one it has now.
 */
export function restoredFactors(current: number[], saved: Array<number | null | undefined>): number[] {
  return current.map((f, i) => {
    const s = saved[i]
    return s != null && isFinite(s) && s > 0 ? s : f
  })
}

/**
 * Factors that keep every pane at least `minPx` tall after a divider drag,
 * taking the height from the tallest panes; null when nothing is too small.
 * `exempt` panes (folded ones) are neither grown nor shrunk.
 */
export function clampMinHeights(
  heights: number[],
  factors: number[],
  minPx = MIN_PANE_PX,
  exempt: boolean[] = [],
): number[] | null {
  const n = Math.min(heights.length, factors.length)
  if (n < 2) return null
  let H = 0
  let F = 0
  for (let i = 0; i < n; i++) {
    H += heights[i]
    F += factors[i]
  }
  if (!(H > 0) || !(F > 0)) return null
  const free = []
  for (let i = 0; i < n; i++) if (!exempt[i]) free.push(i)
  // Not enough room for every pane at the minimum: leave the layout alone.
  if (!free.length || free.length * minPx > H - exempt.reduce((s, x, i) => s + (x ? heights[i] : 0), 0)) return null
  const h = heights.slice(0, n)
  let need = 0
  for (const i of free)
    if (h[i] < minPx - 0.5) {
      need += minPx - h[i]
      h[i] = minPx
    }
  if (!need) return null
  // Take it from the tallest panes first, never pushing them under the minimum.
  const donors = free.filter((i) => h[i] > minPx).sort((a, b) => h[b] - h[a])
  for (const i of donors) {
    if (need <= 0) break
    const give = Math.min(need, h[i] - minPx)
    h[i] -= give
    need -= give
  }
  if (need > 0.5) return null
  return h.map((x) => (x * F) / H)
}

/** A stretch factor the chart can lay out: finite, not tiny, not absurd. */
export function cleanFactor(raw: unknown): number | null {
  const f = Number(raw)
  return isFinite(f) && f >= 0.05 && f <= 50 ? f : null
}

/** Stored sizes back to a usable record; junk dropped, nothing invented. */
export function sanitizePaneSizes(raw: unknown): PaneSizes {
  const out: PaneSizes = { main: null, panes: {}, collapsed: [], scales: {} }
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  out.main = cleanFactor(r.main)
  if (r.panes && typeof r.panes === 'object')
    Object.entries(r.panes as Record<string, unknown>).forEach(([k, v]) => {
      const f = cleanFactor(v)
      if (f != null && /^[a-z0-9]{1,32}$/i.test(k)) out.panes[k] = f
    })
  if (Array.isArray(r.collapsed))
    out.collapsed = r.collapsed
      .filter((x): x is string => typeof x === 'string' && /^[a-z0-9]{1,32}$/i.test(x))
      .slice(0, 60)
  if (r.scales && typeof r.scales === 'object')
    Object.entries(r.scales as Record<string, unknown>).forEach(([k, v]) => {
      const sc = cleanPaneScale(v)
      if (sc && /^[a-z0-9]{1,32}$/i.test(k)) out.scales[k] = sc
    })
  return out
}

/**
 * The same record keeping only instances that still exist (`uids`: every
 * instance in the store, hidden ones included, so an indicator switched off
 * with its eye comes back at the height and fold it had).
 */
export function prunePaneSizes(s: PaneSizes, uids: string[]): PaneSizes {
  const keep = new Set(uids)
  const panes: Record<string, number> = {}
  Object.keys(s.panes).forEach((k) => {
    if (keep.has(k)) panes[k] = s.panes[k]
  })
  const scales: Record<string, PaneScale> = {}
  Object.keys(s.scales || {}).forEach((k) => {
    if (keep.has(k)) scales[k] = s.scales[k]
  })
  return { main: s.main, panes, collapsed: s.collapsed.filter((u) => keep.has(u)), scales }
}

/**
 * `list` with the item `uid` moved in front of `beforeUid` (or to the end
 * when null). Unknown uids, or a no-op move, give the list back unchanged.
 */
export function moveBefore<T extends { uid: string }>(
  list: T[],
  uid: string,
  beforeUid: string | null,
): T[] {
  const from = list.findIndex((i) => i.uid === uid)
  if (from < 0 || uid === beforeUid) return list
  const item = list[from]
  const rest = list.slice(0, from).concat(list.slice(from + 1))
  let to = rest.length
  if (beforeUid != null) {
    to = rest.findIndex((i) => i.uid === beforeUid)
    if (to < 0) return list
  }
  if (to === from) return list
  return rest.slice(0, to).concat([item], rest.slice(to))
}

/**
 * Pane hosts in pane order: the store move that puts `uid` at position
 * `toPane` (an index into `hosts`). Null when nothing would change.
 */
export function reorderTarget(
  hosts: string[],
  uid: string,
  toPane: number,
): { uid: string; before: string | null } | null {
  const from = hosts.indexOf(uid)
  if (from < 0 || !hosts.length) return null
  const to = Math.max(0, Math.min(hosts.length - 1, Math.round(toPane)))
  if (to === from) return null
  // Moving down lands after the pane now at `to`; moving up lands before it.
  return { uid, before: to > from ? (hosts[to + 1] ?? null) : hosts[to] }
}

/** The host one step up (-1) or down (+1) from `uid`, as a store move. */
export function nudgeTarget(
  hosts: string[],
  uid: string,
  dir: -1 | 1,
): { uid: string; before: string | null } | null {
  const from = hosts.indexOf(uid)
  if (from < 0) return null
  return reorderTarget(hosts, uid, from + dir)
}

/**
 * Which pane a point `y` (px from the top of the chart) is over, given each
 * pane's top edge and height: the nearest pane when the point is between or
 * beyond them, -1 only when there are none.
 */
export function paneAt(tops: number[], heights: number[], y: number): number {
  const n = Math.min(tops.length, heights.length)
  if (!n) return -1
  // Above a pane's bottom edge (so on a divider: the pane under it).
  for (let i = 0; i < n; i++) if (y < tops[i] + heights[i]) return i
  return n - 1
}

/** lightweight-charts' smallest pane: what a folded pane shrinks to. */
export const COLLAPSED_PX = 30

/** Drop the drag at a pane: the line drawn where the pane would land. */
export function dropLineY(tops: number[], heights: number[], from: number, to: number): number | null {
  if (from === to || to < 0 || to >= tops.length) return null
  return to > from ? tops[to] + heights[to] : tops[to]
}

// ---------------------------------------------------------------- pane menu

/** What the pane menu (⋯ on a legend row) is opened for. */
export interface PaneMenuCtx {
  /** The instance's pane: 0 = the price pane, k = the k-th indicator pane. */
  at: number
  /** How many indicator panes the chart has. */
  panes: number
  /** It owns its pane: gets the scale, size and layout items. */
  host: boolean
  maximized?: boolean
  folded?: boolean
  /** The pane's scale as it is now. */
  auto?: boolean
  mode?: ScaleModeId
  invert?: boolean
}

export type PaneMenuEntry =
  | { heading: string }
  | { sep: true }
  | { id: PaneMenuAction; label: string; checked?: boolean; disabled?: boolean; danger?: boolean; hint?: string }

export type PaneMenuAction =
  | 'move-up'
  | 'move-down'
  | 'new-above'
  | 'new-below'
  | 'move-main'
  | 'scale-auto'
  | 'scale-log'
  | 'scale-pct'
  | 'scale-idx'
  | 'scale-invert'
  | 'maximize'
  | 'collapse'
  | 'reset-height'
  | 'reset-layout'
  | 'settings'
  | 'remove'

/**
 * The pane menu's entries, flat (headings instead of fly-out submenus, so it
 * fits a phone and the arrow keys walk it top to bottom):
 *   Move to: Pane above / Pane below / New pane above / New pane below / Main chart
 *   Scale (pane owner): Auto, Logarithmic, Percentage, Indexed to 100, Invert
 *   Maximize, Collapse, Reset pane height, Reset pane layout (pane owner)
 *   Settings…, Remove
 */
export function paneMenuEntries(c: PaneMenuCtx): PaneMenuEntry[] {
  const out: PaneMenuEntry[] = [{ heading: 'Move to' }]
  out.push({ id: 'move-up', label: 'Pane above', disabled: c.at < 2 })
  out.push({ id: 'move-down', label: 'Pane below', disabled: c.at >= c.panes })
  if (c.at > 0) out.push({ id: 'new-above', label: 'New pane above', disabled: c.host && c.at <= 1 })
  out.push({ id: 'new-below', label: 'New pane below', disabled: c.host && c.at >= c.panes })
  out.push({ id: 'move-main', label: 'Main chart (overlay on price)', disabled: c.at === 0 })
  if (c.host && c.at > 0) {
    const mode = c.mode ?? 0
    out.push({ sep: true }, { heading: 'Scale' })
    out.push({ id: 'scale-auto', label: 'Auto (fits data to screen)', checked: c.auto !== false })
    out.push({ id: 'scale-log', label: 'Logarithmic', checked: mode === 1 })
    out.push({ id: 'scale-pct', label: 'Percentage', checked: mode === 2 })
    out.push({ id: 'scale-idx', label: 'Indexed to 100', checked: mode === 3 })
    out.push({ id: 'scale-invert', label: 'Invert scale', checked: !!c.invert })
    out.push({ sep: true })
    out.push({
      id: 'maximize',
      label: c.maximized ? 'Restore pane' : 'Maximize pane',
      hint: c.maximized ? 'Esc' : 'Dbl-click',
    })
    out.push({ id: 'collapse', label: c.folded ? 'Expand pane' : 'Collapse pane', disabled: !!c.maximized })
    out.push({ id: 'reset-height', label: 'Reset pane height', disabled: !!c.maximized })
    out.push({ id: 'reset-layout', label: 'Reset pane layout' })
  }
  out.push({ sep: true })
  out.push({ id: 'settings', label: 'Settings…' })
  out.push({ id: 'remove', label: 'Remove', danger: true })
  return out
}

/** The scale settings after a Scale menu item: a mode picked again goes back to Regular. */
export function nextPaneScale(cur: PaneScale | undefined, act: PaneMenuAction, autoNow: boolean): PaneScale | null {
  const next: PaneScale = { ...(cur || {}) }
  const pick = (m: ScaleModeId) => {
    if ((cur?.mode ?? 0) === m) delete next.mode
    else next.mode = m
  }
  if (act === 'scale-log') pick(1)
  else if (act === 'scale-pct') pick(2)
  else if (act === 'scale-idx') pick(3)
  else if (act === 'scale-invert') {
    if (cur?.invert) delete next.invert
    else next.invert = true
  } else if (act === 'scale-auto') {
    if (autoNow) next.manual = true
    else delete next.manual
  }
  return cleanPaneScale(next)
}
