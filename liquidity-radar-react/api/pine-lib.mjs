// GET /api/pine-lib?path=Author/Library/Version — the source of an
// open-source TradingView Pine library, for scripts that
// `import Author/Library/Version as alias` (see
// src/features/charts/pine/link.ts). Browsers cannot read TradingView's
// endpoints (no CORS), so this function looks the library up and returns
// { path, source, id, version }.
//
// Only the two TradingView hosts below are ever fetched, the path is checked
// against a strict pattern, and a library version never changes, so answers
// are cached for a day at the edge. Closed-source (protected) libraries are
// refused by TradingView itself; that comes back as a 403 with a message the
// chart shows as the script's error. Every error body says what to do next
// and carries `retry: true` when trying again may help (the editor shows a
// Retry action for those).
//
// Time: each TradingView request gets its own timeout and the whole lookup
// a larger budget, so a prolific author's eight list pages no longer eat the
// time the source fetch needs. An author's library list is cached per
// instance for a while (the list changes rarely; the source never).
import { clientIp, createRateLimiter, requestAllowed } from './chat.mjs'
import { appCors } from './_cors.mjs'
import { createLru } from './fetch.mjs'

export const PATH_RE = /^[A-Za-z0-9_]{1,64}\/[A-Za-z0-9_]{1,64}\/\d{1,4}$/
const LIST_URL = 'https://www.tradingview.com/api/v1/scripts/'
const SEARCH_URL = 'https://www.tradingview.com/pubscripts-suggest-json/'
const SOURCE_URL = 'https://pine-facade.tradingview.com/pine-facade/get/'
/** One TradingView request. */
export const REQUEST_TIMEOUT_MS = 6_000
/** The whole lookup (list pages + search + source). vercel.json gives the function 30 s. */
export const BUDGET_MS = 22_000
const MAX_BYTES = 1024 * 1024
/** An author's library list is paged by 20; this many pages are looked at. */
const MAX_PAGES = 8
/** How long an author's library list is trusted before it is fetched again. */
export const LIST_TTL_MS = 10 * 60_000
const limiter = createRateLimiter({ limit: 60, windowMs: 60_000 })
const cache = createLru(200)
/** author (lower-case) → { rows, nextPage, at }: the pages of their library list seen so far. */
const listCache = new Map()
const LIST_CACHE_MAX = 64

/** Thrown when the lookup's time budget is gone (reported as a retryable 502). */
class BudgetError extends Error {
  constructor() {
    super('time budget exhausted')
    this.name = 'BudgetError'
  }
}

/** The signal for one request: the per-request timeout, cut to what the budget has left. */
function slice(deadline) {
  const left = deadline - Date.now()
  if (left < 300) throw new BudgetError()
  return AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, left))
}

async function getJson(url, signal) {
  const r = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (LiquidityRadar pine library loader)',
      accept: 'application/json',
    },
    redirect: 'error',
    signal,
  })
  if (!r.ok) return { status: r.status, json: null }
  const len = Number(r.headers.get('content-length'))
  if (len > MAX_BYTES) return { status: 502, json: null }
  const text = await r.text()
  if (text.length > MAX_BYTES) return { status: 502, json: null }
  try {
    return { status: r.status, json: JSON.parse(text) }
  } catch {
    return { status: 502, json: null }
  }
}

/** A TradingView script-list row reduced to what the lookup needs (idempotent). */
function normalizeRow(r, author) {
  if (!r || typeof r !== 'object') return null
  if (typeof r.id === 'string' && typeof r.user === 'string') return r
  return {
    id: String(r.script_id_part ?? r.scriptIdPart ?? ''),
    name: String(r.name ?? r.scriptName ?? ''),
    user: String(r.user?.username ?? r.author?.username ?? author),
    version: Number(r.version) || 0,
    kind: r.extra?.kind,
  }
}

/** Publications of `name` by `author` that can serve version `ver`, oldest first. */
export function pickPublications(rows, author, name, ver) {
  const a = author.toLowerCase()
  return rows
    .map((r) => normalizeRow(r, author))
    .filter(
      (r) =>
        r &&
        /^PUB;[A-Za-z0-9]+$/.test(r.id) &&
        r.name === name &&
        r.user.toLowerCase() === a &&
        r.version >= ver &&
        (r.kind === undefined || r.kind === 'library'),
    )
    .sort((x, y) => x.version - y.version)
    .map((r) => r.id)
}

/** The newest published version of `name` by `author` among `rows`, 0 when none. */
export function newestVersion(rows, author, name) {
  const a = author.toLowerCase()
  let max = 0
  for (const raw of rows) {
    const r = normalizeRow(raw, author)
    if (r && /^PUB;[A-Za-z0-9]+$/.test(r.id) && r.name === name && r.user.toLowerCase() === a && r.version > max)
      max = r.version
  }
  return max
}

/**
 * The rows of `author`'s library list, from the per-instance cache and then
 * page by page from TradingView until `name` turns up (or the pages run out).
 */
async function authorRows(author, name, deadline) {
  const key = author.toLowerCase()
  let entry = listCache.get(key)
  if (entry && Date.now() - entry.at > LIST_TTL_MS) entry = undefined
  if (!entry) entry = { rows: [], nextPage: 1, at: Date.now() }
  const has = () => entry.rows.some((r) => r.name === name && r.user.toLowerCase() === key)
  let status = 200
  while (!has() && entry.nextPage && entry.nextPage <= MAX_PAGES) {
    const q = new URLSearchParams({ script_type: 'libraries', by: author, page: String(entry.nextPage) })
    const got = await getJson(LIST_URL + '?' + q, slice(deadline))
    if (got.status === 429) {
      status = 429
      break
    }
    const rows = Array.isArray(got.json?.results) ? got.json.results : []
    for (const r of rows) {
      const n = normalizeRow(r, author)
      if (n && !entry.rows.some((x) => x.id === n.id)) entry.rows.push(n)
    }
    entry.nextPage = got.json?.next && rows.length ? entry.nextPage + 1 : null
    if (!rows.length && got.status !== 200) break
  }
  listCache.delete(key)
  listCache.set(key, entry)
  while (listCache.size > LIST_CACHE_MAX) listCache.delete(listCache.keys().next().value)
  return { rows: entry.rows, status }
}

/** Forget every cached author list (tests). */
export function clearListCache() {
  listCache.clear()
}

/** Look the library up and fetch its source: { status, body } (body is JSON). */
export async function loadLibrary(path, { budgetMs = BUDGET_MS } = {}) {
  if (!PATH_RE.test(path))
    return {
      status: 400,
      body: { error: `'${path}' is not a library path: write it as Author/Library/Version, e.g. TradingView/ta/7` },
    }
  const [author, name, v] = path.split('/')
  const ver = Number(v)
  const deadline = Date.now() + budgetMs
  try {
    const { rows, status: listStatus } = await authorRows(author, name, deadline)
    const ids = pickPublications(rows, author, name, ver)
    let newest = newestVersion(rows, author, name)
    let renamedTo
    if (!ids.length && !newest) {
      const { json } = await getJson(SEARCH_URL + '?' + new URLSearchParams({ search: name }), slice(deadline))
      const found = Array.isArray(json?.results) ? json.results : []
      ids.push(...pickPublications(found, author, name, ver))
      newest = Math.max(newest, newestVersion(found, author, name))
      // A renamed author (HeWhoMustNotBeNamed → Trendoscope): TradingView
      // itself still resolves the old import line. Accepted only when the
      // old name owns no library at all and exactly one library carries
      // this name, so a typo never fetches a stranger's library.
      if (!ids.length && !rows.length) {
        const same = found.map((r) => normalizeRow(r, author)).filter((r) => r && r.name === name && r.kind === 'library')
        const owners = [...new Set(same.map((r) => r.user))]
        if (owners.length === 1) {
          renamedTo = owners[0]
          ids.push(...pickPublications(found, renamedTo, name, ver))
          newest = newestVersion(found, renamedTo, name)
        }
      }
    }
    if (!ids.length) {
      if (listStatus === 429)
        return {
          status: 503,
          body: { error: `TradingView is rate-limiting library lookups; ${path} will be tried again shortly`, retry: true },
        }
      if (newest)
        return {
          status: 404,
          body: {
            error: `Version ${ver} of ${author}/${name} does not exist on TradingView (newest published: ${newest}); change the import line to ${author}/${name}/${newest}`,
            newest,
          },
        }
      return {
        status: 404,
        body: {
          error: `Library ${path} was not found on TradingView: check the author and library name in the import line (both are case-sensitive), or open the library on tradingview.com and copy the "import" line from its page`,
        },
      }
    }
    let closed = false
    for (const id of ids) {
      const { status, json } = await getJson(SOURCE_URL + encodeURIComponent(id) + '/' + ver, slice(deadline))
      if (status === 401 || status === 403) closed = true
      const source = typeof json?.source === 'string' ? json.source : ''
      if (source)
        return {
          status: 200,
          body: { path, source: source.replace(/\r\n/g, '\n'), id, version: ver, ...(renamedTo ? { renamedTo } : {}) },
        }
      if (json && json.scriptAccess && json.scriptAccess !== 'open_no_auth') closed = true
    }
    return closed
      ? {
          status: 403,
          body: {
            error: `Library ${path} is closed-source (protected) on TradingView, so its code cannot be loaded here; only open-source libraries can be imported — ask the author for an open-source version or use another library`,
          },
        }
      : {
          status: 404,
          body: {
            error: `Version ${ver} of ${author}/${name} was not found on TradingView${newest > ver ? ` (newest published: ${newest}); change the import line to ${author}/${name}/${newest}` : '; check the version number in the import line'}`,
            newest: newest || undefined,
          },
        }
  } catch (e) {
    const name = e && e.name ? e.name : 'error'
    console.error('[api/pine-lib] lookup failed', name)
    return {
      status: 502,
      body: {
        error:
          name === 'BudgetError' || name === 'TimeoutError'
            ? `TradingView did not answer in time for ${path}; try again in a moment`
            : `TradingView did not answer for ${path}; try again later`,
        retry: true,
      },
    }
  }
}

function send(res, status, body) {
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader(
    'cache-control',
    status === 200
      ? 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800'
      : status === 403 || status === 404
        ? 'public, s-maxage=600'
        : 'no-store',
  )
  res.status(status).end(JSON.stringify(body))
}

export default async function handler(req, res) {
  if (appCors(req, res)) return
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('allow', 'GET')
    return send(res, 405, { error: 'GET only' })
  }
  if (!requestAllowed(req)) return send(res, 403, { error: 'origin not allowed' })
  const raw = req.query?.path
  const path = Array.isArray(raw) ? '' : String(raw ?? '').trim()
  if (!PATH_RE.test(path))
    return send(res, 400, { error: `'${path}' is not a library path: write it as Author/Library/Version, e.g. TradingView/ta/7` })
  const hit = cache.get(path)
  if (hit) return send(res, 200, hit)
  const slot = limiter.take(clientIp(req))
  if (!slot.ok) {
    res.setHeader('retry-after', String(slot.retryAfter))
    return send(res, 429, { error: 'too many library requests; retrying shortly', retry: true, retryAfter: slot.retryAfter })
  }
  const out = await loadLibrary(path)
  if (out.status === 200) cache.set(path, out.body)
  if (out.status === 503) res.setHeader('retry-after', '15')
  send(res, out.status, out.body)
}
