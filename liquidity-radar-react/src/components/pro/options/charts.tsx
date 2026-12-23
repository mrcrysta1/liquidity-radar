// Small inline-SVG charts for the Options section. Plain SVG keeps the
// section free of chart-library weight; every mark carries a <title> so a
// hover (or long-press) shows the exact value.

export type Bar = { x: number; up: number; down: number; label: string }
export type Marker = { x: number; label: string; cls: string }

const W = 560
const PAD = { l: 8, r: 8, t: 14, b: 22 }

const fmtK = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B'
  if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M'
  if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'k'
  return v.toFixed(a < 10 ? 1 : 0)
}

// Bars above and below a zero line on a numeric (strike) x axis. `up` is
// drawn upward, `down` downward (pass a positive number for both).
export function SignedBars({
  bars,
  markers,
  upCls,
  downCls,
  height = 200,
  ariaLabel,
}: {
  bars: Bar[]
  markers: Marker[]
  upCls: string
  downCls: string
  height?: number
  ariaLabel: string
}) {
  if (!bars.length) return <div className="pro-note">No data in range.</div>
  const xs = bars.map((b) => b.x).concat(markers.map((m) => m.x))
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const max = Math.max(1e-9, ...bars.map((b) => Math.max(b.up, b.down)))
  const iw = W - PAD.l - PAD.r
  const ih = height - PAD.t - PAD.b
  const mid = PAD.t + ih / 2
  const sx = (x: number) => PAD.l + (x1 === x0 ? iw / 2 : ((x - x0) / (x1 - x0)) * iw)
  const sy = (v: number) => (v / max) * (ih / 2)
  const bw = Math.max(1.5, Math.min(10, (iw / bars.length) * 0.6))
  const ticks = [x0, x0 + (x1 - x0) / 2, x1]
  return (
    <svg className="opt-svg" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={ariaLabel}>
      <line x1={PAD.l} x2={W - PAD.r} y1={mid} y2={mid} className="opt-axis" />
      {bars.map((b) => (
        <g key={b.x}>
          <title>{b.label}</title>
          {b.up > 0 && <rect x={sx(b.x) - bw / 2} y={mid - sy(b.up)} width={bw} height={sy(b.up)} rx={1} className={upCls} />}
          {b.down > 0 && <rect x={sx(b.x) - bw / 2} y={mid} width={bw} height={sy(b.down)} rx={1} className={downCls} />}
          {/* wide invisible hit target so thin bars are easy to hover */}
          <rect x={sx(b.x) - Math.max(bw, 6) / 2} y={PAD.t} width={Math.max(bw, 6)} height={ih} fill="transparent" />
        </g>
      ))}
      {markers.map((m, i) => (
        <g key={m.label} className={m.cls}>
          <line x1={sx(m.x)} x2={sx(m.x)} y1={PAD.t} y2={PAD.t + ih} className="opt-marker" />
          <text x={sx(m.x)} y={i % 2 ? PAD.t + ih - 2 : PAD.t - 3} textAnchor={sx(m.x) > W - 80 ? 'end' : sx(m.x) < 80 ? 'start' : 'middle'} className="opt-mlabel">
            {m.label}
          </text>
        </g>
      ))}
      <text x={PAD.l} y={PAD.t + 9} className="opt-tick">+{fmtK(max)}</text>
      <text x={PAD.l} y={PAD.t + ih - 2} className="opt-tick">−{fmtK(max)}</text>
      {ticks.map((t, i) => (
        <text key={i} x={sx(t)} y={height - 6} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} className="opt-tick">
          {fmtK(t)}
        </text>
      ))}
    </svg>
  )
}

export type Series = { name: string; cls: string; pts: { x: number; y: number }[] }

// Line chart with a shared numeric x axis and one y scale. `xFmt` formats
// the x ticks (strike, date...).
export function Lines({
  series,
  markers = [],
  height = 180,
  xFmt = fmtK,
  yFmt = (v: number) => v.toFixed(0),
  dots = false,
  ariaLabel,
}: {
  series: Series[]
  markers?: Marker[]
  height?: number
  xFmt?: (v: number) => string
  yFmt?: (v: number) => string
  dots?: boolean
  ariaLabel: string
}) {
  const all = series.flatMap((s) => s.pts)
  if (all.length < 2) return <div className="pro-note">Not enough points to draw.</div>
  const xs = all.map((p) => p.x).concat(markers.map((m) => m.x))
  const ys = all.map((p) => p.y)
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  let y0 = Math.min(...ys)
  let y1 = Math.max(...ys)
  const padY = (y1 - y0) * 0.1 || 1
  y0 -= padY
  y1 += padY
  const l = 34
  const iw = W - l - PAD.r
  const ih = height - PAD.t - PAD.b
  const sx = (x: number) => l + (x1 === x0 ? iw / 2 : ((x - x0) / (x1 - x0)) * iw)
  const sy = (y: number) => PAD.t + ih - ((y - y0) / (y1 - y0)) * ih
  const yt = [y0 + padY, (y0 + y1) / 2, y1 - padY]
  const xt = [x0, x0 + (x1 - x0) / 2, x1]
  return (
    <svg className="opt-svg" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={ariaLabel}>
      {yt.map((y, i) => (
        <g key={i}>
          <line x1={l} x2={W - PAD.r} y1={sy(y)} y2={sy(y)} className="opt-grid" />
          <text x={l - 4} y={sy(y) + 4} textAnchor="end" className="opt-tick">
            {yFmt(y)}
          </text>
        </g>
      ))}
      {markers.map((m) => (
        <g key={m.label} className={m.cls}>
          <line x1={sx(m.x)} x2={sx(m.x)} y1={PAD.t} y2={PAD.t + ih} className="opt-marker" />
          <text x={sx(m.x)} y={PAD.t - 3} textAnchor={sx(m.x) > W - 80 ? 'end' : 'middle'} className="opt-mlabel">
            {m.label}
          </text>
        </g>
      ))}
      {series.map((s) =>
        s.pts.length ? (
          <g key={s.name} className={s.cls}>
            <polyline points={s.pts.map((p) => sx(p.x) + ',' + sy(p.y)).join(' ')} className="opt-line" />
            {s.pts.map((p) => (
              <circle key={p.x} cx={sx(p.x)} cy={sy(p.y)} r={dots ? 3.5 : 6} className={dots ? 'opt-dot' : 'opt-hit'}>
                <title>
                  {s.name}: {xFmt(p.x)} → {yFmt(p.y)}
                </title>
              </circle>
            ))}
          </g>
        ) : null,
      )}
      {xt.map((t, i) => (
        <text key={i} x={sx(t)} y={height - 6} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} className="opt-tick">
          {xFmt(t)}
        </text>
      ))}
    </svg>
  )
}
