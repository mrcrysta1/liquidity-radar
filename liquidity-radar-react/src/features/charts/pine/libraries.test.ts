import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BACKOFF_MS,
  isLibraryLoading,
  librariesFor,
  libraryFailure,
  loadLibraries,
  PERMANENT_TTL_MS,
  retryLibraries,
} from './libraries'

/** A fetch mock answering /api/pine-lib by path with a queue of responses per path. */
function mockLibraryApi(queues: Record<string, Array<{ status: number; body: unknown; headers?: Record<string, string> }>>) {
  const calls: string[] = []
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), 'http://localhost')
    const path = url.searchParams.get('path') ?? ''
    calls.push(path)
    const next = queues[path]?.shift()
    if (!next) throw new TypeError('network down')
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json', ...(next.headers ?? {}) },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

/** Compile step: the sources, or the error librariesFor throws. */
function attempt(script: string): { libs?: Record<string, string>; error?: unknown } {
  try {
    return { libs: librariesFor(script) }
  } catch (e) {
    return { error: e }
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('Pine libraries: loading, retry and back-off', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    localStorage.clear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('a transient failure (502) is retried after a growing back-off, then the source is cached', async () => {
    const script = 'import Acme/flaky/1 as f\nplot(f.one())'
    const calls = mockLibraryApi({
      'Acme/flaky/1': [
        { status: 502, body: { error: 'TradingView did not answer in time for Acme/flaky/1; try again in a moment', retry: true } },
        { status: 200, body: { path: 'Acme/flaky/1', source: 'library("flaky")\nexport one() => 1' } },
      ],
    })
    // First compile: nothing cached → download starts, "loading" error.
    const first = attempt(script)
    expect(isLibraryLoading(first.error)).toBe(true)
    await flush()
    expect(calls).toEqual(['Acme/flaky/1'])
    // The failure is reported with its reason and is retryable…
    const second = attempt(script)
    expect((second.error as Error).message).toMatch(/did not answer in time/)
    const failure = libraryFailure(script)!
    expect(failure.retry).toBe(true)
    expect(failure.attempts).toBe(1)
    // …and not fetched again inside the back-off window.
    await loadLibraries(script)
    expect(calls).toHaveLength(1)
    // Past the back-off the next compile fetches again and the library arrives.
    vi.advanceTimersByTime(BACKOFF_MS[0] + 1)
    const third = attempt(script)
    expect(isLibraryLoading(third.error)).toBe(true)
    await flush()
    expect(calls).toEqual(['Acme/flaky/1', 'Acme/flaky/1'])
    expect(attempt(script).libs).toEqual({ 'Acme/flaky/1': 'library("flaky")\nexport one() => 1' })
    expect(libraryFailure(script)).toBeUndefined()
    expect(localStorage.getItem('lr-pineLib:Acme/flaky/1')).toContain('export one()')
  })

  it('a 404 is final for a while but Retry clears it at once', async () => {
    const script = 'import Acme/gone/4 as g\nplot(1)'
    const calls = mockLibraryApi({
      'Acme/gone/4': [
        { status: 404, body: { error: 'Version 4 of Acme/gone does not exist on TradingView (newest published: 3); change the import line to Acme/gone/3' } },
        { status: 200, body: { path: 'Acme/gone/4', source: 'library("gone")' } },
      ],
    })
    attempt(script)
    await flush()
    const failure = libraryFailure(script)!
    expect(failure.retry).toBe(false)
    expect(failure.reason).toMatch(/change the import line to Acme\/gone\/3/)
    expect(failure.until - Date.now()).toBeGreaterThanOrEqual(PERMANENT_TTL_MS - 1000)
    // Back-off windows do not apply: still failed well after BACKOFF_MS[0].
    vi.advanceTimersByTime(BACKOFF_MS[BACKOFF_MS.length - 1] + 1)
    expect((attempt(script).error as Error).message).toMatch(/does not exist/)
    expect(calls).toHaveLength(1)
    // The editor's Retry action fetches now.
    await retryLibraries(script)
    expect(calls).toHaveLength(2)
    expect(attempt(script).libs).toEqual({ 'Acme/gone/4': 'library("gone")' })
  })

  it('an HTML answer (the SPA fallback, HTTP 200) is reported as a missing proxy, not as "HTTP 200"', async () => {
    const script = 'import Acme/page/1 as p\nplot(1)'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html><html><body>app</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })),
    )
    attempt(script)
    await flush()
    const failure = libraryFailure(script)!
    expect(failure.reason).toMatch(/returned a page, not a library \(proxy missing\?\)/)
    expect(failure.reason).not.toMatch(/HTTP 200/)
    expect(failure.retry).toBe(false)
  })

  it('a 429 honours retry-after and counts attempts; offline is retryable too', async () => {
    const script = 'import Acme/busy/2 as b\nplot(1)'
    const calls = mockLibraryApi({
      'Acme/busy/2': [
        { status: 429, body: { error: 'too many library requests; retrying shortly', retry: true }, headers: { 'retry-after': '30' } },
      ],
    })
    attempt(script)
    await flush()
    const f1 = libraryFailure(script)!
    expect(f1.retry).toBe(true)
    expect(f1.until - Date.now()).toBeGreaterThanOrEqual(30_000 - 1000)
    vi.advanceTimersByTime(30_001)
    // Queue empty → the mock throws like a dead connection.
    attempt(script)
    await flush()
    expect(calls).toHaveLength(2)
    const f2 = libraryFailure(script)!
    expect(f2.attempts).toBe(2)
    expect(f2.retry).toBe(true)
    expect(f2.reason).toMatch(/offline/)
    expect(f2.until - Date.now()).toBeGreaterThanOrEqual(BACKOFF_MS[1] - 1000)
  })

  it('nested imports are followed and a script without imports needs nothing', async () => {
    const script = 'import Acme/outer/1 as o\nplot(1)'
    const calls = mockLibraryApi({
      'Acme/outer/1': [{ status: 200, body: { source: 'library("outer")\nimport Acme/inner/1 as i\nexport f() => i.g()' } }],
      'Acme/inner/1': [{ status: 200, body: { source: 'library("inner")\nexport g() => 2' } }],
    })
    expect(librariesFor('indicator("x")\nplot(close)')).toBeUndefined()
    attempt(script)
    await loadLibraries(script)
    expect(calls).toEqual(['Acme/outer/1', 'Acme/inner/1'])
    expect(Object.keys(attempt(script).libs!).sort()).toEqual(['Acme/inner/1', 'Acme/outer/1'])
  })
})
