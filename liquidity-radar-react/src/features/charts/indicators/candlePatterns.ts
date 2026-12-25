// Candlestick patterns as TradingView's "All Candlestick Patterns" marks
// them: one pass over the bars (O(n)), each bar's body, range and shadows
// measured against the 14-bar average body, with the trend read from the
// close against SMA 50 (or SMA 50 and 200). The pattern names and what they
// mean are the ones features/learn/patterns.ts teaches (engulfing, hammer /
// shooting star, doji, morning / evening star…); that module is prose with
// diagrams, so the detection rules live here and the worker stays small.
import type { CandleFlat } from '../../../services/market'
import type { Series } from './math'
import { sma } from './math.ts'

/** Trend-filter choices, by `trend` param value. */
export const CANDLE_TREND_RULES = ['SMA 50', 'SMA 50 and 200', 'No detection']

/** Marker texts, indexed by the `code` series. Bullish, bearish, then neutral. */
export const CANDLE_LABELS = [
  'Hammer',
  'Inv Hammer',
  'Bull Engulfing',
  'Bull Harami',
  'Bull Harami Cross',
  'Piercing',
  'Morning Star',
  'Morning Doji Star',
  '3 White Soldiers',
  'Marubozu',
  'Tweezer Bottom',
  'Bull Kicking',
  'Bull Abandoned Baby',
  'Rising Window',
  'Dragonfly Doji',
  'Long Lower Shadow',
  'Hanging Man',
  'Shooting Star',
  'Bear Engulfing',
  'Bear Harami',
  'Bear Harami Cross',
  'Dark Cloud Cover',
  'Evening Star',
  'Evening Doji Star',
  '3 Black Crows',
  'Marubozu',
  'Tweezer Top',
  'Bear Kicking',
  'Bear Abandoned Baby',
  'Falling Window',
  'Gravestone Doji',
  'Long Upper Shadow',
  'Doji',
  'Spinning Top',
]
const BULL_END = 16
const BEAR_END = 32
const K = (label: string, from = 0) => CANDLE_LABELS.indexOf(label, from)

/** TV's thresholds: body ≤ 5 % of the range is a doji; a shadow ≥ 2 × body is "long". */
const DOJI_PCT = 5
const SHADOW_PCT = 5
const FACTOR = 2
const SPIN_PCT = 34
const LONG_SHADOW_PCT = 75
const BODY_AVG = 14

interface Bar {
  body: number
  range: number
  hi: number
  lo: number
  up: number
  dn: number
  white: boolean
  black: boolean
  long: boolean
  small: boolean
  doji: boolean
  hasUp: boolean
  hasDn: boolean
  mid: number
}

/**
 * Every bar's pattern: `bull` / `bear` / `neutral` hold the bar's low (or
 * high) where one fires, `code` the label index. One pattern per bar; the
 * bullish and bearish lists are checked in order and the first hit wins.
 */
export function candlePatterns(c: CandleFlat[], trendRule = 0): { bull: Series; bear: Series; neutral: Series; code: Series } {
  const n = c.length
  const bull: Series = Array(n).fill(null)
  const bear: Series = Array(n).fill(null)
  const neutral: Series = Array(n).fill(null)
  const code: Series = Array(n).fill(null)
  if (!n) return { bull, bear, neutral, code }
  const close = c.map((k) => k.c)
  const avg = sma(c.map((k) => Math.abs(k.c - k.o)), BODY_AVG)
  const s50 = trendRule === 2 ? null : sma(close, 50)
  const s200 = trendRule === 1 ? sma(close, 200) : null
  const bars: Bar[] = c.map((k, i) => {
    const body = Math.abs(k.c - k.o)
    const range = k.h - k.l
    const hi = Math.max(k.o, k.c)
    const lo = Math.min(k.o, k.c)
    const a = avg[i]
    return {
      body,
      range,
      hi,
      lo,
      up: k.h - hi,
      dn: lo - k.l,
      white: k.c > k.o,
      black: k.c < k.o,
      long: a != null && body > a,
      small: a != null && body < a,
      doji: range > 0 && body <= (range * DOJI_PCT) / 100,
      hasUp: k.h - hi > (SHADOW_PCT / 100) * body,
      hasDn: lo - k.l > (SHADOW_PCT / 100) * body,
      mid: (hi + lo) / 2,
    }
  })
  // Trend at bar i (TV: the close against SMA 50; with SMA 200 the 50 must
  // sit on the same side of the 200). No detection: every pattern fires.
  const upAt = (i: number): boolean => {
    if (!s50) return true
    const m = s50[i]
    if (m == null || close[i] <= m) return false
    return !s200 || (s200[i] != null && m > (s200[i] as number))
  }
  const downAt = (i: number): boolean => {
    if (!s50) return true
    const m = s50[i]
    if (m == null || close[i] >= m) return false
    return !s200 || (s200[i] != null && m < (s200[i] as number))
  }
  const halfs = (b: Bar, k: CandleFlat) => (k.h + k.l) / 2 < b.lo
  const near = (a: number, b: number, i: number) => {
    const t = avg[i]
    return t != null && Math.abs(a - b) <= t * 0.05
  }
  const marubozu = (b: Bar) =>
    b.long && b.up <= (SHADOW_PCT / 100) * b.body && b.dn <= (SHADOW_PCT / 100) * b.body
  for (let i = 0; i < n; i++) {
    const b = bars[i]
    const k = c[i]
    const b1 = i >= 1 ? bars[i - 1] : null
    const b2 = i >= 2 ? bars[i - 2] : null
    const k1 = i >= 1 ? c[i - 1] : null
    const k2 = i >= 2 ? c[i - 2] : null
    const dn = downAt(i)
    const up = upAt(i)
    const dn1 = i >= 1 && downAt(i - 1)
    const up1 = i >= 1 && upAt(i - 1)
    let hit = -1
    // ---- bullish
    if (dn && b.small && b.body > 0 && halfs(b, k) && b.dn >= FACTOR * b.body && !b.hasUp) hit = K('Hammer')
    else if (dn && b.small && b.body > 0 && b.hi < (k.h + k.l) / 2 && b.up >= FACTOR * b.body && !b.hasDn) hit = K('Inv Hammer')
    else if (dn && b1 && k1 && b.white && b.long && b1.black && b1.small && k.c >= k1.o && k.o <= k1.c && (k.c > k1.o || k.o < k1.c))
      hit = K('Bull Engulfing')
    else if (b1 && dn1 && b1.long && b1.black && b.white && b.small && k.h <= b1.hi && k.l >= b1.lo) hit = K('Bull Harami')
    else if (b1 && dn1 && b1.long && b1.black && b.doji && k.h <= b1.hi && k.l >= b1.lo) hit = K('Bull Harami Cross')
    else if (b1 && k1 && dn1 && b1.black && b1.long && b.white && k.o <= k1.l && k.c > b1.mid && k.c < k1.o) hit = K('Piercing')
    else if (b2 && b1 && dn && b2.long && b2.black && b1.small && !b1.doji && b1.hi < b2.lo && b.white && b.long && b.hi >= b2.mid && b.hi < b2.hi && b1.hi < b.lo)
      hit = K('Morning Star')
    else if (b2 && b1 && dn && b2.long && b2.black && b1.doji && b1.hi < b2.lo && b.white && b.long && b.hi >= b2.mid && b.hi < b2.hi && b1.hi < b.lo)
      hit = K('Morning Doji Star')
    else if (
      b2 && b1 && k1 && k2 && dn && b.white && b1.white && b2.white && b.long && b1.long && b2.long &&
      k.c > k1.c && k1.c > k2.c && k.o > k1.o && k.o < k1.c && k1.o > k2.o && k1.o < k2.c
    )
      hit = K('3 White Soldiers')
    else if (dn && b.white && marubozu(b)) hit = K('Marubozu')
    else if (b1 && k1 && dn1 && b1.black && b.white && !b.doji && near(k.l, k1.l, i)) hit = K('Tweezer Bottom')
    else if (b1 && b1.black && marubozu(b1) && b.white && marubozu(b) && b.lo > b1.hi) hit = K('Bull Kicking')
    else if (b2 && b1 && k1 && k2 && dn && b2.black && b1.doji && k1.h < k2.l && b.white && k.l > k1.h) hit = K('Bull Abandoned Baby')
    else if (k1 && b1 && up1 && b.range && b1.range && k.l > k1.h) hit = K('Rising Window')
    else if (dn && b.doji && b.up <= b.body) hit = K('Dragonfly Doji')
    else if (dn && b.range && b.dn > (b.range * LONG_SHADOW_PCT) / 100) hit = K('Long Lower Shadow')
    // ---- bearish
    else if (up && b.small && b.body > 0 && halfs(b, k) && b.dn >= FACTOR * b.body && !b.hasUp) hit = K('Hanging Man')
    else if (up && b.small && b.body > 0 && b.hi < (k.h + k.l) / 2 && b.up >= FACTOR * b.body && !b.hasDn) hit = K('Shooting Star')
    else if (up && b1 && k1 && b.black && b.long && b1.white && b1.small && k.c <= k1.o && k.o >= k1.c && (k.c < k1.o || k.o > k1.c))
      hit = K('Bear Engulfing')
    else if (b1 && up1 && b1.long && b1.white && b.black && b.small && k.h <= b1.hi && k.l >= b1.lo) hit = K('Bear Harami')
    else if (b1 && up1 && b1.long && b1.white && b.doji && k.h <= b1.hi && k.l >= b1.lo) hit = K('Bear Harami Cross')
    else if (b1 && k1 && up1 && b1.white && b1.long && b.black && k.o >= k1.h && k.c < b1.mid && k.c > k1.o) hit = K('Dark Cloud Cover')
    else if (b2 && b1 && up && b2.long && b2.white && b1.small && !b1.doji && b1.lo > b2.hi && b.black && b.long && b.lo <= b2.mid && b.lo > b2.lo && b1.lo > b.hi)
      hit = K('Evening Star')
    else if (b2 && b1 && up && b2.long && b2.white && b1.doji && b1.lo > b2.hi && b.black && b.long && b.lo <= b2.mid && b.lo > b2.lo && b1.lo > b.hi)
      hit = K('Evening Doji Star')
    else if (
      b2 && b1 && k1 && k2 && up && b.black && b1.black && b2.black && b.long && b1.long && b2.long &&
      k.c < k1.c && k1.c < k2.c && k.o < k1.o && k.o > k1.c && k1.o < k2.o && k1.o > k2.c
    )
      hit = K('3 Black Crows')
    else if (up && b.black && marubozu(b)) hit = K('Marubozu', BULL_END)
    else if (b1 && k1 && up1 && b1.white && b.black && !b.doji && near(k.h, k1.h, i)) hit = K('Tweezer Top')
    else if (b1 && b1.white && marubozu(b1) && b.black && marubozu(b) && b.hi < b1.lo) hit = K('Bear Kicking')
    else if (b2 && b1 && k1 && k2 && up && b2.white && b1.doji && k1.l > k2.h && b.black && k.h < k1.l) hit = K('Bear Abandoned Baby')
    else if (k1 && b1 && dn1 && b.range && b1.range && k.h < k1.l) hit = K('Falling Window')
    else if (up && b.doji && b.dn <= b.body) hit = K('Gravestone Doji')
    else if (up && b.range && b.up > (b.range * LONG_SHADOW_PCT) / 100) hit = K('Long Upper Shadow')
    // ---- neutral
    else if (b.doji) hit = K('Doji')
    else if (b.range && !b.doji && b.dn >= (b.range * SPIN_PCT) / 100 && b.up >= (b.range * SPIN_PCT) / 100) hit = K('Spinning Top')
    if (hit < 0) continue
    code[i] = hit
    if (hit < BULL_END) bull[i] = k.l
    else if (hit < BEAR_END) bear[i] = k.h
    else neutral[i] = k.h
  }
  return { bull, bear, neutral, code }
}
