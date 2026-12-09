// Ported from pro-terminal/src/core/news/rss.ts (Pro Terminal news feed).
// The feed list and the XML parser now live in ../feeds (shared with the News
// tab); this module shapes the shared pipeline's raw items as its NewsItems.
import { PRO_NEWS_FEEDS, parseFeedXml, type NewsCategory } from '../feeds.ts'
import type { RssItem } from '../newsItem.ts'

export interface NewsItem {
  id: string
  title: string
  link: string
  source: string
  ts: number
  summary?: string
  category: NewsCategory
}
export interface NewsSource {
  id: string
  name: string
  url: string
  category: NewsItem['category']
}
export const NEWS_SOURCES: NewsSource[] = PRO_NEWS_FEEDS.map(({ id, name, url, category }) => ({
  id,
  name,
  url,
  category,
}))
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strip = (h: string) =>
  h
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
/**
 * The pro module's NewsItems from a feed's raw items (features/news/feedFetch):
 * the first 40 entries, HTML stripped from title and summary, summary capped
 * at 240 characters, untitled entries dropped.
 */
export function newsItemsFrom(raw: RssItem[], source: NewsSource): NewsItem[] {
  const out: NewsItem[] = []
  for (const it of raw.slice(0, 40)) {
    const title = strip(str(it.title).trim())
    if (!title) continue
    const link = it.link || ''
    const ts = Date.parse(it.pubDate || '') || Date.now()
    const summary = strip(str(it.summary ?? it.description)).slice(0, 240)
    out.push({ id: `${source.id}:${link || title}`, title, link, source: source.name, ts, summary, category: source.category })
  }
  return out
}
/** Parse RSS 2.0 or Atom into NewsItems. Works in the browser (DOMParser). */
export function parseFeed(xml: string, source: NewsSource): NewsItem[] {
  return newsItemsFrom(parseFeedXml(xml), source)
}
/** Near-duplicate collapse: same normalized title prefix within 6h keeps the earliest. */
export function dedupe(items: NewsItem[]): NewsItem[] {
  const seen = new Map<string, NewsItem>()
  for (const it of [...items].sort((a, b) => a.ts - b.ts)) {
    const k = it.title
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 6)
      .join(' ')
    const p = seen.get(k)
    if (p && Math.abs(p.ts - it.ts) < 6 * 3600e3) continue
    seen.set(k, it)
  }
  return [...seen.values()].sort((a, b) => b.ts - a.ts)
}
/** Cheap importance heuristic (0-3) for highlighting; not a prediction. */
export function importance(it: NewsItem): number {
  const t = it.title.toLowerCase()
  let s = 0
  if (/\b(sec|cftc|fed|fomc|powell|etf|regulat|lawsuit|ban|approv|hack|exploit|liquidat|halt|delist|bankrupt|rate cut|rate hike|cpi|inflation)\b/.test(t)) s += 2
  if (/\b(bitcoin|btc|ethereum|eth|binance|coinbase|tether|usdt|blackrock|microstrategy)\b/.test(t)) s += 1
  if (it.category === 'regulatory' || it.category === 'macro') s += 1
  return Math.min(3, s)
}
