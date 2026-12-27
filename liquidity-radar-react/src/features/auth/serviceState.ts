// Is the account service answering? The December 2026 outage: the free
// Supabase project hit its egress quota and every /auth/v1 and /rest/v1 call
// answered HTTP 402 "exceed_egress_quota". supabase-js took the refused token
// refresh for an expired session and signed everyone out — with a page reload.
//
// This module keeps one answer the rest of the app can read:
//   'ok'          the last call succeeded
//   'restricted'  a quota / server failure (402, 429, 5xx, or Firebase's
//                 quota-exceeded / unavailable codes) — keep the local session,
//                 disable sign-in buttons, retry with backoff
//   'unknown'     nothing has been heard yet
// It is tiny and dependency-free so a status banner can import it without
// pulling the auth code in.
export type AuthServiceState = 'ok' | 'restricted' | 'unknown'

let state: AuthServiceState = 'unknown'
let since = 0
let detail = ''
const listeners = new Set<(s: AuthServiceState) => void>()

export function getAuthServiceState(): AuthServiceState {
  return state
}

/** When the current state began (ms) and the last reason, for a banner's tooltip. */
export function authServiceDetail(): { state: AuthServiceState; since: number; detail: string } {
  return { state, since, detail }
}

export function onAuthServiceState(fn: (s: AuthServiceState) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function setAuthServiceState(s: AuthServiceState, why = ''): void {
  if (s !== state) since = Date.now()
  const changed = s !== state || why !== detail
  state = s
  detail = why
  if (changed) listeners.forEach((f) => f(s))
}

/** An HTTP status that means the service, not the request, is the problem. */
export function isRestrictedStatus(status: number): boolean {
  return status === 402 || status === 429 || (status >= 500 && status <= 599)
}

/** Note an HTTP answer from the account service. 4xx other than 402/429 are the request's fault: the service is up. */
export function noteAuthResponse(status: number, body = ''): void {
  if (isRestrictedStatus(status)) setAuthServiceState('restricted', 'HTTP ' + status + (body ? ' ' + body.slice(0, 80) : ''))
  else if (status > 0) setAuthServiceState('ok')
}

/** Firebase error codes that mean the service (or its quota), not the user. */
export function isRestrictedFirebaseCode(code: string): boolean {
  const c = code.replace(/^(auth|firestore)\//, '')
  return /^(quota-exceeded|too-many-requests|internal-error|network-request-failed|unavailable|resource-exhausted|deadline-exceeded|internal)$/.test(c)
}

export function noteFirebaseError(code: string): void {
  if (isRestrictedFirebaseCode(code)) setAuthServiceState('restricted', code)
}

/** Retry schedule for bringing a refused session back: 30 s, 1, 2, 4, 8 min, then every 10 min. */
export function backoffMs(attempt: number): number {
  return Math.min(10 * 60_000, 30_000 * 2 ** Math.max(0, attempt))
}

/**
 * A fetch that reports every answer of the Supabase project to this module.
 * Only /auth/v1 and /rest/v1 answers count (storage still answered 200 during
 * the outage). Network errors are left alone: they say nothing about quota.
 */
export function observedFetch(base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const r = await base(input, init)
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (/\/(auth|rest)\/v1\//.test(url)) {
      if (isRestrictedStatus(r.status)) {
        let body = ''
        try {
          body = await r.clone().text()
        } catch {
          /* ignore */
        }
        noteAuthResponse(r.status, body)
      } else noteAuthResponse(r.status)
    }
    return r
  }
}

// ---- the health probe -------------------------------------------------------

export const PROBE_EVERY_MS = 5 * 60_000
let lastProbe = Number.NEGATIVE_INFINITY
let probing: Promise<AuthServiceState> | null = null

/**
 * Ask Supabase Auth whether it answers (GET /auth/v1/health), at most once
 * every five minutes unless forced. Resolves with the state afterwards. With
 * no URL (Firebase-only build) it answers the current state.
 */
export function probeAuthService(url: string, key = '', opts: { force?: boolean; fetchFn?: typeof fetch; now?: number } = {}): Promise<AuthServiceState> {
  const now = opts.now ?? Date.now()
  if (!url) return Promise.resolve(state)
  if (probing) return probing
  if (!opts.force && now - lastProbe < PROBE_EVERY_MS) return Promise.resolve(state)
  lastProbe = now
  const f = opts.fetchFn ?? fetch
  probing = (async () => {
    try {
      const r = await f(url.replace(/\/+$/, '') + '/auth/v1/health', {
        headers: key ? { apikey: key } : {},
        signal: AbortSignal.timeout(8000),
      })
      let body = ''
      if (isRestrictedStatus(r.status)) {
        try {
          body = await r.text()
        } catch {
          /* ignore */
        }
      }
      noteAuthResponse(r.status, body)
    } catch {
      // Offline: not the service's fault; leave the state as it was.
    } finally {
      probing = null
    }
    return state
  })()
  return probing
}

/** Test hook: back to the boot state. */
export function resetAuthServiceState(): void {
  state = 'unknown'
  since = 0
  detail = ''
  lastProbe = Number.NEGATIVE_INFINITY
  probing = null
}
