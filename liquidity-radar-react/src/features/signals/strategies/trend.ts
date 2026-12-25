// Trend-following and momentum strategies: EMA ribbon pullback, Donchian
// breakout, Supertrend + ADX, Ichimoku TK cross and the MACD histogram turn.
// Each one is a pure function of closed candles (see types.ts).
import { donchian, dmi, ema, ichimoku, macd, supertrend } from '../../charts/indicators/math.ts'
import { rsiSeries } from '../../../utils/indicators.ts'
import { atrNow, atrPlan, clamp100, highestHigh, lastOf, lowestLow, none, planFrom, px, volRatio } from './common.ts'
import type { StratDir, Strategy, StratResult } from './types.ts'

/**
 * 1. EMA ribbon + RSI pullback. The 8/13/21/34/55 EMAs stacked in order say
 * trend; a dip of RSI(14) to 50 or under (50 or over for shorts) within the
 * last five bars that is now recovering, with price back above the 21, is
 * the pullback entry. Stop under the 55 (the ribbon's base), target 1:2.
 */
export const emaRibbon: Strategy = {
  id: 'ema_ribbon',
  name: 'EMA ribbon pullback',
  group: 'trend',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    if (c.length < 60) return none('needs 60 bars')
    const closes = c.map((k) => k.c)
    const e = [8, 13, 21, 34, 55].map((p) => lastOf(ema(closes, p)))
    if (e.some((x) => x == null)) return none()
    const [e8, e13, e21, e34, e55] = e as number[]
    // The slow half of the ribbon carries the trend; the 8 and 13 are allowed
    // to curl during the pullback (that is what a pullback looks like).
    const bull = e21 > e34 && e34 > e55
    const bear = e21 < e34 && e34 < e55
    if (!bull && !bear) return none('ribbon not stacked')
    const dir: StratDir = bull ? 'long' : 'short'
    const rsi = rsiSeries(closes, 14)
    const now = lastOf(rsi)
    const prev = lastOf(rsi, 1)
    if (now == null || prev == null) return none()
    const recent = rsi.slice(-5).filter((x): x is number => x != null)
    // RSI back to its midline (or through it) inside a stacked ribbon is the
    // pullback; it rarely reaches 30 while the ribbon is still in order.
    const dipped = bull ? Math.min(...recent) <= 50 : Math.max(...recent) >= 50
    const turning = bull ? now > prev : now < prev
    const last = c[c.length - 1]
    const touched = bull ? lowestLow(c, 5) <= e13 : highestHigh(c, 5) >= e13
    const held = bull ? last.c > e34 : last.c < e34
    if (!dipped || !turning || !touched || !held) return none('no pullback entry')
    const above21 = bull ? last.c > e21 : last.c < e21
    const reasons = [
      `EMA 21/34/55 stacked ${bull ? 'bullish' : 'bearish'}`,
      `RSI pulled back to ${(bull ? Math.min(...recent) : Math.max(...recent)).toFixed(0)}, now ${now.toFixed(0)}`,
      `Price tagged the ribbon and ${bull ? 'held above' : 'stayed under'} EMA${above21 ? 21 : 34} (${px(above21 ? e21 : e34)})`,
    ]
    const beyond8 = bull ? last.c > e8 : last.c < e8
    const score = clamp100(55 + Math.min(15, Math.abs(now - prev) * 3) + (above21 ? 10 : 0) + (beyond8 ? 10 : 0) + (recent.length === 5 ? 5 : 0))
    const atr = atrNow(c)
    const stop = bull ? Math.min(lowestLow(c, 5), e55) - 0.2 * atr : Math.max(highestHigh(c, 5), e55) + 0.2 * atr
    return { dir, score, reasons, plan: planFrom(dir, last.c, stop, 2) }
  },
}

/**
 * 2. Donchian 20/55 breakout. A close through the previous bar's 20-bar
 * channel, within the last two bars, is the breakout; through the 55-bar
 * channel as well is the stronger one. Stop 2 ATR, target 1:2 — the classic
 * turtle framing.
 */
export const donchianBreakout: Strategy = {
  id: 'donchian',
  name: 'Donchian breakout',
  group: 'breakout',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 57) return none('needs 57 bars')
    const d20 = donchian(c, 20)
    const d55 = donchian(c, 55)
    const last = c[n - 1]
    // The channel of the bar before the break, so the breaking bar is not its own ceiling.
    const brokeUp = (i: number) => d20.upper[i - 1] != null && c[i].c > (d20.upper[i - 1] as number)
    const brokeDn = (i: number) => d20.lower[i - 1] != null && c[i].c < (d20.lower[i - 1] as number)
    let dir: StratDir | null = null
    let fresh = 0
    for (const back of [0, 1]) {
      const i = n - 1 - back
      if (brokeUp(i) && !brokeUp(i - 1)) {
        dir = 'long'
        fresh = back
        break
      }
      if (brokeDn(i) && !brokeDn(i - 1)) {
        dir = 'short'
        fresh = back
        break
      }
    }
    if (!dir) return none('no fresh channel break')
    // The break must still hold on the latest bar.
    const up = dir === 'long'
    if (up ? !(last.c > (d20.upper[n - 2] as number)) : !(last.c < (d20.lower[n - 2] as number))) return none('break not held')
    const big = up ? d55.upper[n - 2] != null && last.c > (d55.upper[n - 2] as number) : d55.lower[n - 2] != null && last.c < (d55.lower[n - 2] as number)
    const vr = volRatio(c)
    const reasons = [
      `Close ${up ? 'above' : 'below'} the 20-bar ${up ? 'high' : 'low'} (${px((up ? d20.upper : d20.lower)[n - 2] as number)})${fresh ? ', one bar ago' : ''}`,
    ]
    if (big) reasons.push(`Also through the 55-bar ${up ? 'high' : 'low'}`)
    if (vr >= 1.5) reasons.push(`Volume ${vr.toFixed(1)}x its 20-bar average`)
    const score = clamp100(50 + (big ? 20 : 0) + Math.min(15, (vr - 1) * 15) - fresh * 5)
    const atr = atrNow(c)
    return { dir, score, reasons, plan: planFrom(dir, last.c, up ? last.c - 2 * atr : last.c + 2 * atr, 2) }
  },
}

/**
 * 3. Supertrend(10, 3) + ADX(14) > 25. A Supertrend flip within the last
 * five bars in a market that is actually trending (ADX over 25 with the DIs
 * agreeing). Stop at the Supertrend line, target 1:2.
 */
export const supertrendAdx: Strategy = {
  id: 'supertrend_adx',
  name: 'Supertrend + ADX',
  group: 'trend',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 40) return none('needs 40 bars')
    const st = supertrend(c, 10, 3)
    const { plus, minus, adx } = dmi(c, 14, 14)
    const dirNow = st.dir[n - 1]
    const line = st.line[n - 1]
    const a = adx[n - 1]
    const p = plus[n - 1]
    const m = minus[n - 1]
    if (dirNow == null || line == null || a == null || p == null || m == null) return none()
    let flipped = -1
    for (let back = 0; back < 5; back++) if (st.dir[n - 2 - back] != null && st.dir[n - 2 - back] !== dirNow) {
      flipped = back
      break
    }
    if (flipped < 0) return none('no recent Supertrend flip')
    if (a < 25) return none('ADX under 25 (' + a.toFixed(0) + ')')
    const up = dirNow === 1
    if (up ? p <= m : m <= p) return none('DI disagrees with the flip')
    const dir: StratDir = up ? 'long' : 'short'
    const reasons = [
      `Supertrend flipped ${up ? 'bullish' : 'bearish'} ${flipped === 0 ? 'this bar' : flipped + 1 + ' bars ago'}`,
      `ADX ${a.toFixed(0)} with ${up ? '+DI' : '-DI'} leading (${p.toFixed(0)} / ${m.toFixed(0)})`,
    ]
    const score = clamp100(50 + Math.min(30, (a - 25) * 1.5) + (flipped <= 1 ? 10 : 0) + Math.min(10, Math.abs(p - m) / 2))
    return { dir, score, reasons, plan: planFrom(dir, c[n - 1].c, line, 2) }
  },
}

/**
 * 9. Ichimoku TK cross. Tenkan crossing Kijun within the last three bars;
 * the cloud under the current bar grades it: a cross above the cloud is the
 * strong one, inside the cloud is neutral, against the cloud is weak. Stop
 * at the Kijun (or the cloud's far edge, whichever is nearer the entry).
 */
export const ichimokuCross: Strategy = {
  id: 'ichimoku',
  name: 'Ichimoku TK cross',
  group: 'trend',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 80) return none('needs 80 bars')
    const ik = ichimoku(c)
    const t = ik.conversion
    const k = ik.base
    let dir: StratDir | null = null
    let ago = 0
    for (let back = 0; back < 3 && !dir; back++) {
      const i = n - 1 - back
      if (t[i] == null || k[i] == null || t[i - 1] == null || k[i - 1] == null) continue
      const nowAbove = (t[i] as number) > (k[i] as number)
      const wasAbove = (t[i - 1] as number) > (k[i - 1] as number)
      if (nowAbove && !wasAbove) dir = 'long'
      else if (!nowAbove && wasAbove) dir = 'short'
      ago = back
    }
    if (!dir) return none('no TK cross')
    const up = dir === 'long'
    // The cross must still stand.
    if (up ? !((t[n - 1] as number) > (k[n - 1] as number)) : !((t[n - 1] as number) < (k[n - 1] as number))) return none('cross undone')
    const sa = ik.spanA[n - 1]
    const sb = ik.spanB[n - 1]
    if (sa == null || sb == null) return none()
    const top = Math.max(sa, sb)
    const bot = Math.min(sa, sb)
    const last = c[n - 1].c
    const where = last > top ? 'above' : last < bot ? 'below' : 'inside'
    const withCloud = up ? where === 'above' : where === 'below'
    const against = up ? where === 'below' : where === 'above'
    const reasons = [
      `Tenkan crossed ${up ? 'above' : 'below'} Kijun ${ago === 0 ? 'this bar' : ago + ' bar' + (ago > 1 ? 's' : '') + ' ago'}`,
      `Price ${where} the cloud (${px(bot)} – ${px(top)})`,
    ]
    const score = clamp100(withCloud ? 70 : against ? 35 : 50) - ago * 3
    const kij = k[n - 1] as number
    const stop = up ? Math.max(kij, bot) : Math.min(kij, top)
    const plan = planFrom(dir, last, stop, 2) ?? atrPlan(dir, last, atrNow(c))
    return { dir, score: clamp100(score), reasons, plan }
  },
}

/**
 * 10. MACD histogram turn with a zero-line filter. Longs only while the MACD
 * line is above zero (the trend is up): a histogram that fell for two or more
 * bars into negative territory and has just turned up is a pullback ending.
 * Shorts mirror it. Stop 1.5 ATR, target 3 ATR.
 */
export const macdHistTurn: Strategy = {
  id: 'macd_hist',
  name: 'MACD histogram turn',
  group: 'momentum',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 45) return none('needs 45 bars')
    const { line, hist } = macd(c.map((k) => k.c))
    const l = line[n - 1]
    const h0 = hist[n - 1]
    const h1 = hist[n - 2]
    const h2 = hist[n - 3]
    if (l == null || h0 == null || h1 == null || h2 == null) return none()
    let dir: StratDir | null = null
    if (l > 0 && h1 < 0 && h1 < h2 && h0 > h1) dir = 'long'
    else if (l < 0 && h1 > 0 && h1 > h2 && h0 < h1) dir = 'short'
    if (!dir) return none('no histogram turn with the trend')
    const up = dir === 'long'
    const crossed = up ? h0 > 0 : h0 < 0
    const reasons = [
      `MACD line ${up ? 'above' : 'below'} zero: trend ${up ? 'up' : 'down'}`,
      `Histogram turned ${up ? 'up' : 'down'} after a ${up ? 'dip' : 'bounce'}${crossed ? ' and crossed zero' : ''}`,
    ]
    // The turn's size relative to the dip's depth: a sharp reversal scores more.
    const turn = Math.abs(h0 - h1) / (Math.abs(h1) || 1)
    const score = clamp100(50 + (crossed ? 15 : 0) + Math.min(20, turn * 20))
    return { dir, score, reasons, plan: atrPlan(dir, c[n - 1].c, atrNow(c)) }
  },
}
