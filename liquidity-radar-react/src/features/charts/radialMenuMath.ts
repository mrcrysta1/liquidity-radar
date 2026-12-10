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
