// Pure logic for the Pro Desk Setups section: the per-coin inputs, every
// scan's rule (thresholds in RULES, the one place to edit them — the UI
// prints the same constants), the 0-100 strength and the "why" line. No
// fetching here, so all of it is unit-tested in rules.test.ts.
import { oiRegime } from '../derivatives/derivMath'

export type ScanId = 'squeeze' | 'flush' | 'oiDiv' | 'flip' | 'volume' | 'rsi'

export const SCAN_IDS: ScanId[] = ['squeeze', 'flush', 'oiDiv', 'flip', 'volume', 'rsi']

/** Everything a scan may read for one coin. Unknown inputs are NaN, never 0. */
export type CoinStats = {
  symbol: string
  base: string
  price: number
  /** Binance 24h price change, %. */
  chg24: number
  /** Binance 24h quote volume, USDT. */
  vol24: number
  /** Binance predicted funding as simple APR %. */
  apr: number
  /** Last settled Binance funding as simple APR %. */
  settledApr: number
  /** Highest − lowest predicted funding APR across Binance / Bybit / Hyperliquid. */
  venueSpreadApr: number
  /** Open interest change over ~24h, %. */
  oiChg24: number
  /** Where oiChg24 came from; null when unknown. */
  oiSource: 'Binance OI history' | 'Bybit snapshot' | null
  rsi1h: number
  /** RSI(14) 1h one bar earlier, for "rising" / "falling". */
  rsi1hPrev: number
  rsi4h: number
  /** Average daily quote volume of the last 7 complete days, USDT. */
  vol7dAvg: number
}

/** Every threshold, in one place. `full` is where a criterion scores 100. */
export const RULES = {
  squeeze: {
    aprMax: -10, aprFull: -60,
    oiMin: 5, oiFull: 25,
    chgMin: -2, chgFull: 5,
    rsiMax: 50, rsiFull: 30,
  },
  flush: {
    aprMin: 30, aprFull: 100,
    oiMin: 8, oiFull: 30,
    rsiMin: 70, rsiFull: 85,
    chgMin: 8, chgFull: 25,
  },
  oiDiv: {
    priceMin: 2, priceFull: 10,
    oiMin: 2, oiFull: 10,
  },
  flip: {
    /** A sign change only counts when the predicted rate is at least this far from zero (APR %). */
    flipMinApr: 5, flipFullApr: 30,
    spreadMin: 25, spreadFull: 100,
  },
  volume: {
    ratioMin: 3, ratioFull: 8,
    chgMin: 5, chgFull: 20,
  },
  rsi: {
    os: 30, osFull: 15,
    ob: 70, obFull: 85,
  },
} as const

export type Direction = 'up' | 'down' | null

export type ScanInfo = {
  id: ScanId
  label: string
  /** One line on what the scan is after. */
  about: string
  /** The rule in words with the thresholds inlined (for the info popover). */
  criteria: string[]
  /** Where a match is expected to go; null when the scan has no side. */
  direction: Direction | 'depends'
}

const R = RULES

export const SCANS: ScanInfo[] = [
  {
    id: 'squeeze',
    label: 'Short-squeeze candidates',
    about: 'Crowded shorts paying to stay in while price refuses to fall.',
    criteria: [
      `Binance predicted funding APR < ${R.squeeze.aprMax}% (full score at ${R.squeeze.aprFull}%)`,
      `Open interest 24h > +${R.squeeze.oiMin}% (full at +${R.squeeze.oiFull}%)`,
      `Price 24h > ${R.squeeze.chgMin}% (full at +${R.squeeze.chgFull}%)`,
      `RSI(14) 1h < ${R.squeeze.rsiMax} and above its previous bar (full at ${R.squeeze.rsiFull})`,
    ],
    direction: 'up',
  },
  {
    id: 'flush',
    label: 'Long-flush candidates',
    about: 'Overheated longs: extreme positive funding, rising OI and a stretched price.',
    criteria: [
      `Binance predicted funding APR > +${R.flush.aprMin}% (full at +${R.flush.aprFull}%)`,
      `Open interest 24h > +${R.flush.oiMin}% (full at +${R.flush.oiFull}%)`,
      `RSI(14) > ${R.flush.rsiMin} on 1h or 4h (full at ${R.flush.rsiFull})`,
      `Price 24h > +${R.flush.chgMin}% (full at +${R.flush.chgFull}%)`,
    ],
    direction: 'down',
  },
  {
    id: 'oiDiv',
    label: 'OI divergence',
    about: 'Price and open interest disagree: a rally on falling OI (short covering) or a drop on rising OI (shorts building).',
    criteria: [
      `|Price 24h| ≥ ${R.oiDiv.priceMin}% (full at ${R.oiDiv.priceFull}%)`,
      `Open interest 24h moved ≥ ${R.oiDiv.oiMin}% the other way (full at ${R.oiDiv.oiFull}%)`,
    ],
    direction: 'depends',
  },
  {
    id: 'flip',
    label: 'Funding flip',
    about: 'Funding changing sign or venues disagreeing: positioning is in flux.',
    criteria: [
      `Binance predicted funding has the opposite sign to the last settled rate, with |predicted APR| ≥ ${R.flip.flipMinApr}% (full at ${R.flip.flipFullApr}%)`,
      `or predicted funding APR differs by > ${R.flip.spreadMin}% between Binance, Bybit and Hyperliquid (full at ${R.flip.spreadFull}%)`,
    ],
    direction: null,
  },
  {
    id: 'volume',
    label: 'Volume breakout',
    about: 'Today is trading far above its own week, with price on the move.',
    criteria: [
      `24h quote volume > ${R.volume.ratioMin}× the average of the last 7 complete days (full at ${R.volume.ratioFull}×)`,
      `|Price 24h| > ${R.volume.chgMin}% (full at ${R.volume.chgFull}%)`,
    ],
    direction: 'depends',
  },
  {
    id: 'rsi',
    label: 'Oversold / overbought confluence',
    about: 'RSI stretched the same way on two timeframes at once.',
    criteria: [
      `RSI(14) < ${R.rsi.os} on both 1h and 4h (full at ${R.rsi.osFull})`,
      `or RSI(14) > ${R.rsi.ob} on both 1h and 4h (full at ${R.rsi.obFull})`,
    ],
    direction: 'depends',
  },
]

export const scanInfo = (id: ScanId): ScanInfo => SCANS.find((s) => s.id === id) as ScanInfo

/** One number that triggered a rule, with its unit, for the card. */
export type Fact = { label: string; value: number; unit: '%' | '' | '×' | 'rsi'; dp?: number }

export type Match = {
  scan: ScanId
  symbol: string
  base: string
  price: number
  /** 0-100: how far past every threshold (average over the criteria). */
  strength: number
  direction: Direction
  facts: Fact[]
  why: string
}

/**
 * 0..1 for how far `v` is past `threshold` towards `full` (linear, clamped).
 * Works for either direction: full < threshold means "lower is stronger".
 */
export function excess(v: number, threshold: number, full: number): number {
  if (!Number.isFinite(v) || full === threshold) return 0
  const x = (v - threshold) / (full - threshold)
  return Math.min(1, Math.max(0, x))
}

/** Average of criterion scores as a whole 0-100. */
export function strengthOf(scores: number[]): number {
  if (!scores.length) return 0
  const m = scores.reduce((a, b) => a + b, 0) / scores.length
  return Math.round(Math.min(1, Math.max(0, m)) * 100)
}

const fin = (v: number) => Number.isFinite(v)
const sgn = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1) + '%'
const base = (c: CoinStats) => ({ symbol: c.symbol, base: c.base, price: c.price })
// The Bybit snapshot is "since this browser's snapshot (1-24h ago)", not a clean 24h: say so.
const oiFact = (c: CoinStats): Fact => ({ label: c.oiSource === 'Bybit snapshot' ? 'OI Δ (Bybit snapshot)' : 'OI 24h', value: c.oiChg24, unit: '%' })

export function scanSqueeze(c: CoinStats): Match | null {
  const r = R.squeeze
  if (!(fin(c.apr) && fin(c.oiChg24) && fin(c.chg24) && fin(c.rsi1h) && fin(c.rsi1hPrev))) return null
  if (!(c.apr < r.aprMax && c.oiChg24 > r.oiMin && c.chg24 > r.chgMin && c.rsi1h < r.rsiMax && c.rsi1h > c.rsi1hPrev)) return null
  return {
    ...base(c),
    scan: 'squeeze',
    direction: 'up',
    strength: strengthOf([
      excess(c.apr, r.aprMax, r.aprFull),
      excess(c.oiChg24, r.oiMin, r.oiFull),
      excess(c.chg24, r.chgMin, r.chgFull),
      excess(c.rsi1h, r.rsiMax, r.rsiFull),
    ]),
    facts: [
      { label: 'Funding APR', value: c.apr, unit: '%' },
      oiFact(c),
      { label: 'Price 24h', value: c.chg24, unit: '%' },
      { label: 'RSI 1h', value: c.rsi1h, unit: 'rsi' },
    ],
    why: `Shorts pay ${sgn(c.apr)} APR while OI grew ${sgn(c.oiChg24)} and price held (${sgn(c.chg24)}); RSI 1h ${c.rsi1h.toFixed(0)} turning up from ${c.rsi1hPrev.toFixed(0)}.`,
  }
}

export function scanFlush(c: CoinStats): Match | null {
  const r = R.flush
  const rsi = Math.max(fin(c.rsi1h) ? c.rsi1h : -Infinity, fin(c.rsi4h) ? c.rsi4h : -Infinity)
  if (!(fin(c.apr) && fin(c.oiChg24) && fin(c.chg24) && fin(rsi))) return null
  if (!(c.apr > r.aprMin && c.oiChg24 > r.oiMin && rsi > r.rsiMin && c.chg24 > r.chgMin)) return null
  const tf = fin(c.rsi1h) && c.rsi1h === rsi ? '1h' : '4h'
  return {
    ...base(c),
    scan: 'flush',
    direction: 'down',
    strength: strengthOf([
      excess(c.apr, r.aprMin, r.aprFull),
      excess(c.oiChg24, r.oiMin, r.oiFull),
      excess(rsi, r.rsiMin, r.rsiFull),
      excess(c.chg24, r.chgMin, r.chgFull),
    ]),
    facts: [
      { label: 'Funding APR', value: c.apr, unit: '%' },
      oiFact(c),
      { label: `RSI ${tf}`, value: rsi, unit: 'rsi' },
      { label: 'Price 24h', value: c.chg24, unit: '%' },
    ],
    why: `Longs pay ${sgn(c.apr)} APR, OI up ${sgn(c.oiChg24)}, price ${sgn(c.chg24)} in a day and RSI ${tf} at ${rsi.toFixed(0)}: stretched.`,
  }
}

export function scanOiDivergence(c: CoinStats): Match | null {
  const r = R.oiDiv
  if (!(fin(c.chg24) && fin(c.oiChg24))) return null
  if (!(Math.abs(c.chg24) >= r.priceMin && Math.abs(c.oiChg24) >= r.oiMin)) return null
  // The classic price × OI reading from the Derivatives section names the case.
  const regime = oiRegime(c.chg24, c.oiChg24)
  if (regime.key !== 'short-covering' && regime.key !== 'new-shorts') return null
  const weakRally = regime.key === 'short-covering'
  return {
    ...base(c),
    scan: 'oiDiv',
    // A rally without new money tends to fade; a drop with fresh shorts is pressure to the downside.
    direction: 'down',
    strength: strengthOf([excess(Math.abs(c.chg24), r.priceMin, r.priceFull), excess(Math.abs(c.oiChg24), r.oiMin, r.oiFull)]),
    facts: [
      { label: 'Price 24h', value: c.chg24, unit: '%' },
      oiFact(c),
    ],
    why: weakRally
      ? `Weak rally: price ${sgn(c.chg24)} while OI fell ${sgn(c.oiChg24)} — short covering, not new buyers.`
      : `Shorts building: price ${sgn(c.chg24)} while OI rose ${sgn(c.oiChg24)} — sellers are pressing.`,
  }
}

export function scanFundingFlip(c: CoinStats): Match | null {
  const r = R.flip
  const flipped = fin(c.apr) && fin(c.settledApr) && c.apr * c.settledApr < 0 && Math.abs(c.apr) >= r.flipMinApr
  const spread = fin(c.venueSpreadApr) && c.venueSpreadApr > r.spreadMin
  if (!flipped && !spread) return null
  const facts: Fact[] = []
  const why: string[] = []
  const scores: number[] = []
  if (flipped) {
    facts.push({ label: 'Predicted APR', value: c.apr, unit: '%' }, { label: 'Last settled APR', value: c.settledApr, unit: '%' })
    why.push(`Binance funding flipped from ${sgn(c.settledApr)} settled to ${sgn(c.apr)} predicted`)
    scores.push(excess(Math.abs(c.apr), r.flipMinApr, r.flipFullApr))
  }
  if (spread) {
    facts.push({ label: 'Venue spread APR', value: c.venueSpreadApr, unit: '%' })
    why.push(`venues disagree by ${c.venueSpreadApr.toFixed(1)}% APR (Binance / Bybit / Hyperliquid)`)
    scores.push(excess(c.venueSpreadApr, r.spreadMin, r.spreadFull))
  }
  return {
    ...base(c),
    scan: 'flip',
    direction: null,
    strength: strengthOf([Math.max(...scores)]),
    facts,
    why: why.join('; ') + '.',
  }
}

export function scanVolumeBreakout(c: CoinStats): Match | null {
  const r = R.volume
  if (!(fin(c.vol24) && fin(c.vol7dAvg) && c.vol7dAvg > 0 && fin(c.chg24))) return null
  const ratio = c.vol24 / c.vol7dAvg
  if (!(ratio > r.ratioMin && Math.abs(c.chg24) > r.chgMin)) return null
  return {
    ...base(c),
    scan: 'volume',
    direction: c.chg24 > 0 ? 'up' : 'down',
    strength: strengthOf([excess(ratio, r.ratioMin, r.ratioFull), excess(Math.abs(c.chg24), r.chgMin, r.chgFull)]),
    facts: [
      { label: 'Vol vs 7d avg', value: ratio, unit: '×', dp: 1 },
      { label: 'Price 24h', value: c.chg24, unit: '%' },
    ],
    why: `24h volume is ${ratio.toFixed(1)}× its 7-day daily average with price ${sgn(c.chg24)}.`,
  }
}

export function scanRsiConfluence(c: CoinStats): Match | null {
  const r = R.rsi
  if (!(fin(c.rsi1h) && fin(c.rsi4h))) return null
  const os = c.rsi1h < r.os && c.rsi4h < r.os
  const ob = c.rsi1h > r.ob && c.rsi4h > r.ob
  if (!os && !ob) return null
  const scores = os
    ? [excess(c.rsi1h, r.os, r.osFull), excess(c.rsi4h, r.os, r.osFull)]
    : [excess(c.rsi1h, r.ob, r.obFull), excess(c.rsi4h, r.ob, r.obFull)]
  return {
    ...base(c),
    scan: 'rsi',
    direction: os ? 'up' : 'down',
    strength: strengthOf(scores),
    facts: [
      { label: 'RSI 1h', value: c.rsi1h, unit: 'rsi' },
      { label: 'RSI 4h', value: c.rsi4h, unit: 'rsi' },
    ],
    why: `${os ? 'Oversold' : 'Overbought'} on both timeframes: RSI 1h ${c.rsi1h.toFixed(0)}, 4h ${c.rsi4h.toFixed(0)}.`,
  }
}

export const SCANNERS: Record<ScanId, (c: CoinStats) => Match | null> = {
  squeeze: scanSqueeze,
  flush: scanFlush,
  oiDiv: scanOiDivergence,
  flip: scanFundingFlip,
  volume: scanVolumeBreakout,
  rsi: scanRsiConfluence,
}

/** Every match across every coin, strongest first within each scan. */
export function runScans(stats: CoinStats[]): Match[] {
  const out: Match[] = []
  for (const id of SCAN_IDS) {
    const hits: Match[] = []
    for (const c of stats) {
      const m = SCANNERS[id](c)
      if (m) hits.push(m)
    }
    hits.sort((a, b) => b.strength - a.strength || a.base.localeCompare(b.base))
    out.push(...hits)
  }
  return out
}

/**
 * How worth a second look a coin is from the cheap bulk data alone (funding,
 * 24h change, RSI): the per-coin calls (OI history, daily klines, settled
 * funding) go only to the top `n` by this. Ties keep the volume order.
 */
export function interest(c: CoinStats): number {
  const parts = [
    fin(c.apr) ? Math.abs(c.apr) / 15 : 0,
    fin(c.chg24) ? Math.abs(c.chg24) / 5 : 0,
    fin(c.rsi1h) ? Math.abs(c.rsi1h - 50) / 20 : 0,
    fin(c.rsi4h) ? Math.abs(c.rsi4h - 50) / 20 : 0,
    fin(c.venueSpreadApr) ? c.venueSpreadApr / 25 : 0,
  ]
  return Math.max(...parts)
}

export function pickCandidates(stats: CoinStats[], n: number): CoinStats[] {
  return stats
    .map((c, i) => ({ c, i, s: interest(c) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, n)
    .map((x) => x.c)
}

/** A stats row with every optional input unknown; the fetcher fills what it gets. */
export function emptyStats(symbol: string, price: number, chg24: number, vol24: number, apr: number): CoinStats {
  return {
    symbol,
    base: symbol.replace(/USDT$/, ''),
    price,
    chg24,
    vol24,
    apr,
    settledApr: Number.NaN,
    venueSpreadApr: Number.NaN,
    oiChg24: Number.NaN,
    oiSource: null,
    rsi1h: Number.NaN,
    rsi1hPrev: Number.NaN,
    rsi4h: Number.NaN,
    vol7dAvg: Number.NaN,
  }
}

/** Average quote volume of the complete days in a daily klines answer (the last row is today, still forming). */
export function avgDailyQuoteVolume(raw: unknown, days = 7): number {
  if (!Array.isArray(raw) || raw.length < 2) return Number.NaN
  const closed = raw.slice(0, -1).slice(-days)
  const vols = closed.map((k) => (Array.isArray(k) ? Number(k[7]) : Number.NaN)).filter((v) => Number.isFinite(v) && v >= 0)
  if (vols.length < Math.min(days, 3)) return Number.NaN
  return vols.reduce((a, b) => a + b, 0) / vols.length
}

/**
 * % change of open interest in contracts (sumOpenInterest) from the first to
 * the last row of a Binance openInterestHist answer. Contracts, not USD value:
 * the USD figure rises with price even when no position is opened.
 */
export function oiHistChange(raw: unknown): number {
  if (!Array.isArray(raw) || raw.length < 2) return Number.NaN
  const vals = raw.map((r) => Number((r as { sumOpenInterest?: unknown } | null)?.sumOpenInterest)).filter((v) => Number.isFinite(v))
  if (vals.length < 2 || vals[0] <= 0) return Number.NaN
  return ((vals[vals.length - 1] - vals[0]) / vals[0]) * 100
}

/** Format a fact for the card. */
export function fmtFact(f: Fact): string {
  if (!Number.isFinite(f.value)) return '—'
  if (f.unit === 'rsi') return f.value.toFixed(0)
  if (f.unit === '×') return f.value.toFixed(f.dp ?? 1) + '×'
  if (f.unit === '%') return (f.value > 0 ? '+' : '') + f.value.toFixed(f.dp ?? 1) + '%'
  return f.value.toFixed(f.dp ?? 2)
}
