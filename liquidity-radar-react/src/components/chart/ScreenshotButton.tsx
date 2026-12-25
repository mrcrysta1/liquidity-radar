// Camera button on the price-chart toolbar — TradingView's snapshot menu:
// save the chart as a PNG (Alt+S does the same), copy it as an image, copy a
// link to this chart, and the watermark switch. The menu (./ShotMenu) and
// the sharing code load when it is first opened, keeping the toolbar's
// first-load chunk as it was.
import { Suspense, lazy, useRef, useState } from 'react'
import { useDismiss } from '../common/useDismiss'

const ShotMenu = lazy(() => import('./ShotMenu').then((m) => ({ default: m.ShotMenu })))

export function ScreenshotButton() {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), { inside: [wrapRef] })
  return (
    <div className="shot-wrap" ref={wrapRef}>
      <button
        type="button"
        className={'chart-tool-btn tvb-icon shot-btn' + (open ? ' open' : '')}
        aria-label="Snapshot and share"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 28 28" width="20" height="20" aria-hidden="true">
          <path
            d="M10.5 7.5 9 9.5H6.5A1.5 1.5 0 0 0 5 11v9a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 23 20v-9a1.5 1.5 0 0 0-1.5-1.5H19l-1.5-2Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <circle cx="14" cy="15.5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        <span className="tvb-tip">Snapshot &amp; share</span>
      </button>
      {open && (
        <Suspense fallback={null}>
          <ShotMenu close={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  )
}
