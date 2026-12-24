// Pure parsing, selection and formatting for the dashboard's Pro snapshot tile.
// No fetching and no imports from the Pro Desk, so this stays in the first
// bundle at almost no cost and every rule is unit-tested.

/** Funding per row as the Pro Desk's parsePredictedFundings gives it. */
export type FundingLike = {
  coin: string
  venues: Partial<Record<string, { rate8h: number; apr: number; intervalH: number }>>
}

export type ExtremeFunding = { coin: string; rate8h: number; apr: number }

/**
 * The coin with the largest absolute predicted funding on `venue` (Binance by
 * default), among coins listed on every venue in `listedOn`. Requiring a
 * listing on all three keeps out thin, near-delisted markets whose funding
 * sits pinned at the cap and says nothing about crowd positioning.
 */
export function extremeFunding(
  rows: readonly FundingLike[],
  venue = 'BinPerp',
  listedOn: readonly string[] = ['BinPerp', 'BybitPerp', 'HlPerp'],
): ExtremeFunding | null {
  let best: ExtremeFunding | null = null
  for (const r of rows) {
    const f = r.venues[venue]
    if (!f || !Number.isFinite(f.apr)) continue
    if (!listedOn.every((v) => r.venues[v])) continue
    if (!best || Math.abs(f.apr) > Math.abs(best.apr)) best = { coin: r.coin, rate8h: f.rate8h, apr: f.apr }
  }
  return best
}

/** Binance's funding interval for a coin, read off the same predictedFundings answer. */
export function binanceInterval(rows: readonly FundingLike[], coin: string): number | null {
  const h = rows.find((r) => r.coin === coin)?.venues.BinPerp?.intervalH
  return h != null && h > 0 ? h : null
}

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

export type OiChange = { pct: number; coins: number; usd: number }

/**
 * Binance /futures/data/openInterestHist, oldest-to-newest after sorting:
 * the change in contracts (coins) from the first to the last point. Coins, not
 * USD, so a price move alone does not read as fresh positioning.
 */
export function oiChange(raw: unknown): OiChange | null {
  if (!Array.isArray(raw)) return null
  const pts = raw
    .map((r: Record<string, unknown>) => ({
      t: num(r?.timestamp),
      coins: num(r?.sumOpenInterest),
      usd: num(r?.sumOpenInterestValue),
    }))
    .filter((p) => Number.isFinite(p.t) && p.coins > 0)
    .sort((a, b) => a.t - b.t)
  if (pts.length < 2) return null
  const first = pts[0]
  const last = pts[pts.length - 1]
  return { pct: ((last.coins - first.coins) / first.coins) * 100, coins: last.coins, usd: last.usd }
}

export type LongShort = { ratio: number; longPct: number }

/** Newest point of Binance globalLongShortAccountRatio (share of accounts net long). */
export function latestLongShort(raw: unknown): LongShort | null {
  if (!Array.isArray(raw)) return null
  let best: { t: number; ratio: number; long: number } | null = null
  for (const r of raw as Record<string, unknown>[]) {
    const t = num(r?.timestamp)
    const ratio = num(r?.longShortRatio)
    const long = num(r?.longAccount)
    if (!Number.isFinite(t) || !(ratio > 0) || !(long >= 0 && long <= 1)) continue
    if (!best || t > best.t) best = { t, ratio, long }
  }
  return best ? { ratio: best.ratio, longPct: best.long * 100 } : null
}

/**
 * The nearest expiry that is a Friday: Deribit's weekly/monthly/quarterly
 * options all settle on Fridays, while the dailies in between hold little OI
 * and would make "max pain" jump around every day. Falls back to the nearest
 * expiry when no Friday is listed. Expects the list nearest-first.
 */
export function nearestWeekly<T extends { expiryMs: number }>(expiries: readonly T[]): T | null {
  return expiries.find((e) => new Date(e.expiryMs).getUTCDay() === 5) ?? expiries[0] ?? null
}

/** "+0.0094%" — a signed percentage, "—" when missing. */
export function signedPct(v: number | null | undefined, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const s = v.toFixed(dp)
  const n = Number(s)
  // -0.00 reads as a direction that is not there.
  if (n === 0) return (0).toFixed(dp) + '%'
  return (n > 0 ? '+' : '') + s + '%'
}

/** Funding rates are tiny per period: four decimals below 0.1 %, two above. */
export function fundingPct(rate8h: number | null | undefined): string {
  if (rate8h == null || !Number.isFinite(rate8h)) return '—'
  return signedPct(rate8h, Math.abs(rate8h) >= 0.1 ? 2 : 4)
}

/** APRs run from a few % to thousands on capped markets: no decimals past 100. */
export function aprPct(apr: number | null | undefined): string {
  if (apr == null || !Number.isFinite(apr)) return '—'
  return signedPct(apr, Math.abs(apr) >= 100 ? 0 : 1)
}

/** Tone for a signed reading: up / down / flat inside the dead band. */
export function tone(v: number | null | undefined, band = 0): 'up' | 'dn' | '' {
  if (v == null || !Number.isFinite(v) || Math.abs(v) <= band) return ''
  return v > 0 ? 'up' : 'dn'
}
