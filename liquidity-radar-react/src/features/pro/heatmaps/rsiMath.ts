// Pure math for the Pro Desk RSI heatmap: universe pick, RSI zones, swing
// pivots and RSI divergence. No fetching, no DOM — everything here is tested
// in rsiMath.test.ts. RSI itself is the app's own Wilder rsiSeries, so these
// numbers match the chart's RSI pane.
import { rsiSeries } from '../../../utils/indicators'

export const RSI_PERIOD = 14
export const OVERBOUGHT = 70
export const OVERSOLD = 30

export type Zone = 'ob' | 'os' | 'mid'

export function rsiZone(v: number): Zone {
  return v >= OVERBOUGHT ? 'ob' : v <= OVERSOLD ? 'os' : 'mid'
}

/** Latest Wilder RSI(14) of a close series, or null when there are too few closes. */
export function lastRsi(closes: number[], p = RSI_PERIOD): number | null {
  const s = rsiSeries(closes, p)
  const v = s.length ? s[s.length - 1] : null
  return v == null || !Number.isFinite(v) ? null : v
}

// --- universe ---------------------------------------------------------------

export type TickerRow = {
  symbol: string
  quoteVolume: number
  changePct: number
  last: number
}

// Pegged coins: their RSI is noise around $1 and would crowd the oversold
// and overbought bands for no reason.
const STABLE = /^(USDC|FDUSD|TUSD|BUSD|USDP|DAI|USDE|USD1|RLUSD|PYUSD)USDT$/

/**
 * Top `n` USDT perpetuals by 24h quote volume from Binance's /ticker/24hr.
 * Dated quarterlies (BTCUSDT_260327) and stablecoins are dropped, and so are
 * rows whose closeTime is over a day old: delisted contracts keep a frozen
 * row in that endpoint. With `allow`, only those symbols count (the crypto
 * perps — Binance also lists stock, ETF and commodity "TradFi" perps).
 */
export function pickUniverse(raw: unknown, n = 40, now = Date.now(), allow?: ReadonlySet<string> | null): TickerRow[] {
  if (!Array.isArray(raw)) return []
  const rows: TickerRow[] = []
  for (const r of raw as Array<Record<string, unknown>>) {
    if (!r || typeof r.symbol !== 'string') continue
    const sym = r.symbol
    if (!/^[A-Z0-9]+USDT$/.test(sym) || STABLE.test(sym)) continue
    if (allow && !allow.has(sym)) continue
    const closeTime = Number(r.closeTime)
    if (Number.isFinite(closeTime) && now - closeTime > 86_400_000) continue
    const qv = Number(r.quoteVolume)
    const ch = Number(r.priceChangePercent)
    const last = Number(r.lastPrice)
    if (!Number.isFinite(qv) || qv <= 0 || !Number.isFinite(ch) || !Number.isFinite(last)) continue
    rows.push({ symbol: sym, quoteVolume: qv, changePct: ch, last })
  }
  rows.sort((a, b) => b.quoteVolume - a.quoteVolume)
  return rows.slice(0, n)
}

// --- pivots -----------------------------------------------------------------

/**
 * Indexes of swing lows (kind 'low') or highs ('high'): a bar more extreme
 * than the `left` bars before it and at least as extreme as the `right` bars
 * after it. The right side is what confirms a pivot, so the last `right` bars
 * can never be one — a pivot reported here does not repaint.
 */
export function findPivots(v: number[], kind: 'low' | 'high', left = 3, right = 3): number[] {
  const out: number[] = []
  for (let i = left; i < v.length - right; i++) {
    const x = v[i]
    if (!Number.isFinite(x)) continue
    let ok = true
    for (let j = i - left; j <= i + right && ok; j++) {
      if (j === i) continue
      const y = v[j]
      // Strict on the left, loose on the right: a flat double bottom is
      // reported once, on its first bar.
      if (kind === 'low') ok = j < i ? x < y : x <= y
      else ok = j < i ? x > y : x >= y
    }
    if (ok) out.push(i)
  }
  return out
}

// --- divergence -------------------------------------------------------------

export type DivType = 'bull' | 'bear' | 'hbull' | 'hbear'

export type Divergence = {
  type: DivType
  /** Bars between the latest (confirming) pivot and the last bar. */
  barsAgo: number
  /** Bars between the two pivots. */
  span: number
  /** RSI change from the earlier pivot to the later one, in RSI points. */
  rsiDelta: number
  /** Price change between the two pivots, in percent. */
  pricePct: number
  /** RSI at the later pivot. */
  rsi: number
  strength: 'weak' | 'moderate' | 'strong'
}

export type DivOptions = {
  /** Only pivots inside the last `lookback` bars are paired. */
  lookback?: number
  left?: number
  right?: number
  /** Pivots closer than this are the same swing, not two. */
  minSpan?: number
  hidden?: boolean
}

/** Strength from how far RSI disagreed with price, in RSI points. */
export function divStrength(rsiDelta: number): Divergence['strength'] {
  const d = Math.abs(rsiDelta)
  return d >= 8 ? 'strong' : d >= 3 ? 'moderate' : 'weak'
}

/**
 * Regular (and optionally hidden) RSI divergence between the latest swing
 * pivot and an earlier one, both inside the last `lookback` bars.
 *
 *  - bull:  price lower low,  RSI higher low  (selling is fading)
 *  - bear:  price higher high, RSI lower high (buying is fading)
 *  - hbull: price higher low, RSI lower low   (trend-continuation dip)
 *  - hbear: price lower high, RSI higher high (trend-continuation bounce)
 *
 * Only the most recent pivot is tested — older pairs are history, not a
 * signal. It is paired with the nearest earlier pivot that diverges, so a
 * small in-between wiggle does not hide a clear two-swing divergence.
 * `lows`/`highs`/`rsi` are aligned bar for bar; pass closed bars only.
 */
export function findDivergences(
  lows: number[],
  highs: number[],
  rsi: Array<number | null>,
  opts: DivOptions = {},
): Divergence[] {
  const { lookback = 60, left = 3, right = 3, minSpan = 4, hidden = false } = opts
  const n = Math.min(lows.length, highs.length, rsi.length)
  if (n < left + right + minSpan + 1) return []
  const start = n - lookback
  const out: Divergence[] = []

  const scan = (price: number[], kind: 'low' | 'high') => {
    const piv = findPivots(price.slice(0, n), kind, left, right).filter((i) => i >= start && rsi[i] != null)
    if (piv.length < 2) return
    const b = piv[piv.length - 1]
    const rb = rsi[b] as number
    for (let k = piv.length - 2; k >= 0; k--) {
      const a = piv[k]
      if (b - a < minSpan) continue
      const ra = rsi[a] as number
      const pa = price[a]
      const pb = price[b]
      let type: DivType | null = null
      if (kind === 'low') {
        if (pb < pa && rb > ra) type = 'bull'
        else if (hidden && pb > pa && rb < ra) type = 'hbull'
      } else {
        if (pb > pa && rb < ra) type = 'bear'
        else if (hidden && pb < pa && rb > ra) type = 'hbear'
      }
      if (!type) continue
      const rsiDelta = rb - ra
      out.push({
        type,
        barsAgo: n - 1 - b,
        span: b - a,
        rsiDelta,
        pricePct: pa ? ((pb - pa) / pa) * 100 : 0,
        rsi: rb,
        strength: divStrength(rsiDelta),
      })
      return
    }
  }
  scan(lows, 'low')
  scan(highs, 'high')
  return out
}

// --- summary ----------------------------------------------------------------

export type ZoneCount = { ob: number; os: number; mid: number; total: number }

export function countZones(values: Array<number | null | undefined>): ZoneCount {
  const c: ZoneCount = { ob: 0, os: 0, mid: 0, total: 0 }
  for (const v of values) {
    if (v == null || !Number.isFinite(v)) continue
    c[rsiZone(v)]++
    c.total++
  }
  return c
}

/**
 * Symbols of Binance's crypto USDT perpetuals from /fapi/v1/exchangeInfo:
 * underlyingType COIN, contractType PERPETUAL, status TRADING. Stock, ETF,
 * FX and commodity perps (underlyingType EQUITY / COMMODITY / ...) are left
 * out. Null when the answer is not an exchangeInfo.
 */
export function cryptoPerpSet(raw: unknown): Set<string> | null {
  const list = (raw as { symbols?: unknown })?.symbols
  if (!Array.isArray(list)) return null
  const out = new Set<string>()
  for (const s of list as Array<Record<string, unknown>>) {
    if (s && s.underlyingType === 'COIN' && s.contractType === 'PERPETUAL' && s.status === 'TRADING' && typeof s.symbol === 'string') out.add(s.symbol)
  }
  return out.size ? out : null
}
