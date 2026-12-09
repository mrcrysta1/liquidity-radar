// The news feeds and the RSS/Atom parser, shared by the News tab
// (newsFeed.ts) and the pro news module (pro/rss.ts). Each publisher is
// listed once; the two consumers pick their own subset, in their own order,
// so each still shows exactly the sources it did. Pure apart from DOMParser
// inside parseFeedXml, so the engine tests can load the registry under Node.
import type { RssItem } from './newsItem.ts'

export type NewsCategory = 'crypto' | 'markets' | 'macro' | 'regulatory' | 'exchange'

export interface NewsFeed {
  id: string
  name: string
  url: string
  /** Source badge colour on the News tab. */
  color: string
  category: NewsCategory
}

export const NEWS_FEEDS: NewsFeed[] = [
  { id: 'coindesk', name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/', color: '#2563EB', category: 'crypto' },
  { id: 'cointelegraph', name: 'Cointelegraph', url: 'https://cointelegraph.com/rss', color: '#14B8A6', category: 'crypto' },
  { id: 'cryptoslate', name: 'CryptoSlate', url: 'https://cryptoslate.com/feed/', color: '#7C3AED', category: 'crypto' },
  { id: 'decrypt', name: 'Decrypt', url: 'https://decrypt.co/feed', color: '#0891B2', category: 'crypto' },
  { id: 'theblock', name: 'The Block', url: 'https://www.theblock.co/rss.xml', color: '#F59E0B', category: 'crypto' },
  { id: 'coingape', name: 'CoinGape', url: 'https://coingape.com/feed/', color: '#EC4899', category: 'crypto' },
  { id: 'beincrypto', name: 'BeInCrypto', url: 'https://beincrypto.com/feed/', color: '#10B981', category: 'crypto' },
  { id: 'bitcoinmag', name: 'Bitcoin Magazine', url: 'https://bitcoinmagazine.com/feed', color: '#F97316', category: 'crypto' },
  { id: 'utoday', name: 'U.Today', url: 'https://u.today/rss', color: '#3B82F6', category: 'crypto' },
  { id: 'ambcrypto', name: 'AMBCrypto', url: 'https://ambcrypto.com/feed/', color: '#22D3EE', category: 'crypto' },
  { id: 'cryptotimes', name: 'The Crypto Times', url: 'https://www.cryptotimes.io/feed/', color: '#A78BFA', category: 'crypto' },
  { id: 'bitcoinist', name: 'Bitcoinist', url: 'https://bitcoinist.com/feed/', color: '#FBBF24', category: 'crypto' },
  { id: 'blockworks', name: 'Blockworks', url: 'https://blockworks.co/feed', color: '#6366F1', category: 'crypto' },
  { id: 'cnbc', name: 'CNBC Markets', url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html', color: '#005594', category: 'markets' },
  { id: 'fed', name: 'Federal Reserve', url: 'https://www.federalreserve.gov/feeds/press_all.xml', color: '#1F4E79', category: 'macro' },
  { id: 'sec', name: 'SEC', url: 'https://www.sec.gov/news/pressreleases.rss', color: '#1B4F72', category: 'regulatory' },
  { id: 'cftc', name: 'CFTC', url: 'https://www.cftc.gov/RSS/RSSGP/rssgp.xml', color: '#2E4057', category: 'regulatory' },
  { id: 'gnews-btc', name: 'Google News · Bitcoin', url: 'https://news.google.com/rss/search?q=bitcoin+OR+crypto+when:1d&hl=en-US&gl=US&ceid=US:en', color: '#4285F4', category: 'crypto' },
]

function byId(ids: string[]): NewsFeed[] {
  return ids.map((id) => {
    const f = NEWS_FEEDS.find((x) => x.id === id)
    if (!f) throw new Error('unknown news feed ' + id)
    return f
  })
}

/** The News tab's wire (newsFeed.ts), in the order its source strip lists them. */
export const NEWS_TAB_FEEDS: NewsFeed[] = byId([
  'coindesk',
  'cointelegraph',
  'cryptoslate',
  'decrypt',
  'theblock',
  'coingape',
  'beincrypto',
  'bitcoinmag',
  'utoday',
  'ambcrypto',
  'cryptotimes',
  'bitcoinist',
])

/** The pro news module's sources (pro/rss.ts), in its order. */
export const PRO_NEWS_FEEDS: NewsFeed[] = byId([
  'coindesk',
  'cointelegraph',
  'theblock',
  'decrypt',
  'blockworks',
  'bitcoinmag',
  'cnbc',
  'fed',
  'sec',
  'cftc',
  'gnews-btc',
])

/** One entry of a feed as parsed from XML: every field a string, '' when absent. */
export interface FeedItem extends RssItem {
  title: string
  link: string
  pubDate: string
  thumbnail: string
  summary: string
}

/**
 * Parse RSS 2.0 (`item`) or Atom (`entry`) into raw items. Titles and
 * summaries are the element text as-is; the consumers trim, strip or cap
 * them as they each always did.
 */
export function parseFeedXml(xml: string): FeedItem[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const items = Array.from(doc.querySelectorAll('item'))
  const entries = items.length ? items : Array.from(doc.querySelectorAll('entry'))
  return entries.map((it) => {
    const get = (sel: string) => {
      const el = it.querySelector(sel)
      return el ? (el.textContent || '').trim() : ''
    }
    return {
      title: get('title'),
      link: get('link') || it.querySelector('link')?.getAttribute('href') || '',
      pubDate:
        get('pubDate') ||
        get('published') ||
        get('updated') ||
        it.getElementsByTagName('dc:date')[0]?.textContent ||
        '',
      thumbnail: get('enclosure url, thumbnail'),
      summary: get('description') || get('summary') || get('content'),
    }
  })
}
