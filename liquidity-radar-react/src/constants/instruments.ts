// Non-crypto instruments: metals, energy, FX majors, indices and equities.
//
// Everything here is priced by Yahoo Finance (see services/yahoo.ts), not by
// Binance. The app-internal symbol is deliberately chosen so it can never
// collide with a Binance pair — the search only ever loads USDT pairs, and
// nothing in this table ends in USDT. That lets a single registry lookup
// decide which data source a symbol belongs to, with no prefix noise leaking
// into the UI.
//
// This is the *curated* set: the instruments worth a permanent place in the
// hot lists and the scanner. Any other listed ticker is still reachable —
// yahooSearch() queries Yahoo's own symbol directory, so a search for
// "Palantir" or "Rheinmetall" resolves even though neither is listed here.

import { COINS } from './market.ts'

export type AssetClass = 'metal' | 'energy' | 'forex' | 'index' | 'stock'

export interface Instrument {
  /** App-internal symbol, e.g. 'XAUUSD'. Never ends in USDT. */
  sym: string
  /** What Yahoo calls it, e.g. 'GC=F'. */
  yahoo: string
  /**
   * Binance USD-M perpetual that tracks it (gold: XAUUSDT, priced off spot
   * gold). When set, candles, quotes and live streams come from Binance
   * futures, and Yahoo is only the fallback.
   */
  binance?: string
  name: string
  cls: AssetClass
  icon: string
  color: string
  /** Lowercase search terms, in addition to the symbol and the name. */
  aliases: string[]
  /** Decimal places for display; FX needs more than equities. */
  dp?: number
}

export const INSTRUMENTS: Record<string, Instrument> = {
  // --- metals -------------------------------------------------------
  XAUUSD: {
    sym: 'XAUUSD', yahoo: 'GC=F', binance: 'XAUUSDT', name: 'Gold (Spot)', cls: 'metal',
    icon: '🥇', color: '#D4AF37', dp: 2,
    aliases: ['gold', 'xau', 'xauusd', 'xauusdt', 'spot gold', 'bullion', 'gold forex', 'gold futures', 'comex gold'],
  },
  XAGUSD: {
    sym: 'XAGUSD', yahoo: 'SI=F', name: 'Silver (Spot)', cls: 'metal',
    icon: '🥈', color: '#C0C0C0', dp: 3,
    aliases: ['silver', 'xag', 'xagusd', 'spot silver'],
  },
  XPTUSD: {
    sym: 'XPTUSD', yahoo: 'PL=F', name: 'Platinum', cls: 'metal',
    icon: '⚪', color: '#E5E4E2', dp: 2,
    aliases: ['platinum', 'xpt'],
  },
  XCUUSD: {
    sym: 'XCUUSD', yahoo: 'HG=F', name: 'Copper', cls: 'metal',
    icon: '🟠', color: '#B87333', dp: 4,
    aliases: ['copper', 'xcu', 'hg'],
  },

  // --- energy -------------------------------------------------------
  WTIUSD: {
    sym: 'WTIUSD', yahoo: 'CL=F', name: 'Crude Oil (WTI)', cls: 'energy',
    icon: '🛢️', color: '#3E3E3E', dp: 2,
    aliases: ['oil', 'crude', 'wti', 'crude oil', 'petroleum'],
  },
  BRENTUSD: {
    sym: 'BRENTUSD', yahoo: 'BZ=F', name: 'Brent Crude', cls: 'energy',
    icon: '🛢️', color: '#5A5A5A', dp: 2,
    aliases: ['brent', 'brent crude'],
  },
  NATGAS: {
    sym: 'NATGAS', yahoo: 'NG=F', name: 'Natural Gas', cls: 'energy',
    icon: '🔥', color: '#4FC3F7', dp: 3,
    aliases: ['gas', 'natural gas', 'natgas', 'henry hub'],
  },

  // --- FX majors ----------------------------------------------------
  EURUSD: {
    sym: 'EURUSD', yahoo: 'EURUSD=X', name: 'Euro / US Dollar', cls: 'forex',
    icon: '💶', color: '#2E7DD1', dp: 5,
    aliases: ['eur', 'euro', 'eurusd', 'fiber'],
  },
  GBPUSD: {
    sym: 'GBPUSD', yahoo: 'GBPUSD=X', name: 'Pound / US Dollar', cls: 'forex',
    icon: '💷', color: '#C8102E', dp: 5,
    aliases: ['gbp', 'pound', 'sterling', 'gbpusd', 'cable'],
  },
  USDJPY: {
    sym: 'USDJPY', yahoo: 'USDJPY=X', name: 'US Dollar / Yen', cls: 'forex',
    icon: '💴', color: '#BC002D', dp: 3,
    aliases: ['jpy', 'yen', 'usdjpy'],
  },
  USDCHF: {
    sym: 'USDCHF', yahoo: 'USDCHF=X', name: 'US Dollar / Swiss Franc', cls: 'forex',
    icon: '🇨🇭', color: '#D52B1E', dp: 5,
    aliases: ['chf', 'franc', 'swissy', 'usdchf'],
  },
  AUDUSD: {
    sym: 'AUDUSD', yahoo: 'AUDUSD=X', name: 'Aussie / US Dollar', cls: 'forex',
    icon: '🇦🇺', color: '#00843D', dp: 5,
    aliases: ['aud', 'aussie', 'audusd'],
  },
  USDCAD: {
    sym: 'USDCAD', yahoo: 'USDCAD=X', name: 'US Dollar / Loonie', cls: 'forex',
    icon: '🇨🇦', color: '#FF0000', dp: 5,
    aliases: ['cad', 'loonie', 'usdcad'],
  },
  DXY: {
    sym: 'DXY', yahoo: 'DX-Y.NYB', name: 'US Dollar Index', cls: 'forex',
    icon: '💵', color: '#2E8B57', dp: 3,
    aliases: ['dxy', 'dollar index', 'usd index', 'greenback'],
  },

  // --- indices ------------------------------------------------------
  SPX500: {
    sym: 'SPX500', yahoo: '^GSPC', name: 'S&P 500', cls: 'index',
    icon: '📈', color: '#1F77B4', dp: 2,
    aliases: ['spx', 's&p', 'sp500', 's&p 500', 'spx500', 'us500'],
  },
  NAS100: {
    sym: 'NAS100', yahoo: '^IXIC', name: 'Nasdaq Composite', cls: 'index',
    icon: '📊', color: '#9467BD', dp: 2,
    aliases: ['nasdaq', 'nas100', 'ixic', 'tech index'],
  },
  DJIA: {
    sym: 'DJIA', yahoo: '^DJI', name: 'Dow Jones', cls: 'index',
    icon: '🏛️', color: '#8C564B', dp: 2,
    aliases: ['dow', 'dow jones', 'djia', 'us30'],
  },
  VIX: {
    sym: 'VIX', yahoo: '^VIX', name: 'Volatility Index', cls: 'index',
    icon: '⚡', color: '#E74C3C', dp: 2,
    aliases: ['vix', 'volatility', 'fear index', 'fear gauge'],
  },
  DAX: {
    sym: 'DAX', yahoo: '^GDAXI', name: 'DAX 40', cls: 'index',
    icon: '🇩🇪', color: '#FFCE00', dp: 2,
    aliases: ['dax', 'germany 40', 'gdaxi'],
  },
  NIKKEI: {
    sym: 'NIKKEI', yahoo: '^N225', name: 'Nikkei 225', cls: 'index',
    icon: '🇯🇵', color: '#BC002D', dp: 2,
    aliases: ['nikkei', 'n225', 'japan 225'],
  },

  // --- equities most relevant to this audience ----------------------
  AAPL: { sym: 'AAPL', yahoo: 'AAPL', name: 'Apple', cls: 'stock', icon: '🍎', color: '#A2AAAD', dp: 2, aliases: ['apple'] },
  MSFT: { sym: 'MSFT', yahoo: 'MSFT', name: 'Microsoft', cls: 'stock', icon: '🪟', color: '#00A4EF', dp: 2, aliases: ['microsoft'] },
  NVDA: { sym: 'NVDA', yahoo: 'NVDA', name: 'NVIDIA', cls: 'stock', icon: '🟩', color: '#76B900', dp: 2, aliases: ['nvidia'] },
  GOOGL: { sym: 'GOOGL', yahoo: 'GOOGL', name: 'Alphabet', cls: 'stock', icon: '🔤', color: '#4285F4', dp: 2, aliases: ['google', 'alphabet'] },
  AMZN: { sym: 'AMZN', yahoo: 'AMZN', name: 'Amazon', cls: 'stock', icon: '📦', color: '#FF9900', dp: 2, aliases: ['amazon'] },
  META: { sym: 'META', yahoo: 'META', name: 'Meta Platforms', cls: 'stock', icon: '🔵', color: '#0668E1', dp: 2, aliases: ['meta', 'facebook'] },
  TSLA: { sym: 'TSLA', yahoo: 'TSLA', name: 'Tesla', cls: 'stock', icon: '🚗', color: '#CC0000', dp: 2, aliases: ['tesla', 'musk'] },
  AMD: { sym: 'AMD', yahoo: 'AMD', name: 'AMD', cls: 'stock', icon: '🔴', color: '#ED1C24', dp: 2, aliases: ['amd', 'advanced micro'] },
  COIN: { sym: 'COIN', yahoo: 'COIN', name: 'Coinbase', cls: 'stock', icon: '🪙', color: '#0052FF', dp: 2, aliases: ['coinbase'] },
  MSTR: { sym: 'MSTR', yahoo: 'MSTR', name: 'Strategy (MicroStrategy)', cls: 'stock', icon: '🟠', color: '#F7931A', dp: 2, aliases: ['microstrategy', 'saylor', 'strategy'] },
  SPY: { sym: 'SPY', yahoo: 'SPY', name: 'SPDR S&P 500 ETF', cls: 'stock', icon: '🧺', color: '#1F77B4', dp: 2, aliases: ['spy', 'spdr'] },
  QQQ: { sym: 'QQQ', yahoo: 'QQQ', name: 'Invesco QQQ ETF', cls: 'stock', icon: '🧺', color: '#9467BD', dp: 2, aliases: ['qqq', 'invesco'] },
  GLD: { sym: 'GLD', yahoo: 'GLD', name: 'SPDR Gold Shares', cls: 'stock', icon: '🥇', color: '#D4AF37', dp: 2, aliases: ['gld', 'gold etf'] },
}

/**
 * Register an instrument discovered at runtime through Yahoo's symbol
 * directory, so picking "Palantir" out of search makes PLTR behave like any
 * other instrument in the table above. Kept in memory only — the curated
 * table is the durable one; this is just what the current session has looked
 * at. An existing entry is never overwritten, so the curated metadata (icon,
 * colour, decimals) always wins over whatever the directory returned.
 */
export function registerInstrument(inst: Instrument): void {
  if (!INSTRUMENTS[inst.sym]) INSTRUMENTS[inst.sym] = inst
}

/** True when this symbol is priced by Yahoo rather than Binance. */
export function isInstrument(sym: string): boolean {
  return Object.prototype.hasOwnProperty.call(INSTRUMENTS, sym)
}

export function instrumentOf(sym: string): Instrument | null {
  return INSTRUMENTS[sym] ?? null
}

/** The Binance perpetual behind an instrument (gold → XAUUSDT), or null. */
export function binancePerpOf(sym: string): string | null {
  return INSTRUMENTS[sym]?.binance ?? null
}

/**
 * The non-crypto names the scanner sweeps, and therefore the ones that need a
 * polled price so their signal cards are not blank. Keep this in step with
 * SIGNAL_COINS in features/signals — a scanned market with no quote renders
 * without a price or a change.
 */
export const INSTRUMENT_HOT_LIST = [
  'XAUUSD', 'XAGUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'SPX500', 'NAS100', 'WTIUSD',
]

export const ASSET_CLASS_LABEL: Record<AssetClass, string> = {
  metal: 'Metals',
  energy: 'Energy',
  forex: 'FX',
  index: 'Indices',
  stock: 'Stocks',
}

// ---- TradingView spellings → app symbols (Pine request.security) ----------
//
// A Pine script pasted from TradingView names markets the TradingView way:
// "OANDA:XAUUSD", "TVC:DXY", "SP:SPX", "BINANCE:BTCUSDT.P". The table below
// and resolveTvSymbol() turn those into the ids this app prices: a Binance
// pair, an instrument above (Yahoo), a CoinGecko global figure
// (CRYPTOCAP:BTC.D) or a FRED economic series (ECONOMICS:USGDP).
// Note: every crypto exchange prefix (BYBIT:, OKX:, COINBASE:…) is served
// with Binance data — the app has no other crypto candle source.

/** An alias that needs an instrument the curated table does not carry (registered on first use). */
interface AliasInstrument {
  sym: string
  yahoo: string
  name: string
  cls: AssetClass
  dp?: number
}
const alias = (sym: string, yahoo: string, name: string, cls: AssetClass, dp = 3): AliasInstrument => ({ sym, yahoo, name, cls, dp })

/** TradingView tickerid (upper-case, prefix optional) → app symbol. */
export const TV_SYMBOL_ALIASES: Record<string, string | AliasInstrument> = {
  // metals
  'OANDA:XAUUSD': 'XAUUSD', 'FX:XAUUSD': 'XAUUSD', 'FX_IDC:XAUUSD': 'XAUUSD', 'TVC:GOLD': 'XAUUSD', 'GOLD': 'XAUUSD', 'COMEX:GC1!': 'XAUUSD', 'GC1!': 'XAUUSD',
  'OANDA:XAGUSD': 'XAGUSD', 'TVC:SILVER': 'XAGUSD', 'SILVER': 'XAGUSD', 'COMEX:SI1!': 'XAGUSD',
  'TVC:PLATINUM': 'XPTUSD', 'OANDA:XPTUSD': 'XPTUSD', 'COMEX:HG1!': 'XCUUSD',
  // energy
  'TVC:USOIL': 'WTIUSD', 'USOIL': 'WTIUSD', 'NYMEX:CL1!': 'WTIUSD', 'CL1!': 'WTIUSD', 'OANDA:WTICOUSD': 'WTIUSD',
  'TVC:UKOIL': 'BRENTUSD', 'UKOIL': 'BRENTUSD', 'NYMEX:BB1!': 'BRENTUSD', 'OANDA:BCOUSD': 'BRENTUSD',
  'NYMEX:NG1!': 'NATGAS', 'TVC:NATGAS': 'NATGAS', 'OANDA:NATGASUSD': 'NATGAS',
  // dollar index
  'TVC:DXY': 'DXY', 'DXY': 'DXY', 'ICEUS:DX1!': 'DXY', 'CAPITALCOM:DXY': 'DXY', 'INDEX:DXY': 'DXY',
  // indices — NASDAQ:NDX maps to the app's Nasdaq instrument (NAS100 = ^IXIC composite)
  'SP:SPX': 'SPX500', 'TVC:SPX': 'SPX500', 'SPX': 'SPX500', 'SPX500USD': 'SPX500', 'OANDA:SPX500USD': 'SPX500', 'US500': 'SPX500', 'CAPITALCOM:US500': 'SPX500', 'FOREXCOM:SPXUSD': 'SPX500', 'INDEX:SPX': 'SPX500',
  'NASDAQ:NDX': 'NAS100', 'NDX': 'NAS100', 'TVC:NDQ': 'NAS100', 'TVC:NDX': 'NAS100', 'NASDAQ:IXIC': 'NAS100', 'NAS100': 'NAS100', 'NAS100USD': 'NAS100', 'OANDA:NAS100USD': 'NAS100', 'US100': 'NAS100', 'CAPITALCOM:US100': 'NAS100', 'FOREXCOM:NSXUSD': 'NAS100',
  'TVC:DJI': 'DJIA', 'DJ:DJI': 'DJIA', 'DJI': 'DJIA', 'US30': 'DJIA', 'US30USD': 'DJIA', 'OANDA:US30USD': 'DJIA', 'CAPITALCOM:US30': 'DJIA',
  'TVC:VIX': 'VIX', 'CBOE:VIX': 'VIX', 'VIX': 'VIX',
  'XETR:DAX': 'DAX', 'TVC:DEU40': 'DAX', 'DE40': 'DAX', 'GER40': 'DAX', 'TVC:NI225': 'NIKKEI', 'JP225': 'NIKKEI', 'NI225': 'NIKKEI',
  // US treasury yields (CBOE yield indices on Yahoo, in percent)
  'TVC:US10Y': alias('US10Y', '^TNX', 'US 10Y Yield', 'index'), 'US10Y': alias('US10Y', '^TNX', 'US 10Y Yield', 'index'),
  'TVC:US05Y': alias('US05Y', '^FVX', 'US 5Y Yield', 'index'), 'TVC:US30Y': alias('US30Y', '^TYX', 'US 30Y Yield', 'index'),
}

/** Prefixes whose data this app serves from Binance. */
export const CRYPTO_EXCHANGES = new Set([
  'BINANCE', 'BINANCEUS', 'BYBIT', 'OKX', 'OKEX', 'COINBASE', 'KRAKEN', 'BITSTAMP', 'BITFINEX', 'KUCOIN', 'HUOBI', 'HTX',
  'GATEIO', 'MEXC', 'BITGET', 'GEMINI', 'PHEMEX', 'CRYPTO', 'CRYPTOCOM', 'DERIBIT', 'BITMEX', 'HYPERLIQUID', 'POLONIEX', 'UPBIT',
])
/** Prefixes TradingView uses for spot FX; a six-letter pair of fiat codes under them goes to Yahoo (EURGBP=X). */
const FX_PREFIXES = new Set(['', 'FX', 'FX_IDC', 'OANDA', 'FOREXCOM', 'SAXO', 'PEPPERSTONE', 'ICMARKETS', 'FXCM', 'CAPITALCOM', 'EIGHTCAP', 'EASYMARKETS', 'IDC'])
const FIAT = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'CAD', 'NZD', 'CNY', 'CNH', 'HKD', 'SGD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF',
  'TRY', 'ZAR', 'MXN', 'BRL', 'INR', 'KRW', 'RUB', 'THB', 'IDR', 'MYR', 'PHP', 'ILS', 'AED', 'SAR', 'TWD', 'VND', 'ARS', 'CLP', 'COP', 'PKR', 'NGN', 'EGP',
])
/** Stock exchanges → the suffix Yahoo wants on their tickers. */
const STOCK_EXCHANGES: Record<string, string> = {
  NASDAQ: '', NYSE: '', AMEX: '', NYSEARCA: '', BATS: '', CBOE: '', OTC: '',
  LSE: '.L', LSIN: '.L', XETR: '.DE', FWB: '.DE', TSE: '.T', ASX: '.AX', TSX: '.TO', TSXV: '.V', HKEX: '.HK', NSE: '.NS', BSE: '.BO', SIX: '.SW', EURONEXT: '.PA',
}
/** CoinGecko /global figures TradingView spells as CRYPTOCAP:*. */
export const CRYPTOCAP_FIELDS = new Set(['BTC.D', 'ETH.D', 'USDT.D', 'TOTAL', 'TOTAL2', 'TOTAL3'])

export type TvSource = 'binance' | 'yahoo' | 'cryptocap' | 'economic'
export interface TvResolved {
  /** The app's id: 'BTCUSDT', 'XAUUSD', 'CRYPTOCAP:BTC.D', 'ECONOMICS:USGDP'. */
  sym: string
  source: TvSource
  /** The exchange prefix TradingView would show (syminfo.prefix). */
  prefix: string
}

/** True for a fiat code TradingView's FX feeds carry. */
export const isFiat = (code: string): boolean => FIAT.has(code)

const resolved = new Map<string, TvResolved | null>()

/**
 * The app symbol for a TradingView tickerid, or null when no data source here
 * carries it. Bare crypto spellings ("BTCUSD", "BTCUSDT.P") become Binance
 * pairs; an FX pair or a listed stock not in the curated table is registered
 * as a Yahoo instrument on the way through.
 */
export function resolveTvSymbol(raw: string): TvResolved | null {
  const s = String(raw || '').trim().toUpperCase()
  if (!s) return null
  const hit = resolved.get(s)
  if (hit !== undefined) return hit
  const r = resolveUncached(s)
  if (resolved.size > 500) resolved.clear()
  resolved.set(s, r)
  return r
}

function resolveUncached(s: string): TvResolved | null {
  const colon = s.indexOf(':')
  const prefix = colon > 0 ? s.slice(0, colon) : ''
  const bare = colon > 0 ? s.slice(colon + 1) : s
  const al = TV_SYMBOL_ALIASES[s] ?? TV_SYMBOL_ALIASES[bare]
  if (al) {
    if (typeof al !== 'string') {
      registerInstrument({ ...al, icon: '📈', color: '#7f8c8d', aliases: [al.sym.toLowerCase()] })
      return { sym: al.sym, source: 'yahoo', prefix: prefix || 'TVC' }
    }
    return { sym: al, source: 'yahoo', prefix: prefix || 'TVC' }
  }
  // Any CRYPTOCAP spelling is accepted here; one CoinGecko /global cannot
  // serve (STABLE.C, OTHERS.D…) fails at fetch time with a warning.
  if (prefix === 'CRYPTOCAP') return /^[A-Z0-9.]{2,20}$/.test(bare) ? { sym: s, source: 'cryptocap', prefix } : null
  if (prefix === 'ECONOMICS' || prefix === 'FRED') return /^[A-Z0-9_]{3,40}$/.test(bare) ? { sym: 'ECONOMICS:' + bare, source: 'economic', prefix: 'ECONOMICS' } : null
  if (isInstrument(bare) && !CRYPTO_EXCHANGES.has(prefix)) {
    const inst = INSTRUMENTS[bare]
    return { sym: bare, source: 'yahoo', prefix: prefix || (inst.cls === 'stock' ? 'NASDAQ' : inst.cls === 'forex' ? 'FX_IDC' : 'TVC') }
  }
  if (FX_PREFIXES.has(prefix) && /^[A-Z]{6}$/.test(bare) && isFiat(bare.slice(0, 3)) && isFiat(bare.slice(3))) {
    registerInstrument({ sym: bare, yahoo: bare + '=X', name: bare.slice(0, 3) + ' / ' + bare.slice(3), cls: 'forex', icon: '💱', color: '#2E7DD1', dp: 5, aliases: [bare.toLowerCase()] })
    return { sym: bare, source: 'yahoo', prefix: prefix || 'FX_IDC' }
  }
  if (prefix in STOCK_EXCHANGES) {
    if (!/^[A-Z0-9.]{1,10}$/.test(bare)) return null
    registerInstrument({ sym: bare, yahoo: bare + STOCK_EXCHANGES[prefix], name: bare, cls: 'stock', icon: '🏷️', color: '#7f8c8d', dp: 2, aliases: [bare.toLowerCase()] })
    return { sym: bare, source: 'yahoo', prefix }
  }
  if (prefix && !CRYPTO_EXCHANGES.has(prefix)) return null
  // Crypto: perpetual suffixes drop (BTCUSDT.P, BTCUSDTPERP), a USD quote is Binance's USDT pair.
  let pair = bare.replace(/\.P$/, '').replace(/PERP$/, '')
  if (!/^[A-Z0-9]{2,20}$/.test(pair)) return null
  if (/USD$/.test(pair) && !/USDT$/.test(pair) && !quotedInUsdStable(pair)) pair += 'T'
  return { sym: pair, source: 'binance', prefix: 'BINANCE' }
}

/** USD-pegged quotes that themselves end in "USD" — Binance pairs of their own (BTCFDUSD, BTCTUSD, BTCBUSD). */
const USD_STABLE_QUOTE = /(FDUSD|BUSD|TUSD|PYUSD)$/
/**
 * Whether a …USD pair is really quoted in one of those stablecoins, so it
 * must not grow a T (BTCBUSD → BTCBUSDT was a pair that does not exist).
 * The two readings collide — DOTUSD is DOT/USD, not DO/TUSD; BNBUSD is
 * BNB/USD, not BN/BUSD — so a coin the app lists as a base keeps the plain
 * USD reading, and the stablecoin reading needs a listed base of its own.
 */
function quotedInUsdStable(pair: string): boolean {
  const m = USD_STABLE_QUOTE.exec(pair)
  if (!m) return false
  if (pair.slice(0, -3) in COINS) return false
  return pair.slice(0, -m[1].length) in COINS
}
