// TradingView libraries on the page: a script's `import Author/Library/N`
// lines are fetched through /api/pine-lib (api/pine-lib.mjs), kept in
// localStorage (a library version never changes) and handed to runPine as
// opts.libraries — the worker runs in its own thread, so the sources travel
// with each run. ./link turns them into one program.
import { importsOf, LibraryMissingError } from './link.ts'

const BASE: string =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PROXY_BASE ?? ''
const CACHE_PREFIX = 'lr-pineLib:'

const sources = new Map<string, string>()
/** Paths that could not be loaded, with why (shown as the script's error). */
const failures = new Map<string, string>()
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

/** Called once every library a script needed has arrived (or failed). */
export function onLibrariesLoaded(fn: () => void): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

function fetchOne(path: string): Promise<void> {
  const busy = inFlight.get(path)
  if (busy) return busy
  const p = (async () => {
    try {
      const r = await fetch(BASE + '/api/pine-lib?path=' + encodeURIComponent(path))
      const body = (await r.json().catch(() => null)) as {
        source?: unknown
        error?: unknown
      } | null
      if (r.ok && typeof body?.source === 'string') {
        sources.set(path, body.source)
        failures.delete(path)
        try {
          localStorage.setItem(CACHE_PREFIX + path, body.source)
        } catch {
          /* full or unavailable: the memory copy still serves this session */
        }
      } else
        failures.set(
          path,
          typeof body?.error === 'string'
            ? body.error
            : `Library ${path} could not be loaded (HTTP ${r.status})`,
        )
    } catch {
      failures.set(path, `Library ${path} could not be loaded (offline?)`)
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
    const todo = missing.filter((p) => !failures.has(p))
    if (!todo.length) break
    await Promise.all(todo.map(fetchOne))
  }
  listeners.slice().forEach((fn) => fn())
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
  const failed = missing.find((p) => failures.has(p))
  if (failed) throw new Error(failures.get(failed)!)
  void loadLibraries(script)
  throw new LibraryMissingError(missing)
}

/** Is `e` the "still downloading" error (rather than a real failure)? */
export const isLibraryLoading = (e: unknown): boolean =>
  e instanceof LibraryMissingError ||
  (e instanceof Error && e.name === 'LibraryMissingError') ||
  (typeof e === 'string' && /^Loading TradingView librar/.test(e))
