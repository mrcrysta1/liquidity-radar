// Pure geometry for the chart's radial quick menu (./radialMenu): where the
// ring sits for a tap at (x, y) inside a host of w × h, how big it is on a
// small host, and what counts as a tap. Kept DOM-free for the tests.

export interface RingLayout {
  /** Ring centre inside the host, clamped so no button leaves it. */
  cx: number
  cy: number
  /** Outer (timeframes) and inner (actions) ring radii. */
  rOut: number
  rIn: number
  /** Button diameters on each ring. */
  btn: number
  btnIn: number
  /** 1 on a normal chart; under 1 when the host is small (a workspace cell). */
  scale: number
}

export interface RingOptions {
  /** Base sizes before scaling (defaults: phone-like 118 / 58 / 42 / 40). */
  rOut?: number
  rIn?: number
  btn?: number
  btnIn?: number
  /** Breathing room between the outer buttons and the host's edge. */
  pad?: number
}

/**
 * The ring for a tap at (x, y). A host narrower than the full ring (a
 * 230px-tall workspace cell) scales everything down to fit, never below 55%;
 * the centre is then clamped so the whole ring stays inside the host.
 */
export function ringLayout(w: number, h: number, x: number, y: number, opts: RingOptions = {}): RingLayout {
  const base = { rOut: 118, rIn: 58, btn: 42, btnIn: 40, pad: 6, ...opts }
  const full = (base.rOut + base.btn / 2 + base.pad) * 2
  const room = Math.max(1, Math.min(w, h))
  const scale = Math.max(0.55, Math.min(1, room / full))
  const rOut = base.rOut * scale
  const rIn = base.rIn * scale
  const btn = base.btn * scale
  const btnIn = base.btnIn * scale
  const reach = rOut + btn / 2 + base.pad * scale
  const clamp = (v: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)))
  return { cx: clamp(x, reach, w - reach), cy: clamp(y, reach, h - reach), rOut, rIn, btn, btnIn, scale }
}

/** Offset of item `i` of `n` on a ring of radius r, the first at 12 o'clock. */
export function ringPoint(i: number, n: number, r: number, startDeg = 0): { dx: number; dy: number } {
  const a = ((startDeg + (360 / n) * i - 90) * Math.PI) / 180
  return { dx: Math.cos(a) * r, dy: Math.sin(a) * r }
}

// ---- Settings (persisted by ./radialSettings; the pure part lives here) ----

/** How a finger opens the ring. A mouse always double-clicks. */
export type RadialGesture = 'tap' | 'double' | 'off'

export interface RadialSettings {
  /** Timeframe ids on the outer ring, in catalogue order (shortest first). */
  tfs: string[]
  gesture: RadialGesture
}

export const RADIAL_DEFAULT_TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']
export const RADIAL_MIN_TFS = 2
export const RADIAL_MAX_TFS = 12

/**
 * Whatever was saved, made safe: only known timeframes, in the catalogue's
 * order (`known`, shortest first), between the min and max count, and a
 * gesture we have. Anything broken falls back to the defaults.
 */
export function sanitizeRadialSettings(raw: unknown, known: string[]): RadialSettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const g = r.gesture
  const gesture: RadialGesture = g === 'double' || g === 'off' ? g : 'tap'
  const want = Array.isArray(r.tfs) ? r.tfs.filter((x): x is string => typeof x === 'string') : RADIAL_DEFAULT_TFS
  let tfs = known.filter((id, i) => want.includes(id) && known.indexOf(id) === i).slice(0, RADIAL_MAX_TFS)
  if (tfs.length < RADIAL_MIN_TFS) tfs = known.filter((id) => RADIAL_DEFAULT_TFS.includes(id))
  if (tfs.length < RADIAL_MIN_TFS) tfs = known.slice(0, RADIAL_DEFAULT_TFS.length)
  return { tfs, gesture }
}

export interface Tap {
  t: number
  x: number
  y: number
}

/**
 * A finger that went down and came up in the same place, quickly: a tap.
 * A pan moves further, a hold (the drawing menu) lasts longer, a pinch has a
 * second finger (the caller drops those before asking).
 */
export function isTap(down: Tap | null, up: Tap, maxMs = 300, maxPx = 10): boolean {
  if (!down) return false
  const dt = up.t - down.t
  return dt >= 0 && dt <= maxMs && Math.hypot(up.x - down.x, up.y - down.y) <= maxPx
}
