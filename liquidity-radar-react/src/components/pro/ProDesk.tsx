// The Pro Desk tab: derivatives, options, whales, heatmaps, macro and trader
// tools, one sub-tab each. The chosen sub-tab is remembered per browser.
import { lazy, Suspense, useEffect, useState } from 'react'
import type { ComponentType, LazyExoticComponent } from 'react'
import { Guard } from '../ErrorBoundary'
import { PRO_SECTIONS } from './sections'
import './pro.css'

const KEY = 'lr.proDesk.section'

function readSaved(): string {
  try {
    const v = localStorage.getItem(KEY)
    if (v && PRO_SECTIONS.some((s) => s.id === v)) return v
  } catch {
    /* storage blocked */
  }
  return PRO_SECTIONS[0].id
}

// One lazy component per section, made once at module load.
const BODIES: Record<string, LazyExoticComponent<ComponentType>> = Object.fromEntries(
  PRO_SECTIONS.map((s) => [s.id, lazy(() => s.load().then((Comp) => ({ default: Comp })))]),
)

function SectionBody({ id }: { id: string }) {
  const Body = BODIES[id]
  return <Body />
}

export function ProDesk() {
  const [active, setActive] = useState(readSaved)
  const sec = PRO_SECTIONS.find((s) => s.id === active) ?? PRO_SECTIONS[0]
  const pick = (id: string) => {
    setActive(id)
    try {
      localStorage.setItem(KEY, id)
    } catch {
      /* storage blocked */
    }
  }
  // The dashboard's Pro snapshot asks for a section (features/home/openPro);
  // storage is only read on mount, so a desk already open listens for this.
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail
      if (typeof id === 'string' && PRO_SECTIONS.some((s) => s.id === id)) setActive(id)
    }
    window.addEventListener('lr:pro-section', on)
    return () => window.removeEventListener('lr:pro-section', on)
  }, [])
  return (
    <div className="pro-desk">
      <div className="pro-tabs" role="tablist" aria-label="Pro Desk sections">
        {PRO_SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={s.id === sec.id}
            className={'pro-tab' + (s.id === sec.id ? ' active' : '')}
            onClick={() => pick(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <p className="pro-sub">{sec.sub}</p>
      <Guard name={'Pro Desk: ' + sec.label}>
        <Suspense fallback={<div className="card pro-empty">Loading {sec.label}…</div>}>
          <SectionBody id={sec.id} />
        </Suspense>
      </Guard>
    </div>
  )
}
