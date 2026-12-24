// Liquidation map chart: price on the x axis, a stacked bar per price bucket
// coloured by leverage tier (long liquidations left of price, shorts right),
// the cumulative long/short curves on the right-hand axis, and the current
// price line. Drawn at the container's real pixel width so text stays legible
// on a phone instead of being scaled down with a fixed viewBox.
import { useEffect, useRef, useState } from 'react'
import { fmtUsd } from '../../../features/pro/derivatives/derivMath'
import { fmtPx } from '../../../features/pro/liqmap/mapMath'
import type { MapView } from '../../../features/pro/liqmap/mapMath'

const H = 260
const PAD = { l: 8, r: 50, t: 18, b: 22 }

export function MapChart({ view, tierLevs }: { view: MapView; tierLevs: number[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const { buckets, lo, hi, price, maxBucket, cumLong, cumShort } = view
  const n = buckets.length
  const pw = w - PAD.l - PAD.r
  const ph = H - PAD.t - PAD.b
  const x = (p: number) => PAD.l + ((p - lo) / (hi - lo)) * pw
  const bw = pw / n
  const barMax = maxBucket || 1
  const cumMax = Math.max(view.totalLong, view.totalShort) || 1
  const yBar = (v: number) => (v / barMax) * ph
  const yCum = (v: number) => PAD.t + ph - (v / cumMax) * ph
  const half = n / 2

  // Long curve: price leftwards; short curve: price rightwards. Each starts
  // at zero on the price line.
  const longPts = [`${x(price)},${yCum(0)}`]
  for (let i = half - 1; i >= 0; i--) longPts.push(`${PAD.l + i * bw},${yCum(cumLong[i])}`)
  const shortPts = [`${x(price)},${yCum(0)}`]
  for (let i = half; i < n; i++) shortPts.push(`${PAD.l + (i + 1) * bw},${yCum(cumShort[i])}`)

  const ticks = [-1, -0.5, 0.5, 1].map((f) => price + ((hi - lo) / 2) * f)

  const onMove = (clientX: number) => {
    const r = box.current?.getBoundingClientRect()
    if (!r) return
    const i = Math.floor((clientX - r.left - PAD.l) / bw)
    setHover(i >= 0 && i < n ? i : null)
  }

  const hb = hover != null ? buckets[hover] : null
  const cum = hover != null ? (hover < half ? cumLong[hover] : cumShort[hover]) : 0

  return (
    <>
      <div
        className="lm-chart"
        ref={box}
        onPointerMove={(e) => onMove(e.clientX)}
        onPointerDown={(e) => onMove(e.clientX)}
        onPointerLeave={() => setHover(null)}
      >
        <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label="Estimated liquidation levels by price">
          {hover != null && <rect className="lm-hover" x={PAD.l + hover * bw} y={PAD.t} width={bw} height={ph} />}
          {buckets.map((b, i) => {
            if (b.total <= 0) return null
            let y = PAD.t + ph
            return (
              <g key={i}>
                {b.byTier.map((v, k) => {
                  if (v <= 0) return null
                  const h = yBar(v)
                  y -= h
                  return <rect key={k} className={'lm-t' + k} x={PAD.l + i * bw + 0.5} y={y} width={Math.max(1, bw - 1)} height={h} />
                })}
              </g>
            )
          })}
          <polyline className="lm-cum-long" points={longPts.join(' ')} />
          <polyline className="lm-cum-short" points={shortPts.join(' ')} />
          <line className="lm-axis" x1={PAD.l} x2={PAD.l + pw} y1={PAD.t + ph} y2={PAD.t + ph} />
          <line className="lm-axis" x1={PAD.l + pw} x2={PAD.l + pw} y1={PAD.t} y2={PAD.t + ph} />
          <line className="lm-price" x1={x(price)} x2={x(price)} y1={PAD.t - 4} y2={PAD.t + ph} />
          <text className="lm-price-lbl" x={x(price)} y={PAD.t - 6} textAnchor="middle">{fmtPx(price)}</text>
          {ticks.map((p) => (
            <text key={p} className="lm-tick" x={x(p)} y={H - 6} textAnchor="middle">{fmtPx(p)}</text>
          ))}
          <text className="lm-tick" x={PAD.l + pw + 4} y={PAD.t + 4}>{fmtUsd(cumMax)}</text>
          <text className="lm-tick" x={PAD.l + pw + 4} y={PAD.t + ph / 2 + 4}>{fmtUsd(cumMax / 2)}</text>
          <text className="lm-tick" x={PAD.l + pw + 4} y={PAD.t + ph}>$0</text>
          <text className="lm-tick" x={PAD.l + 2} y={PAD.t + 8}>bar max {fmtUsd(maxBucket)}</text>
          {view.below && <text className="lm-call lm-call-dn" x={x(view.below.price)} y={PAD.t + ph - yBar(view.below.usd) - 3} textAnchor="middle">▼</text>}
          {view.above && <text className="lm-call lm-call-up" x={x(view.above.price)} y={PAD.t + ph - yBar(view.above.usd) - 3} textAnchor="middle">▼</text>}
        </svg>
      </div>
      <div className="lm-read" aria-live="polite">
        {hb ? (
          <>
            {fmtPx(hb.lo)}–{fmtPx(hb.hi)} · {hb.side === 'long' ? 'long' : 'short'} liq {fmtUsd(hb.total)}
            {hb.byTier.map((v, k) => (v > 0 ? <span key={k}> · {tierLevs[k]}x {fmtUsd(v)}</span> : null))}
            <span className="lm-dim"> · cumulative from price {fmtUsd(cum)}</span>
          </>
        ) : (
          <span className="lm-dim">Hover or tap a bar for its levels.</span>
        )}
      </div>
    </>
  )
}
