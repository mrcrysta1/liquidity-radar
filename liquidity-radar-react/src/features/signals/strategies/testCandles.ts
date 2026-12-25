// Synthetic candle builders for the strategy tests (strategies.test.ts and
// scripts/test-engines.mjs). Not imported by the app. Every series is
// deterministic: a strategy's test states the shape of market it should
// fire on, builds exactly that, and checks the call.
import type { StratCandle } from './types.ts'

export const H = 3_600_000

export interface BarOpts {
  /** High / low wick as a fraction of the body's extreme (default 0.2 %). */
  wick?: number
  /** Volume per bar (constant or by index). */
  vol?: number | ((i: number) => number)
  /** Taker-buy share of the volume by index (0-1); omitted = no `tb`. */
  buyShare?: (i: number) => number
  /** Bar size in ms. */
  step?: number
  /** First open time. */
  t0?: number
}

/**
 * Candles from a close series: each bar opens at the previous close. The
 * wick is longer on the side the bar moved towards, so two neighbouring bars
 * never share an identical low or high (a swing needs a strict extreme).
 */
export function bars(closes: number[], opts: BarOpts = {}): StratCandle[] {
  const { wick = 0.002, vol = 100, step = H, t0 = 1_700_000_000_000 } = opts
  return closes.map((c, i) => {
    const o = i ? closes[i - 1] : c
    const v = typeof vol === 'function' ? vol(i) : vol
    const up = c >= o
    const k: StratCandle = {
      t: t0 + i * step,
      o,
      h: Math.max(o, c) * (1 + wick * (up ? 1.5 : 0.5)),
      l: Math.min(o, c) * (1 - wick * (up ? 0.5 : 1.5)),
      c,
      v,
    }
    if (opts.buyShare) k.tb = v * opts.buyShare(i)
    return k
  })
}

/** `n` closes compounding `pct` % per bar from `start`. */
export function trend(n: number, pct: number, start = 100): number[] {
  const out: number[] = []
  let p = start
  for (let i = 0; i < n; i++) {
    p *= 1 + pct / 100
    out.push(p)
  }
  return out
}

/** Segments joined, each continuing from the previous one's last close. */
export function path(start: number, ...segments: Array<[n: number, pct: number]>): number[] {
  let out: number[] = []
  let p = start
  for (const [n, pct] of segments) {
    const seg = trend(n, pct, p)
    out = out.concat(seg)
    p = seg[seg.length - 1] ?? p
  }
  return out
}

/** A sideways series: `n` bars alternating ±`amp` % around `level`. */
export function chop(n: number, amp: number, level = 100): number[] {
  return Array.from({ length: n }, (_, i) => level * (1 + (i % 2 ? amp : -amp) / 100))
}

/** A gentle sine wave: range-bound, never trending, for the no-signal checks. */
export function wave(n: number, amp = 1, period = 20, level = 100): number[] {
  return Array.from({ length: n }, (_, i) => level * (1 + (amp / 100) * Math.sin((2 * Math.PI * i) / period)))
}
