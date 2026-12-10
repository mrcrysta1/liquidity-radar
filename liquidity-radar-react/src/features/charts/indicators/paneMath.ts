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
}

/** A stretch factor the chart can lay out: finite, not tiny, not absurd. */
export function cleanFactor(raw: unknown): number | null {
  const f = Number(raw)
  return isFinite(f) && f >= 0.05 && f <= 50 ? f : null
}

/** Stored sizes back to a usable record; junk dropped, nothing invented. */
export function sanitizePaneSizes(raw: unknown): PaneSizes {
  const out: PaneSizes = { main: null, panes: {}, collapsed: [] }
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
  return out
}

/** The same record keeping only panes that still exist (`hosts`). */
export function prunePaneSizes(s: PaneSizes, hosts: string[]): PaneSizes {
  const keep = new Set(hosts)
  const panes: Record<string, number> = {}
  Object.keys(s.panes).forEach((k) => {
    if (keep.has(k)) panes[k] = s.panes[k]
  })
  return { main: s.main, panes, collapsed: s.collapsed.filter((u) => keep.has(u)) }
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
