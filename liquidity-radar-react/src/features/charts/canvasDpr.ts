// The pixel ratio our own overlay canvases are drawn at (drawings, volume
// profile, whale bubbles, layout-cell drawings, the heatmap, the bubbles tab).
// lightweight-charts sizes its own canvases; this is never applied to those.
//
// Phones report devicePixelRatio 3–4, so a 390×700 overlay at full ratio is a
// ~1560×2800 backing store, cleared and refilled on every crosshair move and
// live bar — fill rate, not script, sets the frame time there. At 2x an
// anti-aliased line on a 6" screen is indistinguishable from 3x, so a touch
// phone is capped at 2. Any canvas whose backing store would pass a 4K frame
// (an ultra-wide monitor at 2x) is scaled down to fit that budget. Desktops at
// 1x or 2x on ordinary screens are untouched.
//
// Every context is set up with setTransform(ratio, …), so text sizes, line
// widths and coordinates stay in CSS pixels and scale with the ratio used.

/** Highest ratio on a touch phone. */
export const PHONE_DPR_CAP = 2
/** Most device pixels one overlay canvas may have (a 3840×2160 frame). */
export const PIXEL_BUDGET = 3840 * 2160

export interface DprEnv {
  /** window.devicePixelRatio. */
  dpr: number
  /** Primary pointer is a finger (a phone or tablet). */
  touch: boolean
}

/**
 * The ratio for a canvas of `w`×`h` CSS pixels: the device ratio, capped at
 * PHONE_DPR_CAP on touch devices and lowered until the backing store fits
 * PIXEL_BUDGET. Never raised above the device ratio, never lowered below 1 by
 * the budget.
 */
export function effectiveDpr(w: number, h: number, env: DprEnv): number {
  const dpr = env.dpr > 0 && isFinite(env.dpr) ? env.dpr : 1
  let r = env.touch ? Math.min(dpr, PHONE_DPR_CAP) : dpr
  const area = w * h
  if (area > 0 && area * r * r > PIXEL_BUDGET)
    r = Math.max(Math.min(1, dpr), Math.sqrt(PIXEL_BUDGET / area))
  return r
}

// One MediaQueryList, read from `matches`: matchMedia() itself is not free and
// the overlays size themselves on every redraw (see chartPalette narrowPlot).
let coarseMq: MediaQueryList | null | undefined
function touchDevice(): boolean {
  if (coarseMq === undefined) {
    coarseMq =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null
  }
  return !!coarseMq && coarseMq.matches
}

/** This device's environment. */
export function dprEnv(): DprEnv {
  return {
    dpr: (typeof window !== 'undefined' && window.devicePixelRatio) || 1,
    touch: touchDevice(),
  }
}

/** The ratio to draw a `w`×`h` CSS-pixel canvas at on this device. */
export function canvasDpr(w: number, h: number): number {
  return effectiveDpr(w, h, dprEnv())
}

const ratios = new WeakMap<HTMLCanvasElement, number>()

/**
 * Size `cv`'s backing store for a `w`×`h` CSS-pixel box at this device's
 * effective ratio and return that ratio, for the context's setTransform. The
 * store is reallocated only when its size changes (a resize clears the canvas
 * and costs an allocation). Rounded: on a fractional ratio w*r is rarely an
 * integer, and an unrounded compare reallocated on every redraw.
 */
export function fitCanvas(cv: HTMLCanvasElement, w: number, h: number): number {
  const r = canvasDpr(w, h)
  const bw = Math.round(w * r)
  const bh = Math.round(h * r)
  if (cv.width !== bw || cv.height !== bh) {
    cv.width = bw
    cv.height = bh
  }
  ratios.set(cv, r)
  return r
}

/** The ratio `cv` was last sized at by fitCanvas (1 before that). */
export function canvasRatio(cv: HTMLCanvasElement): number {
  return ratios.get(cv) ?? 1
}
