// Small pieces every Derivatives card shares: the card frame with its source
// label and the loading / stale / error status line. Plain helpers live in
// fmt.ts so this file exports components only (fast refresh).
import type { ReactNode } from 'react'
import type { PollState } from '../../../features/pro/derivatives/usePoll'
import { hhmm } from './fmt'

export function Status<T>({ st, what }: { st: PollState<T>; what: string }) {
  if (st.loading) return <div className="deriv-status">Loading {what}…</div>
  if (st.error && st.data == null) return <div className="deriv-status deriv-err">Couldn't load {what} — retrying</div>
  if (st.error) return <div className="deriv-status deriv-stale">Stale — last update failed, showing {hhmm(st.at)} data</div>
  return <div className="deriv-status">Updated {hhmm(st.at)}</div>
}

export function Card({ title, src, children, wide }: { title: string; src: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className={'card deriv-card' + (wide ? ' deriv-wide' : '')}>
      <header className="deriv-head">
        <h3>{title}</h3>
        <span className="deriv-src">{src}</span>
      </header>
      {children}
    </section>
  )
}
