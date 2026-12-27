// The data-gathering half of a pass (run.ts calls it before judging): what
// every rule of every user needs this time, fetched once per market and
// interval however many users ask for it, within a budget, and never letting
// one failing symbol, script or user stop the rest.
//   price      a 24h quote per market (+ the 1m range since the last check
//              when two checks are far apart, so a wick through a level counts)
//   technical  TECH_BARS klines per market + interval
//   cond       COND_BARS klines, then ./pine builds the series — Pine runs are
//              capped per pass and handed out round-robin across users, so a
//              user with forty scripts cannot starve the others
//   deriv      ./deriv, the OI buffers loaded from / saved to push_meta
//   watchlist  the user's synced favourites (./watch) → quotes or klines
import { candleKey, marketOf } from './engine.ts'
import type { AlertRule, AlertState, Candle, JudgeData, Market, Quote } from './engine.ts'
import { DerivFeed } from './deriv.ts'
import type { MarketData } from './market.ts'
import { PineRunner, condContext } from './pine.ts'
import type { PushStore as Store } from './store.ts'
import { watchSymbols } from './watch.ts'
import type { WatchPrefs } from './watch.ts'
import { isInstrument } from '../../../liquidity-radar-react/src/constants/instruments.ts'
import { tfDef, tfMs } from '../../../liquidity-radar-react/src/services/timeframe.ts'

/** Bars loaded for a technical rule: the app's warm-up length. */
export const TECH_BARS = 300
/** Bars a conditions rule (indicators, Pine) runs on. */
export const COND_BARS = 500
/** Favourites a watchlist technical rule judges — capped, as in the app (alerts.ts). */
export const WATCH_TECH_MAX = 40
/** A gap longer than this between two checks is filled from 1m bars (wicks through a level). */
const RANGE_GAP_MS = 75_000
/** Klines are reused within this many ms (the always-on worker passes every 10 s). */
const KLINE_TTL_MS = 60_000

export interface DataDeps {
  store: Store
  market: Pick<MarketData, 'quote' | 'klines' | 'rangeSince'>
  pine: PineRunner
  deriv: DerivFeed
  log: (...a: unknown[]) => void
}

export interface DataMemory {
  /** Klines by candleKey, refreshed at most once a minute. */
  candles: Map<string, { at: number; bars: Candle[]; limit?: number }>
  /** Round-robin offset for the Pine budget: which user goes first this pass. */
  rr: number
}

export interface Timings {
  /** Quotes, klines and watchlist fetches (concurrent). */
  market: number
  cond: number
  deriv: number
  /** Pine runs this pass and their wall-clock total. */
  pineRuns: number
  pineMs: number
}

export interface Gathered {
  /** JudgeData by "user|alertId". */
  data: Map<string, JudgeData>
  /** Rules not judged this pass because the Pine budget ran out (judged next pass). */
  skipped: number
  errors: number
  timings: Timings
}

const sk = (u: string, a: string) => u + '|' + a
const mkey = (m: Market) => m.market + ':' + m.symbol
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function gather(
  d: DataDeps,
  mem: DataMemory,
  byUser: Map<string, AlertRule[]>,
  states: Map<string, AlertState>,
  now: number,
): Promise<Gathered> {
  const out = new Map<string, JudgeData>()
  const timings: Timings = { market: 0, cond: 0, deriv: 0, pineRuns: 0, pineMs: 0 }
  let errors = 0
  let skipped = 0
  const dataOf = (key: string): JudgeData => {
    let x = out.get(key)
    if (!x) out.set(key, (x = {}))
    return x
  }

  // ---- one quote per market, one kline window per market + interval
  const quotes = new Map<string, Promise<Quote | null>>()
  const quote = (m: Market): Promise<Quote | null> => {
    const k = mkey(m)
    let p = quotes.get(k)
    if (!p) {
      p = d.market.quote(m).catch((e) => {
        errors++
        d.log('[push] quote for', m.symbol, 'failed:', errText(e))
        return null
      })
      quotes.set(k, p)
    }
    return p
  }
  const klinesInFlight = new Map<string, Promise<Candle[] | null>>()
  const klines = (m: Market, tf: string, limit: number): Promise<Candle[] | null> => {
    const k = candleKey(m, tf)
    const c = mem.candles.get(k)
    if (c && now - c.at <= KLINE_TTL_MS && (c.limit ?? c.bars.length) >= limit) return Promise.resolve(c.bars)
    let p = klinesInFlight.get(k)
    if (!p) {
      p = d.market
        .klines(m, tf, limit)
        .then((bars) => {
          mem.candles.set(k, { at: now, bars: bars || [], limit })
          return bars
        })
        .catch((e) => {
          errors++
          d.log('[push] klines for', m.symbol, tf, 'failed:', errText(e))
          return null
        })
      klinesInFlight.set(k, p)
    }
    return p
  }

  // ---- price + technical (and the watchlist rules' favourites)
  let t0 = Date.now()
  const users = [...byUser.keys()]
  const wantPrefs = users.filter((u) => byUser.get(u)!.some((r) => r.kind === 'watchlist'))
  const prefs = new Map<string, WatchPrefs>()
  if (wantPrefs.length) {
    try {
      const rows = (await (d.store as Partial<Store>).prefs?.(wantPrefs)) ?? []
      rows.forEach((p) => prefs.set(p.user_id, p))
    } catch (e) {
      errors++
      d.log('[push] watchlists could not be read:', errText(e))
    }
  }
  const condRules: Array<{ uid: string; rule: AlertRule }> = []
  const derivRules: Array<{ uid: string; rule: AlertRule }> = []
  const jobs: Promise<unknown>[] = []
  for (const [uid, rules] of byUser) {
    for (const r of rules) {
      const key = sk(uid, r.id)
      try {
        if (r.kind === 'price') {
          const m = marketOf(r.sym!)!
          const s = states.get(key)
          const since = s?.last_checked_at ? Date.parse(s.last_checked_at) : NaN
          jobs.push(
            (async () => {
              const q = await quote(m)
              if (!q) return
              let range: { hi: number; lo: number } | undefined
              // Crossings between two checks far apart: the 1m highs/lows since the last one.
              if (/^crosses/.test(r.condition) && now - since > RANGE_GAP_MS) {
                range = (await d.market.rangeSince(m, since, now).catch(() => null)) ?? undefined
              }
              dataOf(key).quote = range ? { ...q, range } : q
            })(),
          )
        } else if (r.kind === 'technical') {
          const m = marketOf(r.sym!)!
          jobs.push(klines(m, r.tf || '15m', TECH_BARS).then((bars) => void (dataOf(key).candles = bars)))
        } else if (r.kind === 'cond') {
          condRules.push({ uid, rule: r })
          // Start the fetch now; the Pine run waits for its turn below.
          jobs.push(klines(marketOf(r.sym!)!, r.tf || '15m', COND_BARS))
        } else if (r.kind === 'deriv') {
          derivRules.push({ uid, rule: r })
        } else if (r.kind === 'watchlist') {
          const syms = watchSymbols(prefs.get(uid) ?? {})
          const tf = r.tf || '15m'
          if (r.tech) {
            const ms = tfMs(tfDef(tf))
            const picks = syms.slice(0, WATCH_TECH_MAX).filter((s) => !isInstrument(s) && marketOf(s))
            jobs.push(
              Promise.all(picks.map((s) => klines(marketOf(s)!, tf, TECH_BARS).then((bars) => ({ symbol: s, candles: bars || [] })))).then(
                (rows) => void (dataOf(key).watch = { candles: rows.filter((x) => x.candles.length), tfMs: ms }),
              ),
            )
          } else {
            const picks = syms.filter((s) => marketOf(s))
            jobs.push(
              Promise.all(picks.map((s) => quote(marketOf(s)!).then((q) => (q ? { symbol: s, pct: q.pct } : null)))).then(
                (rows) => void (dataOf(key).watch = { tickers: rows.filter((x): x is { symbol: string; pct: number } => !!x) }),
              ),
            )
          }
        }
      } catch (e) {
        errors++
        d.log('[push] data for', r.sym, 'failed:', errText(e))
      }
    }
  }
  await Promise.all(jobs)
  timings.market = Date.now() - t0

  // ---- conditions: round-robin across users under the Pine budget
  t0 = Date.now()
  d.pine.reset()
  if (condRules.length) {
    const order = rotate(users, mem.rr++ % Math.max(1, users.length))
    const queues = order.map((u) => condRules.filter((x) => x.uid === u))
    for (let round = 0; queues.some((q) => q.length > round); round++) {
      for (const q of queues) {
        const job = q[round]
        if (!job) continue
        const key = sk(job.uid, job.rule.id)
        const m = marketOf(job.rule.sym!)!
        const bars = await klines(m, job.rule.tf || '15m', COND_BARS)
        if (!bars || !bars.length) continue
        const data = dataOf(key)
        data.candles = bars
        // The runner answers from its per-pass cache before counting the budget,
        // so a script another user already ran on these bars is always served.
        try {
          const cond = await condContext(job.rule, bars, d.pine)
          if (cond === null) skipped++
          else data.cond = cond
        } catch (e) {
          errors++
          d.log('[push] conditions for', job.rule.sym, 'failed:', errText(e))
          data.cond = { error: errText(e).slice(0, 300) }
        }
      }
    }
  }
  timings.cond = Date.now() - t0
  timings.pineRuns = d.pine.count
  timings.pineMs = d.pine.ms

  // ---- derivatives
  t0 = Date.now()
  if (derivRules.length) {
    d.deriv.reset()
    const store = d.store as Partial<Store>
    const needsOi = derivRules.some((x) => /^oi_/.test(x.rule.condition))
    if (needsOi && store.meta) await d.deriv.load(store as Parameters<DerivFeed['load']>[0])
    for (const { uid, rule } of derivRules) {
      try {
        const got = await d.deriv.collect(rule, now)
        if (got) dataOf(sk(uid, rule.id)).deriv = got
      } catch (e) {
        errors++
        d.log('[push] derivatives for', rule.sym, 'failed:', errText(e))
      }
    }
    if (needsOi && store.setMeta) {
      const keep = derivRules.filter((x) => /^oi_/.test(x.rule.condition)).map((x) => x.rule.sym!)
      await d.deriv.save(store as Parameters<DerivFeed['save']>[0], keep).catch((e) => {
        errors++
        d.log('[push] OI history could not be saved:', errText(e))
      })
    }
  }
  timings.deriv = Date.now() - t0
  return { data: out, skipped, errors, timings }
}

/** `xs` starting at index `i`, wrapping round. */
export function rotate<T>(xs: T[], i: number): T[] {
  if (!xs.length) return xs
  const k = ((i % xs.length) + xs.length) % xs.length
  return xs.slice(k).concat(xs.slice(0, k))
}
