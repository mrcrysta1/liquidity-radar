// Derivatives inputs for the flow strategies, fetched once per coin per
// sweep-and-a-half and shared by every timeframe: hourly open interest
// (/futures/data/openInterestHist, 48 h), the current funding rate
// (/fapi/v1/premiumIndex) and the liquidation prints the app's shared
// forceOrder buffer already holds (features/liquidations/liqFeed — this never
// opens a socket of its own). Free, keyless Binance USDⓈ-M endpoints at the
// slot queue's low priority, so the chart's own loads always go first. A
// failed or missing piece is left undefined: the strategy then says nothing.
import { jget } from '../../../api/client.ts'
import { isRateLimited } from '../../../api/rateLimit.ts'
import { getLiqs } from '../../liquidations/liqFeed.ts'
import type { DerivInputs, OiSample } from './types.ts'

const FAPI = 'https://fapi.binance.com'
export const DERIV_CACHE_MS = 3 * 60_000
const cache = new Map<string, { at: number; p: Promise<DerivInputs> }>()
/** Symbols Binance futures does not list (HTTP 400): not asked again this session. */
const badSyms = new Set<string>()

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

async function oiHist(sym: string): Promise<OiSample[] | undefined> {
  const raw = await jget(FAPI + '/futures/data/openInterestHist?symbol=' + encodeURIComponent(sym) + '&period=1h&limit=48', { priority: 'low', to: 10_000 })
  if (!Array.isArray(raw)) return undefined
  const out: OiSample[] = []
  for (const r of raw as Record<string, unknown>[]) {
    const t = num(r.timestamp)
    const v = num(r.sumOpenInterest)
    if (t > 0 && v > 0) out.push({ t, v })
  }
  out.sort((a, b) => a.t - b.t)
  return out.length ? out : undefined
}

async function funding(sym: string): Promise<number | undefined> {
  const d = (await jget(FAPI + '/fapi/v1/premiumIndex?symbol=' + encodeURIComponent(sym), { priority: 'low', to: 10_000 })) as Record<string, unknown>
  const rate = num(d?.lastFundingRate)
  // Binance quotes a fraction per funding interval (8 h for the majors): as a percentage.
  return Number.isFinite(rate) ? rate * 100 : undefined
}

async function load(sym: string): Promise<DerivInputs> {
  const out: DerivInputs = {}
  if (!badSyms.has(sym) && !isRateLimited()) {
    const [oi, f] = await Promise.all([
      oiHist(sym).catch((e) => {
        if (/HTTP 400/.test(String(e))) badSyms.add(sym)
        return undefined
      }),
      funding(sym).catch(() => undefined),
    ])
    if (oi) out.oi = oi
    if (f != null) out.funding = f
  }
  const liqs = getLiqs(sym)
  if (liqs.length) out.liqs = liqs.map((l) => ({ price: l.price, side: l.side, usd: l.usd, t: l.t }))
  return out
}

/** Open interest, funding and liquidations for a USDⓈ-M symbol, cached for three minutes. */
export function derivInputsFor(sym: string, now = Date.now()): Promise<DerivInputs> {
  const hit = cache.get(sym)
  if (hit && now - hit.at < DERIV_CACHE_MS) return hit.p
  const p = load(sym).catch(() => ({}) as DerivInputs)
  cache.set(sym, { at: now, p })
  return p
}
