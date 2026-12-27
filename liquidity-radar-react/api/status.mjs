// GET /api/status → what the app's shared services are doing right now.
//
//   {
//     supabase: { auth: 'ok'|'restricted'|'down'|'unknown', rest: …, checkedAt, reason? },
//     firebase: { configured: boolean },
//     release:  { tag, name, publishedAt, apkSize, webZip, url } | null,
//     worker:   { lastRunAt, conclusion, status, url } | undefined,
//     checkedAt
//   }
//
// Why: the one free Supabase project behind accounts, settings sync and push
// devices answers HTTP 402 "exceed_egress_quota" once its monthly egress is
// spent. Sign-in then fails silently, stored sessions stop refreshing and
// users are signed out without a word. This function probes the project's
// auth and REST endpoints with the PUBLIC anon key (the same one the website
// ships with — see public-config.mjs), reads the Android release and the last
// scheduled push-alerts run from GitHub, and tells the client in one small
// JSON. The banner (components/StatusBanner) and Settings → "Service status"
// render it; the daily workflow (.github/workflows/service-status.yml) runs
// the same probe from GitHub and opens an issue.
//
// Every probe has a 4 s timeout and the function never throws: anything it
// cannot tell is 'unknown'. The CDN keeps the answer 5 minutes
// (stale-while-revalidate 10), so thousands of visitors cost Supabase at most
// a dozen tiny requests an hour. GitHub reads are additionally cached in
// memory per instance (release 10 min, worker 5 min); GITHUB_TOKEN, when set
// in the Vercel env, lifts GitHub's anonymous 60 req/h limit — optional.
import { appCors } from './_cors.mjs'
import { publicConfig } from './public-config.mjs'

export const PROBE_TIMEOUT_MS = 4000
const RELEASE_TTL_MS = 10 * 60_000
const WORKER_TTL_MS = 5 * 60_000
const REPO = 'mrcrysta1/liquidity-radar'
const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/tags/android-latest`
const WORKER_RUNS_API = `https://api.github.com/repos/${REPO}/actions/workflows/push-alerts.yml/runs?per_page=1&exclude_pull_requests=true`

// Per-instance memory for the GitHub reads (a Vercel instance serves many
// requests between cold starts; the CDN cache sits in front of this too).
const mem = { release: { at: 0, value: null }, worker: { at: 0, value: undefined } }
/** Tests: forget the cached GitHub answers. */
export function resetStatusCache() {
  mem.release = { at: 0, value: null }
  mem.worker = { at: 0, value: undefined }
}

/** Fetch with a deadline; rejects with name 'TimeoutError' when it passes. */
async function fetchWithTimeout(fetchImpl, url, init, ms) {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), ms)
  try {
    return await fetchImpl(url, { ...init, signal: c.signal })
  } catch (e) {
    if (c.signal.aborted || e?.name === 'AbortError') {
      const err = new Error('timed out after ' + ms + ' ms')
      err.name = 'TimeoutError'
      throw err
    }
    throw e
  } finally {
    clearTimeout(t)
  }
}

/**
 * One HTTP status → a service state. 402 is Supabase's "quota exceeded" /
 * restricted answer (also 540 for a paused project); 2xx is healthy; anything
 * else means the endpoint is there but not serving (down).
 */
export function classifyStatus(status) {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 402 || status === 540) return 'restricted'
  return 'down'
}

/**
 * Probe one Supabase endpoint with the anon key. Never throws:
 * { state, status?, error? } where state is ok | restricted | down | unknown
 * (unknown = no answer within the timeout, or no network at all).
 */
export async function probeEndpoint(url, anonKey, { fetchImpl = globalThis.fetch, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  try {
    const r = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: 'GET', headers: { apikey: anonKey, authorization: 'Bearer ' + anonKey, accept: 'application/json' }, redirect: 'manual' },
      timeoutMs,
    )
    // Drain nothing: the body is not needed, and the status is the answer.
    return { state: classifyStatus(r.status), status: r.status }
  } catch (e) {
    const name = e?.name || ''
    if (name === 'TimeoutError') return { state: 'unknown', error: 'timeout' }
    return { state: 'unknown', error: String(e?.message || e).slice(0, 120) }
  }
}

/** Auth and REST of the configured Supabase project, probed in parallel. */
export async function supabaseStatus(cfg, opts = {}) {
  const checkedAt = new Date(opts.now ?? Date.now()).toISOString()
  if (!cfg) return { auth: 'unknown', rest: 'unknown', checkedAt, reason: 'not_configured' }
  const base = cfg.supabaseUrl.replace(/\/+$/, '')
  const [auth, rest] = await Promise.all([
    probeEndpoint(base + '/auth/v1/health', cfg.supabaseAnonKey, opts),
    probeEndpoint(base + '/rest/v1/', cfg.supabaseAnonKey, opts),
  ])
  const out = { auth: auth.state, rest: rest.state, checkedAt }
  if (auth.status != null) out.authHttp = auth.status
  if (rest.status != null) out.restHttp = rest.status
  if (auth.state === 'restricted' || rest.state === 'restricted') out.reason = 'quota'
  else if (auth.error || rest.error) out.reason = auth.error || rest.error
  return out
}

const ghHeaders = (token) => ({
  accept: 'application/vnd.github+json',
  'user-agent': 'liquidity-radar-status',
  ...(token ? { authorization: 'Bearer ' + token } : {}),
})

/** The android-latest release trimmed to what the UI shows; null when GitHub did not answer. */
export function trimRelease(rel) {
  if (!rel || typeof rel !== 'object') return null
  const assets = Array.isArray(rel.assets) ? rel.assets : []
  const apk = assets.find((a) => /\.apk$/i.test(a?.name || ''))
  const web = assets.find((a) => /^web-[0-9a-f]{7,40}\.zip$/.test(a?.name || ''))
  return {
    tag: rel.tag_name || 'android-latest',
    name: rel.name || '',
    publishedAt: rel.published_at || rel.created_at || null,
    apkSize: apk && Number.isFinite(apk.size) ? apk.size : null,
    webZip: web ? web.name : null,
    url: rel.html_url || `https://github.com/${REPO}/releases/tag/android-latest`,
  }
}

/** The last push-alerts workflow run trimmed; undefined when GitHub did not answer. */
export function trimWorkerRun(json) {
  const run = Array.isArray(json?.workflow_runs) ? json.workflow_runs[0] : null
  if (!run) return undefined
  return {
    lastRunAt: run.run_started_at || run.created_at || null,
    // completed → success | failure | cancelled | skipped …; otherwise 'running'.
    conclusion: run.conclusion || (run.status === 'completed' ? 'unknown' : 'running'),
    status: run.status || 'unknown',
    url: run.html_url || `https://github.com/${REPO}/actions/workflows/push-alerts.yml`,
  }
}

async function ghJson(url, { fetchImpl = globalThis.fetch, timeoutMs = PROBE_TIMEOUT_MS, token } = {}) {
  const r = await fetchWithTimeout(fetchImpl, url, { headers: ghHeaders(token) }, timeoutMs)
  if (!r.ok) throw new Error('GitHub ' + r.status)
  return r.json()
}

/** The release, from memory when fresh. */
export async function releaseInfo(opts = {}) {
  const now = opts.now ?? Date.now()
  if (mem.release.value && now - mem.release.at < RELEASE_TTL_MS) return mem.release.value
  try {
    const value = trimRelease(await ghJson(RELEASE_API, opts))
    if (value) mem.release = { at: now, value }
    return value ?? mem.release.value
  } catch {
    // A stale answer beats none at all.
    return mem.release.value
  }
}

/** The last scheduled evaluator run, from memory when fresh. */
export async function workerInfo(opts = {}) {
  const now = opts.now ?? Date.now()
  if (mem.worker.value && now - mem.worker.at < WORKER_TTL_MS) return mem.worker.value
  try {
    const value = trimWorkerRun(await ghJson(WORKER_RUNS_API, opts))
    if (value) mem.worker = { at: now, value }
    return value ?? mem.worker.value
  } catch {
    return mem.worker.value
  }
}

/**
 * The whole payload. `env` defaults to process.env; `fetchImpl`, `timeoutMs`
 * and `now` exist for the tests. Never throws.
 */
export async function buildStatus({ env = process.env, fetchImpl = globalThis.fetch, timeoutMs = PROBE_TIMEOUT_MS, now = Date.now() } = {}) {
  const token = String(env.GITHUB_TOKEN || '').trim() || undefined
  const o = { fetchImpl, timeoutMs, now, token }
  const [supabase, release, worker] = await Promise.all([
    supabaseStatus(publicConfig(env), o).catch(() => ({
      auth: 'unknown',
      rest: 'unknown',
      checkedAt: new Date(now).toISOString(),
      reason: 'probe_failed',
    })),
    releaseInfo(o).catch(() => null),
    workerInfo(o).catch(() => undefined),
  ])
  const fbWeb = !!String(env.FIREBASE_WEB_CONFIG || '').trim()
  const wanted = String(env.AUTH_BACKEND || '').trim().toLowerCase()
  const authBackend = wanted === 'supabase' ? 'supabase' : fbWeb || wanted === 'firebase' ? 'firebase' : 'supabase'
  const out = {
    supabase,
    // The phone channel (Firebase) lives in GitHub secrets, not on Vercel; the
    // owner can mirror a flag here so the card can say so.
    firebase: {
      configured: !!(env.FCM_SERVICE_ACCOUNT_B64 || env.GOOGLE_SERVICES_JSON_B64 || env.FIREBASE_CONFIGURED),
      // Web sign-in on Firebase: the same FIREBASE_WEB_CONFIG public-config serves.
      auth: fbWeb,
    },
    // Which backend signs users in (mirrors api/public-config): the banner and
    // the Accounts row must judge that one, not whichever project is restricted.
    authBackend,
    release,
    checkedAt: new Date(now).toISOString(),
  }
  if (worker) out.worker = worker
  return out
}

export default async function handler(req, res) {
  if (appCors(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('allow', 'GET, HEAD')
    res.end()
    return
  }
  let body
  try {
    body = await buildStatus()
  } catch (e) {
    // buildStatus guards each part; this is belt and braces.
    body = {
      supabase: { auth: 'unknown', rest: 'unknown', checkedAt: new Date().toISOString(), reason: String(e?.message || e).slice(0, 120) },
      firebase: { configured: false },
      release: null,
      checkedAt: new Date().toISOString(),
    }
  }
  res.statusCode = 200
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'public, s-maxage=300, stale-while-revalidate=600')
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body))
}
