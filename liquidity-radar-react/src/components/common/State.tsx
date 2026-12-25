// The three things a card shows instead of its data: still loading, nothing
// to show, could not load. One markup for all tabs, so screen readers hear
// the same thing everywhere and the look is set in one place (State.css,
// zero-specificity base rules — a card's own class, passed as `className`,
// still wins on anything it sets).
//
// `className` keeps the card's existing hook (an-empty, dt-empty, …) so no
// layout rule changes; `as` keeps the element where a selector depends on it
// (`.ce-hist>p.ce-dim`).
import type { ReactNode } from 'react'
import './State.css'

type Tag = 'div' | 'p' | 'small' | 'li'

interface StateProps {
  children?: ReactNode
  className?: string
  as?: Tag
  /** A bold first line above the text. */
  title?: ReactNode
}

const cls = (base: string, extra?: string) => (extra ? base + ' ' + extra : base)

/** Data on its way. Announced once (role="status", polite). */
export function Loading({ children = 'Loading…', className, as: Tag = 'div', title }: StateProps) {
  return (
    <Tag className={cls('state state-loading', className)} role="status" aria-live="polite">
      {title != null && <b className="state-title">{title}</b>}
      {children}
    </Tag>
  )
}

/** Loaded, nothing to show (no rows, no matches). */
export function Empty({ children, className, as: Tag = 'div', title }: StateProps) {
  return (
    <Tag className={cls('state state-empty', className)}>
      {title != null && <b className="state-title">{title}</b>}
      {children}
    </Tag>
  )
}

interface ErrorProps extends StateProps {
  /** Shown as a Retry button when given. */
  retry?: () => void
  retryLabel?: string
}

/** Could not load. role="alert" so it is announced when it appears. */
export function ErrorState({ children, className, as: Tag = 'div', title, retry, retryLabel = 'Retry' }: ErrorProps) {
  return (
    <Tag className={cls('state state-error', className)} role="alert">
      {title != null && <b className="state-title">{title}</b>}
      {children}
      {retry && (
        <button type="button" className="state-retry" onClick={retry}>
          {retryLabel}
        </button>
      )}
    </Tag>
  )
}
