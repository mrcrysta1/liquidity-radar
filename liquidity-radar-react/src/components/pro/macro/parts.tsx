// Pro Desk / Macro: small building blocks shared by the macro cards — the card
// frame with its loading/error/stale states, and an SVG line chart.
import type { ReactNode } from 'react'
import { linePoints, seriesRange } from '../../../features/pro/macro/macroMath'
import type { PollState } from '../../../features/pro/macro/usePoll'
import { fmt } from '../../../utils/format'

/** "+1.23%" coloured by sign, or a dash when the value is unknown. */
export function Pct({ v, d = 2 }: { v: number | null | undefined; d?: number }) {
  if (v == null || !Number.isFinite(v)) return <span className="mc-flat">—</span>
  return (
    <span className={v > 0 ? 'pro-up' : v < 0 ? 'pro-down' : 'mc-flat'}>
      {(v > 0 ? '+' : '') + fmt(v, d)}%
    </span>
  )
}

type CardProps<T> = {
  title: string
  /** Where the numbers come from, shown under the card. */
  source: string
  /** What the error line calls this data: "Couldn't load {what} — retrying". */
  what: string
  poll: PollState<T>
  children: (data: T) => ReactNode
  wide?: boolean
}

export function MacroCard<T>({ title, source, what, poll, children, wide }: CardProps<T>) {
  const { data, error, at } = poll
  return (
    <section className={'card mc-card' + (wide ? ' mc-wide' : '')} aria-busy={!data && !error}>
      <header className="mc-head">
        <h3 className="mc-title">{title}</h3>
        {data && at != null && (
          <span
            className={'mc-age' + (error ? ' mc-stale' : '')}
            title={new Date(at).toLocaleString()}
          >
            {error ? 'stale · as of ' : 'updated '}
            {new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </header>
      {error && <div className="mc-err">Couldn't load {what} — retrying</div>}
      {data ? children(data) : !error && <div className="mc-loading">Loading {what}…</div>}
      <div className="pro-note">Source: {source}</div>
    </section>
  )
}

type LineProps = {
  vals: readonly number[]
  label: string
  /** Formats the min/max labels. */
  format: (v: number) => string
  height?: number
  /** Draws a dashed zero line when the range crosses 0 (premium chart). */
  zero?: boolean
}

// viewBox units; the SVG stretches to the card width.
const W = 300

export function LineChart({ vals, label, format, height = 90, zero }: LineProps) {
  const r = seriesRange(vals)
  const pts = linePoints(vals, W, height)
  if (!r || !pts) return <div className="mc-chart-empty">Not enough points yet for a chart</div>
  const zy = zero && r.lo < 0 && r.hi > 0 ? height - ((0 - r.lo) / (r.hi - r.lo)) * height : null
  return (
    <figure className="mc-chart">
      <svg
        viewBox={`0 0 ${W} ${height}`}
        preserveAspectRatio="none"
        style={{ height }}
        role="img"
        aria-label={label}
      >
        {zy != null && <line x1="0" x2={W} y1={zy} y2={zy} className="mc-zero" />}
        <polyline points={pts} className="mc-line" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="mc-axis">
        <span>low {format(r.lo)}</span>
        <span>high {format(r.hi)}</span>
      </figcaption>
    </figure>
  )
}
