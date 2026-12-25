// Advanced (Pro-adopted) REST data fetchers for the Radar tab.
// Adds deep order book (liquidity score), OI history + long/short (futures
// positioning) and a cross-exchange fan-out. Uses the app's shared jget and
// writes into the single app state object, matching services/marketData.ts.
import { jget } from '../../api/client'
import { binancePerpOf, isInstrument } from '../../constants/instruments'
import { isSynthetic, RATIO_NA } from '../../services/syntheticSymbol'
import { state } from '../../services/store'
import { cachedFunding } from '../../services/marketData'
import { futuresSymbolOf, symbolScoped } from '../../services/symbolScope'
import { VENUES, isUsdQuoted } from './venues'

export interface DeepOb {
  bids: { price: number; size: number }[]
  asks: { price: number; size: number }[]
}
export interface OiPoint {
  ts: number
  openInterest: number
}
export interface LongShortRow {
  ts: number
  longAccount: number
  shortAccount: number
  ratio: number
}
export interface CrossExRow {
  id: string
  name: string
  /** The base this row quotes (BTC, ETH…), so a held row never crosses coins. */
  base?: string
  kind: 'spot' | 'perp'
  /** Quoted in USD rather than USDT — comparable, but worth flagging. */
  usd: boolean
  last?: number
  vol?: number
  spread?: number
  funding?: number
  err?: string
}

const baseOf = (sym: string): string => sym.replace(/USDT$/i, '')

// Each fetch is scoped to the symbol it asked for (services/symbolScope): a
// response for a coin the user has since left is dropped, and a failure for
// the current coin clears the field rather than leaving the previous coin's
// data standing in for it.
const current = (): string => state.symbol

/** The coin whose last deep-book fetch failed (network, empty answer); cleared by a success or a coin change. */
let deepObFailedFor: string | null = null
/** The current coin's deep order book could not be loaded — the Home Liquidity tile shows an error with a retry. */
export const deepObFailed = (): boolean => deepObFailedFor === state.symbol

export async function fetchDeepOB(): Promise<void> {
  // A ratio / spread has no book of its own.
  if (isSynthetic(state.symbol)) {
    state.deepOb = null
    return
  }
  // An instrument (gold, silver…) has no spot book on Binance — spot answers
  // 400 — only its USD-M perpetual's; one with no perpetual has no book here.
  const instr = isInstrument(state.symbol)
  if (instr && !binancePerpOf(state.symbol)) {
    state.deepOb = null
    return
  }
  await symbolScoped(
    current,
    (sym) =>
      jget(
        instr
          ? 'https://fapi.binance.com/fapi/v1/depth?symbol=' + binancePerpOf(sym) + '&limit=500'
          : 'https://api.binance.com/api/v3/depth?symbol=' + sym + '&limit=500',
      ) as Promise<{
        bids: Array<[string | number, string | number]>
        asks: Array<[string | number, string | number]>
      }>,
    (d) => {
      if (!d || !Array.isArray(d.bids) || !d.bids.length) throw new Error('empty')
      state.deepOb = {
        bids: d.bids.map((b) => ({ price: +b[0], size: +b[1] })),
        asks: d.asks.map((a) => ({ price: +a[0], size: +a[1] })),
      }
      deepObFailedFor = null
    },
    (e, sym) => {
      console.warn('deepOB', e)
      state.deepOb = null
      deepObFailedFor = sym
    },
  )
}

export async function fetchOIHist(): Promise<void> {
  const fut = futuresSymbolOf(state.symbol)
  if (!fut) {
    state.oiHist = null
    return
  }
  await symbolScoped(
    current,
    () =>
      jget(
        'https://fapi.binance.com/futures/data/openInterestHist?symbol=' + fut.sym + '&period=1h&limit=96',
      ) as Promise<Array<{ sumOpenInterest: string; timestamp: number }>>,
    (d) => {
      if (!Array.isArray(d) || !d.length) throw new Error('empty')
      // In spot units, like state.oi (a 1000PEPE contract is 1000 PEPE).
      state.oiHist = d.map((x) => ({ ts: Number(x.timestamp), openInterest: +x.sumOpenInterest * fut.mult }))
    },
    (e) => {
      console.warn('oiHist', e)
      state.oiHist = null
    },
  )
}

export async function fetchLongShort(): Promise<void> {
  const fut = futuresSymbolOf(state.symbol)
  if (!fut) {
    state.ls = null
    return
  }
  await symbolScoped(
    current,
    () =>
      jget(
        'https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=' +
          fut.sym +
          '&period=1h&limit=96',
      ) as Promise<Array<{ longAccount: string; shortAccount: string; longShortRatio: string; timestamp: number }>>,
    (d) => {
      if (!Array.isArray(d) || !d.length) throw new Error('empty')
      state.ls = d.map((x) => ({
        ts: Number(x.timestamp),
        longAccount: +x.longAccount,
        shortAccount: +x.shortAccount,
        ratio: +x.longShortRatio,
      }))
    },
    (e) => {
      console.warn('longShort', e)
      state.ls = null
    },
  )
}

async function safe<T>(p: Promise<T>): Promise<{ ok: true; v: T } | { ok: false }> {
  try {
    return { ok: true, v: await p }
  } catch {
    return { ok: false }
  }
}

const PREMIUM_URL = /^https:\/\/fapi\.binance\.com\/fapi\/v1\/premiumIndex\?symbol=([A-Z0-9]+)$/

/**
 * A venue URL the app already polls for this symbol: Binance's premiumIndex
 * is fetched every 30 s by marketData.fetchFR, so a fresh row for the same
 * contract is handed back instead of being downloaded again every 15 s.
 */
function fromState(url: string): Promise<{ ok: true; v: unknown }> | undefined {
  const m = PREMIUM_URL.exec(url)
  if (!m) return undefined
  const row = cachedFunding(m[1])
  return row === undefined ? undefined : Promise.resolve({ ok: true as const, v: row })
}

// A venue the network cannot reach (blocked region, firewall, outage) used
// to be asked again every poll, forever: dozens of failed requests a minute.
// Now each failure doubles the wait before the next try, up to ten minutes,
// and one success resets it.
const venueBackoff = new Map<string, { fails: number; until: number }>()
const VENUE_BASE_MS = 30_000
const VENUE_MAX_MS = 600_000

export function venueRetryIn(id: string, now = Date.now()): number {
  const b = venueBackoff.get(id)
  return b && b.until > now ? b.until - now : 0
}

export function noteVenue(id: string, ok: boolean, now = Date.now()): void {
  if (ok) {
    venueBackoff.delete(id)
    return
  }
  const fails = (venueBackoff.get(id)?.fails ?? 0) + 1
  venueBackoff.set(id, { fails, until: now + Math.min(VENUE_MAX_MS, VENUE_BASE_MS * 2 ** (fails - 1)) })
}

export async function fetchCrossExchange(): Promise<void> {
  // None of these venues list metals, FX, indices or equities. "No market" is
  // already how this table says so, which beats firing a 400 at every venue.
  if (isInstrument(state.symbol) || isSynthetic(state.symbol)) {
    const err = isSynthetic(state.symbol) ? RATIO_NA : 'no market'
    state.crossEx = VENUES.map((v) => ({
      id: v.id, name: v.name, kind: v.kind, usd: isUsdQuoted(v.id), err,
    }))
    return
  }
  const asked = state.symbol
  const base = baseOf(asked)
  const rows = await Promise.all(
    VENUES.map(async (v): Promise<CrossExRow> => {
      const sym = v.symbol(base)
      const row: CrossExRow = { id: v.id, name: v.name, base, kind: v.kind, usd: isUsdQuoted(v.id) }
      // No market here is an answer, not a failure — say which it is.
      if (!sym) return { ...row, err: 'no market' }
      const wait = venueRetryIn(v.id)
      if (wait) {
        // Keep showing the last good quote while it waits, if there is one —
        // for this coin only, or BTC's price would sit in ETH's table.
        const prev = state.crossEx?.find(
          (r: CrossExRow) => r.id === v.id && r.base === base && r.last != null,
        )
        return prev ? { ...prev } : { ...row, err: 'unreachable · retry in ' + Math.ceil(wait / 1000) + 's' }
      }
      const res = await Promise.all(v.urls(sym).map((u) => fromState(u) ?? safe(jget(u))))
      let q
      try {
        q = v.parse(res.map((r) => (r.ok ? r.v : undefined)))
      } catch {
        noteVenue(v.id, false)
        return { ...row, err: 'bad response' }
      }
      noteVenue(v.id, q.last != null)
      if (q.last == null) return { ...row, err: 'unreachable' }
      const spread =
        q.bid && q.ask && q.bid > 0 ? ((q.ask - q.bid) / ((q.ask + q.bid) / 2)) * 1e4 : undefined
      return { ...row, last: q.last, vol: q.vol, spread, funding: q.funding }
    }),
  )
  // The user moved on while the venues answered: these rows are not theirs.
  if (state.symbol !== asked) return
  state.crossEx = rows
}
