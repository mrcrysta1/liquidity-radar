// Data for the cross-sectional ranking research (scripts/xs-ranking.ts):
// Binance USD-M perpetual daily klines and funding, public endpoints, cached
// in .scratch/xs (gitignored). Delisted perps are still in exchangeInfo
// (status SETTLING), so they are fetched too.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ROOT, log } from './research-data.ts'

export const XS_CACHE = resolve(ROOT, '.scratch/xs')
const FAPI = 'https://fapi.binance.com'
export const START = Date.UTC(2019, 8, 1)
const DAY = 86_400_000

/** Not a coin, or a stablecoin base: never ranked. */
const EXCLUDE_BASE = new Set(['USDC', 'FDUSD', 'TUSD', 'BUSD', 'USDP', 'DAI', 'USDE', 'USD1', 'XAU', 'XAG', 'PAXG', 'XAUT'])
const EXCLUDE_SYM = new Set(['DEFIUSDT', 'BTCDOMUSDT', 'ALLUSDT'])

let lastCall = 0
async function getJson<T>(path: string, minGapMs = 0): Promise<T> {
  let err: unknown
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = lastCall + minGapMs - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastCall = Date.now()
    try {
      const r = await fetch(FAPI + path, { signal: AbortSignal.timeout(30_000) })
      if (r.status === 429 || r.status === 418) {
        const s = Number(r.headers.get('retry-after')) || 60
        log('rate limited, waiting', s, 's')
        await new Promise((res) => setTimeout(res, s * 1000))
        continue
      }
      if (!r.ok) throw new Error(path + ' → HTTP ' + r.status)
      return (await r.json()) as T
    } catch (e) {
      err = e
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt))
    }
  }
  throw err
}

function cacheGet<T>(name: string): T | null {
  const p = resolve(XS_CACHE, name + '.json')
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : null
}
function cachePut(name: string, v: unknown) {
  mkdirSync(XS_CACHE, { recursive: true })
  writeFileSync(resolve(XS_CACHE, name + '.json'), JSON.stringify(v))
}

export interface SymInfo {
  symbol: string
  status: string
  onboardDate: number
}

/** USDT-margined perpetual coins (delisted included), minus indexes and stablecoins. */
export async function perpSymbols(refresh: boolean): Promise<SymInfo[]> {
  let ei = refresh ? null : cacheGet<{ symbols: Array<SymInfo & { quoteAsset: string; baseAsset: string; contractType: string; underlyingType: string }> }>('exchangeInfo')
  if (!ei) {
    ei = await getJson('/fapi/v1/exchangeInfo')
    cachePut('exchangeInfo', ei)
  }
  return ei.symbols
    .filter((s) => s.quoteAsset === 'USDT' && s.contractType === 'PERPETUAL' && s.underlyingType === 'COIN' && s.status !== 'PENDING_TRADING' && !EXCLUDE_SYM.has(s.symbol) && !EXCLUDE_BASE.has(s.baseAsset))
    .map((s) => ({ symbol: s.symbol, status: s.status, onboardDate: s.onboardDate }))
}

/** Daily kline rows: [open time, close, quote volume]. */
export type DayRow = [number, number, number]

export async function dailyKlines(symbol: string, endDay: number, refresh: boolean): Promise<DayRow[]> {
  const name = `k1d-${symbol}`
  const held = refresh ? null : cacheGet<{ end: number; rows: DayRow[] }>(name)
  if (held && held.end >= endDay) return held.rows
  const rows: DayRow[] = held ? held.rows.filter((r) => r[0] < (held.end ?? 0)) : []
  let from = rows.length ? rows[rows.length - 1][0] + DAY : START
  while (from < endDay) {
    const k = await getJson<unknown[][]>(`/fapi/v1/klines?symbol=${symbol}&interval=1d&limit=1500&startTime=${from}&endTime=${endDay - 1}`)
    if (!k.length) break
    for (const x of k) rows.push([Number(x[0]), Number(x[4]), Number(x[7])])
    from = Number(k[k.length - 1][0]) + DAY
    if (k.length < 1500) break
  }
  const seen = new Set<number>()
  const out = rows.filter((r) => r[0] + DAY <= endDay && !seen.has(r[0]) && seen.add(r[0])).sort((a, b) => a[0] - b[0])
  cachePut(name, { end: endDay, rows: out })
  return out
}

/** Funding settlements [time rounded to the minute, rate]. */
export type FundRow = [number, number]

export async function funding(symbol: string, endDay: number, refresh: boolean): Promise<FundRow[]> {
  const name = `fund-${symbol}`
  const held = refresh ? null : cacheGet<{ end: number; rows: FundRow[] }>(name)
  if (held && held.end >= endDay) return held.rows
  const rows: FundRow[] = held ? held.rows.slice() : []
  let start = rows.length ? rows[rows.length - 1][0] + 60_000 : START
  while (start < endDay) {
    // The funding endpoint allows ~500 requests per 5 minutes: keep a gap.
    const k = await getJson<Array<{ fundingTime: number; fundingRate: string }>>(`/fapi/v1/fundingRate?symbol=${symbol}&limit=1000&startTime=${start}&endTime=${endDay}`, 650)
    for (const x of k) rows.push([Math.round(Number(x.fundingTime) / 60_000) * 60_000, Number(x.fundingRate)])
    if (k.length < 1000) break
    start = Number(k[k.length - 1].fundingTime) + 1
  }
  const seen = new Set<number>()
  const out = rows.filter((r) => Number.isFinite(r[1]) && r[0] <= endDay && !seen.has(r[0]) && seen.add(r[0])).sort((a, b) => a[0] - b[0])
  cachePut(name, { end: endDay, rows: out })
  return out
}

/** Runs `fn` over items, `n` at a time. */
export async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}
