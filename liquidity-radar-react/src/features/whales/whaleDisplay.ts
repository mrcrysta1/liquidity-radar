// Pure presentation maths for the whale bubbles (features/charts/whaleBubbles):
// CoinGlass-style size tiers, merging prints into display bubbles per bar and
// price, and collision merging in pixels. Detection is not touched here: every
// bubble's totals are exact sums of the taker orders it was built from.

/** Tier thresholds as multiples of the coin's whale threshold (BTC spot: $50K / $250K / $1M / $5M). */
export const TIER_MULTS = [1, 5, 20, 100] as const
export const TIER_COUNT = TIER_MULTS.length
/** Radius (px) of each tier at size ×1 on desktop. */
const TIER_R = [3.5, 6, 9, 13] as const
/** The top tier grows a little past its step, up to this much more (px), for the rare giants. */
const TOP_GROW = 5
/** Hard caps: the biggest bubble never dominates the candles. */
export const MAX_R_DESKTOP = 22
export const MAX_R_PHONE = 16
const PHONE_K = 0.8

/** The dollar floor of each tier for a coin whose threshold is `min`. */
export function tierThresholds(min: number): number[] {
  const m = min > 0 ? min : 50_000
  return TIER_MULTS.map((k) => m * k)
}

/** Tier index (0 = smallest) of a notional; below the first floor counts as tier 0. */
export function tierOf(usd: number, thresholds: number[]): number {
  let t = 0
  for (let i = 1; i < thresholds.length; i++) if (usd >= thresholds[i]) t = i
  return t
}

/**
 * Radius of a bubble: a fixed step per tier (so sizes read as a legend, not a
 * guess), the size slider applied to every step, capped per device.
 */
export function tierRadius(usd: number, thresholds: number[], scale = 1, phone = false): number {
  const t = tierOf(usd, thresholds)
  let r: number = TIER_R[Math.min(t, TIER_R.length - 1)]
  if (t === thresholds.length - 1) {
    const over = usd / thresholds[t]
    if (over > 1) r += Math.min(TOP_GROW, 2.5 * Math.log2(over))
  }
  const s = scale > 0 ? scale : 1
  const k = phone ? PHONE_K : 1
  return Math.min(phone ? MAX_R_PHONE : MAX_R_DESKTOP, r * s * k)
}

/** Legend dot radius of a tier (no top-tier growth), same caps. */
export function legendRadius(tier: number, scale = 1, phone = false): number {
  const r = TIER_R[Math.max(0, Math.min(tier, TIER_R.length - 1))] * (scale > 0 ? scale : 1) * (phone ? PHONE_K : 1)
  return Math.min(phone ? MAX_R_PHONE : MAX_R_DESKTOP, r)
}

/** "$50K", "$1.2M": short dollar labels for the legend and the big-bubble tags. */
export function fmtUsdShort(v: number): string {
  const a = Math.abs(v)
  const f = (x: number, u: string) => '$' + (x >= 100 ? x.toFixed(0) : x.toFixed(1).replace(/\.0$/, '')) + u
  if (a >= 1e9) return f(v / 1e9, 'B')
  if (a >= 1e6) return f(v / 1e6, 'M')
  if (a >= 1e3) return f(v / 1e3, 'K')
  return '$' + Math.round(v)
}

// ---- display aggregation ---------------------------------------------------

/** One print (a taker order or a 100 ms sweep) placed on screen. */
export interface PlacedPrint {
  /** Bar index the print traded in. */
  bar: number
  x: number
  y: number
  side: 'buy' | 'sell'
  usd: number
  q: number
  /** aggTrade fills. */
  n: number
  /** Taker orders. */
  k: number
  t0: number
  t1: number
}

/** A bubble as drawn: one or more prints merged, with exact summed totals. */
export interface DisplayBubble extends PlacedPrint {
  /** Volume-weighted average price. */
  p: number
  r: number
  tier: number
}

export interface AggregateOpts {
  /** Same-side prints in one bar within this fraction of price merge (0.0008 = 0.08%). */
  pct: number
  /** ... or within this many pixels vertically. */
  px: number
  /** Most bubbles per bar and side; the closest pairs merge until it fits. */
  maxPerBarSide: number
}

function mergeInto(a: DisplayBubble, b: PlacedPrint & { p?: number }): void {
  const q = a.q + b.q
  a.y = q > 0 ? (a.y * a.q + b.y * b.q) / q : a.y
  a.x = a.usd + b.usd > 0 ? (a.x * a.usd + b.x * b.usd) / (a.usd + b.usd) : a.x
  a.usd += b.usd
  a.q = q
  a.n += b.n
  a.k += b.k
  a.t0 = Math.min(a.t0, b.t0)
  a.t1 = Math.max(a.t1, b.t1)
  a.p = a.q > 0 ? a.usd / a.q : a.p
}

/**
 * Merge same-side prints of one bar that sit at nearly the same price into
 * one bubble each, and cap how many bubbles a bar can carry per side, so a
 * burst of prints at the live price reads as one or two bubbles instead of a
 * pile. Totals (usd, qty, fills, orders) are exact sums; price is the
 * volume-weighted average. `r` / `tier` are left at 0 for the caller.
 */
export function aggregatePrints(prints: PlacedPrint[], opts: AggregateOpts): DisplayBubble[] {
  const groups = new Map<string, DisplayBubble[]>()
  const sorted = prints
    .map((p) => ({ ...p, p: p.q > 0 ? p.usd / p.q : 0, r: 0, tier: 0 }))
    .sort((a, b) => a.bar - b.bar || a.p - b.p)
  for (const pr of sorted) {
    const key = pr.bar + '|' + pr.side
    let g = groups.get(key)
    if (!g) {
      g = []
      groups.set(key, g)
    }
    const cur = g[g.length - 1]
    if (cur && (Math.abs(pr.p - cur.p) <= cur.p * opts.pct || Math.abs(pr.y - cur.y) <= opts.px)) mergeInto(cur, pr)
    else g.push(pr)
  }
  const out: DisplayBubble[] = []
  const cap = Math.max(1, opts.maxPerBarSide | 0)
  for (const g of groups.values()) {
    // Ascending price: merge the neighbours closest in price until it fits.
    while (g.length > cap) {
      let best = 0
      let gap = Infinity
      for (let i = 0; i + 1 < g.length; i++) {
        const d = g[i + 1].p - g[i].p
        if (d < gap) {
          gap = d
          best = i
        }
      }
      mergeInto(g[best], g[best + 1])
      g.splice(best + 1, 1)
    }
    out.push(...g)
  }
  return out
}

/** How deep two circles overlap, as a share of the smaller one's diameter (0 = touching or apart). */
export function overlapDepth(a: { x: number; y: number; r: number }, b: { x: number; y: number; r: number }): number {
  const d = Math.hypot(a.x - b.x, a.y - b.y)
  const m = Math.min(a.r, b.r)
  if (m <= 0) return 0
  return Math.max(0, Math.min(1, (a.r + b.r - d) / (2 * m)))
}

/**
 * Collision pass in pixels: biggest first; a bubble that would sit more than
 * `maxOverlap` inside a bigger same-side bubble is merged into it (its totals
 * added, the bigger one keeps its place and is re-sized), so clusters never
 * stack into a blob. Opposite sides are kept apart and both drawn — a buy and
 * a sell at one spot is information. Returns biggest first.
 */
export function resolveCollisions(
  bubbles: DisplayBubble[],
  radiusOf: (usd: number) => number,
  tierFn: (usd: number) => number,
  maxOverlap = 0.4,
): DisplayBubble[] {
  const list = bubbles.slice().sort((a, b) => b.usd - a.usd)
  const kept: DisplayBubble[] = []
  for (const b of list) {
    b.r = radiusOf(b.usd)
    b.tier = tierFn(b.usd)
    let host: DisplayBubble | null = null
    for (const c of kept) {
      if (c.side !== b.side) continue
      if (Math.abs(c.x - b.x) > c.r + b.r || Math.abs(c.y - b.y) > c.r + b.r) continue
      if (overlapDepth(b, c) > maxOverlap) {
        host = c
        break
      }
    }
    if (host) {
      const { x, y } = host
      mergeInto(host, b)
      host.x = x
      host.y = y
      host.r = radiusOf(host.usd)
      host.tier = tierFn(host.usd)
    } else kept.push(b)
  }
  return kept.sort((a, b) => b.usd - a.usd)
}
