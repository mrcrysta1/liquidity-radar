// Pure logic for the Pro Desk Perp Screener: parse each venue's bulk answer,
// merge them into one row per Binance USDT perpetual, and sort / filter /
// page the result. No fetching here, so all of it is unit-tested.

const num = (v: unknown): number => {
  if (v === '' || v == null) return Number.NaN
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

const list = (raw: unknown): Array<Record<string, unknown>> =>
  Array.isArray(raw) ? (raw.filter((r) => r && typeof r === 'object') as Array<Record<string, unknown>>) : []

// ---------------------------------------------------------------------------
// Funding and basis

/** Binance's default funding interval; /fapi/v1/fundingInfo lists only the exceptions. */
export const DEFAULT_INTERVAL_H = 8

/** One settlement's rate (fraction) as % per 8h, so 4h and 8h coins compare. */
export function rate8hPct(rate: number, intervalH: number): number {
  return rate * 100 * (8 / intervalH)
}

/** Simple (non-compounded) APR %: rate × settlements per year. */
export function aprPct(rate: number, intervalH: number): number {
  return rate * 100 * (24 / intervalH) * 365
}

/** Perp premium over spot index, in %. */
export function basisPct(mark: number, index: number): number {
  return index > 0 && Number.isFinite(mark) ? ((mark - index) / index) * 100 : Number.NaN
}

/** |APR| beyond this counts as "extreme" funding. */
export const EXTREME_APR = 30

// ---------------------------------------------------------------------------
// Parsers: one per bulk endpoint, keyed by exchange symbol

export type Premium = { mark: number; index: number; rate: number; next: number }

/** /fapi/v1/premiumIndex (no symbol): mark, index, predicted funding, next settlement. */
export function parsePremium(raw: unknown): Map<string, Premium> {
  const out = new Map<string, Premium>()
  for (const r of list(raw)) {
    if (typeof r.symbol !== 'string') continue
    out.set(r.symbol, { mark: num(r.markPrice), index: num(r.indexPrice), rate: num(r.lastFundingRate), next: num(r.nextFundingTime) })
  }
  return out
}

export type Ticker24 = { last: number; chg24: number; vol24: number }

/** /fapi/v1/ticker/24hr (no symbol): last price, 24h %, 24h quote volume (USDT). */
export function parseTicker24(raw: unknown): Map<string, Ticker24> {
  const out = new Map<string, Ticker24>()
  for (const r of list(raw)) {
    if (typeof r.symbol !== 'string') continue
    out.set(r.symbol, { last: num(r.lastPrice), chg24: num(r.priceChangePercent), vol24: num(r.quoteVolume) })
  }
  return out
}

/** /fapi/v1/fundingInfo: symbols whose funding interval differs from 8h. */
export function parseFundingInfo(raw: unknown): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of list(raw)) {
    const h = num(r.fundingIntervalHours)
    if (typeof r.symbol === 'string' && h > 0) out.set(r.symbol, h)
  }
  return out
}

export type BybitTick = { oiUsd: number; chg1h: number; turnover24: number }

/**
 * Bybit /v5/market/tickers?category=linear. Bybit's `openInterest` counts
 * both sides; `singleOpenInterestValue` (one side) is what Binance and
 * Hyperliquid report, so it is preferred and `openInterestValue` is the
 * fallback when the single field is missing.
 */
export function parseBybit(raw: unknown): Map<string, BybitTick> {
  const out = new Map<string, BybitTick>()
  const rows = list((raw as { result?: { list?: unknown } } | null)?.result?.list)
  for (const r of rows) {
    if (typeof r.symbol !== 'string') continue
    const single = num(r.singleOpenInterestValue)
    const last = num(r.lastPrice)
    const prev1h = num(r.prevPrice1h)
    out.set(r.symbol, {
      oiUsd: Number.isFinite(single) ? single : num(r.openInterestValue),
      chg1h: prev1h > 0 && Number.isFinite(last) ? ((last - prev1h) / prev1h) * 100 : Number.NaN,
      turnover24: num(r.turnover24h),
    })
  }
  return out
}

/**
 * Contract size prefixes/suffixes differ by venue: Binance 1000PEPE / 1MBABYDOGE,
 * Bybit 10000SATS / SHIB1000, Hyperliquid kPEPE. Stripping them gives a key
 * that matches the same coin everywhere. USD OI and % changes do not depend
 * on contract size, so matching this way is safe for every column we show.
 */
export function normBase(symbol: string): string {
  return symbol
    .replace(/USDT$/, '')
    .replace(/^(?:10+|1M|k)(?=[A-Z])/, '')
    .replace(/(?<=[A-Z])10+$/, '')
}

/** Hyperliquid metaAndAssetCtxs → USD open interest (coins × mark), keyed by HL name + "USDT". */
export function parseHl(raw: unknown): Map<string, number> {
  const out = new Map<string, number>()
  if (!Array.isArray(raw) || raw.length < 2) return out
  const universe = list((raw[0] as { universe?: unknown } | null)?.universe)
  const ctxs = list(raw[1])
  universe.forEach((u, i) => {
    if (typeof u.name !== 'string' || u.isDelisted) return
    const c = ctxs[i]
    if (!c) return
    const usd = num(c.openInterest) * num(c.markPx)
    if (Number.isFinite(usd)) out.set(u.name + 'USDT', usd)
  })
  return out
}

/**
 * Finds a venue's entry for a Binance symbol: exact symbol first, then the
 * size-normalised key, but only when that key names one contract on both
 * sides (Binance lists CAT and 1000CAT as different coins).
 */
export function venueLookup<T>(venue: Map<string, T>, binanceSymbols: Iterable<string>): (symbol: string) => T | undefined {
  const count = (keys: Iterable<string>) => {
    const m = new Map<string, number>()
    for (const k of keys) {
      const n = normBase(k)
      m.set(n, (m.get(n) ?? 0) + 1)
    }
    return m
  }
  const binCount = count(binanceSymbols)
  const venCount = count(venue.keys())
  const byNorm = new Map<string, T>()
  for (const [k, v] of venue) if (venCount.get(normBase(k)) === 1) byNorm.set(normBase(k), v)
  return (symbol) => {
    const exact = venue.get(symbol)
    if (exact !== undefined) return exact
    const key = normBase(symbol)
    return binCount.get(key) === 1 ? byNorm.get(key) : undefined
  }
}

// ---------------------------------------------------------------------------
// Merge

export type PerpRow = {
  symbol: string
  /** Symbol without the USDT quote, for display and search. */
  base: string
  price: number
  /** Bybit last vs its price one hour ago (Binance has no bulk 1h change). */
  chg1h: number
  chg24: number
  /** Binance 24h quote volume, USDT. */
  vol24: number
  /** Predicted funding normalised to % per 8h. */
  fund8h: number
  apr: number
  intervalH: number
  /** Next funding settlement, ms epoch (NaN if unknown). */
  nextFunding: number
  bybitOi: number
  hlOi: number
  /** Bybit OI USD % change since the snapshot in `OiBaseline` (NaN without one). */
  oiChg: number
  basis: number
  /** Bybit 24h turnover ÷ Bybit OI — same venue on both sides. */
  volOi: number
}

export type Sources = {
  /** Allowed symbols (crypto USDT perps); null = filter unavailable, take all USDT symbols. */
  universe: Set<string> | null
  premium: Map<string, Premium>
  ticker: Map<string, Ticker24>
  intervals: Map<string, number>
  bybit: Map<string, BybitTick>
  hl: Map<string, number>
}

/** One row per Binance USDT perpetual that has a 24h ticker. Missing venue data stays NaN. */
export function mergeRows(s: Sources, baseline: Map<string, number> | null = null): PerpRow[] {
  const out: PerpRow[] = []
  const syms = [...s.ticker.keys()].filter((k) => k.endsWith('USDT') && (!s.universe || s.universe.has(k)))
  const bybitOf = venueLookup(s.bybit, syms)
  const hlOf = venueLookup(s.hl, syms)
  for (const symbol of syms) {
    const t = s.ticker.get(symbol) as Ticker24
    const p = s.premium.get(symbol)
    const by = bybitOf(symbol)
    const intervalH = s.intervals.get(symbol) ?? DEFAULT_INTERVAL_H
    const rate = p ? p.rate : Number.NaN
    const bybitOi = by ? by.oiUsd : Number.NaN
    const prev = baseline?.get(symbol)
    out.push({
      symbol,
      base: symbol.slice(0, -4),
      price: Number.isFinite(t.last) ? t.last : (p?.mark ?? Number.NaN),
      chg1h: by ? by.chg1h : Number.NaN,
      chg24: t.chg24,
      vol24: t.vol24,
      fund8h: rate8hPct(rate, intervalH),
      apr: aprPct(rate, intervalH),
      intervalH,
      nextFunding: p ? p.next : Number.NaN,
      bybitOi,
      hlOi: hlOf(symbol) ?? Number.NaN,
      oiChg: pctChange(prev, bybitOi),
      basis: p ? basisPct(p.mark, p.index) : Number.NaN,
      volOi: by && by.oiUsd > 0 ? by.turnover24 / by.oiUsd : Number.NaN,
    })
  }
  return out
}

export function pctChange(prev: number | undefined, cur: number): number {
  return prev != null && prev > 0 && Number.isFinite(cur) ? ((cur - prev) / prev) * 100 : Number.NaN
}

// ---------------------------------------------------------------------------
// OI snapshots (persisted by the caller). Bybit only gives current OI, so
// change is measured against an older snapshot this browser saved.

export type OiSnapshot = { t: number; oi: Record<string, number> }

const HOUR = 3_600_000
/** Save at most one snapshot per hour and keep 25h of them. */
export const SNAP_EVERY_MS = HOUR
export const SNAP_KEEP_MS = 25 * HOUR
export const MIN_BASELINE_MS = HOUR

/** Adds `cur` if the newest snapshot is an hour old (or none), and drops ones older than 25h. */
export function addSnapshot(snaps: OiSnapshot[], cur: OiSnapshot): OiSnapshot[] {
  const kept = snaps.filter((s) => cur.t - s.t <= SNAP_KEEP_MS && s.t < cur.t).sort((a, b) => a.t - b.t)
  const newest = kept[kept.length - 1]
  if (!newest || cur.t - newest.t >= SNAP_EVERY_MS) kept.push(cur)
  return kept
}

/**
 * Baseline for the change column: the oldest snapshot within 24h that is at
 * least an hour old — as close to a 24h change as this browser has seen.
 */
export function pickBaseline(snaps: OiSnapshot[], now: number): OiSnapshot | null {
  let best: OiSnapshot | null = null
  for (const s of snaps) {
    const age = now - s.t
    if (age < MIN_BASELINE_MS || age > 24 * HOUR + 10 * 60_000) continue
    if (!best || s.t < best.t) best = s
  }
  return best
}

/** Bybit OI per symbol, rounded to whole dollars to keep localStorage small. */
export function snapshotOf(rows: PerpRow[], t: number): OiSnapshot {
  const oi: Record<string, number> = {}
  for (const r of rows) if (Number.isFinite(r.bybitOi) && r.bybitOi > 0) oi[r.symbol] = Math.round(r.bybitOi)
  return { t, oi }
}

// ---------------------------------------------------------------------------
// Sort / filter / presets / paging

export type SortKey =
  | 'symbol'
  | 'price'
  | 'chg1h'
  | 'chg24'
  | 'absChg24'
  | 'vol24'
  | 'fund8h'
  | 'apr'
  | 'nextFunding'
  | 'bybitOi'
  | 'hlOi'
  | 'oiChg'
  | 'basis'
  | 'volOi'

export type Sort = { key: SortKey; dir: 'asc' | 'desc' }

const sortVal = (r: PerpRow, k: SortKey): number | string =>
  k === 'symbol' ? r.base : k === 'absChg24' ? Math.abs(r.chg24) : r[k]

/** Stable sort; rows with no value (NaN) always go last, whichever the direction. */
export function sortRows(rows: PerpRow[], s: Sort): PerpRow[] {
  const sign = s.dir === 'asc' ? 1 : -1
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const va = sortVal(a.r, s.key)
      const vb = sortVal(b.r, s.key)
      if (typeof va === 'string' && typeof vb === 'string') return sign * va.localeCompare(vb) || a.i - b.i
      const na = Number.isNaN(va as number)
      const nb = Number.isNaN(vb as number)
      if (na || nb) return na === nb ? a.i - b.i : na ? 1 : -1
      return sign * ((va as number) - (vb as number)) || a.i - b.i
    })
    .map((x) => x.r)
}

export type FundingFilter = 'all' | 'pos' | 'neg' | 'extreme'

export type Filter = { q: string; minVol: number; funding: FundingFilter }

export function filterRows(rows: PerpRow[], f: Filter): PerpRow[] {
  const q = f.q.trim().toUpperCase()
  return rows.filter((r) => {
    if (q && !r.base.includes(q)) return false
    if (f.minVol > 0 && !(r.vol24 >= f.minVol)) return false
    if (f.funding === 'pos' && !(r.apr > 0)) return false
    if (f.funding === 'neg' && !(r.apr < 0)) return false
    if (f.funding === 'extreme' && !(Math.abs(r.apr) > EXTREME_APR)) return false
    return true
  })
}

export type PresetId = 'longs' | 'shorts' | 'volume' | 'movers' | 'basis'

export const PRESETS: { id: PresetId; label: string; sort: Sort }[] = [
  { id: 'longs', label: 'Most crowded longs', sort: { key: 'apr', dir: 'desc' } },
  { id: 'shorts', label: 'Most crowded shorts', sort: { key: 'apr', dir: 'asc' } },
  { id: 'volume', label: 'Top volume', sort: { key: 'vol24', dir: 'desc' } },
  { id: 'movers', label: 'Biggest movers', sort: { key: 'absChg24', dir: 'desc' } },
  { id: 'basis', label: 'Highest basis', sort: { key: 'basis', dir: 'desc' } },
]

export const PAGE_SIZE = 50

export function pageCount(n: number, size = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(n / size))
}

export function pageOf<T>(rows: T[], page: number, size = PAGE_SIZE): T[] {
  const p = Math.min(Math.max(0, page), pageCount(rows.length, size) - 1)
  return rows.slice(p * size, p * size + size)
}

// ---------------------------------------------------------------------------
// Formatting

/** Price with sensible decimals for anything from BTC to sub-cent coins. */
export function fmtPrice(v: number): string {
  if (!Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  const dp = a >= 1000 ? 1 : a >= 1 ? 3 : a >= 0.01 ? 5 : 8
  return v.toFixed(dp)
}

/** Countdown "h:mm:ss" until `t`; "—" if unknown, "0:00:00" once past. */
export function fmtCountdown(t: number, now: number): string {
  if (!Number.isFinite(t)) return '—'
  const s = Math.max(0, Math.floor((t - now) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}
