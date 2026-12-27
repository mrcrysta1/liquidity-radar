// Shared plumbing for the functions that stand between the browser and the
// Supabase REST API (api/bot-summary.mjs, api/whales.mjs).
//
// Why: the project is on Supabase's free tier (5 GB data-out a month) and the
// Self Learning tab and the BTC whale history read the same rows for every
// visitor straight from the database — until the project was restricted with
// HTTP 402 "exceed_egress_quota". Reading once here and letting Vercel's CDN
// (cache-control s-maxage / stale-while-revalidate) and a small in-memory LRU
// answer every repeat turns N visitors × M polls into about one upstream read
// per cache window.
//
// Pieces:
//   supaConfig()     URL + the key to read with (service role when set, else
//                    the public anon key the site is built with)
//   supaGet()        one REST read; counts bytes; a 402 becomes RestrictedError
//   supaPages()      every page of a query up to a cap (1000 rows a page)
//   createLru()      the per-instance cache, keyed by request
//   sendCached()     ETag / 304, cache-control, byte-accounting header + log
//   compactRows()    rounds numbers and drops nulls so the JSON stays small

export class RestrictedError extends Error {
  constructor(status) {
    super('supabase_restricted')
    this.name = 'RestrictedError'
    this.status = status
  }
}

export class UpstreamError extends Error {
  constructor(status) {
    super('upstream ' + status)
    this.name = 'UpstreamError'
    this.status = status
  }
}

/**
 * The database URL and the key to read with. The service-role key (server
 * only) sees every table; without it the anon key the website ships with is
 * used, which the SQL allow-lists (radar-worker/sql/013_bot_private.sql)
 * already limit to public rows. Null when nothing is configured.
 */
export function supaConfig(env = process.env) {
  const url = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.VITE_WHALE_DB_URL || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/rest\/v1$/, '')
  const service = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  const anon = String(env.VITE_SUPABASE_ANON_KEY || env.VITE_WHALE_DB_KEY || '').trim()
  const key = service || anon
  if (!key || !/^https?:\/\/[^/\s]+$/i.test(url)) return null
  return { url, key, role: service ? 'service' : 'anon' }
}

/** Supabase REST headers (legacy JWT keys go in Authorization too; sb_secret_ keys only in apikey). */
export function supaHeaders(key) {
  const h = { apikey: key, accept: 'application/json' }
  if (key.startsWith('eyJ')) h.authorization = 'Bearer ' + key
  return h
}

/**
 * One GET of `/rest/v1/<path>`: the parsed JSON, with the response size added
 * to `acc.bytes`. HTTP 402 (the egress quota) throws RestrictedError; any
 * other failure throws UpstreamError.
 */
export async function supaGet(cfg, path, acc, { timeoutMs = 12_000, fetchFn = fetch } = {}) {
  const r = await fetchFn(cfg.url + '/rest/v1/' + path, { headers: supaHeaders(cfg.key), signal: AbortSignal.timeout(timeoutMs) })
  if (r.status === 402) throw new RestrictedError(402)
  if (!r.ok) throw new UpstreamError(r.status)
  const text = await r.text()
  acc.bytes += Buffer.byteLength(text)
  acc.requests += 1
  return text ? JSON.parse(text) : []
}

/**
 * Every row of `path` (which must not carry limit/offset) a page at a time,
 * at most `maxRows` rows. Supabase answers 1000 rows a request at most.
 */
export async function supaPages(cfg, path, acc, maxRows, opts = {}) {
  const page = opts.page ?? 1000
  const out = []
  while (out.length < maxRows) {
    const want = Math.min(page, maxRows - out.length)
    const rows = await supaGet(cfg, `${path}&limit=${want}&offset=${out.length}`, acc, opts)
    if (!Array.isArray(rows)) break
    out.push(...rows)
    if (rows.length < want) break
  }
  return out
}

/** A fresh byte/request accumulator for one response. */
export const newAcc = () => ({ bytes: 0, requests: 0 })

/**
 * A tiny LRU of finished answers per function instance: entries younger than
 * their TTL are served without an upstream read (Vercel reuses warm
 * instances for minutes). `get` also dedupes requests in flight.
 */
export function createLru({ max = 64, now = Date.now } = {}) {
  const map = new Map()
  return {
    size: () => map.size,
    clear: () => map.clear(),
    /** The cached {body, etag, at, bytes} for key when still fresh, else null. */
    peek(key, ttlMs) {
      const e = map.get(key)
      if (!e) return null
      if (now() - e.at > ttlMs) {
        map.delete(key)
        return null
      }
      map.delete(key)
      map.set(key, e)
      return e
    },
    put(key, entry) {
      map.delete(key)
      map.set(key, { ...entry, at: now() })
      while (map.size > max) map.delete(map.keys().next().value)
    },
    /** One producer per key at a time: a second caller awaits the first. */
    async once(key, ttlMs, produce) {
      const hit = this.peek(key, ttlMs)
      if (hit) return { ...hit, cache: 'hit' }
      let p = inflight.get(key)
      if (!p) {
        p = produce().finally(() => inflight.delete(key))
        inflight.set(key, p)
      }
      const made = await p
      this.put(key, made)
      return { ...made, cache: 'miss' }
    },
  }
}
const inflight = new Map()

/** Weak ETag from the body (FNV-1a, enough to detect a change). */
export function etagOf(body) {
  let h = 0x811c9dc5
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return 'W/"' + body.length.toString(36) + '-' + h.toString(36) + '"'
}

const round = (n) => {
  if (!Number.isFinite(n) || Number.isInteger(n)) return n
  const a = Math.abs(n)
  // Prices and sizes keep 8 significant digits; ratios keep 6 decimals.
  if (a >= 1) return Math.round(n * 1e6) / 1e6
  return Number(n.toPrecision(6))
}

/** A value with every number inside it rounded (plain objects one level deep, e.g. a trade's features). */
const compactValue = (v) => {
  if (typeof v === 'number') return round(v)
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = {}
    for (const k of Object.keys(v)) if (v[k] != null) o[k] = typeof v[k] === 'number' ? round(v[k]) : v[k]
    return o
  }
  return v
}

/**
 * Rows made compact: numbers rounded, null / undefined fields dropped (the
 * readers treat a missing field as null), only `cols` kept when given.
 */
export function compactRows(rows, cols) {
  if (!Array.isArray(rows)) return []
  return rows.map((r) => {
    if (!r || typeof r !== 'object') return r
    const o = {}
    for (const k of cols || Object.keys(r)) {
      const v = r[k]
      if (v == null) continue
      o[k] = compactValue(v)
    }
    return o
  })
}

/** cache-control for `ttl` seconds at the CDN, stale-while-revalidate for `swr`. */
export const cacheHeader = (ttl, swr) => `public, s-maxage=${ttl}, stale-while-revalidate=${swr}`

/**
 * Sends a cached answer: 304 on a matching If-None-Match, otherwise the JSON
 * body with its ETag, the cache header, x-lr-upstream-bytes (bytes read from
 * Supabase to make this answer; 0 on an LRU hit) and one log line
 * {route, bytes, cache} for the byte accounting.
 */
export function sendCached(req, res, entry, { route, ttl, swr, log = console.log }) {
  const bytes = entry.cache === 'hit' ? 0 : entry.bytes || 0
  log(JSON.stringify({ route, bytes, cache: entry.cache, size: entry.body.length }))
  res.setHeader('cache-control', cacheHeader(ttl, swr))
  res.setHeader('etag', entry.etag)
  res.setHeader('x-lr-upstream-bytes', String(bytes))
  res.setHeader('x-lr-cache', entry.cache)
  res.setHeader('x-content-type-options', 'nosniff')
  const inm = req.headers?.['if-none-match']
  if (inm && String(inm).split(',').map((s) => s.trim()).includes(entry.etag)) {
    res.statusCode = 304
    res.end()
    return
  }
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.statusCode = 200
  res.end(entry.body)
}

/**
 * The error answer: a Supabase 402 is a 503 {reason:'supabase_restricted'}
 * so the browser shows "service unavailable" and backs off (retry-after)
 * instead of trying the database itself; anything else is a 502.
 */
export function sendFailure(res, e, route, log = console.log) {
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-type', 'application/json; charset=utf-8')
  if (e instanceof RestrictedError) {
    log(JSON.stringify({ route, bytes: 0, cache: 'miss', error: 'supabase_restricted' }))
    res.setHeader('retry-after', '300')
    res.statusCode = 503
    res.end(JSON.stringify({ error: 'unavailable', reason: 'supabase_restricted', message: 'The database is over its free-tier data quota. Please try again later.' }))
    return
  }
  log(JSON.stringify({ route, bytes: 0, cache: 'miss', error: e instanceof UpstreamError ? 'upstream ' + e.status : e?.name || 'error' }))
  res.statusCode = 502
  res.end(JSON.stringify({ error: 'upstream', message: 'Records could not be read.' }))
}

/** Clamp an integer query value. */
export function intParam(v, dflt, min, max) {
  const n = Number.parseInt(String(Array.isArray(v) ? v[0] : v ?? ''), 10)
  if (!Number.isFinite(n)) return dflt
  return Math.min(max, Math.max(min, n))
}

/** The request's query as plain strings (Vercel gives req.query; Node gives a URL). */
export function queryOf(req) {
  if (req.query && typeof req.query === 'object') return req.query
  try {
    return Object.fromEntries(new URL(req.url || '/', 'http://x').searchParams)
  } catch {
    return {}
  }
}
