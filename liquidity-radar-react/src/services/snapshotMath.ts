// Pure parts of the instant-start snapshot (./snapshot): what is kept and
// whether a stored copy is still worth showing. No DOM, no storage, so the
// unit tests import it directly.
import type { CandleFlat } from './market'

export type SnapTicker = { last: number; pct: number; qvol: number; high?: number; low?: number }

export interface Snapshot {
  v: 1
  /** When it was saved (ms). */
  at: number
  tickers: Record<string, SnapTicker>
  /** The main chart's series, newest bars last. */
  chart: { sym: string; tf: string; bars: CandleFlat[] } | null
  fg: unknown
}

/** Older than this, a saved copy is too far from the market to show. */
export const SNAP_MAX_AGE_MS = 3 * 24 * 3600_000
/** Busiest markets kept: every bar and list on the first screen, not all ~2000 pairs. */
export const SNAP_MAX_TICKERS = 400
/** Enough bars to fill a phone or desktop chart; the live load adds the rest. */
export const SNAP_MAX_BARS = 400

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** The `max` busiest tickers (by quote volume), plus any symbol in `keep`. */
export function pickTickers(
  all: Record<string, SnapTicker>,
  max = SNAP_MAX_TICKERS,
  keep: string[] = [],
): Record<string, SnapTicker> {
  const good = Object.entries(all).filter(([, t]) => t && finite(t.last) && t.last > 0)
  good.sort((a, b) => (b[1].qvol || 0) - (a[1].qvol || 0))
  const out: Record<string, SnapTicker> = {}
  for (const [s, t] of good.slice(0, max)) out[s] = t
  for (const s of keep) if (all[s] && finite(all[s].last)) out[s] = all[s]
  return out
}

const isBar = (c: unknown): c is CandleFlat => {
  const b = c as CandleFlat
  return !!b && finite(b.t) && finite(b.o) && finite(b.h) && finite(b.l) && finite(b.c)
}

/** A stored snapshot, or null when it is missing, malformed or too old. */
export function parseSnapshot(raw: unknown, now: number, maxAge = SNAP_MAX_AGE_MS): Snapshot | null {
  const s = raw as Partial<Snapshot> | null
  if (!s || typeof s !== 'object' || s.v !== 1 || !finite(s.at)) return null
  if (now - s.at > maxAge || s.at > now + 60_000) return null
  const tickers: Record<string, SnapTicker> = {}
  if (s.tickers && typeof s.tickers === 'object') {
    for (const [k, t] of Object.entries(s.tickers)) {
      if (t && finite(t.last) && t.last > 0 && finite(t.pct) && finite(t.qvol)) tickers[k] = t
    }
  }
  let chart: Snapshot['chart'] = null
  const c = s.chart
  if (c && typeof c.sym === 'string' && typeof c.tf === 'string' && Array.isArray(c.bars)) {
    const bars = c.bars.filter(isBar)
    if (bars.length >= 2) chart = { sym: c.sym, tf: c.tf, bars }
  }
  if (!Object.keys(tickers).length && !chart) return null
  return { v: 1, at: s.at, tickers, chart, fg: s.fg ?? null }
}
