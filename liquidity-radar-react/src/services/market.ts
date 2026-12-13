import { isInstrument } from '../constants/instruments'
import { state } from './store'
import { exchangeNow } from './exchangeClock'
import { $ } from '../utils/dom'
import { DEFAULT_TF, isTf, normalizeTf } from './timeframe'
import { lruSet, lruTouch } from '../utils/lru'

// --- Symbol / timeframe normalization -----------------------

export function mdSym(s: unknown): string | null {
  if (!s) return null
  const str = String(s).trim().toUpperCase().replace(/-/g, '')
  // A Yahoo-priced instrument is already a whole symbol. Appending USDT to it
  // produced things like XAUUSDUSDT, which every Binance endpoint rejects —
  // guard at the root so no present or future caller has to remember.
  if (isInstrument(str)) return str
  if (!/USDT$/.test(str)) return str + 'USDT'
  return str
}

export function mdTf(t: unknown): string {
  if (!t) return DEFAULT_TF
  const raw = String(t).trim()
  // Month is the one interval whose case is load-bearing ('1M' month vs '1m'
  // minute), so exact ids are matched before anything is folded to lower case.
  if (isTf(raw)) return raw
  const str = raw.toLowerCase()
  if (str === '60m' || str === '60') return '1h'
  if (str === '24h' || str === 'd') return '1d'
  if (str === '240') return '4h'
  return normalizeTf(str)
}

export interface CandleFlat {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
  /** Taker-buy volume (Binance klines): buy minus sell = 2 × tb − v. */
  tb?: number
}

export function mdFlat(c: unknown): CandleFlat | null {
  if (!c) return null
  const x = c as CandleFlat
  const out: CandleFlat = { t: x.t, o: +x.o, h: +x.h, l: +x.l, c: +x.c, v: +x.v }
  if (x.tb != null && Number.isFinite(+x.tb)) out.tb = +x.tb
  return out
}

export function mdFromK(k: unknown): CandleFlat | null {
  if (!k || !Array.isArray(k)) return null
  const a = k as unknown[]
  return {
    t: Number(a[0]),
    o: Number(a[1]),
    h: Number(a[2]),
    l: Number(a[3]),
    c: Number(a[4]),
    v: Number(a[5]),
    // Binance rows carry the taker-buy volume at index 9 (other feeds do not).
    ...(a.length > 9 && Number.isFinite(Number(a[9])) ? { tb: Number(a[9]) } : {}),
  }
}

// --- Data validation ----------------------------------------

export const mdVal = {
  num(v: unknown): v is number {
    return typeof v === 'number' && isFinite(v) && Math.abs(v) < 1e15
  },
  pos(v: unknown): boolean {
    return mdVal.num(v) && v >= 0
  },
  price(p: unknown): boolean {
    return mdVal.num(p) && p > 0 && p < 1e9
  },
  obj(x: unknown): boolean {
    return !!x && typeof x === 'object'
  },
  // A Binance pair, or an app instrument (XAUUSD, EURUSD…): gold streams live
  // from its perpetual, and the store refused every one of its frames before,
  // so its ticker and book read "stale" however fast they arrived.
  sym(s: unknown): boolean {
    return typeof s === 'string' && /^[A-Z0-9]{4,20}$/.test(s) && (/USDT$/.test(s) || isInstrument(s))
  },
  candle(c: unknown): boolean {
    if (!mdVal.obj(c)) return false
    const x = c as CandleFlat
    return (
      mdVal.pos(x.t) &&
      mdVal.price(x.o) &&
      mdVal.price(x.h) &&
      mdVal.price(x.l) &&
      mdVal.price(x.c) &&
      mdVal.pos(x.v) &&
      Math.min(x.o, x.c) >= x.l &&
      Math.max(x.o, x.c) <= x.h + 0.000001 &&
      x.h >= x.l
    )
  },
  wsMsg(d: unknown): boolean {
    if (!mdVal.obj(d)) return false
    const m = d as Record<string, unknown>
    if (m.e === 'kline') return !!m.k && mdVal.candle(mdFlat(m.k))
    if (m.e === '24hrTicker') return typeof m.c !== 'undefined' && mdVal.price(Number(m.c))
    if (m.e === 'depthUpdate' || m.e === 'depth') {
      // Spot partial depth sends bids/asks; the futures host (gold) sends b/a.
      const bids = m.bids ?? m.b
      const asks = m.asks ?? m.a
      return Array.isArray(bids) && Array.isArray(asks) && bids.length > 0 && asks.length > 0
    }
    return m.e !== undefined || m.k !== undefined || m.c !== undefined || m.bids !== undefined
  },
}

// --- Centralized market data store --------------------------

export interface MdLastUpdate {
  tickers: number
  candles: number
  ob: number
  fr: number
  oi: number
  whales: number
  fg: number
}

export interface MdStore {
  tickers: Record<string, unknown>
  candles: Record<string, CandleFlat[]>
  ob: Record<string, { bids: Array<Array<number | string>>; asks: Array<Array<number | string>> }>
  fr: Record<string, unknown>
  oi: Record<string, unknown>
  lastUpdate: MdLastUpdate
  conn: {
    ws: { up: boolean; reconnects: number; streams: number; age: number; /** No socket: REST polling keeps the chart moving (services/streams). */ polling: boolean }
    rest: { ok: boolean; errors: number; lastOk: number }
  }
  series: { symbol: string; tf: string }
}

// normalized view (mirrors state.* but validated/normalized)
export const md: MdStore = {
  tickers: {},
  candles: {},
  ob: {},
  fr: {},
  oi: {},
  lastUpdate: { tickers: 0, candles: 0, ob: 0, fr: 0, oi: 0, whales: 0, fg: 0 },
  conn: {
    ws: { up: false, reconnects: 0, streams: 0, age: 0, polling: false },
    rest: { ok: true, errors: 0, lastOk: 0 },
  },
  series: { symbol: '', tf: '' },
}

/** Trade time of the last tape print painted for the focused symbol (0 when none). */
let lastTradeAt = 0
export function mdNoteTrade(tradeTimeMs: number): void {
  if (tradeTimeMs > lastTradeAt) lastTradeAt = tradeTimeMs
}
/** Milliseconds since that print, by the exchange's clock; Infinity before the first one. */
export function mdTradeAge(now = exchangeNow()): number {
  return lastTradeAt ? Math.max(0, now - lastTradeAt) : Infinity
}
export function mdResetTrade(): void {
  lastTradeAt = 0
}

export function mdStoreTicker(sym: unknown, t: unknown): boolean {
  if (!mdVal.sym(sym) || !mdVal.obj(t)) return false
  const ticker = t as { last?: unknown }
  if (!mdVal.price(ticker.last)) return false
  md.tickers[String(sym)] = t
  md.lastUpdate.tickers = Date.now()
  return true
}

/**
 * How many symbol|interval series the candle store and the history cache each
 * keep. Every symbol and interval visited used to stay in memory for the whole
 * session; the least recently used now go, never the series on screen.
 */
export const MD_MAX_SERIES = 32

function isShownSeries(key: string): boolean {
  return key === String(state.symbol) + '|' + mdTf(state.tf)
}

export function mdStoreCandles(sym: unknown, tf: unknown, arr: unknown): boolean {
  if (!mdVal.sym(sym) || !mdTf(tf) || !Array.isArray(arr) || !arr.length) return false
  const ok = (arr as unknown[]).filter((x) => mdVal.candle(x)) as CandleFlat[]
  if (ok.length < Math.min(2, arr.length)) return false
  const key = String(sym) + '|' + mdTf(tf)
  lruSet(md.candles, key, ok, MD_MAX_SERIES, isShownSeries)
  md.lastUpdate.candles = Date.now()
  return true
}

/**
 * Replace the newest candle in the store, in place.
 *
 * mdStoreCandles revalidates the whole series, which is right for a REST load
 * but far too much work to repeat for every trade print; this touches only the
 * bar that changed, and refuses anything that is not that bar.
 */
export function mdPatchLastCandle(sym: unknown, tf: unknown, c: unknown): boolean {
  if (!mdVal.sym(sym) || !mdTf(tf) || !mdVal.candle(c)) return false
  const arr = md.candles[String(sym) + '|' + mdTf(tf)]
  if (!arr || !arr.length) return false
  const bar = c as CandleFlat
  if (arr[arr.length - 1].t !== bar.t) return false
  arr[arr.length - 1] = bar
  md.lastUpdate.candles = Date.now()
  return true
}

export function mdStoreOB(sym: unknown, ob: unknown): boolean {
  if (!mdVal.sym(sym) || !mdVal.obj(ob)) return false
  const o = ob as { bids?: Array<Array<number | string>>; asks?: Array<Array<number | string>> }
  if (!Array.isArray(o.bids) || !Array.isArray(o.asks) || !o.bids.length || !o.asks.length)
    return false
  const good =
    mdVal.price(Number(o.bids[0][0])) &&
    mdVal.price(Number(o.asks[0][0])) &&
    Number(o.bids[0][0]) < Number(o.asks[0][0])
  if (!good) return false
  md.ob[String(sym)] = {
    bids: o.bids.map((b) => [+b[0], +b[1]]),
    asks: o.asks.map((a) => [+a[0], +a[1]]),
  }
  md.lastUpdate.ob = Date.now()
  return true
}

export function mdDataAge(kind: keyof MdLastUpdate): number | null {
  const t = md.lastUpdate[kind] || 0
  if (!t) return null
  return Date.now() - t
}

// staleness thresholds (ms)
export const mdStale = {
  // The ticker stream pushes every second and depth only on change, so a
  // quiet pair can pause for several seconds without anything being wrong.
  tickers: 15000,
  candles: 90000,
  ob: 20000,
  fr: 45000,
  oi: 45000,
  whales: 30000,
  fg: 360000,
}

// --- Lightweight historical candle cache --------------------

export interface MdCacheEntry {
  ts: number
  candles: CandleFlat[]
}

export const mdCache: { data: Record<string, MdCacheEntry>; ttl: number } = { data: {}, ttl: 45000 }

export function mdCacheGet(sym: unknown, tf: unknown): CandleFlat[] | null {
  const k = String(sym) + '|' + mdTf(tf)
  const e = mdCache.data[k]
  if (e && Date.now() - e.ts < mdCache.ttl) {
    lruTouch(mdCache.data, k)
    return e.candles
  }
  return null
}

export function mdCachePut(sym: unknown, tf: unknown, arr: unknown): void {
  if (!Array.isArray(arr) || !arr.length) return
  const key = String(sym) + '|' + mdTf(tf)
  lruSet(mdCache.data, key, { ts: Date.now(), candles: arr as CandleFlat[] }, MD_MAX_SERIES, isShownSeries)
}

// --- Health monitor -----------------------------------------

export interface MdHealth {
  wsUp: boolean
  wsStreams: number
  wsReconnects: number
  restOk: boolean
  restErrors: number
  lastWsMsg: number
  lastRestOk: number
  staleWarn: string[]
}

export const mdHealth: MdHealth = {
  wsUp: false,
  wsStreams: 0,
  wsReconnects: 0,
  restOk: true,
  restErrors: 0,
  lastWsMsg: 0,
  lastRestOk: 0,
  staleWarn: [],
}

export function mdHearbeat(kind: 'ws' | 'rest'): void {
  if (kind === 'ws') {
    mdHealth.lastWsMsg = Date.now()
    mdHealth.wsUp = true
  } else if (kind === 'rest') {
    mdHealth.lastRestOk = Date.now()
    mdHealth.restOk = true
  }
}

export function mdRefreshHealth(): MdHealth {
  const now = Date.now()
  mdHealth.staleWarn.length = 0
  // While the REST poller stands in for a blocked socket (services/streams),
  // the socket's silence is expected, not a stale feed; the per-kind ages
  // below still catch data that really stops.
  if (!md.conn.ws.polling) {
    if (md.conn.ws.streams > 0 && now - mdHealth.lastWsMsg > 12000)
      mdHealth.staleWarn.push('WS stalled')
    if (mdHealth.lastWsMsg === 0) mdHealth.staleWarn.push('no live stream')
  }
  Object.keys(mdStale).forEach(function (k) {
    const a = mdDataAge(k as keyof MdLastUpdate)
    if (a != null && a > mdStale[k as keyof typeof mdStale])
      mdHealth.staleWarn.push(k + ' stale ' + Math.round(a / 1000) + 's')
  })
  return mdHealth
}

// REST health integration (used by the api client)
export function mdRestOk(): void {
  md.conn.rest.ok = true
  md.conn.rest.lastOk = Date.now()
  md.conn.rest.errors = 0
}

export function mdRestErr(): void {
  md.conn.rest.ok = false
  md.conn.rest.errors++
}

// non-disruptive UI: augment the existing status pill (no new layout)
export function mdPill(): void {
  const pill = $('statusPill'),
    txt = $('statusTxt')
  if (!pill || !txt) return
  const h = mdRefreshHealth()
  const live = md.conn.ws.streams > 0
  const stale = h.staleWarn.length > 0
  // No socket on this network, but the REST poller is moving the chart: not an outage.
  const polling = !live && md.conn.ws.polling
  const down = (!live && !polling) || stale
  pill.classList.toggle('off', down)
  pill.classList.toggle('poll', polling && !stale)
  // The pill says only Live/Poll/Try; the detail lives in the tooltip.
  txt.textContent = down ? 'Try' : polling ? 'Poll' : 'Live'
  pill.title = polling && !stale
    ? 'Live stream unavailable on this network — polling the exchange every 2.5 s'
    : !live
    ? 'No live streams'
    : stale
      ? 'Stale feed: ' + h.staleWarn.join(', ')
      : md.conn.ws.streams + ' live stream' + (md.conn.ws.streams === 1 ? '' : 's')
}

// --- Diagnostics / debug mode --------------------------------

export const mdDebug: {
  on: boolean
  log: (kind: string, msg: unknown, extra?: unknown) => void
  snapshot: () => unknown
} = {
  on: (function () {
    try {
      return /[?&]debug=1/.test(location.search) || localStorage.getItem('lr-debug') === '1'
    } catch (e) {
      return false
    }
  })(),
  log: null as unknown as (kind: string, msg: unknown) => void,
  snapshot: function () {
    return {
      ws: mdHealth,
      conn: md.conn,
      lastUpdate: md.lastUpdate,
      age: {
        tickers: mdDataAge('tickers'),
        candles: mdDataAge('candles'),
        ob: mdDataAge('ob'),
        fr: mdDataAge('fr'),
        oi: mdDataAge('oi'),
      },
      series: md.series,
      cacheKeys: Object.keys(mdCache.data).length,
      stateSymbol: state.symbol,
      stateTf: state.tf,
    }
  },
}
mdDebug.log = function (kind, msg) {
  if (mdDebug.on) {
    try {
      console.log('[md:' + kind + ']', msg)
    } catch (e) {
      /* noop */
    }
  }
}

export function mdToggleDebug(): boolean {
  try {
    mdDebug.on = !mdDebug.on
    localStorage.setItem('lr-debug', mdDebug.on ? '1' : '0')
  } catch (e) {
    /* noop */
  }
  if (mdDebug.on) console.log('[md] debug ON', mdDebug.snapshot())
  return mdDebug.on
}

const _win = window as unknown as Record<string, unknown>
_win.mdDebug = mdDebug
_win.mdSnapshot = function () {
  return mdDebug.snapshot()
}
_win.mdToggleDebug = mdToggleDebug
