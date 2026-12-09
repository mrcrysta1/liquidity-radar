// Pure helpers for the live tape → screen path (services/streams and the
// chart cells): folding a frame's trades, applying them to the bar still
// forming, and reading Binance's miniTicker. DOM- and state-free for the tests.

export interface TradeTick {
  /** Price, quantity, trade time (ms). */
  p: number
  q: number
  T: number
}

/** The trades of one animation frame, folded: last price plus the frame's extremes. */
export interface PendingTrade extends TradeTick {
  hi: number
  lo: number
}

/**
 * Fold a print into the frame's pending trade. Only the last print used to be
 * kept, so a frame's highest or lowest fill was missing from the wick until
 * the next kline frame (up to 2s later).
 */
export function foldPending(prev: PendingTrade | null, tr: TradeTick): PendingTrade {
  if (!prev) return { ...tr, hi: tr.p, lo: tr.p }
  return { p: tr.p, q: tr.q, T: tr.T, hi: tr.p > prev.hi ? tr.p : prev.hi, lo: tr.p < prev.lo ? tr.p : prev.lo }
}

export interface OhlcBar {
  t: number
  o: number
  h: number
  l: number
  c: number
}

/**
 * The bar with the frame's trades applied, or null when nothing changes or the
 * trades fall outside [bar.t, end): trades of the next bar arrive before the
 * kline frame that opens it, and must not stretch a closed candle.
 */
export function applyTradeToBar<B extends OhlcBar>(bar: B, tr: PendingTrade, end: number): B | null {
  if (tr.T < bar.t || tr.T >= end) return null
  const h = tr.hi > bar.h ? tr.hi : bar.h
  const l = tr.lo < bar.l ? tr.lo : bar.l
  if (tr.p === bar.c && h === bar.h && l === bar.l) return null
  return { ...bar, c: tr.p, h, l }
}

/**
 * A kline frame can be older than the last trade already drawn (frames come
 * every second or two, trades far more often): keep that trade's price rather
 * than let the live candle step back until the next print.
 */
export function keepNewerTrade<B extends OhlcBar>(bar: B, tr: TradeTick | null, frameTime: number, end: number): B {
  if (!tr || !(tr.T > frameTime) || tr.T < bar.t || tr.T >= end) return bar
  return { ...bar, c: tr.p, h: Math.max(bar.h, tr.p), l: Math.min(bar.l, tr.p) }
}

/** Binance 24hrMiniTicker payload (the fields used here). */
export interface MiniTicker {
  c: string | number
  o: string | number
  h: string | number
  l: string | number
  q?: string | number
  v?: string | number
}

export interface TickerPatch {
  last: number
  open: number
  pct: number
  high: number
  low: number
  qvol: number
}

/** The ticker fields a miniTicker frame carries; null when the price is unusable. */
export function tickerFromMini(d: MiniTicker): TickerPatch | null {
  const last = Number(d.c)
  const open = Number(d.o)
  if (!(last > 0) || !Number.isFinite(last)) return null
  return {
    last,
    open: open > 0 ? open : 0,
    pct: open > 0 ? ((last - open) / open) * 100 : 0,
    high: Number(d.h) || last,
    low: Number(d.l) || last,
    qvol: Number(d.q) || 0,
  }
}

/**
 * A once-a-second stats frame (@ticker) or a REST snapshot must not overwrite
 * a price the trade tape set more recently.
 */
export function staleAgainstTape(lastTradeT: number | null | undefined, frameT: number): boolean {
  return !!lastTradeT && lastTradeT > frameT
}
