// Watchlist rules follow the user's favourites. The app expands them with
// features/favorites/favorites.ts watchList() + symOf(); that module is a
// React store, so the same reading is done here from the synced settings
// keys (features/auth/sync.ts SYNC_KEYS): lr-watchlists (the named lists),
// lr-favCoins (the Favourites list, still the source of truth for it) and
// lr-pinCoin (shown first). Pure: tests feed the saved strings.
import { FAV_ID, normalizeWatchlists } from '../../../liquidity-radar-react/src/features/favorites/watchlists.ts'
import { isInstrument } from '../../../liquidity-radar-react/src/constants/instruments.ts'

/** What the app's watchlists show before anything is starred (favorites.ts DEFAULT_WATCH). */
export const DEFAULT_WATCH = ['BTC', 'ETH', 'SOL', 'DOGE', 'XRP']

/** A favourite's pair: instruments (gold: XAUUSD) are their own symbol, coins trade against USDT. */
export const symOf = (base: string): string => (isInstrument(base) ? base : base + 'USDT')

/** The three synced keys, as the strings user_settings.data holds (null = never saved). */
export interface WatchPrefs {
  favs?: string | null
  pin?: string | null
  lists?: string | null
}

const parse = (s: string | null | undefined): unknown => {
  if (s == null) return null
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

/**
 * The base tickers a watchlist rule judges, in the app's order: the pinned
 * coin first, then the Favourites list, or the default list when it is empty.
 */
export function watchBases(p: WatchPrefs): string[] {
  const st = normalizeWatchlists(parse(p.lists), parse(p.favs))
  const favs = st.lists.find((l) => l.id === FAV_ID)?.symbols ?? []
  const pin = parse(p.pin)
  const pinned = typeof pin === 'string' && pin ? pin : null
  const l = favs.length ? favs : DEFAULT_WATCH
  return pinned ? [pinned, ...l.filter((b) => b !== pinned)] : l
}

/** The pairs a watchlist rule judges (alerts.ts watchSymbols()). */
export const watchSymbols = (p: WatchPrefs): string[] => watchBases(p).map(symOf)
