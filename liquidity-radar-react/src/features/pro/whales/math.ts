// Pure parsing, aggregation and formatting for the Hyperliquid whale tracker.
// Everything here takes plain JSON in and returns plain values out, so it can
// be tested without a network. All amounts are USD (Hyperliquid settles in
// USDC); sizes are in coin units.

export type PerfWindow = 'day' | 'week' | 'month' | 'allTime'

export type LeaderRow = {
  address: string
  name: string | null
  accountValue: number
  pnl: Record<PerfWindow, number>
  roi: Record<PerfWindow, number>
  vlm: Record<PerfWindow, number>
}

export type Position = {
  coin: string
  side: 'long' | 'short'
  size: number // absolute coin units
  notional: number // USD at mark
  entry: number
  mark: number // derived: notional / size (Hyperliquid sends no mark here)
  liq: number | null // null = no liquidation price (well collateralised)
  leverage: number
  levType: string
  upnl: number
  margin: number
}

export type Account = {
  accountValue: number // perp account value, USD
  marginUsed: number
  notional: number
  withdrawable: number
  positions: Position[]
  time: number
}

export type Fill = {
  coin: string
  px: number
  size: number
  side: 'buy' | 'sell'
  dir: string
  closedPnl: number
  fee: number
  time: number
  hash: string
}

export type CoinBias = {
  coin: string
  long: number // USD notional
  short: number
  net: number // long - short
  bias: number // net / (long + short), -1..1
  whales: number // wallets with any position in the coin
}

export type WhalePosition = Position & { address: string }

const WINDOWS: PerfWindow[] = ['day', 'week', 'month', 'allTime']

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}

const numOrNull = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

const ADDR_RE = /^0x[0-9a-fA-F]{40}$/

export const isAddress = (s: string): boolean => ADDR_RE.test(s.trim())

/** Lower-cased, trimmed address, or null when it is not a 0x address. */
export const normAddress = (s: string): string | null => (isAddress(s) ? s.trim().toLowerCase() : null)

const zeroWin = (): Record<PerfWindow, number> => ({ day: 0, week: 0, month: 0, allTime: 0 })

/**
 * The stats-data leaderboard is ~40 MB with ~50k wallets. Keep the top `n` by
 * account value, but only wallets that traded in the last week: the biggest
 * balances overall are mostly vaults and spot holders with no perp positions,
 * which would make the tracker an empty list.
 */
export function parseLeaderboard(raw: unknown, n = 100): LeaderRow[] {
  const rows = (raw as { leaderboardRows?: unknown })?.leaderboardRows
  if (!Array.isArray(rows)) return []
  const out: LeaderRow[] = []
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const address = typeof o.ethAddress === 'string' ? normAddress(o.ethAddress) : null
    if (!address) continue
    const pnl = zeroWin()
    const roi = zeroWin()
    const vlm = zeroWin()
    if (Array.isArray(o.windowPerformances)) {
      for (const w of o.windowPerformances) {
        if (!Array.isArray(w) || !WINDOWS.includes(w[0])) continue
        const p = (w[1] ?? {}) as Record<string, unknown>
        pnl[w[0] as PerfWindow] = num(p.pnl)
        roi[w[0] as PerfWindow] = num(p.roi)
        vlm[w[0] as PerfWindow] = num(p.vlm)
      }
    }
    if (vlm.week <= 0) continue
    out.push({
      address,
      name: typeof o.displayName === 'string' && o.displayName ? o.displayName : null,
      accountValue: num(o.accountValue),
      pnl,
      roi,
      vlm,
    })
  }
  out.sort((a, b) => b.accountValue - a.accountValue)
  return out.slice(0, n)
}

/** Parse an info `clearinghouseState` answer. Null when the shape is wrong. */
export function parseAccount(raw: unknown): Account | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const ms = o.marginSummary as Record<string, unknown> | undefined
  if (!ms || !Array.isArray(o.assetPositions)) return null
  const positions: Position[] = []
  for (const ap of o.assetPositions) {
    const p = (ap as { position?: Record<string, unknown> })?.position
    if (!p || typeof p.coin !== 'string') continue
    const szi = num(p.szi)
    if (szi === 0) continue
    const size = Math.abs(szi)
    const notional = Math.abs(num(p.positionValue))
    const lev = (p.leverage ?? {}) as Record<string, unknown>
    positions.push({
      coin: p.coin,
      side: szi > 0 ? 'long' : 'short',
      size,
      notional,
      entry: num(p.entryPx),
      mark: notional / size,
      liq: numOrNull(p.liquidationPx),
      leverage: num(lev.value),
      levType: typeof lev.type === 'string' ? lev.type : '',
      upnl: num(p.unrealizedPnl),
      margin: num(p.marginUsed),
    })
  }
  positions.sort((a, b) => b.notional - a.notional)
  return {
    accountValue: num(ms.accountValue),
    marginUsed: num(ms.totalMarginUsed),
    notional: num(ms.totalNtlPos),
    withdrawable: num(o.withdrawable),
    positions,
    time: num(o.time),
  }
}

/** Parse an info `userFills` answer, newest first, capped at `n`. */
export function parseFills(raw: unknown, n = 20): Fill[] {
  if (!Array.isArray(raw)) return []
  const out: Fill[] = []
  for (const f of raw) {
    if (!f || typeof f !== 'object') continue
    const o = f as Record<string, unknown>
    if (typeof o.coin !== 'string') continue
    out.push({
      coin: o.coin,
      px: num(o.px),
      size: num(o.sz),
      side: o.side === 'B' ? 'buy' : 'sell',
      dir: typeof o.dir === 'string' ? o.dir : '',
      closedPnl: num(o.closedPnl),
      fee: num(o.fee),
      time: num(o.time),
      hash: typeof o.hash === 'string' ? o.hash : '',
    })
  }
  out.sort((a, b) => b.time - a.time)
  return out.slice(0, n)
}

/** Sum long vs short notional per coin across wallets, biggest gross first. */
export function aggregateByCoin(books: { address: string; positions: Position[] }[]): CoinBias[] {
  const m = new Map<string, { long: number; short: number; who: Set<string> }>()
  for (const b of books) {
    for (const p of b.positions) {
      let e = m.get(p.coin)
      if (!e) m.set(p.coin, (e = { long: 0, short: 0, who: new Set() }))
      if (p.side === 'long') e.long += p.notional
      else e.short += p.notional
      e.who.add(b.address)
    }
  }
  const out: CoinBias[] = []
  for (const [coin, e] of m) {
    const gross = e.long + e.short
    out.push({
      coin,
      long: e.long,
      short: e.short,
      net: e.long - e.short,
      bias: gross > 0 ? (e.long - e.short) / gross : 0,
      whales: e.who.size,
    })
  }
  out.sort((a, b) => b.long + b.short - (a.long + a.short))
  return out
}

/**
 * Distance from mark to liquidation as a fraction of mark, signed so that a
 * positive value means the position is still safe (longs liquidate below,
 * shorts above). Null when there is no liquidation price.
 */
export function liqDistance(p: Pick<Position, 'side' | 'mark' | 'liq'>): number | null {
  if (p.liq == null || p.liq <= 0 || !(p.mark > 0)) return null
  return p.side === 'long' ? (p.mark - p.liq) / p.mark : (p.liq - p.mark) / p.mark
}

/** Whale positions whose liquidation price is within `pct` (0.05 = 5%) of mark, closest first. */
export function nearLiquidation(
  books: { address: string; positions: Position[] }[],
  pct = 0.05,
): (WhalePosition & { dist: number })[] {
  const out: (WhalePosition & { dist: number })[] = []
  for (const b of books) {
    for (const p of b.positions) {
      const d = liqDistance(p)
      if (d != null && d <= pct) out.push({ ...p, address: b.address, dist: d })
    }
  }
  out.sort((a, b) => a.dist - b.dist)
  return out
}

// --- formatting -------------------------------------------------------

export const shortAddr = (a: string): string => (a.length > 12 ? a.slice(0, 6) + '…' + a.slice(-4) : a)

/** Compact USD: $1.23B, $45.6M, $789K, $12.34. Sign kept in front of the $. */
export function fmtUsd(v: number | null | undefined, signed = false): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  const sign = v < 0 ? '-' : signed && v > 0 ? '+' : ''
  let body: string
  if (a >= 1e9) body = (a / 1e9).toFixed(2) + 'B'
  else if (a >= 1e6) body = (a / 1e6).toFixed(2) + 'M'
  else if (a >= 1e3) body = (a / 1e3).toFixed(1) + 'K'
  else body = a.toFixed(2)
  return sign + '$' + body
}

/** Fraction to percent: 0.0123 -> "1.23%". */
export function fmtPct(v: number | null | undefined, signed = false): string {
  if (v == null || !Number.isFinite(v)) return '—'
  const s = (v * 100).toFixed(2) + '%'
  return signed && v > 0 ? '+' + s : s
}

/** Price with sensible precision for anything from BTC to sub-cent coins. */
export function fmtPx(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v === 0) return '—'
  const a = Math.abs(v)
  const d = a >= 1000 ? 1 : a >= 1 ? 3 : a >= 0.01 ? 5 : 7
  return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d })
}

/** Coin size: up to 4 decimals, thousands separated. */
export function fmtSize(v: number): string {
  if (!Number.isFinite(v)) return '—'
  return v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 2 : 4 })
}
