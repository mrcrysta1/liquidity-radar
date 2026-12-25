// Volatility and value strategies: the Bollinger-inside-Keltner squeeze
// release and the VWAP reclaim / reject with volume confirmation.
import { bollinger, keltner } from '../../charts/indicators/math.ts'
import { atrNow, clamp100, highestHigh, lowestLow, none, planFrom, px, volRatio } from './common.ts'
import type { StratCandle, StratDir, Strategy, StratResult } from './types.ts'

/**
 * 4. Squeeze breakout. A squeeze is Bollinger(20, 2) sitting inside
 * Keltner(20, 1.5 × ATR 20) — volatility compressed. The signal is the
 * release: the squeeze was on within the last six bars, is off now, and the
 * close is outside the Bollinger band on the breakout side. Stop at the
 * Bollinger basis, target 1:2.
 */
export const bbSqueeze: Strategy = {
  id: 'bb_squeeze',
  name: 'Squeeze breakout',
  group: 'breakout',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 45) return none('needs 45 bars')
    const bb = bollinger(
      c.map((k) => k.c),
      20,
      2,
    )
    const kc = keltner(c, 20, 1.5, 20)
    const on = (i: number) =>
      bb.upper[i] != null && kc.upper[i] != null && (bb.upper[i] as number) < (kc.upper[i] as number) && (bb.lower[i] as number) > (kc.lower[i] as number)
    if (on(n - 1)) return none('still in the squeeze')
    // How long the squeeze lasted before it let go, counting back from the release.
    let release = -1
    for (let back = 1; back <= 6; back++) if (on(n - 1 - back)) {
      release = back
      break
    }
    if (release < 0) return none('no recent squeeze')
    let len = 0
    for (let i = n - 1 - release; i >= 0 && on(i); i--) len++
    const last = c[n - 1]
    const up = bb.upper[n - 1] as number
    const lo = bb.lower[n - 1] as number
    const mid = bb.mid[n - 1] as number
    let dir: StratDir | null = null
    if (last.c > up) dir = 'long'
    else if (last.c < lo) dir = 'short'
    if (!dir) return none('released, but no close outside the band')
    const vr = volRatio(c)
    const reasons = [
      `Bollinger bands sat inside the Keltner channel for ${len} bar${len === 1 ? '' : 's'}`,
      `Released ${release === 1 ? 'last bar' : release + ' bars ago'}: close ${dir === 'long' ? 'above the upper' : 'below the lower'} band (${px(dir === 'long' ? up : lo)})`,
    ]
    if (vr >= 1.3) reasons.push(`Volume ${vr.toFixed(1)}x average on the break`)
    const score = clamp100(50 + Math.min(20, len * 2.5) + Math.min(15, (vr - 1) * 15) - (release - 1) * 4)
    return { dir, score, reasons, plan: planFrom(dir, last.c, mid, 2) }
  },
}

/** Rolling VWAP over the last `p` bars (typical price weighted by volume). */
function rollingVwap(c: StratCandle[], p: number): Array<number | null> {
  const out: Array<number | null> = new Array(c.length).fill(null)
  for (let i = p - 1; i < c.length; i++) {
    let pv = 0
    let vv = 0
    for (let j = i - p + 1; j <= i; j++) {
      const k = c[j]
      pv += ((k.h + k.l + k.c) / 3) * k.v
      vv += k.v
    }
    out[i] = vv > 0 ? pv / vv : null
  }
  return out
}

/** One day of bars on the 1h chart, one week on the 4h. */
const VWAP_BARS: Record<string, number> = { '1h': 24, '4h': 42 }

/**
 * 5. VWAP reclaim / reject. Price that spent at least three of the previous
 * six bars on one side of the VWAP and has just closed on the other, on
 * volume above average, has reclaimed (rejected) it. Stop beyond the last
 * five bars' extreme, target 1:2.
 */
export const vwapReclaim: Strategy = {
  id: 'vwap',
  name: 'VWAP reclaim',
  group: 'momentum',
  tfs: ['1h', '4h'],
  needs: ['klines'],
  run({ candles: c, tf }): StratResult {
    const n = c.length
    const p = VWAP_BARS[tf] ?? 24
    if (n < p + 8) return none('needs ' + (p + 8) + ' bars')
    const vw = rollingVwap(c, p)
    const v0 = vw[n - 1]
    if (v0 == null) return none()
    const last = c[n - 1]
    const side = (i: number) => (vw[i] == null ? 0 : c[i].c > (vw[i] as number) ? 1 : -1)
    const nowSide = side(n - 1)
    const before = [2, 3, 4, 5, 6, 7].map((b) => side(n - 1 - b))
    const prevSide = side(n - 2)
    if (nowSide === 0 || prevSide === nowSide) return none('no cross of the VWAP')
    const spent = before.filter((s) => s === -nowSide).length
    if (spent < 3) return none('too brief on the other side')
    const vr = volRatio(c)
    if (vr < 1.2) return none('no volume behind the cross')
    const dir: StratDir = nowSide > 0 ? 'long' : 'short'
    const reasons = [
      `${dir === 'long' ? 'Reclaimed' : 'Rejected from'} the ${tf === '4h' ? 'weekly' : 'daily'} VWAP (${px(v0)}) after ${spent} of 6 bars ${dir === 'long' ? 'below' : 'above'}`,
      `Volume ${vr.toFixed(1)}x its 20-bar average`,
    ]
    const dist = (Math.abs(last.c - v0) / v0) * 100
    const score = clamp100(50 + Math.min(20, (vr - 1) * 20) + spent * 3 + Math.min(10, dist * 5))
    const atr = atrNow(c)
    const stop = dir === 'long' ? lowestLow(c, 5) - 0.3 * atr : highestHigh(c, 5) + 0.3 * atr
    return { dir, score, reasons, plan: planFrom(dir, last.c, stop, 2) }
  },
}
