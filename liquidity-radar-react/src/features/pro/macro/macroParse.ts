// Pro Desk / Macro: turns the raw API answers into the small shapes the cards
// draw. Pure and defensive — a field that is missing or not a number is
// dropped rather than shown as 0, so the panel never invents a value.
import { changeOverDays, pctChange, supplyPct } from './macroMath'
import type { Point } from './macroMath'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
const usdOf = (v: unknown): number | null => (isObj(v) ? num(v.peggedUSD) : null)

// --- DefiLlama stablecoins ---------------------------------------------------

export type StableRow = {
  name: string
  symbol: string
  circ: number
  d1: number | null
  d7: number | null
  d30: number | null
}

/**
 * Top USD-pegged stablecoins by circulating supply. Only peggedUSD assets:
 * with includePrices=false their units are dollars, other pegs are not.
 */
export function parseStables(raw: unknown, top = 8): StableRow[] {
  const list = isObj(raw) && Array.isArray(raw.peggedAssets) ? raw.peggedAssets : []
  const rows: StableRow[] = []
  for (const a of list) {
    if (!isObj(a) || a.pegType !== 'peggedUSD') continue
    const circ = usdOf(a.circulating)
    if (circ == null || circ <= 0) continue
    rows.push({
      name: String(a.name ?? ''),
      symbol: String(a.symbol ?? ''),
      circ,
      d1: pctChange(circ, usdOf(a.circulatingPrevDay)),
      d7: pctChange(circ, usdOf(a.circulatingPrevWeek)),
      d30: pctChange(circ, usdOf(a.circulatingPrevMonth)),
    })
  }
  return rows.sort((x, y) => y.circ - x.circ).slice(0, top)
}

/**
 * Total stablecoin supply per day (all pegs, in USD) from stablecoincharts/all,
 * oldest first. `date` is unix seconds as a string.
 */
export function parseStableChart(raw: unknown): Point[] {
  if (!Array.isArray(raw)) return []
  const pts: Point[] = []
  for (const r of raw) {
    if (!isObj(r) || !isObj(r.totalCirculatingUSD)) continue
    const t = num(r.date)
    if (t == null) continue
    let v = 0
    for (const x of Object.values(r.totalCirculatingUSD)) v += num(x) ?? 0
    if (v > 0) pts.push({ t: t * 1000, v })
  }
  return pts.sort((a, b) => a.t - b.t)
}

export type StableSupply = {
  series: Point[]
  now: number
  chg30: ReturnType<typeof changeOverDays>
}

/** The last `days` of the supply series plus its 30-day change. */
export function stableSupply(all: Point[], days = 180): StableSupply | null {
  if (!all.length) return null
  const last = all[all.length - 1]
  const from = last.t - days * 86_400_000
  return { series: all.filter((p) => p.t >= from), now: last.v, chg30: changeOverDays(all, 30) }
}

// --- CoinGecko ---------------------------------------------------------------

export type TreasuryRow = {
  name: string
  symbol: string
  country: string
  btc: number
  usd: number | null
  pct: number
}
export type Treasuries = {
  totalBtc: number
  totalUsd: number | null
  pctSupply: number
  rows: TreasuryRow[]
}

export function parseTreasuries(raw: unknown, top = 10): Treasuries | null {
  if (!isObj(raw) || !Array.isArray(raw.companies)) return null
  const totalBtc = num(raw.total_holdings)
  if (totalBtc == null) return null
  const rows: TreasuryRow[] = []
  for (const c of raw.companies) {
    if (!isObj(c)) continue
    const btc = num(c.total_holdings)
    if (btc == null || btc <= 0) continue
    rows.push({
      name: String(c.name ?? ''),
      symbol: String(c.symbol ?? ''),
      country: String(c.country ?? ''),
      btc,
      usd: num(c.total_current_value_usd),
      pct: supplyPct(btc),
    })
  }
  rows.sort((a, b) => b.btc - a.btc)
  return {
    totalBtc,
    totalUsd: num(raw.total_value_usd),
    pctSupply: supplyPct(totalBtc),
    rows: rows.slice(0, top),
  }
}

export type GlobalMkt = {
  mcap: number
  chg24: number | null
  btcDom: number | null
  ethDom: number | null
  updated: number | null
}

export function parseGlobal(raw: unknown): GlobalMkt | null {
  const d = isObj(raw) && isObj(raw.data) ? raw.data : null
  if (!d || !isObj(d.total_market_cap)) return null
  const mcap = num(d.total_market_cap.usd)
  if (mcap == null) return null
  const dom = isObj(d.market_cap_percentage) ? d.market_cap_percentage : {}
  const upd = num(d.updated_at)
  return {
    mcap,
    chg24: num(d.market_cap_change_percentage_24h_usd),
    btcDom: num(dom.btc),
    ethDom: num(dom.eth),
    updated: upd == null ? null : upd * 1000,
  }
}

export type Sector = { name: string; mcap: number; chg24: number; vol: number | null }

/**
 * Top sectors by 24h market-cap change. Categories under `minMcap` are left
 * out: a $2M category moving 40% is noise, not a sector rotation.
 */
export function parseSectors(raw: unknown, top = 10, minMcap = 100e6): Sector[] {
  if (!Array.isArray(raw)) return []
  const out: Sector[] = []
  for (const c of raw) {
    if (!isObj(c)) continue
    const mcap = num(c.market_cap)
    const chg24 = num(c.market_cap_change_24h)
    if (mcap == null || chg24 == null || mcap < minMcap) continue
    out.push({ name: String(c.name ?? ''), mcap, chg24, vol: num(c.volume_24h) })
  }
  return out.sort((a, b) => b.chg24 - a.chg24).slice(0, top)
}

// --- DefiLlama DEX overview ----------------------------------------------------

export type DexVol = {
  total24h: number
  chg1d: number | null
  total7d: number | null
  chg7d: number | null
}

export function parseDex(raw: unknown): DexVol | null {
  if (!isObj(raw)) return null
  const total24h = num(raw.total24h)
  if (total24h == null) return null
  return {
    total24h,
    chg1d: num(raw.change_1d),
    total7d: num(raw.total7d),
    chg7d: num(raw.change_7dover7d),
  }
}

// --- Spot tickers ----------------------------------------------------------------

/** Coinbase /ticker and Binance /ticker/price both carry `price` as a string. */
export function parsePrice(raw: unknown): number | null {
  if (!isObj(raw)) return null
  const p = num(raw.price)
  return p != null && p > 0 ? p : null
}
