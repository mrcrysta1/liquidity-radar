// Fetching one news feed, for every consumer: the News tab and the pro news
// module used to download and parse the same publishers separately. One
// per-feed cache with shared in-flight requests sits here, so a feed asked
// for twice within FEED_REUSE_MS is downloaded once.
//
// Two ways in, kept as each consumer always had them:
// - 'hedged' (News tab): rss2json first, the same-origin /api/fetch proxy once
//   rss2json has had a head start; whichever answers first wins.
// - 'proxy' (pro module): /api/fetch only.
import { noteCall } from '../../services/dataSources'
import { hedge } from './newsLoad'
import { fetchText } from './pro/fetchText'
import { parseFeedXml, type NewsFeed } from './feeds'
import type { RssItem } from './newsItem'

export type FeedVia = 'hedged' | 'proxy'

// Per-source budgets. rss2json usually answers in 1-3 s; the proxy is asked
// as well once rss2json has had a head start, so one slow source no longer
// costs a feed the sum of both timeouts.
const RSS2JSON_TIMEOUT = 7000
const PROXY_TIMEOUT = 7000
const PROXY_HEAD_START = 3500
/** The pro module's proxy-only budget (fetchText's default). */
const PRO_PROXY_TIMEOUT = 12_000

/** A feed downloaded this recently is handed to the next asker as it is. */
export const FEED_REUSE_MS = 60_000

const cache = new Map<string, { t: number; items: RssItem[] }>()
const inflight = new Map<string, Promise<RssItem[]>>()

interface RssResponse {
  status?: string
  items?: RssItem[]
}

function rss2jsonUrl(feedUrl: string): string {
  return 'https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(feedUrl)
}

function viaRss2json(feedUrl: string, to: number): Promise<RssItem[]> {
  const c = new AbortController()
  const h = setTimeout(() => c.abort(), to)
  const url = rss2jsonUrl(feedUrl)
  const t0 = Date.now()
  return fetch(url, { signal: c.signal })
    .then((r) => {
      noteCall(url, r.ok, r.status, Date.now() - t0)
      return r.json() as Promise<RssResponse>
    })
    .catch((e) => {
      noteCall(url, false, 0, Date.now() - t0)
      throw e
    })
    .finally(() => clearTimeout(h))
    .then((r) => {
      // A 200 from rss2json can still carry status:"error" (feed it cannot
      // read), which must not count as an answer.
      if (!r || r.status !== 'ok' || !r.items) throw new Error('rss2json ' + (r && r.status))
      return r.items
    })
}

async function viaProxy(feedUrl: string, to: number): Promise<RssItem[]> {
  return parseFeedXml(await fetchText(feedUrl, to))
}

/**
 * The feed's raw items (rss2json's JSON items, or the parsed XML entries).
 * Rejects when no source answered; failures are not cached, so the next
 * asker tries again.
 */
export function loadFeedItems(feed: NewsFeed, via: FeedVia = 'hedged'): Promise<RssItem[]> {
  const key = feed.url
  const hit = cache.get(key)
  if (hit && Date.now() - hit.t < FEED_REUSE_MS) return Promise.resolve(hit.items)
  const running = inflight.get(key)
  if (running) return running
  const p = (
    via === 'hedged'
      ? hedge(
          () => viaRss2json(key, RSS2JSON_TIMEOUT),
          () => viaProxy(key, PROXY_TIMEOUT),
          PROXY_HEAD_START,
        )
      : viaProxy(key, PRO_PROXY_TIMEOUT)
  )
    .then((items) => {
      cache.set(key, { t: Date.now(), items })
      return items
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}
