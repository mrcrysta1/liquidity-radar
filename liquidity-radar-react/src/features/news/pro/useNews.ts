// Ported from pro-terminal/src/store/useNews.ts (Pro Terminal news store) as a
// plain React hook so no zustand dependency is introduced in the main app.
import { useCallback, useEffect, useRef, useState } from 'react'
import { NEWS_SOURCES, newsItemsFrom, dedupe, type NewsItem } from './rss'
import { parseFF, FF_URLS, XOOMAR_URL, MONTH_MS, mergeCalendar, calendarSpanDays, parseXoomar, type CalendarEvent } from './forexFactory'
import { fetchText } from './fetchText'
import { PRO_NEWS_FEEDS } from '../feeds'
import { loadFeedItems } from '../feedFetch'

export type SourceStatus = Record<string, 'ok' | 'error' | 'loading'>
export type CalendarStatus = 'idle' | 'loading' | 'ok' | 'error'

export interface ProNewsState {
  items: NewsItem[]
  sourceStatus: SourceStatus
  lastNews?: number
  calendar: CalendarEvent[]
  calendarStatus: CalendarStatus
  calendarError?: string
  lastCalendar?: number
  refreshNews: () => Promise<void>
  refreshCalendar: () => Promise<void>
}

export function useProNews(): ProNewsState {
  const [items, setItems] = useState<NewsItem[]>([])
  const [sourceStatus, setSourceStatus] = useState<SourceStatus>({})
  const [lastNews, setLastNews] = useState<number>()
  const [calendar, setCalendar] = useState<CalendarEvent[]>([])
  const [calendarStatus, setCalendarStatus] = useState<CalendarStatus>('idle')
  const [calendarError, setCalendarError] = useState<string>()
  const [lastCalendar, setLastCalendar] = useState<number>()
  const itemsRef = useRef(items)

  useEffect(() => {
    itemsRef.current = items
  }, [items])

  const refreshNews = useCallback(async () => {
    const status: SourceStatus = {}
    NEWS_SOURCES.forEach((s) => (status[s.id] = 'loading'))
    setSourceStatus({ ...status })
    // The shared feed pipeline (features/news/feedFetch): proxy only, as before.
    const results = await Promise.allSettled(
      PRO_NEWS_FEEDS.map(async (f, i) => newsItemsFrom(await loadFeedItems(f, 'proxy'), NEWS_SOURCES[i])),
    )
    const all: NewsItem[] = []
    const st: SourceStatus = {}
    results.forEach((r, i) => {
      const s = NEWS_SOURCES[i]
      if (r.status === 'fulfilled') {
        st[s.id] = 'ok'
        all.push(...r.value)
      } else st[s.id] = 'error'
    })
    const merged = dedupe([
      ...all,
      ...itemsRef.current.filter((i) => Date.now() - i.ts < 3 * 86400e3),
    ]).slice(0, 400)
    setItems(merged)
    setSourceStatus(st)
    setLastNews(Date.now())
  }, [])

  const refreshCalendar = useCallback(async () => {
    setCalendarStatus('loading')
    try {
      // Forex Factory publishes one JSON file per week; last/next are only
      // guaranteed around week boundaries, so tolerate missing files and merge.
      const weeks = await Promise.allSettled(
        // lastWeek is gone upstream — it 404s on every request and the
        // calendar only looks forward, so asking for it bought a guaranteed
        // failed request per load and nothing else.
        [FF_URLS.thisWeek, FF_URLS.nextWeek].map((u) => fetchText(u)),
      )
      // One unreadable week file must not throw away the other one.
      let firstError: unknown = null
      const parsed = weeks.flatMap((r) => {
        if (r.status !== 'fulfilled') {
          firstError ??= r.reason
          return []
        }
        try {
          return parseFF(r.value)
        } catch (e) {
          firstError ??= e
          return []
        }
      })
      let merged = mergeCalendar(parsed)
      // Guarantee ≥ one month of data: top up with a month-depth feed if the
      // FF files alone don't span 28 days.
      if (calendarSpanDays(merged) < MONTH_MS / 86400e3) {
        try {
          merged = mergeCalendar(parsed, parseXoomar(await fetchText(XOOMAR_URL)))
        } catch (e) {
          /* keep the week(s) we already have */
          firstError ??= e
        }
      }
      // Every source failed: that is an outage, not an empty calendar.
      if (!merged.length && firstError) throw firstError
      setCalendar(merged)
      setCalendarStatus('ok')
      setLastCalendar(Date.now())
      setCalendarError(undefined)
    } catch (e) {
      setCalendarStatus('error')
      setCalendarError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  return {
    items,
    sourceStatus,
    lastNews,
    calendar,
    calendarStatus,
    calendarError,
    lastCalendar,
    refreshNews,
    refreshCalendar,
  }
}