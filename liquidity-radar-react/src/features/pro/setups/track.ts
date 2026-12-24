// Track record for the Setups scans: the first time a coin appears in a scan
// it is logged (scan, coin, time, price) in this browser's localStorage, and
// on later visits the price 4h and 24h after that moment is filled in from
// Binance klines. The pure parts (what to log, what is due, the per-scan
// summary) live here and are tested; the fetch is in api.ts.
import type { Direction, Match, ScanId } from './rules'
import { SCAN_IDS, scanInfo } from './rules'

export type TrackEntry = {
  scan: ScanId
  symbol: string
  /** When the coin first showed up in this scan, ms epoch. */
  t: number
  /** Binance last price then. */
  price: number
  /** Expected side at the time (null = no side, only the move size is reported). */
  dir: Direction
  /** % return 4h / 24h later, once resolved. */
  r4?: number
  r24?: number
}

export const TRACK_KEY = 'lr.pro.setups.track.v1'
export const TRACK_CAP = 500
export const HOUR_MS = 3_600_000
/** The same coin re-entering the same scan within this window is one appearance, not two. */
export const REAPPEAR_MS = 24 * HOUR_MS

export type Horizon = 4 | 24

const isEntry = (e: unknown): e is TrackEntry => {
  const x = e as TrackEntry | null
  return (
    !!x &&
    typeof x === 'object' &&
    SCAN_IDS.includes(x.scan) &&
    typeof x.symbol === 'string' &&
    Number.isFinite(x.t) &&
    Number.isFinite(x.price) &&
    x.price > 0
  )
}

export function readTrack(): TrackEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(TRACK_KEY) || '[]')
    return Array.isArray(v) ? v.filter(isEntry) : []
  } catch {
    return []
  }
}

export function writeTrack(entries: TrackEntry[]): void {
  try {
    localStorage.setItem(TRACK_KEY, JSON.stringify(entries))
  } catch {
    /* storage blocked or full: the record is a convenience, not data */
  }
}

export function clearTrack(): void {
  try {
    localStorage.removeItem(TRACK_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * Appends one entry per (scan, coin) in `matches` that has no entry within
 * REAPPEAR_MS, then trims to the newest TRACK_CAP. Never mutates its input.
 */
export function logFirstSeen(entries: TrackEntry[], matches: Match[], now: number): TrackEntry[] {
  const out = entries.slice()
  for (const m of matches) {
    if (!Number.isFinite(m.price) || m.price <= 0) continue
    const seen = out.some((e) => e.scan === m.scan && e.symbol === m.symbol && now - e.t < REAPPEAR_MS)
    if (seen) continue
    out.push({ scan: m.scan, symbol: m.symbol, t: now, price: m.price, dir: m.direction })
  }
  out.sort((a, b) => a.t - b.t)
  return out.length > TRACK_CAP ? out.slice(out.length - TRACK_CAP) : out
}

export type Due = { index: number; horizon: Horizon }

/** Entries old enough for a horizon that is still unresolved, oldest first, at most `max`. */
export function dueResolutions(entries: TrackEntry[], now: number, max = 8): Due[] {
  const out: Due[] = []
  entries.forEach((e, index) => {
    if (e.r4 == null && now - e.t >= 4 * HOUR_MS) out.push({ index, horizon: 4 })
    if (e.r24 == null && now - e.t >= 24 * HOUR_MS) out.push({ index, horizon: 24 })
  })
  out.sort((a, b) => entries[a.index].t - entries[b.index].t || a.horizon - b.horizon)
  return out.slice(0, max)
}

/** The entry's % return given the price `horizon` hours later. */
export function resolve(entries: TrackEntry[], due: Due, laterPrice: number): TrackEntry[] {
  const e = entries[due.index]
  if (!e || !Number.isFinite(laterPrice) || laterPrice <= 0) return entries
  const r = ((laterPrice - e.price) / e.price) * 100
  const next = entries.slice()
  next[due.index] = due.horizon === 4 ? { ...e, r4: r } : { ...e, r24: r }
  return next
}

export type HorizonStats = {
  n: number
  /** Share of resolved entries that moved the expected way; null when the scan has no side or n = 0. */
  hitRate: number | null
  /** Mean % move, signed in the expected direction (so +2 means 2% in favour); raw mean when there is no side. */
  avgMove: number | null
  /** Mean |move| %, null when n = 0. */
  avgAbs: number | null
}

export type ScanRecord = { scan: ScanId; label: string; pending: number; h4: HorizonStats; h24: HorizonStats }

function horizonStats(rs: Array<{ r: number; dir: Direction }>): HorizonStats {
  if (!rs.length) return { n: 0, hitRate: null, avgMove: null, avgAbs: null }
  const sided = rs.filter((x) => x.dir != null)
  const oriented = rs.map((x) => (x.dir === 'down' ? -x.r : x.r))
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
  return {
    n: rs.length,
    hitRate: sided.length ? sided.filter((x) => (x.dir === 'down' ? -x.r : x.r) > 0).length / sided.length : null,
    avgMove: mean(oriented),
    avgAbs: mean(rs.map((x) => Math.abs(x.r))),
  }
}

/** Per-scan forward-return summary of everything logged so far. */
export function summarize(entries: TrackEntry[]): ScanRecord[] {
  return SCAN_IDS.map((scan) => {
    const mine = entries.filter((e) => e.scan === scan)
    return {
      scan,
      label: scanInfo(scan).label,
      pending: mine.filter((e) => e.r4 == null || e.r24 == null).length,
      h4: horizonStats(mine.filter((e) => e.r4 != null).map((e) => ({ r: e.r4 as number, dir: e.dir }))),
      h24: horizonStats(mine.filter((e) => e.r24 != null).map((e) => ({ r: e.r24 as number, dir: e.dir }))),
    }
  })
}

/** Open price of the first bar in a klines answer, or NaN. */
export function firstOpen(raw: unknown): number {
  if (!Array.isArray(raw) || !Array.isArray(raw[0])) return Number.NaN
  const v = Number(raw[0][1])
  return Number.isFinite(v) && v > 0 ? v : Number.NaN
}
