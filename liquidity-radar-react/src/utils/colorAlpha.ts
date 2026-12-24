// CSS colour → the same colour with alpha `a`. Dependency-free on purpose:
// the Pine runtime uses it, and the push evaluator (radar-worker) imports the
// runtime on a machine without the app's packages, so nothing here may reach
// lightweight-charts or React.

/** `#rgb`, `#rrggbb`, `#rrggbbaa` or `rgb()/rgba()` → `rgba(r,g,b,a)`; anything else is returned as is. */
export function withAlpha(color: string, a: number | string): string {
  const c = color.trim()
  let m = /^#([0-9a-f]{3,8})$/i.exec(c)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = h.replace(/./g, (x) => x + x)
    const n = parseInt(h.slice(0, 6), 16)
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c)
  if (m) return 'rgba(' + m[1] + ',' + m[2] + ',' + m[3] + ',' + a + ')'
  return c
}
