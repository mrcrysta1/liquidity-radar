// Time and structure studies for the price chart, kept free of the chart so
// they can be tested on plain candles:
//
// - Trading sessions / ICT killzones: one box per UTC day and session, from
//   the first to the last bar that opens inside it, spanning its high/low.
// - Smart-money structure: breaks of the last confirmed swing (BOS / CHoCH),
//   the order block each break leaves, and three-candle fair value gaps —
//   every box extending right until a close goes through it.
//
// The chart has no rectangle primitive, so a box is drawn as a cloud fill
// between two gapped series (top / bottom). Boxes that overlap in time need
// separate series, hence the fixed number of slots per side.
import type { CandleFlat } from '../../../services/market'
import { pivots } from './math.ts'
import type { Series } from './math'
import { barStepMs } from './mtf.ts'

const DAY = 86_400_000
const empty = (n: number): Series => Array(n).fill(null)

// ---------------------------------------------------------------- Sessions

export interface SessionDef {
  key: string
  label: string
  /** UTC hours, [from, to). */
  from: number
  to: number
}

/** Sessions in registry order. Hours are UTC and do not follow DST. */
export const SESSIONS: SessionDef[] = [
  { key: 'as', label: 'Asia', from: 0, to: 8 },
  { key: 'ld', label: 'London', from: 7, to: 16 },
  { key: 'ny', label: 'New York', from: 12, to: 21 },
  { key: 'lk', label: 'London KZ', from: 7, to: 10 },
  { key: 'nk', label: 'NY KZ', from: 12, to: 15 },
]

export interface Box {
  /** First and last bar index the box covers (inclusive). */
  start: number
  end: number
  top: number
  bottom: number
}

/** True when sessions mean anything at this bar interval (below 1 day). */
export const intraday = (c: Array<{ t: number }>): boolean => {
  const s = barStepMs(c)
  return s > 0 && s < DAY
}

/**
 * One box per UTC day for a session: the bars whose open time falls inside
 * [from, to) UTC, with their highest high and lowest low (so far, for the
 * session in progress).
 */
export function sessionBoxes(c: CandleFlat[], from: number, to: number): Box[] {
  const out: Box[] = []
  let cur: Box | null = null
  let day = -1
  for (let i = 0; i < c.length; i++) {
    const t = c[i].t
    const h = (((t % DAY) + DAY) % DAY) / 3_600_000
    const d = Math.floor(t / DAY)
    const inside = h >= from && h < to
    if (!inside || d !== day) {
      if (cur) out.push(cur)
      cur = null
    }
    if (!inside) continue
    if (!cur) {
      cur = { start: i, end: i, top: c[i].h, bottom: c[i].l }
      day = d
    } else {
      cur.end = i
      if (c[i].h > cur.top) cur.top = c[i].h
      if (c[i].l < cur.bottom) cur.bottom = c[i].l
    }
  }
  if (cur) out.push(cur)
  return out
}

/**
 * A session's series: `hi` / `lo` hold its box edges over the bars it covers
 * (null elsewhere, so lines and fill break between days), `tag` marks the
 * first bar of each box at its high, for the label.
 */
export function sessionSeries(c: CandleFlat[], s: SessionDef): { hi: Series; lo: Series; tag: Series } {
  const n = c.length
  const hi = empty(n)
  const lo = empty(n)
  const tag = empty(n)
  if (!intraday(c)) return { hi, lo, tag }
  for (const b of sessionBoxes(c, s.from, s.to)) {
    for (let i = b.start; i <= b.end; i++) {
      hi[i] = b.top
      lo[i] = b.bottom
    }
    tag[b.start] = b.top
  }
  return { hi, lo, tag }
}

// ---------------------------------------------------------- Smart money

export interface ZoneBox extends Box {
  bullish: boolean
  /** Bar the zone was confirmed on (the break, or the gap's third candle). */
  at: number
  /** Bar that closed through it, or null while it still holds. */
  mitigated: number | null
}

export interface StructureBreak {
  i: number
  bullish: boolean
  /** Change of character: the first break against the previous direction. */
  choch: boolean
  /** The swing level that was broken. */
  level: number
}

/** Close of bar `j` through a zone, from the side the zone defends. */
const closesThrough = (z: ZoneBox, close: number) => (z.bullish ? close < z.bottom : close > z.top)

/** First bar after `from` that closes through `z`, or null. */
function mitigation(c: CandleFlat[], z: ZoneBox, from: number): number | null {
  for (let j = from; j < c.length; j++) if (closesThrough(z, c[j].c)) return j
  return null
}

/**
 * Breaks of structure and their order blocks. A swing high/low is a fractal
 * with `len` bars either side (math.pivots), usable only from the bar that
 * confirms it, so nothing reads the future. A close beyond the newest
 * unbroken swing is a break: BOS when it continues the last break's
 * direction, CHoCH when it reverses it. Its order block is the last
 * opposite-coloured candle at or before the extreme of the move into the
 * break (the lowest low since the swing for a bullish break).
 */
export function structure(c: CandleFlat[], len = 5): { breaks: StructureBreak[]; blocks: ZoneBox[] } {
  const n = c.length
  const breaks: StructureBreak[] = []
  const blocks: ZoneBox[] = []
  if (n < 2 * len + 2) return { breaks, blocks }
  const pv = pivots(c, len, len)
  let sh: { i: number; price: number } | null = null
  let sl: { i: number; price: number } | null = null
  let dir = 0
  for (let i = 0; i < n; i++) {
    const p = i - len
    if (p >= 0 && pv.high[p] != null) sh = { i: p, price: pv.high[p] as number }
    if (p >= 0 && pv.low[p] != null) sl = { i: p, price: pv.low[p] as number }
    if (sh && c[i].c > sh.price) {
      breaks.push({ i, bullish: true, choch: dir === -1, level: sh.price })
      dir = 1
      // The move's low between the swing and the break, then the last down
      // candle at or before it (a few bars back at most).
      let m = sh.i
      for (let k = sh.i; k <= i; k++) if (c[k].l < c[m].l) m = k
      for (let k = m; k >= Math.max(0, m - 10); k--)
        if (c[k].c < c[k].o) {
          blocks.push(zone(c, k, i, true))
          break
        }
      sh = null
    }
    if (sl && c[i].c < sl.price) {
      breaks.push({ i, bullish: false, choch: dir === 1, level: sl.price })
      dir = -1
      let m = sl.i
      for (let k = sl.i; k <= i; k++) if (c[k].h > c[m].h) m = k
      for (let k = m; k >= Math.max(0, m - 10); k--)
        if (c[k].c > c[k].o) {
          blocks.push(zone(c, k, i, false))
          break
        }
      sl = null
    }
  }
  return { breaks, blocks }
}

function zone(c: CandleFlat[], k: number, at: number, bullish: boolean): ZoneBox {
  const z: ZoneBox = { start: k, end: c.length - 1, top: c[k].h, bottom: c[k].l, bullish, at, mitigated: null }
  z.mitigated = mitigation(c, z, at + 1)
  if (z.mitigated != null) z.end = z.mitigated
  return z
}

/**
 * Fair value gaps: candle 3's low above candle 1's high (bullish) or its high
 * below candle 1's low (bearish), at least `minPct` % of price tall. The box
 * starts at candle 1 and runs until a close goes through its far edge.
 */
export function fairValueGaps(c: CandleFlat[], minPct = 0): ZoneBox[] {
  const out: ZoneBox[] = []
  for (let i = 2; i < c.length; i++) {
    const a = c[i - 2]
    const b = c[i]
    let z: ZoneBox | null = null
    if (b.l > a.h && ((b.l - a.h) / a.h) * 100 >= minPct)
      z = { start: i - 2, end: c.length - 1, top: b.l, bottom: a.h, bullish: true, at: i, mitigated: null }
    else if (b.h < a.l && ((a.l - b.h) / a.l) * 100 >= minPct)
      z = { start: i - 2, end: c.length - 1, top: a.l, bottom: b.h, bullish: false, at: i, mitigated: null }
    if (!z) continue
    z.mitigated = mitigation(c, z, i + 1)
    if (z.mitigated != null) z.end = z.mitigated
    out.push(z)
  }
  return out
}

/**
 * The newest `count` zones of one side (mitigated ones only when
 * `withMitigated`), newest first.
 */
export function latestZones(zones: ZoneBox[], bullish: boolean, count: number, withMitigated: boolean): ZoneBox[] {
  const out: ZoneBox[] = []
  for (let k = zones.length - 1; k >= 0 && out.length < count; k--) {
    const z = zones[k]
    if (z.bullish === bullish && (withMitigated || z.mitigated == null)) out.push(z)
  }
  return out
}

/** Zones into `slots` top/bottom series pairs, one zone per slot. */
export function boxSlots(n: number, boxes: Box[], slots: number): { top: Series[]; bot: Series[] } {
  const top = Array.from({ length: slots }, () => empty(n))
  const bot = Array.from({ length: slots }, () => empty(n))
  boxes.slice(0, slots).forEach((b, s) => {
    for (let i = b.start; i <= b.end && i < n; i++) {
      top[s][i] = b.top
      bot[s][i] = b.bottom
    }
  })
  return { top, bot }
}
