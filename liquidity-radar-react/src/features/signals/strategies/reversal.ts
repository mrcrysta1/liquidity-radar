// Reversal strategies: RSI divergence on confirmed pivots and the smart-money
// order-block retest with a fair value gap filling into it.
import { fairValueGaps, latestZones, structure } from '../../charts/indicators/smc.ts'
import { rsiDivergence } from './rsiDiv.ts'
import { atrNow, clamp100, none, planFrom, px } from './common.ts'
import type { StratDir, Strategy, StratResult } from './types.ts'

/**
 * 11. RSI divergence on pivots (rsiDiv.ts, the same detector the composite
 * uses). Louder when the RSI at the pivot was stretched (under 35 / over 65)
 * and when the latest close already turns. Stop beyond the pivot, target 1:2.
 */
export const rsiDivStrategy: Strategy = {
  id: 'rsi_div',
  name: 'RSI divergence',
  group: 'reversal',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 30) return none('needs 30 bars')
    const d = rsiDivergence(c, { left: 5, right: 2, within: 3 })
    if (!d) return none('no fresh divergence')
    const dir: StratDir = d.kind === 'bullish' ? 'long' : 'short'
    const last = c[n - 1]
    const stretched = dir === 'long' ? d.rsiTo < 35 : d.rsiTo > 65
    const confirmed = dir === 'long' ? last.c > c[n - 2].c : last.c < c[n - 2].c
    const reasons = [
      dir === 'long'
        ? `Lower low ${px(c[d.to].l)} (was ${px(c[d.from].l)}) with RSI ${d.rsiTo.toFixed(0)} above ${d.rsiFrom.toFixed(0)}`
        : `Higher high ${px(c[d.to].h)} (was ${px(c[d.from].h)}) with RSI ${d.rsiTo.toFixed(0)} below ${d.rsiFrom.toFixed(0)}`,
    ]
    if (stretched) reasons.push(`RSI ${dir === 'long' ? 'oversold' : 'overbought'} at the pivot`)
    if (confirmed) reasons.push('Last close turns with it')
    const score = clamp100(50 + (stretched ? 15 : 0) + (confirmed ? 10 : 0) + Math.min(15, Math.abs(d.rsiTo - d.rsiFrom) * 1.5))
    const atr = atrNow(c)
    const stop = dir === 'long' ? c[d.to].l - 0.2 * atr : c[d.to].h + 0.2 * atr
    return { dir, score, reasons, plan: planFrom(dir, last.c, stop, 2) }
  },
}

/**
 * 12. Order block retest + FVG fill. After a break of structure (smc.ts),
 * price returning into the order block that launched it — touching the
 * block within the last two bars and closing on its far side — is the
 * retest. A fair value gap of the same side that price has just filled into
 * adds to it. Stop beyond the block, target the broken swing (or 1:2).
 */
export const smcOrderBlock: Strategy = {
  id: 'smc_ob',
  name: 'Order block + FVG',
  group: 'reversal',
  tfs: ['1h', '4h', '1d'],
  needs: ['klines'],
  run({ candles: c }): StratResult {
    const n = c.length
    if (n < 40) return none('needs 40 bars')
    const { breaks, blocks } = structure(c, 5)
    const brk = breaks[breaks.length - 1]
    if (!brk || n - 1 - brk.i > 40) return none('no recent break of structure')
    const up = brk.bullish
    const zone = latestZones(blocks, up, 1, false)[0]
    if (!zone || zone.at !== brk.i) return none('no live order block for the last break')
    const last = c[n - 1]
    // Touched within the last two bars; the latest close holds the block's far side.
    const touched = c.slice(-2).some((k) => k.l <= zone.top && k.h >= zone.bottom)
    const held = up ? last.c > zone.top : last.c < zone.bottom
    if (!touched || !held) return none('no retest of the block')
    const fvg = fairValueGaps(c)
      .filter((z) => z.bullish === up && z.at <= n - 1 && z.at > brk.i - 10)
      .find((z) => c.slice(-2).some((k) => k.l <= z.top && k.h >= z.bottom))
    const reasons = [
      `${brk.choch ? 'Change of character' : 'Break of structure'} ${up ? 'up' : 'down'} through ${px(brk.level)}, ${n - 1 - brk.i} bar${n - 1 - brk.i === 1 ? '' : 's'} ago`,
      `Retest of the ${up ? 'bullish' : 'bearish'} order block ${px(zone.bottom)} – ${px(zone.top)}`,
    ]
    if (fvg) reasons.push(`Fair value gap ${px(fvg.bottom)} – ${px(fvg.top)} filled into it`)
    const score = clamp100(50 + (brk.choch ? 10 : 15) + (fvg ? 15 : 0) + Math.max(0, 10 - (n - 1 - brk.i) / 4))
    const dir: StratDir = up ? 'long' : 'short'
    const atr = atrNow(c)
    const stop = up ? zone.bottom - 0.2 * atr : zone.top + 0.2 * atr
    // The broken swing is the first target when it still pays; else 1:2.
    const target = up ? Math.max(brk.level, ...c.slice(brk.i).map((k) => k.h)) : Math.min(brk.level, ...c.slice(brk.i).map((k) => k.l))
    return { dir, score, reasons, plan: planFrom(dir, last.c, stop, 2, target) }
  },
}
