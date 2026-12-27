// GET /api/whales?sym=BTCUSDT                       → { symbol, coverage }
// GET /api/whales?sym=BTCUSDT&from=<ms>&to=<ms>&min=<usd> → { orders, more }
//
// The whale history the collector (radar-worker) keeps in Supabase, read once
// here and cached by Vercel's CDN for a minute (stale-while-revalidate 5 min)
// plus an in-memory LRU, instead of every BTC chart visitor paging up to
// 60 × 1000 rows (≈ 7 MB) straight out of the database with the anon key.
//
// orders are compact arrays [a0, a1, t(ms), price, usd, qty, side, fills],
// oldest first, at most MAX_PAGES × 1000 rows a request; `more` says the range
// was not finished and the client should ask again from the last row's time.
// The client rounds `from`/`to` to the hour so visitors share cache entries
// (features/whales/whaleFlow.ts).
//
// Only the symbols the collector tracks (radar-worker/.env.example SYMBOLS)
// are served; others answer 404 without touching the database.
// Env: the same as api/bot-summary.mjs (service role when set, else the
// public anon key). Supabase 402 → 503 { reason: 'supabase_restricted' }.
import { appCors } from './_cors.mjs'
import { createLru, etagOf, intParam, newAcc, queryOf, sendCached, sendFailure, supaConfig, supaGet } from './_egress.mjs'

/** Markets the collector records (radar-worker/.env.example). */
export const TRACKED = ['BTCUSDT', 'PAXGUSDT']
export const MAX_PAGES = 10
const PAGE = 1000
const TTL = 60
const SWR = 300

const lru = createLru({ max: 48 })
/**
 * An order range is append-only history (the live stream covers the recent
 * edge), so it stays in the instance's memory for 10 min while the CDN entry
 * lives 60 s: a steady stream of visitors costs about six database reads an
 * hour per range, not sixty. The meta answer (the collector's heartbeat)
 * keeps the 60 s.
 */
export const LRU_ORDERS_MS = 10 * 60_000
export const clearCache = () => lru.clear()

const ms = (v) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/** The compact order row. */
export const packOrder = (r) => [Number(r.a0), Number(r.a1), Date.parse(r.t), Number(r.price), Math.round(Number(r.usd)), Number(r.qty), Number(r.side) > 0 ? 1 : -1, Number(r.fills) || 1]

/** Up to MAX_PAGES pages of whale_orders for the range; `more` when it stopped short. */
export async function readOrders(cfg, sym, from, to, min, acc, fetchFn) {
  const base =
    'whale_orders?symbol=eq.' +
    sym +
    '&t=gte.' +
    encodeURIComponent(new Date(from).toISOString()) +
    (to ? '&t=lt.' + encodeURIComponent(new Date(to).toISOString()) : '') +
    '&usd=gte.' +
    min +
    `&select=a0,a1,t,price,usd,qty,side,fills&order=t.asc&limit=${PAGE}&offset=`
  const orders = []
  let more = false
  for (let p = 0; p < MAX_PAGES; p++) {
    const rows = await supaGet(cfg, base + p * PAGE, acc, { fetchFn })
    for (const r of Array.isArray(rows) ? rows : []) orders.push(packOrder(r))
    if (!Array.isArray(rows) || rows.length < PAGE) break
    if (p === MAX_PAGES - 1) more = true
  }
  return { orders, more }
}

/** The symbol's floor / default threshold / heartbeat and its scanned ranges. */
export async function readMeta(cfg, sym, acc, fetchFn) {
  const [set, cov] = await Promise.all([
    supaGet(cfg, 'whale_symbols?symbol=eq.' + sym + '&select=floor,auto,updated', acc, { fetchFn }),
    supaGet(cfg, 'whale_coverage?symbol=eq.' + sym + '&select=a0,a1,t0,t1&order=a0&limit=1000', acc, { fetchFn }),
  ])
  const s = Array.isArray(set) && set[0] ? set[0] : null
  return {
    symbol: s ? { floor: Number(s.floor), auto: Number(s.auto), updated: Date.parse(s.updated) } : null,
    coverage: (Array.isArray(cov) ? cov : []).map((c) => [Number(c.a0), Number(c.a1), Date.parse(c.t0), Date.parse(c.t1)]),
  }
}

export default async function handler(req, res) {
  if (appCors(req, res)) return
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.end()
    return
  }
  const q = queryOf(req)
  const sym = String(q.sym || '').toUpperCase()
  res.setHeader('x-content-type-options', 'nosniff')
  if (!TRACKED.includes(sym)) {
    // Cacheable too: the list of tracked symbols does not change.
    res.setHeader('cache-control', 'public, s-maxage=3600, stale-while-revalidate=86400')
    res.statusCode = 404
    res.end(JSON.stringify({ error: 'untracked', tracked: TRACKED }))
    return
  }
  const cfg = supaConfig()
  if (!cfg) {
    res.setHeader('cache-control', 'no-store')
    res.statusCode = 503
    res.end(JSON.stringify({ error: 'not_configured' }))
    return
  }
  const from = ms(q.from)
  const to = ms(q.to)
  const min = intParam(q.min, 0, 0, 1e12)
  const route = from ? 'whales/orders' : 'whales/meta'
  const key = from ? `${sym}|${from}|${to || ''}|${min}` : sym
  try {
    const entry = await lru.once(key, from ? LRU_ORDERS_MS : TTL * 1000, async () => {
      const acc = newAcc()
      const data = from ? await readOrders(cfg, sym, from, to, min, acc) : await readMeta(cfg, sym, acc)
      const body = JSON.stringify({ sym, t: Date.now(), ...data })
      return { body, etag: etagOf(body), bytes: acc.bytes, requests: acc.requests }
    })
    sendCached(req, res, entry, { route, ttl: TTL, swr: SWR })
  } catch (e) {
    sendFailure(res, e, route)
  }
}
