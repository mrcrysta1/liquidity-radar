// One evaluation pass: every enabled device's or browser subscription's owner
// → their synced alerts → fresh Binance data → judge (./engine) → FCM to each
// of the owner's phones and Web Push to each of their browsers (./webpush).
// `npm run push` repeats it every few seconds and keeps the state in memory
// (written back every minute, and at once after a fire); `npm run push:once`
// (the scheduled GitHub fallback) loads the state, runs once and saves it.
import { candleKey, judge, marketOf, rulesFromSettings } from './engine.ts'
import type { AlertRule, AlertState, Candle, Market, Quote, Verdict } from './engine.ts'
import type { Fcm, SendResult } from './fcm.ts'
import type { MarketData } from './market.ts'
import type { Store, WebSub } from './store.ts'
import type { WebPush } from './webpush.ts'

/** The app's notification channel (liquidity-radar-react/src/features/alerts/nativeNotify.ts). */
export const ALERT_CHANNEL = 'lr-alerts'
/** Bars loaded for a technical rule: the app's warm-up length. */
const TECH_BARS = 300
/** A gap longer than this between two checks is filled from 1m bars (wicks through a level). */
const RANGE_GAP_MS = 75_000

export interface Deps {
  store: Store
  market: MarketData
  /** Firebase (Android phones); absent when FCM_SERVICE_ACCOUNT_* is not set. */
  fcm?: Pick<Fcm, 'send'> | null
  /** Web Push (browsers); absent when VAPID_* is not set. */
  web?: Pick<WebPush, 'send'> | null
  now?: () => number
  log?: (...a: unknown[]) => void
}

export interface Memory {
  states: Map<string, AlertState> | null
  dirty: Set<string>
  lastFlush: number
  /** Klines by candleKey, refreshed at most once a minute. */
  candles: Map<string, { at: number; bars: Candle[] }>
}

export const newMemory = (): Memory => ({ states: null, dirty: new Set(), lastFlush: 0, candles: new Map() })

export interface PassResult {
  users: number
  rules: number
  fired: number
  /** FCM pushes to phones: delivered / dead tokens removed. */
  sent: number
  dropped: number
  /** Web Push to browsers: delivered / gone subscriptions removed. */
  webSent: number
  webDropped: number
  errors: number
}

const sk = (u: string, a: string) => u + '|' + a

export async function runPass(d: Deps, mem: Memory, opts: { flushMs?: number } = {}): Promise<PassResult> {
  const now = (d.now ?? Date.now)()
  const log = d.log ?? console.log
  const res: PassResult = { users: 0, rules: 0, fired: 0, sent: 0, dropped: 0, webSent: 0, webDropped: 0, errors: 0 }

  // DELIVERY targets: phones (FCM tokens) and browsers (Web Push subscriptions),
  // each only when that channel is configured. Their owners are the users judged.
  const devices = d.fcm ? await d.store.devices() : []
  const tokens = new Map<string, string[]>()
  devices.forEach((x) => tokens.set(x.user_id, [...(tokens.get(x.user_id) || []), x.fcm_token]))
  const webSubs = new Map<string, WebSub[]>()
  if (d.web) for (const s of await d.store.webSubs()) webSubs.set(s.user_id, [...(webSubs.get(s.user_id) || []), s])
  const users = [...new Set([...tokens.keys(), ...webSubs.keys()])]
  res.users = users.length
  if (!users.length) return res

  const byUser = new Map<string, AlertRule[]>()
  for (const row of await d.store.alerts(users)) byUser.set(row.user_id, rulesFromSettings(row.alerts))
  if (!mem.states) {
    mem.states = new Map((await d.store.states(users)).map((s) => [sk(s.user_id, s.alert_id), s]))
  }
  const states = mem.states

  // Data the rules need: one quote per market, one kline window per market+interval.
  const quotes = new Map<string, Quote | null>()
  const ranges = new Map<string, { hi: number; lo: number } | null>()
  const mkey = (m: Market) => m.market + ':' + m.symbol
  for (const [uid, rules] of byUser) {
    for (const r of rules) {
      res.rules++
      const m = marketOf(r.sym!)!
      try {
        if (r.kind === 'price' && !quotes.has(mkey(m))) quotes.set(mkey(m), await d.market.quote(m))
        if (r.kind === 'technical') {
          const k = candleKey(m, r.tf || '15m')
          const c = mem.candles.get(k)
          if (!c || now - c.at > 60_000) {
            const bars = await d.market.klines(m, r.tf || '15m', TECH_BARS)
            mem.candles.set(k, { at: now, bars: bars || [] })
          }
        }
        // Crossings between two checks far apart: the 1m highs/lows since the last one.
        const s = states.get(sk(uid, r.id))
        const since = s?.last_checked_at ? Date.parse(s.last_checked_at) : NaN
        if (r.kind === 'price' && /^crosses/.test(r.condition) && now - since > RANGE_GAP_MS) {
          const rk = mkey(m) + '@' + Math.floor(since / 60_000)
          if (!ranges.has(rk)) ranges.set(rk, await d.market.rangeSince(m, since, now))
        }
      } catch (e) {
        res.errors++
        log('[push] data for', r.sym, 'failed:', e instanceof Error ? e.message : e)
      }
    }
  }

  const fired: AlertState[] = []
  for (const [uid, rules] of byUser) {
    const ids = new Set(rules.map((r) => r.id))
    for (const r of rules) {
      const m = marketOf(r.sym!)!
      const key = sk(uid, r.id)
      const prev = states.get(key) ?? null
      const since = prev?.last_checked_at ? Date.parse(prev.last_checked_at) : NaN
      const q0 = quotes.get(mkey(m))
      const range = ranges.get(mkey(m) + '@' + Math.floor(since / 60_000)) ?? undefined
      const quote = q0 ? { ...q0, range } : q0
      const candles = r.kind === 'technical' ? mem.candles.get(candleKey(m, r.tf || '15m'))?.bars : undefined
      const v = judge(r, { quote, candles }, prev, uid, now)
      if (!v) continue
      states.set(key, v.state)
      mem.dirty.add(key)
      if (!v.fire) continue
      res.fired++
      fired.push(v.state)
      log('[push] fire', r.sym, '·', v.title, '·', v.body)
      await deliver(d, res, log, r, v, tokens.get(uid) || [], webSubs.get(uid) || [])
    }
    // Rules deleted (or switched off) in the app: forget them.
    const gone = [...states.values()].filter((s) => s.user_id === uid && !ids.has(s.alert_id)).map((s) => s.alert_id)
    if (gone.length) {
      try {
        await d.store.dropStates(uid, gone)
        gone.forEach((a) => {
          states.delete(sk(uid, a))
          mem.dirty.delete(sk(uid, a))
        })
      } catch (e) {
        res.errors++
        log('[push] could not drop old state:', e instanceof Error ? e.message : e)
      }
    }
  }

  // A fire is written at once (it is what stops a second fire); the moving
  // price/checked columns are flushed every flushMs (0 = now).
  const flushMs = opts.flushMs ?? 0
  const rows =
    now - mem.lastFlush >= flushMs
      ? [...mem.dirty].map((k) => states.get(k)).filter((s): s is AlertState => !!s)
      : fired
  if (rows.length) {
    await d.store.saveStates(rows)
    if (rows !== fired) {
      mem.dirty.clear()
      mem.lastFlush = now
    } else fired.forEach((s) => mem.dirty.delete(sk(s.user_id, s.alert_id)))
  } else if (now - mem.lastFlush >= flushMs) mem.lastFlush = now
  return res
}

// ---------------------------------------------------------------- DELIVERY

/** Where a tapped notification opens the app (public/sw.js, pushRegister.ts). */
export const alertUrl = (sym: string) => '/?sym=' + encodeURIComponent(sym)

/**
 * A fired rule → the same title/body/data to every phone (FCM) and browser
 * (Web Push) of its owner. Dead targets are removed from the store; counts
 * per channel go on `res`. Never throws: one failed target does not stop the rest.
 */
export async function deliver(
  d: Pick<Deps, 'fcm' | 'web' | 'store'>,
  res: PassResult,
  log: (...a: unknown[]) => void,
  r: AlertRule,
  v: Pick<Verdict, 'title' | 'body'>,
  fcmTokens: string[],
  subs: WebSub[],
): Promise<void> {
  const data = { sym: r.sym!, tf: r.tf || '', ruleId: r.id, kind: 'alert', url: alertUrl(r.sym!) }
  const tag = 'alert-' + r.id
  const outcome = async (channel: 'fcm' | 'web', out: SendResult, drop: () => Promise<void>) => {
    if (out.ok) res[channel === 'fcm' ? 'sent' : 'webSent']++
    else if (out.drop) {
      res[channel === 'fcm' ? 'dropped' : 'webDropped']++
      log('[push] dropping dead ' + (channel === 'fcm' ? 'device token' : 'web subscription') + ':', out.reason)
      await drop()
    } else {
      res.errors++
      log('[push] ' + channel + ' send failed:', out.reason)
    }
  }
  for (const token of fcmTokens) {
    if (!d.fcm) break
    try {
      const out = await d.fcm.send({ token, title: v.title, body: v.body, data, channel: ALERT_CHANNEL, tag })
      await outcome('fcm', out, () => d.store.dropDevice(token))
    } catch (e) {
      res.errors++
      log('[push] fcm send failed:', e instanceof Error ? e.message : e)
    }
  }
  for (const sub of subs) {
    if (!d.web) break
    try {
      const out = await d.web.send(sub, { title: v.title, body: v.body, tag, data })
      await outcome('web', out, () => d.store.dropWebSub(sub.endpoint))
    } catch (e) {
      res.errors++
      log('[push] web send failed:', e instanceof Error ? e.message : e)
    }
  }
}
