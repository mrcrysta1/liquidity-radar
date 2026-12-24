// The Hyperliquid info endpoint (POST, free, keyless) for the Pro Desk, with
// the shared TTL cache keyed by request body: predictedFundings and
// metaAndAssetCtxs are asked by the Derivatives section, the Perp Screener and
// the dashboard tile on their own clocks, and jget's URL dedupe cannot see a
// POST body.
import { cached } from './cache'

export const HL_INFO = 'https://api.hyperliquid.xyz/info'

/** Half the fastest poll (60 s), so no caller ever sees an answer older than its own clock. */
export const HL_TTL_MS = 30_000

async function post(body: object, to: number): Promise<unknown> {
  const c = new AbortController()
  const h = setTimeout(() => c.abort(), to)
  try {
    const r = await fetch(HL_INFO, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: c.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.json()
  } finally {
    clearTimeout(h)
  }
}

/** One info POST; identical bodies within `ttlMs` share one request. */
export function hlInfo(body: object, opts: { to?: number; ttlMs?: number } = {}): Promise<unknown> {
  const key = 'hl:' + JSON.stringify(body)
  return cached(key, opts.ttlMs ?? HL_TTL_MS, () => post(body, opts.to ?? 12_000))
}
