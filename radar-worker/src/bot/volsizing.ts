// Volatility-forecast sizing for F1 (BOT_VOL_SIZING=1, off by default).
//
// Research: docs/research/vol-sizing-2026-12-20.md — sizing F1's risk by
// target / forecast 7-day vol of the coin, clipped to [0.5×, 1.5×], passed the
// pre-registered unseen test (return / drawdown, total R, worst month, leave one
// market out). The forecast is the research's pooled ridge model on realised-vol
// inputs, frozen in vol-model.json (re-export with `npm run vol-sizing -- --export`).
import { readFileSync } from 'node:fs'
import type { Bar } from './features.ts'
import type { Funding } from './data.ts'
import { VOL_INPUTS, VOL_WARMUP, predictRidge, volScale, volSeries } from '../research/volsizing.ts'
import type { RidgeModel } from '../research/volsizing.ts'

export interface VolModel extends RidgeModel {
  version: string
  inputs: string[]
  /** Forecast vol (per 4h bar) that sizes one unit. */
  target: number
  clip: [number, number]
  trainedTo: string
}

export function loadVolModel(path = new URL('./vol-model.json', import.meta.url)): VolModel {
  const m = JSON.parse(readFileSync(path, 'utf8')) as VolModel
  if (m.inputs.join() !== VOL_INPUTS.join()) throw new Error('vol-model.json inputs do not match the code')
  return m
}

/** Bars a forecast needs: the 180-bar realised vol plus a margin. */
export const VOL_BARS = VOL_WARMUP + 20

export interface VolSize {
  /** Risk multiplier, clipped. */
  scale: number
  /** Forecast 7-day vol per 4h bar. */
  forecast: number
}

/**
 * The size multiplier on the latest closed bar of `b` (4h bars, oldest
 * first). `btc` = BTC's 4h bars (the same as `b` on BTC), `fund` = the coin's
 * recent funding (empty: the default rate is assumed). null when the inputs
 * cannot be computed (too little history, BTC's bar missing): the trade is then
 * sized as usual.
 */
export function volSize(m: VolModel, b: Bar[], btc: Bar[], fund: Funding[], step: number): VolSize | null {
  if (b.length < VOL_WARMUP) return null
  const tail = b.slice(-VOL_BARS)
  const t0 = tail[0].t
  const s = volSeries('', tail, btc.filter((x) => x.t >= t0 - 200 * step), [...fund].sort((a, z) => a.t - z.t), step)
  const x = s.x[tail.length - 1]
  if (!x) return null
  const forecast = Math.exp(predictRidge(m, x))
  return { scale: volScale(m.target, forecast, m.clip[0], m.clip[1]), forecast }
}
