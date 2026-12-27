// Service status: what /api/status says about the shared services this app
// depends on (Supabase accounts + sync, the push-alerts worker, the Android
// release), kept in one small store so the header banner and the Settings
// card read the same answer and the server is asked at most once per
// interval, however many parts are mounted.
//
// Nothing here loads on the first screen: the banner is a lazy chunk mounted
// on idle (components/StatusBanner) and the Settings card lives in the
// Settings chunk.

export type ServiceState = 'ok' | 'restricted' | 'down' | 'unknown'

export interface ServiceStatus {
  supabase: {
    auth: ServiceState
    rest: ServiceState
    checkedAt: string
    reason?: string
    authHttp?: number
    restHttp?: number
  }
  firebase: { configured: boolean; auth: boolean }
  /** Which backend signs users in; the banner and the Accounts row judge that one. */
  authBackend: 'firebase' | 'supabase'
  release: {
    tag: string
    name?: string
    publishedAt: string | null
    apkSize: number | null
    webZip: string | null
    url?: string
  } | null
  worker?: {
    lastRunAt: string | null
    conclusion: string
    status?: string
    url?: string
  }
  checkedAt: string
}

/** Ask again no sooner than this (the server's own CDN cache is 5 min too). */
export const REFRESH_MS = 5 * 60_000
/** Give up on a probe after this long: the status is a courtesy, never a blocker. */
const FETCH_TIMEOUT_MS = 8000

const isState = (v: unknown): v is ServiceState => v === 'ok' || v === 'restricted' || v === 'down' || v === 'unknown'

/** The payload with every field the UI reads present and typed; null when it is not a status at all. */
export function normalizeStatus(raw: unknown): ServiceStatus | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const sb = (r.supabase && typeof r.supabase === 'object' ? r.supabase : {}) as Record<string, unknown>
  const fb = (r.firebase && typeof r.firebase === 'object' ? r.firebase : {}) as Record<string, unknown>
  const rel = r.release && typeof r.release === 'object' ? (r.release as Record<string, unknown>) : null
  const wk = r.worker && typeof r.worker === 'object' ? (r.worker as Record<string, unknown>) : undefined
  const checkedAt = typeof r.checkedAt === 'string' ? r.checkedAt : new Date().toISOString()
  const out: ServiceStatus = {
    supabase: {
      auth: isState(sb.auth) ? sb.auth : 'unknown',
      rest: isState(sb.rest) ? sb.rest : 'unknown',
      checkedAt: typeof sb.checkedAt === 'string' ? sb.checkedAt : checkedAt,
      ...(typeof sb.reason === 'string' ? { reason: sb.reason } : {}),
      ...(typeof sb.authHttp === 'number' ? { authHttp: sb.authHttp } : {}),
      ...(typeof sb.restHttp === 'number' ? { restHttp: sb.restHttp } : {}),
    },
    firebase: { configured: fb.configured === true, auth: fb.auth === true },
    authBackend: r.authBackend === 'firebase' ? 'firebase' : 'supabase',
    release: rel
      ? {
          tag: typeof rel.tag === 'string' ? rel.tag : 'android-latest',
          ...(typeof rel.name === 'string' ? { name: rel.name } : {}),
          publishedAt: typeof rel.publishedAt === 'string' ? rel.publishedAt : null,
          apkSize: typeof rel.apkSize === 'number' ? rel.apkSize : null,
          webZip: typeof rel.webZip === 'string' ? rel.webZip : null,
          ...(typeof rel.url === 'string' ? { url: rel.url } : {}),
        }
      : null,
    checkedAt,
  }
  if (wk)
    out.worker = {
      lastRunAt: typeof wk.lastRunAt === 'string' ? wk.lastRunAt : null,
      conclusion: typeof wk.conclusion === 'string' ? wk.conclusion : 'unknown',
      ...(typeof wk.status === 'string' ? { status: wk.status } : {}),
      ...(typeof wk.url === 'string' ? { url: wk.url } : {}),
    }
  return out
}

/** One request to /api/status; null when it fails or does not answer in time. */
export async function fetchStatus(): Promise<ServiceStatus | null> {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), FETCH_TIMEOUT_MS)
  try {
    const r = await fetch('/api/status', { signal: c.signal, headers: { accept: 'application/json' } })
    if (!r.ok) return null
    return normalizeStatus(await r.json())
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

// ---- the store --------------------------------------------------------------

export interface StatusSnapshot {
  status: ServiceStatus | null
  /** When the last request finished (ms), 0 before the first. */
  fetchedAt: number
  loading: boolean
  /** The last request failed (the previous status, if any, is kept). */
  failed: boolean
}

let snap: StatusSnapshot = { status: null, fetchedAt: 0, loading: false, failed: false }
const subs = new Set<(s: StatusSnapshot) => void>()
let inflight: Promise<ServiceStatus | null> | null = null

export function getStatusSnapshot(): StatusSnapshot {
  return snap
}
export function subscribeStatus(fn: (s: StatusSnapshot) => void): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}
function emit(next: StatusSnapshot): void {
  snap = next
  subs.forEach((fn) => fn(snap))
}

/**
 * The current status, fetched if older than REFRESH_MS (or `force`). Many
 * callers at once share one request.
 */
export function refreshStatus(force = false): Promise<ServiceStatus | null> {
  if (inflight) return inflight
  if (!force && snap.status && Date.now() - snap.fetchedAt < REFRESH_MS) return Promise.resolve(snap.status)
  emit({ ...snap, loading: true })
  inflight = fetchStatus()
    .then((status) => {
      emit({ status: status ?? snap.status, fetchedAt: Date.now(), loading: false, failed: !status })
      return status
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** Tests: back to the empty store. */
export function resetStatusStore(): void {
  snap = { status: null, fetchedAt: 0, loading: false, failed: false }
  inflight = null
  subs.clear()
}

// ---- presentation helpers (shared by the banner and the card) ---------------

/**
 * Accounts or sync in trouble: on the Firebase backend only a missing web
 * config counts (a restricted Supabase project no longer touches sign-in);
 * on Supabase anything but a confirmed ok.
 */
export const accountsDegraded = (s: ServiceStatus | null): boolean =>
  !!s && (s.authBackend === 'firebase' ? !s.firebase.auth : s.supabase.auth !== 'ok')

export const stateLabel = (st: ServiceState): string =>
  st === 'ok' ? 'Working' : st === 'restricted' ? 'Restricted (quota)' : st === 'down' ? 'Not answering' : 'Unknown'

/** The worker is late when its last run is older than this (schedule is every 5 min; GitHub may delay). */
export const WORKER_STALE_MS = 30 * 60_000

export type Tone = 'ok' | 'warn' | 'bad' | 'off'

export const stateTone = (st: ServiceState): Tone => (st === 'ok' ? 'ok' : st === 'unknown' ? 'off' : 'bad')

/** The push-alerts worker's state from its last scheduled run. */
export function workerTone(w: ServiceStatus['worker'], now = Date.now()): { tone: Tone; label: string } {
  if (!w) return { tone: 'off', label: 'Not reported' }
  const at = w.lastRunAt ? Date.parse(w.lastRunAt) : NaN
  const stale = Number.isFinite(at) && now - at > WORKER_STALE_MS
  if (w.conclusion === 'running') return { tone: 'ok', label: 'Running now' }
  if (w.conclusion === 'success') return stale ? { tone: 'warn', label: 'Last run OK, but late' } : { tone: 'ok', label: 'Last run OK' }
  if (w.conclusion === 'failure' || w.conclusion === 'timed_out') return { tone: 'bad', label: 'Last run failed' }
  if (w.conclusion === 'cancelled' || w.conclusion === 'skipped') return { tone: 'warn', label: 'Last run ' + w.conclusion }
  return { tone: 'off', label: 'Unknown' }
}

/** "12.3 MB" for the APK size. */
export const fmtBytes = (n: number | null | undefined): string =>
  n == null || !Number.isFinite(n) ? '—' : n >= 1_048_576 ? (n / 1_048_576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'

/** "3m ago", "2h ago", "5d ago" — or "—". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return '—'
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return m + 'm ago'
  const h = Math.floor(m / 60)
  if (h < 48) return h + 'h ago'
  return Math.floor(h / 24) + 'd ago'
}
