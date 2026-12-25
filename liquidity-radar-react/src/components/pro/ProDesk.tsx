// The Pro Desk tab: derivatives, options, whales, heatmaps, macro and trader
// tools, one sub-tab each. The chosen sub-tab is remembered per browser, and
// it has an address — /pro/<section>?coin=ETH (features/pro/shared/proRoute)
// — read on mount and kept current in the address bar, so a link can be shared.
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent, LazyExoticComponent } from 'react'
import { Guard } from '../ErrorBoundary'
import { Loading } from '../common/State'
import { isNativeApp } from '../../nativeDetect'
import { getActiveTab, subscribeActiveTab } from '../../features/actions/userActions'
import { getRouteCoin, isProPath, onRouteCoin, parseProUrl, proUrlFor, setRouteCoin } from '../../features/pro/shared/proRoute'
import { PRO_SECTIONS } from './sections'
import './pro.css'

const KEY = 'lr.proDesk.section'
const IDS = PRO_SECTIONS.map((s) => s.id)

function readSaved(): string {
  try {
    const v = localStorage.getItem(KEY)
    if (v && IDS.includes(v)) return v
  } catch {
    /* storage blocked */
  }
  return PRO_SECTIONS[0].id
}

/** The section to open: the address first (/pro/<section>), then the saved one. */
function readInitial(): string {
  if (typeof location !== 'undefined') {
    const r = parseProUrl(location.pathname, location.search, IDS)
    if (r) {
      if (r.coin) setRouteCoin(r.coin)
      if (r.section) return r.section
    }
  }
  return readSaved()
}

// One lazy component per section, made once at module load.
const BODIES: Record<string, LazyExoticComponent<ComponentType>> = Object.fromEntries(
  PRO_SECTIONS.map((s) => [s.id, lazy(() => s.load().then((Comp) => ({ default: Comp })))]),
)

function SectionBody({ id }: { id: string }) {
  const Body = BODIES[id]
  return <Body />
}

const tabId = (id: string) => 'pro-tab-' + id
const panelId = (id: string) => 'pro-panel-' + id

/**
 * Keeps the address bar on the desk's address while the Pro tab is up and
 * clears it when the user leaves (chartRoute does the same for /c/…). One
 * entry, never a reload; the app's WebView has no address bar to keep.
 */
function useAddressSync(section: string): void {
  useEffect(() => {
    if (isNativeApp || typeof history === 'undefined') return
    const sync = (): void => {
      const onPro = getActiveTab() === 'pro'
      const target = onPro ? proUrlFor(section, getRouteCoin()) : '/'
      const current = location.pathname + location.search
      if (target === current) return
      // Leaving only clears a Pro address; any other path is left as it is.
      if (!onPro && !isProPath(location.pathname)) return
      try {
        history.replaceState(history.state, '', target)
      } catch {
        /* a sandboxed or file: origin refuses: the address simply stays */
      }
    }
    sync()
    const offTab = subscribeActiveTab(sync)
    const offCoin = onRouteCoin(sync)
    return () => {
      offTab()
      offCoin()
    }
  }, [section])
}

/** "Copy link": the section's address on the clipboard, with a short confirmation. */
function CopyLink({ section }: { section: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const t = setTimeout(() => setState('idle'), 2000)
    return () => clearTimeout(t)
  }, [state])
  const copy = async () => {
    const url = location.origin + proUrlFor(section, getRouteCoin())
    try {
      await navigator.clipboard.writeText(url)
      setState('done')
    } catch {
      // No clipboard (http, an old WebView): fall back to the browser's own prompt.
      try {
        window.prompt('Copy this link', url)
      } catch {
        /* no prompt either */
      }
      setState('fail')
    }
  }
  return (
    <span className="pro-link">
      <button type="button" className="pro-tab pro-link-btn" onClick={() => void copy()} aria-label="Copy link to this section">
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
          <path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
        </svg>
        <span className="pro-link-txt">Copy link</span>
      </button>
      <span className="pro-link-note" role="status" aria-live="polite">
        {state === 'done' ? 'Copied' : state === 'fail' ? 'Link shown' : ''}
      </span>
    </span>
  )
}

export function ProDesk() {
  const [active, setActive] = useState(readInitial)
  const sec = PRO_SECTIONS.find((s) => s.id === active) ?? PRO_SECTIONS[0]
  const tabsRef = useRef<HTMLDivElement>(null)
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
      if (typeof id === 'string' && IDS.includes(id)) setActive(id)
    }
    window.addEventListener('lr:pro-section', on)
    return () => window.removeEventListener('lr:pro-section', on)
  }, [])
  useAddressSync(sec.id)
  // The strip scrolls on a phone: a section opened by link or key must not sit
  // clipped past its edge. (jsdom has no scrollIntoView, hence the guard.)
  useEffect(() => {
    const el = document.getElementById(tabId(sec.id))
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [sec.id])

  // WAI-ARIA tabs: arrows, Home and End move focus along the strip; Enter or
  // Space (the button's own click) opens the section. Focus alone does not
  // open one — each section fetches on mount, so arrowing past five tabs must
  // not start five sets of polls.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 0, End: 0 }
    if (!(e.key in keys)) return
    const tabs = Array.from(tabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])
    const cur = tabs.indexOf(document.activeElement as HTMLButtonElement)
    if (cur === -1) return
    e.preventDefault()
    const n = tabs.length
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (cur + keys[e.key] + n) % n
    tabs[next]?.focus()
  }

  return (
    <div className="pro-desk">
      <div className="pro-bar">
        <div className="pro-tabs" role="tablist" aria-label="Pro Desk sections" ref={tabsRef} onKeyDown={onKey}>
          {PRO_SECTIONS.map((s) => {
            const on = s.id === sec.id
            return (
              <button
                key={s.id}
                id={tabId(s.id)}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={panelId(s.id)}
                tabIndex={on ? 0 : -1}
                className={'pro-tab' + (on ? ' active' : '')}
                onClick={() => pick(s.id)}
              >
                {s.label}
              </button>
            )
          })}
        </div>
        <CopyLink section={sec.id} />
      </div>
      <p className="pro-sub" id="pro-sub">{sec.sub}</p>
      <div role="tabpanel" id={panelId(sec.id)} aria-labelledby={tabId(sec.id)} aria-describedby="pro-sub" className="pro-panel">
        <Guard name={'Pro Desk: ' + sec.label}>
          <Suspense fallback={<Loading className="card pro-empty">Loading {sec.label}…</Loading>}>
            <SectionBody id={sec.id} />
          </Suspense>
        </Guard>
      </div>
    </div>
  )
}
