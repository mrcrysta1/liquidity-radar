// TradingView libraries on the page: a script's `import Author/Library/N`
// lines are fetched through /api/pine-lib (api/pine-lib.mjs), kept in
// localStorage (a library version never changes) and handed to runPine as
// opts.libraries — the worker runs in its own thread, so the sources travel
// with each run. ./link turns them into one program.
//
// Failures are remembered per path with a time limit, not for the session:
// a 429 / 5xx / network error is retried with a growing back-off, a 403 /
// 404 is re-checked after a while, and retryLibraries() clears them at once
// (the editor's "Retry" action).
import { importsOf, LibraryMissingError } from './link.ts'

const BASE: string =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PROXY_BASE ?? ''
const CACHE_PREFIX = 'lr-pineLib:'
/** Back-off before a transient failure (429, 5xx, offline) is tried again, by attempt. */
export const BACKOFF_MS = [2_000, 5_000, 15_000, 60_000]
/** A 400 / 403 / 404 is final for a while — the library may be published or opened later. */
export const PERMANENT_TTL_MS = 10 * 60_000

/** Why a library could not be loaded, and when it may be tried again. */
export interface LibraryFailure {
  path: string
  reason: string
  status: number
  /** Trying again may help (TradingView was slow, rate-limited or unreachable). */
  retry: boolean
  attempts: number
  /** Epoch ms after which the loader fetches again on its own. */
  until: number
}

const sources = new Map<string, string>()
const failures = new Map<string, LibraryFailure>()
const inFlight = new Map<string, Promise<void>>()
const listeners: Array<() => void> = []

function cached(path: string): string | undefined {
  const hit = sources.get(path)
  if (hit !== undefined) return hit
  try {
    const v = localStorage.getItem(CACHE_PREFIX + path)
    if (v != null) {
      sources.set(path, v)
      return v
    }
  } catch {
    /* storage unavailable */
  }
  return undefined
}

/** A library's source when it is already on the page (memory or localStorage); never fetches. */
export const librarySource = (path: string): string | undefined => cached(path)

/** The failure still in force for `path`; an expired one no longer blocks (the path fetches again) but keeps its attempt count. */
function activeFailure(path: string): LibraryFailure | undefined {
  const f = failures.get(path)
  return f && Date.now() < f.until ? f : undefined
}

/** Called once every library a script needed has arrived (or failed). */
export function onLibrariesLoaded(fn: () => void): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

function noteFailure(path: string, status: number, reason: string, retry: boolean, retryAfterS?: number): void {
  const attempts = (failures.get(path)?.attempts ?? 0) + 1
  const wait = retry
    ? Math.max(retryAfterS ? retryAfterS * 1000 : 0, BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)])
    : PERMANENT_TTL_MS
  failures.set(path, { path, reason, status, retry, attempts, until: Date.now() + wait })
}

function fetchOne(path: string): Promise<void> {
  const busy = inFlight.get(path)
  if (busy) return busy
  const p = (async () => {
    try {
      const r = await fetch(BASE + '/api/pine-lib?path=' + encodeURIComponent(path))
      const text = await r.text().catch(() => '')
      // A dev server or host without the API answers /api/pine-lib with the
      // app's index.html (HTTP 200): a page is not a library, and "HTTP 200"
      // sent the reader looking in the wrong place.
      if (/^\s*</.test(text) || /text\/html/i.test(r.headers.get('content-type') || '')) {
        noteFailure(path, r.status, `Library ${path}: the server returned a page, not a library (proxy missing?)`, false)
        return
      }
      let body: { source?: unknown; error?: unknown; retry?: unknown } | null = null
      try {
        body = JSON.parse(text)
      } catch {
        body = null
      }
      if (r.ok && typeof body?.source === 'string') {
        sources.set(path, body.source)
        failures.delete(path)
        try {
          localStorage.setItem(CACHE_PREFIX + path, body.source)
        } catch {
          /* full or unavailable: the memory copy still serves this session */
        }
      } else {
        const transient = r.status === 429 || r.status >= 500 || body?.retry === true
        const retryAfter = Number(r.headers.get('retry-after')) || undefined
        noteFailure(
          path,
          r.status,
          typeof body?.error === 'string'
            ? body.error
            : `Library ${path} could not be loaded (HTTP ${r.status})`,
          transient,
          retryAfter,
        )
      }
    } catch {
      noteFailure(path, 0, `Library ${path} could not be loaded: no connection to the library service (offline?)`, true)
    } finally {
      inFlight.delete(path)
    }
  })()
  inFlight.set(path, p)
  return p
}

/**
 * Fetch every library `script` imports (their own imports too). Resolves
 * when nothing is left to fetch; failures are remembered, not thrown.
 */
export async function loadLibraries(script: string): Promise<void> {
  for (let round = 0; round < 8; round++) {
    const { missing } = walk(script)
    const todo = missing.filter((p) => !activeFailure(p))
    if (!todo.length) break
    await Promise.all(todo.map(fetchOne))
  }
  listeners.slice().forEach((fn) => fn())
}

/** Forget every failure behind `script`'s imports and fetch them again now (the editor's Retry). */
export function retryLibraries(script: string): Promise<void> {
  for (const p of walk(script).missing) failures.delete(p)
  return loadLibraries(script)
}

/** The first import of `script` (nested ones included) that failed to load, with why. */
export function libraryFailure(script: string): LibraryFailure | undefined {
  for (const p of walk(script).missing) {
    const f = activeFailure(p)
    if (f) return f
  }
  return undefined
}

function walk(script: string): { found: Record<string, string>; missing: string[] } {
  const found: Record<string, string> = {}
  const missing: string[] = []
  const seen = new Set<string>()
  const visit = (src: string) => {
    for (const p of importsOf(src)) {
      if (seen.has(p)) continue
      seen.add(p)
      const s = cached(p)
      if (s === undefined) missing.push(p)
      else {
        found[p] = s
        visit(s)
      }
    }
  }
  visit(script)
  return { found, missing }
}

/**
 * The sources a run of `script` needs, as runPine's opts.libraries; undefined
 * for a script without imports. Throws the reason a library failed to load,
 * or a LibraryMissingError after starting the download (the chart re-runs
 * when onLibrariesLoaded fires).
 */
export function librariesFor(script: string): Record<string, string> | undefined {
  if (!/^[ \t]*import[ \t]/m.test(script)) return undefined
  const { found, missing } = walk(script)
  if (!missing.length) return found
  const failed = libraryFailure(script)
  if (failed) throw new Error(failed.reason)
  void loadLibraries(script)
  throw new LibraryMissingError(missing)
}

/** Is `e` the "still downloading" error (rather than a real failure)? */
export const isLibraryLoading = (e: unknown): boolean =>
  e instanceof LibraryMissingError ||
  (e instanceof Error && e.name === 'LibraryMissingError') ||
  (typeof e === 'string' && /^Loading TradingView librar/.test(e))
