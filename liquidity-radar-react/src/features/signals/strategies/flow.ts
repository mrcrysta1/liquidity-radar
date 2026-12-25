// Order-flow and derivatives strategies: open interest against price with
// the funding rate as a crowding check, the liquidation sweep reversal, and
// CVD divergence against price pivots. The derivatives inputs come through
// StratCtx.deriv (strategies/derivInputs.ts); without them these say nothing.
import { detectDivergences, latestDivergence } from '../../delta/cvd.ts'
import { pivots } from '../../charts/indicators/math.ts'
import { atrNow, atrPlan, clamp100, none, pct, planFrom, px } from './common.ts'
import type { StratCandle, StratDir, Strategy, StratResult } from './types.ts'

const HOUR = 3_600_000
/** Hours of open interest each timeframe is read over (12 bars of it). */
const OI_HOURS: Record<string, number> = { '1h': 12, '4h': 48 }

/**
 * 6. OI + funding. Price and open interest over the last 12 bars, read the
 * way futures desks do: price up on falling OI is short covering (a rally
 * without new buyers — lean short), price down on falling OI is longs being
 * flushed (lean long once the selling exhausts); rising OI confirms the move
 * either way. Funding then grades crowding: longs paying a lot into a long
 * call is a warning, shorts paying into it is fuel.
 */
export const oiFunding: Strategy = {
  id: 'oi_funding',
  name: 'OI + funding',
  group: 'flow',
  tfs: ['1h', '4h'],
  needs: ['klines', 'oi', 'funding'],
  run({ candles: c, tf, deriv }): StratResult {
    const oi = deriv?.oi
    const hours = OI_HOURS[tf] ?? 12
    if (!oi || oi.length < 4) return none('no open interest history')
    const n = c.length
    const bars = Math.max(2, Math.round((hours * HOUR) / Math.max(1, c[n - 1].t - c[n - 2].t)))
    if (n < bars + 1) return none()
    const lastOi = oi[oi.length - 1]
    const base = oi.filter((s) => s.t <= lastOi.t - hours * HOUR + 30 * 60_000).at(-1) ?? oi[0]
    if (!(base.v > 0) || lastOi.t - base.t < (hours * HOUR) / 2) return none('open interest history too short')
    const oiChg = ((lastOi.v - base.v) / base.v) * 100
    const pxChg = ((c[n - 1].c - c[n - 1 - bars].c) / c[n - 1 - bars].c) * 100
    if (Math.abs(pxChg) < 0.5 || Math.abs(oiChg) < 1) return none('price and OI both quiet')
    let dir: StratDir
    let why: string
    let divergent = false
    if (pxChg > 0 && oiChg < 0) {
      dir = 'short'
      divergent = true
      why = `Price ${pct(pxChg)} while OI fell ${pct(oiChg)}: short covering, not new buying`
    } else if (pxChg < 0 && oiChg < 0) {
      dir = 'long'
      divergent = true
      why = `Price ${pct(pxChg)} while OI fell ${pct(oiChg)}: longs flushed out`
    } else if (pxChg > 0) {
      dir = 'long'
      why = `Price ${pct(pxChg)} with OI ${pct(oiChg)}: new longs behind the move`
    } else {
      dir = 'short'
      why = `Price ${pct(pxChg)} with OI ${pct(oiChg)}: new shorts pressing`
    }
    const reasons = [why]
    let score = (divergent ? 50 : 40) + Math.min(25, Math.abs(oiChg) * 4)
    const f = deriv?.funding
    if (f != null && Number.isFinite(f)) {
      const crowded = dir === 'long' ? f > 0.03 : f < -0.03
      const paid = dir === 'long' ? f < -0.005 : f > 0.005
      if (crowded) {
        score -= 15
        reasons.push(`Funding ${pct(f, 3)}/8h: the ${dir} side is crowded`)
      } else if (paid) {
        score += 10
        reasons.push(`Funding ${pct(f, 3)}/8h: the other side is paying to hold`)
      } else reasons.push(`Funding ${pct(f, 3)}/8h, neutral`)
    }
    return { dir, score: clamp100(score), reasons, plan: atrPlan(dir, c[n - 1].c, atrNow(c)) }
  },
}

const fmtUsd = (v: number): string => (v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(0) + 'K' : '$' + v.toFixed(0))

/**
 * 7. Liquidation sweep reversal. Stops and liquidations cluster just past
 * the last swing low (high). A bar that wicks through that pivot and closes
 * back inside it, within the last three bars, with the latest close still
 * inside, is the sweep. Liquidation prints during the sweep bar confirm it
 * (the strategy fires without them, louder with them). Stop beyond the
 * sweep's extreme, target 1:2.
 */
export const liqSweep: Strategy = {
  id: 'liq_sweep',
  name: 'Liquidation sweep',
  group: 'reversal',
  tfs: ['1h', '4h'],
  needs: ['klines', 'liqs'],
  run({ candles: c, deriv }): StratResult {
    const n = c.length
    if (n < 30) return none('needs 30 bars')
    const pv = pivots(c, 5, 3)
    const atr = atrNow(c)
    const last = c[n - 1]
    const barMs = Math.max(1, c[n - 1].t - c[n - 2].t)
    const liqs = deriv?.liqs ?? []
    const liqUsd = (bar: StratCandle, side: 'long' | 'short') =>
      liqs.filter((l) => l.side === side && l.t >= bar.t && l.t < bar.t + barMs).reduce((s, l) => s + l.usd, 0)
    for (let back = 0; back < 3; back++) {
      const i = n - 1 - back
      const bar = c[i]
      // The pivot known as of the bar before the sweep (pivots confirm 3 bars late).
      const lowPiv = pv.lastLow[i - 1]
      const highPiv = pv.lastHigh[i - 1]
      if (lowPiv != null && bar.l < lowPiv && bar.c > lowPiv && last.c > lowPiv) {
        const depth = (lowPiv - bar.l) / (atr || 1)
        const usd = liqUsd(bar, 'long')
        const reasons = [
          `Wick ${px(bar.l)} swept the swing low ${px(lowPiv)} and closed back above it${back ? ` (${back} bar${back > 1 ? 's' : ''} ago)` : ''}`,
          `Sweep depth ${depth.toFixed(1)} ATR`,
        ]
        if (usd > 0) reasons.push(`${fmtUsd(usd)} of longs liquidated into the sweep`)
        const score = clamp100(50 + Math.min(20, depth * 10) + (usd > 0 ? 15 : 0) + (bar.c > (bar.h + bar.l) / 2 ? 10 : 0) - back * 5)
        return { dir: 'long', score, reasons, plan: planFrom('long', last.c, bar.l - 0.2 * atr, 2, highPiv ?? undefined) }
      }
      if (highPiv != null && bar.h > highPiv && bar.c < highPiv && last.c < highPiv) {
        const depth = (bar.h - highPiv) / (atr || 1)
        const usd = liqUsd(bar, 'short')
        const reasons = [
          `Wick ${px(bar.h)} swept the swing high ${px(highPiv)} and closed back under it${back ? ` (${back} bar${back > 1 ? 's' : ''} ago)` : ''}`,
          `Sweep depth ${depth.toFixed(1)} ATR`,
        ]
        if (usd > 0) reasons.push(`${fmtUsd(usd)} of shorts liquidated into the sweep`)
        const score = clamp100(50 + Math.min(20, depth * 10) + (usd > 0 ? 15 : 0) + (bar.c < (bar.h + bar.l) / 2 ? 10 : 0) - back * 5)
        return { dir: 'short', score, reasons, plan: planFrom('short', last.c, bar.h + 0.2 * atr, 2, lowPiv ?? undefined) }
      }
    }
    return none('no swept pivot')
  },
}

/**
 * 8. CVD divergence. Cumulative taker delta (2 × taker-buy − volume per
 * bar, from Binance klines) against price swings: a lower low in price on a
 * higher CVD means sellers are drying up (long); a higher high on a lower
 * CVD means the buyers are not there (short). Uses the Delta pane's own
 * divergence detector so the chart and the scanner agree.
 */
export const cvdDivergence: Strategy = {
  id: 'cvd_div',
  name: 'CVD divergence',
  group: 'flow',
  tfs: ['1h', '4h'],
  needs: ['klines', 'cvd'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 30) return none('needs 30 bars')
    if (c.some((k) => k.tb == null)) return none('no taker volume on this feed')
    const cvd: number[] = []
    let s = 0
    for (const k of c) {
      s += 2 * (k.tb as number) - k.v
      cvd.push(s)
    }
    const divs = detectDivergences(c, cvd, { left: 3, right: 3, minGap: 4, maxGap: 40 })
    const d = latestDivergence(divs, n, 3, 6)
    if (!d) return none('no fresh CVD divergence')
    const dir: StratDir = d.kind === 'bullish' ? 'long' : 'short'
    const last = c[n - 1]
    const confirmed = dir === 'long' ? last.c > c[n - 2].c : last.c < c[n - 2].c
    const reasons = [
      dir === 'long'
        ? `Price made a lower low (${px(c[d.to].l)} vs ${px(c[d.from].l)}) while CVD made a higher low`
        : `Price made a higher high (${px(c[d.to].h)} vs ${px(c[d.from].h)}) while CVD made a lower high`,
      `Later swing ${n - 1 - d.to} bar${n - 1 - d.to === 1 ? '' : 's'} back${confirmed ? ', last close confirms' : ''}`,
    ]
    const score = clamp100(50 + (confirmed ? 20 : 0) + (d.to - d.from <= 20 ? 10 : 0) + Math.max(0, 10 - (n - 1 - d.to)))
    const atr = atrNow(c)
    const stop = dir === 'long' ? c[d.to].l - 0.2 * atr : c[d.to].h + 0.2 * atr
    return { dir, score, reasons, plan: planFrom(dir, last.c, stop, 2) }
  },
}
