// Ported from pro-terminal/src/providers/proxy.ts (Pro Terminal feed fetching).
// Routes a feed URL through the allow-listed /api/fetch proxy (Vercel
// serverless — api/fetch.mjs). When that proxy isn't serving real feed bytes
// (unreachable, or a dev/preview server answering with its SPA index.html),
// the call rejects and the caller moves on to its next source.
import { proxied } from '../../../api/client'
import { noteCall } from '../../../services/dataSources'

/** Feed payloads are XML/JSON — reject HTML (e.g. an SPA fallback page or error page) so callers route to the next source. */
function looksLikeFeed(text: string): boolean {
  const s = text.trimStart().toLowerCase()
  return !/^<!doctype html/.test(s) && !/^<html/.test(s) && (s.startsWith('<') || s.startsWith('{') || s.startsWith('['))
}

async function read(url: string, timeoutMs: number): Promise<string> {
  const ctrl = new AbortController()
  const id = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const t0 = Date.now()
    const r = await fetch(url, { signal: ctrl.signal })
    // Recorded against the same-origin proxy, which is its own source in the
    // data-source register.
    noteCall('/api/fetch', r.ok, r.status, Date.now() - t0)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const text = await r.text()
    if (!looksLikeFeed(text)) throw new Error('not a feed response')
    return text
  } finally {
    clearTimeout(id)
  }
}

// No second relay: an allorigins mirror routed through /api/fetch was never on
// the proxy allow-list, so it only ever cost an extra 403 and console error.
export async function fetchText(url: string, timeoutMs = 12_000): Promise<string> {
  return read(proxied(url), timeoutMs)
}
