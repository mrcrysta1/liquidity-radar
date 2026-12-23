// Hyperliquid fetchers for the whale tracker. Both hosts are free, keyless
// and send CORS headers (Access-Control-Allow-Origin: *).
//  - stats-data leaderboard: one static ~40 MB JSON (no gzip), so it is
//    fetched at most once per 5 minutes and only the top rows are kept.
//  - api.hyperliquid.xyz/info: POST, weight-limited per IP (1200/min;
//    clearinghouseState costs 2), so the 30-wallet sweep runs one call at a
//    time with a gap and is cached for 2 minutes.
import { jget } from '../../../api/client'
import { aggregateByCoin, nearLiquidation, parseAccount, parseFills, parseLeaderboard } from './math'
import type { Account, CoinBias, Fill, LeaderRow, Position } from './math'

export const LEADERBOARD_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard'
const PROXY_BASE: string = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PROXY_BASE ?? ''
const LEADERBOARD_PROXY = PROXY_BASE + '/api/hl-leaderboard'
export const INFO_URL = 'https://api.hyperliquid.xyz/info'
export const LEADERBOARD_TTL_MS = 5 * 60_000
export const SWEEP_TTL_MS = 2 * 60_000
export const SWEEP_WALLETS = 30
const SWEEP_GAP_MS = 250

let lbCache: { at: number; rows: LeaderRow[] } | null = null
let lbInflight: Promise<LeaderRow[]> | null = null

/** Top 100 recently active wallets by account value, cached 5 minutes. */
export function fetchLeaderboard(force = false): Promise<{ at: number; rows: LeaderRow[] }> {
  if (!force && lbCache && Date.now() - lbCache.at < LEADERBOARD_TTL_MS) return Promise.resolve(lbCache)
  if (!lbInflight) {
    // 40 MB takes a while on a slow line; the default 12 s timeout would
    // abort it every time.
    // The app's own /api/hl-leaderboard serves a trimmed, CDN-cached copy
    // (a few hundred KB); the raw file is the fallback when that route is
    // missing (plain vite dev) or down.
    lbInflight = jget(LEADERBOARD_PROXY, 20_000)
      .catch(() => jget(LEADERBOARD_URL, 120_000))
      .then((raw) => {
        const rows = parseLeaderboard(raw, 100)
        if (!rows.length) throw new Error('empty leaderboard')
        lbCache = { at: Date.now(), rows }
        return rows
      })
      .finally(() => {
        lbInflight = null
      })
  }
  return lbInflight.then(() => lbCache!)
}

async function info(body: object, timeout = 12_000): Promise<unknown> {
  const c = new AbortController()
  const h = setTimeout(() => c.abort(), timeout)
  try {
    const r = await fetch(INFO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: c.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.json()
  } finally {
    clearTimeout(h)
  }
}

export async function fetchAccount(address: string): Promise<Account> {
  const a = parseAccount(await info({ type: 'clearinghouseState', user: address }))
  if (!a) throw new Error('bad clearinghouseState')
  return a
}

export async function fetchFills(address: string, n = 20): Promise<Fill[]> {
  return parseFills(await info({ type: 'userFills', user: address }), n)
}

export type Sweep = {
  at: number
  wallets: number // how many accounts answered
  asked: number
  byCoin: CoinBias[]
  nearLiq: ReturnType<typeof nearLiquidation>
}

let sweepCache: { key: string; sweep: Sweep } | null = null
let sweepInflight: { key: string; p: Promise<Sweep> } | null = null

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Read the open positions of the given wallets one after another and sum them
 * per coin. Cached 2 minutes per wallet list. A wallet that fails is skipped
 * (counted in `asked` but not `wallets`) rather than failing the whole sweep.
 */
export function fetchSweep(addresses: string[], onProgress?: (done: number, total: number) => void): Promise<Sweep> {
  const list = addresses.slice(0, SWEEP_WALLETS)
  const key = list.join(',')
  if (sweepCache && sweepCache.key === key && Date.now() - sweepCache.sweep.at < SWEEP_TTL_MS)
    return Promise.resolve(sweepCache.sweep)
  if (sweepInflight && sweepInflight.key === key) return sweepInflight.p
  const p = (async () => {
    const books: { address: string; positions: Position[] }[] = []
    for (let i = 0; i < list.length; i++) {
      if (i) await wait(SWEEP_GAP_MS)
      try {
        const a = await fetchAccount(list[i])
        books.push({ address: list[i], positions: a.positions })
      } catch {
        /* one wallet failing should not sink the sweep */
      }
      onProgress?.(i + 1, list.length)
    }
    if (!books.length) throw new Error('no wallet answered')
    const sweep: Sweep = {
      at: Date.now(),
      wallets: books.length,
      asked: list.length,
      byCoin: aggregateByCoin(books),
      nearLiq: nearLiquidation(books, 0.05),
    }
    sweepCache = { key, sweep }
    return sweep
  })().finally(() => {
    if (sweepInflight?.p === p) sweepInflight = null
  })
  sweepInflight = { key, p }
  return p
}

// --- watch list (per browser) -------------------------------------------

const WATCH_KEY = 'lr.pro.whales.watch'

export function loadWatch(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(WATCH_KEY) || '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function saveWatch(list: string[]): void {
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(list))
  } catch {
    /* storage blocked: the list just won't survive a reload */
  }
}
