// GET /api/hl-leaderboard → { leaderboardRows: [...] } (top wallets only)
//
// Hyperliquid's public leaderboard is one ~40 MB uncompressed JSON. A phone
// would spend a minute downloading it for the Whale Tracker's top 100, so
// this function fetches it server-side, keeps the wallets that traded this
// week, sorted by account value, and returns the top few hundred in the same
// shape. The CDN caches the answer for 5 minutes, so the upstream file is
// read at most a few times an hour whatever the traffic.
import { appCors } from './_cors.mjs'

const UPSTREAM = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard'
const KEEP = 300
const TIMEOUT_MS = 25_000

const num = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(v)
  return Number.isFinite(n) ? n : 0
}

/** Rows that traded this week, largest accounts first, at most `keep`. */
export function trimLeaderboard(raw, keep = KEEP) {
  const rows = Array.isArray(raw?.leaderboardRows) ? raw.leaderboardRows : []
  const weekVlm = (r) => {
    const w = Array.isArray(r?.windowPerformances) ? r.windowPerformances.find((x) => Array.isArray(x) && x[0] === 'week') : null
    return num(w?.[1]?.vlm)
  }
  return rows
    .filter((r) => r && typeof r.ethAddress === 'string' && weekVlm(r) > 0)
    .sort((a, b) => num(b.accountValue) - num(a.accountValue))
    .slice(0, keep)
}

export default async function handler(req, res) {
  if (appCors(req, res)) return
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.end()
    return
  }
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), TIMEOUT_MS)
  try {
    const r = await fetch(UPSTREAM, { signal: c.signal })
    if (!r.ok) throw new Error('upstream ' + r.status)
    const rows = trimLeaderboard(await r.json())
    if (!rows.length) throw new Error('empty leaderboard')
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'public, s-maxage=300, stale-while-revalidate=600')
    res.statusCode = 200
    res.end(JSON.stringify({ leaderboardRows: rows }))
  } catch (e) {
    res.setHeader('cache-control', 'no-store')
    res.statusCode = 502
    res.end(JSON.stringify({ error: String(e?.message || e) }))
  } finally {
    clearTimeout(t)
  }
}
