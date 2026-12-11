// The size of #chartWrap, which the overlay canvases (drawings, volume
// profile, whale bubbles) and the countdown fill, kept current by a
// ResizeObserver.
//
// Those overlays repaint on every pan frame and every tick, and each used to
// read clientWidth / clientHeight for itself. A layout read is free only while
// layout is clean; after any style write in the same frame (the legend's text,
// the countdown's position, a pane legend moving) it forces a synchronous
// reflow — so the overlays paid for a layout per redraw. Reading a number
// here costs nothing; the observer runs once per real size change, after
// layout is already done.
let el: HTMLElement | null = null
let w = 0
let h = 0

export function watchWrapSize(wrap: HTMLElement): void {
  if (el === wrap) return
  el = wrap
  w = wrap.clientWidth
  h = wrap.clientHeight
  if (typeof ResizeObserver === 'undefined') return
  new ResizeObserver(() => {
    // Layout is clean inside the callback: clientWidth is a plain read here,
    // and unlike contentRect it includes any padding, as the canvases do.
    w = wrap.clientWidth
    h = wrap.clientHeight
  }).observe(wrap)
}

/** Current size in CSS pixels; 0×0 while hidden (display:none) or unwatched. */
export function wrapSize(): { w: number; h: number } {
  return { w, h }
}
