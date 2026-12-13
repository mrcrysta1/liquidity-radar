// Public Binance market data for the push evaluator: 24h tickers (last price
// and 24h change) and klines, spot and USD-M perpetual. Unsigned requests.
// Spot goes to data-api.binance.vision first (no regional blocks, so it works
// from GitHub's US runners) and api.binance.com second; perpetuals only have
// fapi.binance.com, which refuses US addresses (HTTP 451) — the scheduled
// GitHub fallback therefore cannot judge perpetual-only symbols (gold), the
// always-on worker in a non-US region can.
import { SPOT_REST } from '../binance.ts'
import type { Candle, Market, Quote } from './engine.ts'
import type { FetchFn } from './fcm.ts'

const PERP_REST = ['https://fapi.binance.com']

export class MarketData {
  private fetchFn: FetchFn
  /** Spot symbols Binance said do not exist: tried as perpetuals instead. */
  private notSpot = new Set<string>()
  private dead = new Set<string>()
  private spot: string[]
  private perp: string[]
  /** hosts: only a local test stand-in replaces Binance's. */
  constructor(fetchFn: FetchFn = fetch, hosts: { spot?: string[]; perp?: string[] } = {}) {
    this.fetchFn = fetchFn
    this.spot = hosts.spot?.length ? hosts.spot : SPOT_REST
    this.perp = hosts.perp?.length ? hosts.perp : PERP_REST
  }

  private async get(m: Market, path: string): Promise<unknown> {
    const hosts = m.market === 'spot' ? this.spot : this.perp
    let err: unknown = new Error('no host')
    for (const h of hosts) {
      try {
        const r = await this.fetchFn(h + path, { signal: AbortSignal.timeout(10_000) })
        if (r.status === 400) {
          const e = new Error('HTTP 400 ' + h + path) as Error & { invalid?: boolean }
          e.invalid = true
          throw e
        }
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + h + path)
        return await r.json()
      } catch (e) {
        if ((e as { invalid?: boolean }).invalid) throw e
        err = e
      }
    }
    throw err
  }

  /** Spot unless Binance has no such spot pair, then the perpetual of that name. */
  resolve(m: Market): Market {
    return m.market === 'spot' && this.notSpot.has(m.symbol) ? { market: 'perp', symbol: m.symbol } : m
  }

  private async withFallback<T>(m0: Market, fn: (m: Market) => Promise<T>): Promise<T | null> {
    const m = this.resolve(m0)
    const key = m.market + ':' + m.symbol
    if (this.dead.has(key)) return null
    try {
      return await fn(m)
    } catch (e) {
      if (!(e as { invalid?: boolean }).invalid) throw e
      if (m.market === 'spot') {
        this.notSpot.add(m.symbol)
        return this.withFallback(m0, fn)
      }
      this.dead.add(key)
      return null
    }
  }

  async quote(m0: Market): Promise<Quote | null> {
    return this.withFallback(m0, async (m) => {
      const path = (m.market === 'spot' ? '/api/v3/ticker/24hr?symbol=' : '/fapi/v1/ticker/24hr?symbol=') + m.symbol
      const d = (await this.get(m, path)) as { lastPrice?: string; priceChangePercent?: string }
      const last = Number(d?.lastPrice)
      if (!(last > 0)) throw new Error('no price for ' + m.symbol)
      return { last, pct: Number(d?.priceChangePercent) || 0 }
    })
  }

  async klines(m0: Market, tf: string, limit: number, startTime?: number): Promise<Candle[] | null> {
    return this.withFallback(m0, async (m) => {
      const path =
        (m.market === 'spot' ? '/api/v3/klines' : '/fapi/v1/klines') +
        '?symbol=' + m.symbol + '&interval=' + encodeURIComponent(tf) + '&limit=' + limit +
        (startTime != null ? '&startTime=' + Math.floor(startTime) : '')
      const rows = (await this.get(m, path)) as unknown[][]
      if (!Array.isArray(rows)) return []
      return rows.map((k) => ({ t: +k[0]!, o: +k[1]!, h: +k[2]!, l: +k[3]!, c: +k[4]!, v: +k[5]! }))
    })
  }

  /** Highest and lowest trade since `since` (1m bars), for crossings between two checks. */
  async rangeSince(m: Market, since: number, now: number): Promise<{ hi: number; lo: number } | null> {
    const from = Math.max(since, now - 60 * 60_000)
    const bars = await this.klines(m, '1m', 61, Math.floor(from / 60_000) * 60_000)
    if (!bars || !bars.length) return null
    return { hi: Math.max(...bars.map((b) => b.h)), lo: Math.min(...bars.map((b) => b.l)) }
  }
}
