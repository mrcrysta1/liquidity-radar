// Home → Headlines tile. Its own chunk: it is the only thing on the
// dashboard that needs the news feed module.
import type { ReactNode } from 'react'
import { latestNews, newsLoadPhase, retryNews } from '../../features/news/newsFeed'
import { HomeIcon } from './icons'
import { Empty as EmptyState, ErrorState } from '../common/State'
import { TileSkeleton } from './Skeleton'

function Empty({ children }: { children: ReactNode }) {
  return <EmptyState className="dt-empty">{children}</EmptyState>
}

function ago(t: number, now: number): string {
  const m = Math.max(0, Math.round((now - t) / 60_000))
  if (m < 60) return m + 'm ago'
  const h = Math.round(m / 60)
  return h < 48 ? h + 'h ago' : Math.round(h / 24) + 'd ago'
}

export default function NewsTile({ now }: { now: number }) {
  const items = latestNews()
  const phase = newsLoadPhase()
  if (!items.length && phase === 'error')
    return (
      <ErrorState className="dt-empty" retry={retryNews}>
        News unavailable.
      </ErrorState>
    )
  if (!items.length && phase === 'empty')
    return <Empty>No headlines in the feeds right now.</Empty>
  if (!items.length)
    return (
      <TileSkeleton shape="news" rows={4}>
        Loading the wire…
      </TileSkeleton>
    )
  return (
    <ul className="nw">
      {items.slice(0, 4).map((n, i) => (
        <li key={(n.url || '') + i}>
          <a href={n.url} target="_blank" rel="noopener noreferrer">
            <span className="nw-thumb">
              {n.img ? (
                <img
                  src={n.img}
                  alt=""
                  width={48}
                  height={40}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <HomeIcon id="news" />
              )}
            </span>
            <span className="nw-text">
              <b>{n.title}</b>
              <small>
                <i style={{ color: n.color }}>{n.src}</i> · {ago(n.time, now)}
              </small>
            </span>
            <span className={'nw-tag ' + n.sent}>
              {n.sent === 'pos' ? 'Bullish' : n.sent === 'neg' ? 'Bearish' : 'Neutral'}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}
