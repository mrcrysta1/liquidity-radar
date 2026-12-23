// Positioning research (docs/research/ml2-positioning-plan-2026-12-20.md):
// Binance's 5-minute futures metrics (open interest, long/short ratios, taker
// volume ratio) from the public archive, sampled at each 4h bar close, and the
// seven positioning inputs. Also C2's mirror of F1's breakout-shape inputs.
// Run by scripts/ml2-positioning.ts; tested in test/research-positioning.test.ts.
// Read-only research: the bot does not use any of this.
import { inflateRawSync } from 'node:zlib'
import type { Bar } from '../bot/features.ts'

export const POS_INPUTS = ['pos_oi_chg24_z', 'pos_oi_chg72_z', 'pos_oi_price24', 'pos_top_ls', 'pos_top_ls_chg3d', 'pos_acct_ls_z', 'pos_taker_24h'] as const
export const C2_INPUTS = ['breakdown_atr', 'below_ema300_atr', 'ema300_fall30_atr', 'range20_atr'] as const

const MIN = 60_000
const HOUR = 60 * MIN
/** Safety lag: a bar closing at c reads rows stamped at or before c − 5 min. */
export const LAG_MS = 5 * MIN
/** A snapshot older than this (before the lagged close) is missing. */
export const STALE_MS = HOUR
/** z-score reference: the previous 540 4h values (90 days), at least 180 of them valid. */
export const Z_WINDOW = 540
export const Z_MIN = 180
/** Taker mean over 24h needs at least half of its 288 five-minute rows. */
export const TAKER_MIN_ROWS = 144

export interface MetricRow {
  t: number
  /** Open interest in coins. */
  oi: number
  /** Top traders' position long/short ratio. */
  topPos: number
  /** All accounts' long/short ratio. */
  acct: number
  /** Taker buy / sell volume ratio over the 5 minutes. */
  taker: number
}

/** The first file of a .zip archive (stored or deflated), as text. */
export function unzipFirst(buf: Buffer): string {
  // End of central directory: signature 0x06054b50 within the last 64 KB + 22 bytes.
  let e = -1
  for (let k = buf.length - 22; k >= Math.max(0, buf.length - 65_557); k--)
    if (buf.readUInt32LE(k) === 0x06054b50) {
      e = k
      break
    }
  if (e < 0) throw new Error('not a zip archive')
  const cd = buf.readUInt32LE(e + 16)
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error('bad central directory')
  const method = buf.readUInt16LE(cd + 10)
  const size = buf.readUInt32LE(cd + 20)
  const local = buf.readUInt32LE(cd + 42)
  if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header')
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
  const data = buf.subarray(start, start + size)
  if (method === 0) return data.toString('utf8')
  if (method === 8) return inflateRawSync(data).toString('utf8')
  throw new Error('unsupported zip method ' + method)
}

const num = (s: string | undefined) => {
  const v = s == null || s === '' ? NaN : Number(s)
  return Number.isFinite(v) ? v : NaN
}

/**
 * The archive's CSV (create_time, symbol, sum_open_interest,
 * sum_open_interest_value, count_toptrader_long_short_ratio,
 * sum_toptrader_long_short_ratio, count_long_short_ratio,
 * sum_taker_long_short_vol_ratio) as rows, header and malformed lines
 * skipped. Empty fields become NaN.
 */
export function parseMetrics(csv: string): MetricRow[] {
  const out: MetricRow[] = []
  for (const line of csv.split(/\r?\n/)) {
    if (!/^\d{4}-\d\d-\d\d/.test(line)) continue
    const f = line.split(',')
    const t = Date.parse(f[0].trim().replace(' ', 'T') + 'Z')
    if (!Number.isFinite(t)) continue
    out.push({ t, oi: num(f[2]), topPos: num(f[5]), acct: num(f[6]), taker: num(f[7]) })
  }
  return out
}

/** Rows sorted by time, one per timestamp (the archive repeats some). */
export function dedupe(rows: MetricRow[]): MetricRow[] {
  const m = new Map<number, MetricRow>()
  for (const r of rows) m.set(r.t, r)
  return [...m.values()].sort((a, b) => a.t - b.t)
}

/** Per-bar positioning at each bar's close (NaN where missing). */
export interface PosSample {
  oi: number[]
  topPos: number[]
  acct: number[]
  /** Mean log taker ratio over the 24h before the lagged close, NaN with too few rows. */
  taker24: number[]
}

/** Last index with rows[k].t ≤ t, or −1. */
function lastAtOrBefore(rows: MetricRow[], t: number): number {
  let lo = 0
  let hi = rows.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (rows[m].t <= t) lo = m + 1
    else hi = m
  }
  return lo - 1
}

/**
 * Sample sorted, de-duplicated rows at each bar's close (bar open + step):
 * the last row stamped at or before close − LAG_MS and not older than
 * STALE_MS before that; the taker figure from rows in (close − LAG − 24h, close − LAG].
 */
export function sampleAtCloses(rows: MetricRow[], barOpens: number[], step: number): PosSample {
  const n = barOpens.length
  const out: PosSample = { oi: new Array(n).fill(NaN), topPos: new Array(n).fill(NaN), acct: new Array(n).fill(NaN), taker24: new Array(n).fill(NaN) }
  // Prefix sums of valid log taker ratios.
  const cs = new Float64Array(rows.length + 1)
  const cn = new Int32Array(rows.length + 1)
  rows.forEach((r, k) => {
    const ok = r.taker > 0
    cs[k + 1] = cs[k] + (ok ? Math.log(r.taker) : 0)
    cn[k + 1] = cn[k] + (ok ? 1 : 0)
  })
  for (let i = 0; i < n; i++) {
    const at = barOpens[i] + step - LAG_MS
    const k = lastAtOrBefore(rows, at)
    if (k < 0) continue
    if (rows[k].t > at - STALE_MS) {
      out.oi[i] = rows[k].oi > 0 ? rows[k].oi : NaN
      out.topPos[i] = rows[k].topPos > 0 ? rows[k].topPos : NaN
      out.acct[i] = rows[k].acct > 0 ? rows[k].acct : NaN
    }
    const j = lastAtOrBefore(rows, at - 24 * HOUR)
    const cnt = cn[k + 1] - cn[j + 1]
    if (cnt >= TAKER_MIN_ROWS) out.taker24[i] = (cs[k + 1] - cs[j + 1]) / cnt
  }
  return out
}

/** z of v[i] against the valid values of v[i − w .. i − 1] (at least `min`), NaN otherwise. */
export function zPast(v: number[], i: number, w = Z_WINDOW, min = Z_MIN): number {
  if (!Number.isFinite(v[i])) return NaN
  let s = 0
  let s2 = 0
  let c = 0
  for (let k = Math.max(0, i - w); k < i; k++) {
    const x = v[k]
    if (!Number.isFinite(x)) continue
    s += x
    s2 += x * x
    c++
  }
  if (c < min) return NaN
  const m = s / c
  const sd = Math.sqrt(Math.max(0, s2 / c - m * m))
  return sd > 0 ? (v[i] - m) / sd : NaN
}

const diff = (v: number[], lag: number) => v.map((x, i) => (i >= lag ? x - v[i - lag] : NaN))

/**
 * The seven positioning inputs (POS_INPUTS) for every bar, null where any is
 * missing. Each uses only the samples up to that bar's close.
 */
export function posInputs(b: Bar[], s: PosSample): Array<number[] | null> {
  const logOi = s.oi.map((x) => Math.log(x))
  const d24 = diff(logOi, 6)
  const d72 = diff(logOi, 18)
  const top = s.topPos.map((x) => Math.log(x))
  const acct = s.acct.map((x) => Math.log(x))
  return b.map((_, i) => {
    if (i < 18) return null
    const p24 = Math.log(b[i].c / b[i - 6].c)
    const x = [zPast(d24, i), zPast(d72, i), Math.sign(d24[i]) * Math.sign(p24), top[i], top[i] - top[i - 18], zPast(acct, i), s.taker24[i]]
    return x.every(Number.isFinite) ? x : null
  })
}

/**
 * C2's mirror of F1's shape inputs at signal bar i, in ATR: how far the close
 * broke below the previous 20-bar low, how far it sits below EMA(300),
 * EMA(300)'s fall over 30 bars, and the 20-bar range width. Bars 0..i only.
 */
export function c2Inputs(b: Bar[], atr: number[], e300: number[], i: number): number[] | null {
  if (i < 330) return null
  const a = atr[i] || 1e-12
  let hi = -Infinity
  let lo = Infinity
  for (let k = i - 20; k < i; k++) {
    hi = Math.max(hi, b[k].h)
    lo = Math.min(lo, b[k].l)
  }
  return [(lo - b[i].c) / a, (e300[i] - b[i].c) / a, (e300[i - 30] - e300[i]) / a, (hi - lo) / a]
}

/** UTC days (YYYY-MM-DD) from `from` to `to`, both included. */
export function days(from: number, to: number): string[] {
  const out: string[] = []
  for (let t = Math.floor(from / 86_400_000) * 86_400_000; t <= to; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}
