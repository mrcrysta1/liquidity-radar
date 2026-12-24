// Pure diff between two reads of a watched wallet's clearinghouseState: what
// changed enough to tell the user. Used by the watch-list alerts poller.
import { liqDistance } from './math'
import type { Account, Position } from './math'

export type WatchEventKind = 'open' | 'close' | 'flip' | 'nearLiq'

export type WatchEvent = {
  kind: WatchEventKind
  address: string
  coin: string
  /** Side after the change (for `close`: the side that was closed). */
  side: 'long' | 'short'
  /** USD notional after the change (for `close`: the notional that was closed). */
  notional: number
  /** Fraction of mark between mark and liquidation (nearLiq only). */
  dist: number | null
  time: number
}

/** A position counts as "near liquidation" inside this distance of mark (0.05 = 5%). */
export const NEAR_LIQ = 0.05
/**
 * …and is only re-announced after it first moved back out past this. Without
 * the gap a position hovering at 4.9–5.1% would toast every minute.
 */
export const NEAR_LIQ_REARM = 0.07

const byCoin = (a: Account | null): Map<string, Position> => new Map((a?.positions ?? []).map((p) => [p.coin, p]));

/**
 * Events between `prev` (null = first read, nothing to compare: no events) and
 * `next`. Size changes without a side change are not reported — a whale
 * scaling in and out would be noise; open / close / flip and liquidation
 * proximity are what the watch list is for.
 */
export function diffAccounts(address: string, prev: Account | null, next: Account, time = Date.now()): WatchEvent[] {
  if (!prev) return []
  const out: WatchEvent[] = []
  const was = byCoin(prev)
  const now = byCoin(next)
  for (const [coin, p] of now) {
    const q = was.get(coin)
    if (!q) out.push({ kind: 'open', address, coin, side: p.side, notional: p.notional, dist: null, time })
    else if (q.side !== p.side) out.push({ kind: 'flip', address, coin, side: p.side, notional: p.notional, dist: null, time })
    const d = liqDistance(p)
    const dPrev = q ? liqDistance(q) : null
    // Newly within 5%: either it was not that close before (or had no liq
    // price), or it had moved back out past the re-arm distance.
    if (d != null && d <= NEAR_LIQ && (dPrev == null || dPrev > NEAR_LIQ_REARM || (q && q.side !== p.side)))
      out.push({ kind: 'nearLiq', address, coin, side: p.side, notional: p.notional, dist: d, time })
  }
  for (const [coin, q] of was) {
    if (!now.has(coin)) out.push({ kind: 'close', address, coin, side: q.side, notional: q.notional, dist: null, time })
  }
  return out
}

const pct = (v: number) => (v * 100).toFixed(1) + '%'
const usd = (v: number) => (v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(0) + 'K' : '$' + v.toFixed(0))
const short = (a: string) => a.slice(0, 6) + '…' + a.slice(-4)

/** One-line toast / notification text for an event. */
export function describeEvent(e: WatchEvent, name?: string | null): { title: string; body: string } {
  const who = name || short(e.address)
  const side = e.side === 'long' ? 'long' : 'short'
  switch (e.kind) {
    case 'open':
      return { title: `Whale ${who} opened ${e.coin}`, body: `New ${side} · ${usd(e.notional)}` }
    case 'close':
      return { title: `Whale ${who} closed ${e.coin}`, body: `Closed ${side} · ${usd(e.notional)}` }
    case 'flip':
      return { title: `Whale ${who} flipped ${e.coin}`, body: `Now ${side} · ${usd(e.notional)}` }
    case 'nearLiq':
      return {
        title: `Whale ${who} near liquidation on ${e.coin}`,
        body: `${side[0].toUpperCase() + side.slice(1)} ${usd(e.notional)} · ${e.dist != null ? pct(e.dist) : '?'} from liq. price`,
      }
  }
}
