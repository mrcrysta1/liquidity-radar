// Which Pro Desk question the user asked, if any — pure, unit-tested.
//
// Radar AI answers "what's BTC funding?", "where are the liquidation clusters
// for ETH?", "BTC max pain", "is the market overheated?", "which coins are
// oversold?", "what are whales doing on SOL?" and "briefing for BTC" from the
// Pro Desk's own fetchers (features/pro/*). This file only decides WHICH
// question it is and for which coin; proLive.ts fetches, proFormat.ts writes
// the answer. Explanations ("what is funding?") are left to the existing
// teaching answers, so a learner still gets the lesson, not a number.
// .ts extension: scripts/test-engines.mjs loads chat/actions.ts (and so this) under plain Node.
import { COINS, COIN_ALIASES } from '../../../constants/market.ts'

export type ProIntentKind = 'funding' | 'oi' | 'liq' | 'maxpain' | 'overheat' | 'rsi' | 'whales' | 'briefing'

export type RsiTf = '15m' | '1h' | '4h' | '1d'

export type ProIntent = {
  kind: ProIntentKind
  /** Plain ticker (BTC); null when the question is about the whole market. */
  coin: string | null
  /** RSI scan only. */
  tf?: RsiTf
  /** RSI scan only: which band the user asked about. */
  zone?: 'os' | 'ob' | 'both'
}

/** The Pro Desk's sections, for [[pro:<id>]] action tags and their button labels (mirrors components/pro/sections.ts). */
export const PRO_SECTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'briefing', label: 'Briefing' },
  { id: 'derivatives', label: 'Derivatives' },
  { id: 'liqmap', label: 'Liquidation Map' },
  { id: 'perps', label: 'Perp Screener' },
  { id: 'options', label: 'Options' },
  { id: 'whales', label: 'Whale Tracker' },
  { id: 'heatmaps', label: 'Heatmaps' },
  { id: 'macro', label: 'Macro' },
  { id: 'tools', label: 'Trader Tools' },
]

export const PRO_SECTION_IDS: ReadonlySet<string> = new Set(PRO_SECTIONS.map((s) => s.id))

export function proSectionLabel(id: string): string {
  return PRO_SECTIONS.find((s) => s.id === id)?.label ?? id
}

/** The section that shows each question in full, and what to call it in an error line. */
export const SECTION_OF: Record<ProIntentKind, { id: string; what: string }> = {
  funding: { id: 'derivatives', what: 'funding' },
  oi: { id: 'derivatives', what: 'open interest' },
  liq: { id: 'liqmap', what: 'liquidation levels' },
  maxpain: { id: 'options', what: 'options data' },
  overheat: { id: 'macro', what: 'macro gauges' },
  rsi: { id: 'heatmaps', what: 'RSI scan' },
  whales: { id: 'whales', what: 'whale positions' },
  briefing: { id: 'briefing', what: 'briefing data' },
}

// Tickers the loose "for X" / "X funding" forms may name beyond the app's own
// coin list: liquid perps on Binance/Hyperliquid that users ask about.
const EXTRA_TICKERS = [
  'LTC', 'TRX', 'HYPE', 'TON', 'BCH', 'ETC', 'ATOM', 'XLM', 'HBAR', 'ICP', 'RENDER', 'FET', 'TAO', 'ONDO', 'ENA', 'WLD',
  'JUP', 'PENGU', 'VIRTUAL', 'KAS', 'ALGO', 'VET', 'CRO', 'STX', 'IMX', 'GRT', 'AR', 'PYTH', 'JTO', 'STRK', 'ZK', 'LDO',
  'CRV', 'DYDX', 'GMX', 'ORDI', 'SATS', 'PNUT', 'GOAT', 'POPCAT', 'MOODENG', 'FARTCOIN', 'ZEC', 'XMR', 'ASTER', 'PUMP',
]

/** Venue and product words that must never be read as a coin. */
const NOT_A_COIN = new Set(['BINANCE', 'BYBIT', 'HYPERLIQUID', 'DERIBIT', 'OKX', 'BSC', 'XAPO', 'VITALIK', 'BUTERIN', 'SATOSHI'])

/** Alias phrase (lower case) → ticker, longest phrases first so "binance coin" wins over "coin". */
const ALIASES: Array<[string, string]> = Object.entries(COIN_ALIASES)
  .flatMap(([coin, words]) => words.filter((w) => !NOT_A_COIN.has(w.toUpperCase())).map((w): [string, string] => [w.toLowerCase(), coin]))
  .concat(
    [['bitcoin', 'BTC'], ['litecoin', 'LTC'], ['tron', 'TRX'], ['toncoin', 'TON'], ['cosmos', 'ATOM'], ['stellar', 'XLM'], ['monero', 'XMR'], ['zcash', 'ZEC']],
  )
  .sort((a, b) => b[0].length - a[0].length)

const KNOWN: ReadonlySet<string> = new Set([...Object.keys(COINS), ...EXTRA_TICKERS])

/** Words that sit where a ticker could in "for X" / "X funding" but are English. */
const STOP = new Set([
  'THE', 'A', 'AN', 'THIS', 'THAT', 'IT', 'ME', 'US', 'NOW', 'TODAY', 'ALL', 'ANY', 'EVERY', 'EACH', 'MY', 'YOUR', 'OUR',
  'WHOLE', 'ENTIRE', 'CRYPTO', 'MARKET', 'MARKETS', 'COINS', 'COIN', 'ALTS', 'ALT', 'PERP', 'PERPS', 'SPOT', 'HERE', 'THERE',
  'WHAT', 'WHATS', 'WHERE', 'WHICH', 'HOW', 'IS', 'ARE', 'DO', 'DOES', 'AND', 'OR', 'ON', 'IN', 'OF', 'FOR', 'TO', 'AT', 'BY',
  'CURRENT', 'LATEST', 'LIVE', 'RATE', 'RATES', 'LEVEL', 'LEVELS', 'ZONE', 'ZONES', 'MAP', 'PAIN', 'MAX', 'RSI', 'OI', 'USD',
  'APR', 'IV', 'PUT', 'CALL', 'TOP', 'BIG', 'ETC', 'PLEASE', 'PLS', 'ABOUT', 'LOOK', 'LOOKING', 'TELL', 'GIVE', 'SHOW',
])

/** Tickers that are also English words: only counted when typed in capitals ("NEAR funding") or in a coin slot ("for near"). */
const AMBIGUOUS = new Set(['NEAR', 'OP', 'AR', 'POL', 'PUMP', 'GOAT', 'VIRTUAL', 'RENDER', 'TON', 'FET', 'ASTER', 'PENGU', 'SATS', 'ZK', 'SUI', 'LINK', 'UNI', 'DOT', 'TRUMP'])

/** Normalises what the user typed: lower case, punctuation → spaces, single spaces, padded. */
export function normText(raw: string): string {
  return ' ' + raw.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim() + ' '
}

/**
 * The coin a question names, as a plain ticker, or null. Known tickers and
 * names anywhere in the text win; then a token in a slot where a coin would
 * sit ("for pnut", "pnut funding") — unless it is an English word.
 */
export function coinIn(raw: string): string | null {
  const t = normText(raw)
  for (const [word, coin] of ALIASES) {
    if (AMBIGUOUS.has(coin) && word === coin.toLowerCase()) continue
    if (t.includes(' ' + word + ' ')) return coin
  }
  const words = t.trim().split(' ')
  for (const w of words) {
    const up = w.toUpperCase().replace(/USDT$/, '')
    if (up.length < 2 || !KNOWN.has(up)) continue
    if (AMBIGUOUS.has(up) && !new RegExp('\\b' + up + '\\b').test(raw)) continue
    return up
  }
  const slot =
    /\b(?:for|on|of|in|about)\s+([a-z0-9]{2,10})\b/.exec(t) ??
    /\b([a-z0-9]{2,10})\s+(?:funding|oi|open interest|liquidations?|liq|max pain|briefing|whales?|options?|basis)\b/.exec(t)
  if (slot) {
    const up = slot[1].toUpperCase().replace(/USDT$/, '')
    if (up.length >= 2 && /[A-Z]/.test(up) && !STOP.has(up) && !NOT_A_COIN.has(up) && !/^(15M|1H|4H|1D)$/.test(up)) return up
  }
  return null
}

/** Explanations are for the teaching answers, not the live numbers. */
const EXPLAIN =
  /\b(?:what (?:is|are) (?:a |an |the )?(?:funding|open interest|oi|max pain|liquidations?|liquidation (?:map|levels?|clusters?)|rsi|whales?(?! (?:doing|positioned|holding|buying|selling|long|short|on|in|for)\b)|a whale|a briefing|basis)|explain|define|definition|meaning|teach me|how (?:does|do) [a-z ]+ work|learn about)\b/

const TF: Array<[RegExp, RsiTf]> = [
  [/\b(?:15m|15 ?min(?:ute)?s?)\b/, '15m'],
  [/\b(?:1h|1 ?hour|hourly)\b/, '1h'],
  [/\b(?:4h|4 ?hour)\b/, '4h'],
  [/\b(?:1d|daily|day)\b/, '1d'],
]

/**
 * The Pro Desk question in `raw`, or null when it is not one (or is a
 * "what is…" explanation). `fallbackCoin` is the market on screen, used
 * when a per-coin question names none; it should be a crypto ticker.
 */
export function proIntent(raw: string, fallbackCoin = 'BTC'): ProIntent | null {
  const t = normText(raw)
  if (EXPLAIN.test(t)) return null
  // Calculators and the journal are tools, not data questions.
  if (/\b(?:calculator|calculate|journal)\b/.test(t)) return null
  const named = coinIn(raw)
  const coin = named ?? fallbackCoin.toUpperCase()

  if (/\b(?:briefing|brief me|rundown|full read|market read|run ?down|quick read)\b/.test(t)) return { kind: 'briefing', coin }

  if (/\bmax ?pain\b|\b(?:options?|deribit|put ?call|put\/call|implied vol(?:atility)?|dvol|gamma exposure|gex)\b/.test(t)) {
    // Deribit lists BTC and ETH options; anything else is answered as BTC with a note from the formatter.
    return { kind: 'maxpain', coin: named === 'ETH' ? 'ETH' : named ?? (coin === 'ETH' ? 'ETH' : 'BTC') }
  }

  if (/\b(?:overheat(?:ed|ing)?|over heated|too hot|frothy|euphori[ac]|cycle top|market top|mayer|pi cycle|overextended|over extended|topping|late cycle)\b/.test(t)) {
    return { kind: 'overheat', coin: null }
  }

  if (/\b(?:oversold|overbought|over sold|over bought|rsi (?:heat ?map|scan|screen(?:er)?|extremes?)|(?:highest|lowest|extreme) rsi)\b/.test(t)) {
    const os = /\b(?:oversold|over sold|lowest rsi)\b/.test(t)
    const ob = /\b(?:overbought|over bought|highest rsi)\b/.test(t)
    const tf = TF.find(([re]) => re.test(t))?.[1] ?? '4h'
    return { kind: 'rsi', coin: null, tf, zone: os && !ob ? 'os' : ob && !os ? 'ob' : 'both' }
  }

  if (/\bwhales?\b/.test(t) && (named || /\b(?:hyperliquid|positions?|positioned|tracker|doing|leaderboard|top traders|wallets?|long or short|net long|net short)\b/.test(t))) {
    return { kind: 'whales', coin: named }
  }

  if (/\bliquidations?\b|\bliqs?\b|\bliq (?:map|levels?|clusters?|zones?)\b/.test(t) && !/\bcascade\b/.test(t)) return { kind: 'liq', coin }

  if (/\bfunding\b/.test(t)) return { kind: 'funding', coin }

  if (/\bopen interest\b|\boi\b/.test(t)) return { kind: 'oi', coin }

  return null
}
