// GET /api/pine-lib?path=Author/Library/Version — the source of an
// open-source TradingView Pine library, for scripts that
// `import Author/Library/Version as alias` (see
// src/features/charts/pine/link.ts). Browsers cannot read TradingView's
// endpoints (no CORS), so this function looks the library up and returns
// { path, source }.
//
// Only the two TradingView hosts below are ever fetched, the path is checked
// against a strict pattern, and a library version never changes, so answers
// are cached for a day at the edge. Closed-source (protected) libraries are
// refused by TradingView itself; that comes back as a 403 with a message the
// chart shows as the script's error.
import { clientIp, createRateLimiter, requestAllowed } from './chat.mjs'
import { appCors } from './_cors.mjs'
import { createLru } from './fetch.mjs'

export const PATH_RE = /^[A-Za-z0-9_]{1,64}\/[A-Za-z0-9_]{1,64}\/\d{1,4}$/
const LIST_URL = 'https://www.tradingview.com/api/v1/scripts/'
const SEARCH_URL = 'https://www.tradingview.com/pubscripts-suggest-json/'
const SOURCE_URL = 'https://pine-facade.tradingview.com/pine-facade/get/'
const TIMEOUT_MS = 8_000
const MAX_BYTES = 1024 * 1024
/** An author's library list is paged by 20; this many pages are looked at. */
const MAX_PAGES = 8
const limiter = createRateLimiter({ limit: 60, windowMs: 60_000 })
const cache = createLru(200)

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

/** Publications of `name` by `author` that can serve version `ver`, newest first. */
export function pickPublications(rows, author, name, ver) {
  const a = author.toLowerCase()
  const found = rows
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({
      id: String(r.script_id_part ?? r.scriptIdPart ?? ''),
      name: String(r.name ?? r.scriptName ?? ''),
      user: String(r.user?.username ?? r.author?.username ?? author),
      version: Number(r.version) || 0,
      kind: r.extra?.kind,
    }))
    .filter(
      (r) =>
        /^PUB;[A-Za-z0-9]+$/.test(r.id) &&
        r.name === name &&
        r.user.toLowerCase() === a &&
        r.version >= ver &&
        (r.kind === undefined || r.kind === 'library'),
    )
  return found.sort((x, y) => x.version - y.version).map((r) => r.id)
}

/** Look the library up and fetch its source: { status, body } (body is JSON). */
export async function loadLibrary(path) {
  if (!PATH_RE.test(path)) return { status: 400, body: { error: 'bad library path' } }
  const [author, name, v] = path.split('/')
  const ver = Number(v)
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    const ids = []
    for (let page = 1; page <= MAX_PAGES && !ids.length; page++) {
      const q = new URLSearchParams({ script_type: 'libraries', by: author, page: String(page) })
      const { json } = await getJson(LIST_URL + '?' + q, signal)
      const rows = Array.isArray(json?.results) ? json.results : []
      ids.push(...pickPublications(rows, author, name, ver))
      if (!json?.next || !rows.length) break
    }
    if (!ids.length) {
      const { json } = await getJson(
        SEARCH_URL + '?' + new URLSearchParams({ search: name }),
        signal,
      )
      ids.push(
        ...pickPublications(Array.isArray(json?.results) ? json.results : [], author, name, ver),
      )
    }
    if (!ids.length)
      return { status: 404, body: { error: `Library ${path} was not found on TradingView` } }
    let closed = false
    for (const id of ids) {
      const { status, json } = await getJson(
        SOURCE_URL + encodeURIComponent(id) + '/' + ver,
        signal,
      )
      if (status === 401 || status === 403) closed = true
      const source = typeof json?.source === 'string' ? json.source : ''
      if (source) return { status: 200, body: { path, source: source.replace(/\r\n/g, '\n') } }
      if (json && json.scriptAccess && json.scriptAccess !== 'open_no_auth') closed = true
    }
    return closed
      ? {
          status: 403,
          body: {
            error: `Library ${path} is closed-source on TradingView, so it cannot be loaded`,
          },
        }
      : {
          status: 404,
          body: { error: `Version ${ver} of library ${author}/${name} was not found` },
        }
  } catch (e) {
    console.error('[api/pine-lib] lookup failed', e && e.name ? e.name : 'error')
    return { status: 502, body: { error: 'TradingView did not answer; try again later' } }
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
  if (!PATH_RE.test(path)) return send(res, 400, { error: 'bad library path' })
  const hit = cache.get(path)
  if (hit) return send(res, 200, hit)
  const slot = limiter.take(clientIp(req))
  if (!slot.ok) {
    res.setHeader('retry-after', String(slot.retryAfter))
    return send(res, 429, { error: 'too many requests' })
  }
  const out = await loadLibrary(path)
  if (out.status === 200) cache.set(path, out.body)
  send(res, out.status, out.body)
}
