// Data for "Derivatives" alert rules (./derivRules). Free, keyless Binance
// USDⓈ-M endpoints, polled every 60 s and only while at least one enabled
// derivatives rule needs them; nothing runs when none is on. Polling keeps
// going in a background tab on purpose — alerts must fire there too, as the
// price alerts do.
//   funding   /fapi/v1/premiumIndex   (lastFundingRate, normalised to 8 h
//             with /fapi/v1/fundingInfo: some perps settle every 4 h or 1 h)
//   OI        /fapi/v1/openInterest   (contracts; a ring buffer per symbol)
//   L/S       /futures/data/globalLongShortAccountRatio (5 m buckets)
// Liquidations come from the app's one shared forceOrder socket
// (features/liquidations/liqFeed); only prints that arrive after a rule is on
// are counted, so an old cascade restored after a reload never re-alerts.
import { jget } from '../../api/client'
import { isRateLimited } from '../../api/rateLimit'
import { onLiqFeed, startLiqFeed } from '../liquidations/liqFeed'
import {
  DERIV_POLL_MS,
  derivNeeds,
  fundingPer8hPct,
  pushSample,
} from './derivRules'
import type { DerivData, DerivRuleLike, LiqPrint, Sample } from './derivRules'

const FAPI = 'https://fapi.binance.com'
/** Longest liquidation window a rule may use, plus slack. */
const LIQ_KEEP_MS = 61 * 60_000
const LIQ_MAX = 20_000
/** At most this many symbols per metric per poll, so a long rule list cannot burst Binance. */
const MAX_SYMS = 20

const funding = new Map<string, { pct: number; t: number }>()
const oi = new Map<string, Sample[]>()
const ls = new Map<string, { v: number; t: number }>()
/** Symbols Binance futures does not list (HTTP 400): not asked again this session. */
const badSyms = new Set<string>()
let intervals: Map<string, number> | null = null
let intervalsAt = 0

let liqs: LiqPrint[] = []
let liqOff: (() => void) | null = null
let liqLastNotify = 0

let timer: ReturnType<typeof setInterval> | null = null
let polling = false
let needs: ReturnType<typeof derivNeeds> = { funding: [], oi: [], ls: [], liq: false }
const listeners = new Set<() => void>()

/** Told when new derivatives data lands (the engine re-judges its rules). */
export function onDerivData(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
const emit = () => listeners.forEach((f) => f())

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}
const isBad = (e: unknown) => /HTTP 400/.test(String(e))

/** fundingIntervalHours for the perps that differ from 8 h; refreshed hourly. */
async function fundingIntervals(): Promise<Map<string, number>> {
  if (intervals && Date.now() - intervalsAt < 3600_000) return intervals
  try {
    const raw = await jget(FAPI + '/fapi/v1/fundingInfo')
    const m = new Map<string, number>()
    if (Array.isArray(raw))
      for (const r of raw as Record<string, unknown>[]) {
        const h = num(r.fundingIntervalHours)
        if (typeof r.symbol === 'string' && h > 0) m.set(r.symbol, h)
      }
    intervals = m
    intervalsAt = Date.now()
  } catch {
    // Unknown intervals: assume 8 h until the next try, rather than judge nothing.
    intervals = intervals ?? new Map()
  }
  return intervals
}

async function poll(): Promise<void> {
  if (polling || isRateLimited()) return
  polling = true
  let got = false
  try {
    const fs = needs.funding.filter((s) => !badSyms.has(s)).slice(0, MAX_SYMS)
    if (fs.length) {
      const iv = await fundingIntervals()
      for (const s of fs) {
        if (isRateLimited()) break
        try {
          const d = (await jget(FAPI + '/fapi/v1/premiumIndex?symbol=' + encodeURIComponent(s))) as Record<string, unknown>
          const rate = num(d.lastFundingRate)
          if (Number.isFinite(rate)) {
            funding.set(s, { pct: fundingPer8hPct(rate, iv.get(s) ?? 8), t: Date.now() })
            got = true
          }
        } catch (e) {
          if (isBad(e)) badSyms.add(s)
        }
      }
    }
    for (const s of needs.oi.filter((x) => !badSyms.has(x)).slice(0, MAX_SYMS)) {
      if (isRateLimited()) break
      try {
        const d = (await jget(FAPI + '/fapi/v1/openInterest?symbol=' + encodeURIComponent(s))) as Record<string, unknown>
        const v = num(d.openInterest)
        // Binance's own snapshot time, so two answers of one snapshot are not two samples.
        const t = num(d.time)
        if (v > 0) {
          let buf = oi.get(s)
          if (!buf) oi.set(s, (buf = []))
          pushSample(buf, { t: Number.isFinite(t) ? t : Date.now(), v })
          got = true
        }
      } catch (e) {
        if (isBad(e)) badSyms.add(s)
      }
    }
    for (const s of needs.ls.filter((x) => !badSyms.has(x)).slice(0, MAX_SYMS)) {
      if (isRateLimited()) break
      try {
        const raw = await jget(
          FAPI + '/futures/data/globalLongShortAccountRatio?symbol=' + encodeURIComponent(s) + '&period=5m&limit=1',
        )
        const r = Array.isArray(raw) ? (raw[raw.length - 1] as Record<string, unknown> | undefined) : undefined
        const v = num(r?.longShortRatio)
        if (v > 0) {
          // Read time, not the bucket's start: a 5 m bucket is up to 5 m old by design.
          ls.set(s, { v, t: Date.now() })
          got = true
        }
      } catch (e) {
        if (isBad(e)) badSyms.add(s)
      }
    }
  } finally {
    polling = false
  }
  if (got) emit()
}

function startLiq(): void {
  if (liqOff) return
  liqs = []
  startLiqFeed()
  liqOff = onLiqFeed((e) => {
    if (!e) return
    const now = Date.now()
    liqs.push({ sym: e.sym, side: e.side, usd: e.usd, t: e.t })
    if (liqs.length > LIQ_MAX || (liqs.length && liqs[0].t < now - LIQ_KEEP_MS)) {
      liqs = liqs.filter((p) => p.t >= now - LIQ_KEEP_MS).slice(-LIQ_MAX)
    }
    // A cascade is fast: re-judge within seconds instead of the 20 s loop, but
    // at most every 5 s however many prints arrive.
    if (now - liqLastNotify >= 5000) {
      liqLastNotify = now
      emit()
    }
  })
}

function stopLiq(): void {
  liqOff?.()
  liqOff = null
  liqs = []
}

/**
 * Match the pollers to the enabled rules: start the 60 s poll when a polled
 * rule appears (fetching at once), stop it when none is left; listen to the
 * liquidation stream only while a liquidation rule is on.
 */
export function syncDerivPolling(rules: Array<DerivRuleLike & { kind: string; enabled: boolean }>): void {
  const prev = needs
  needs = derivNeeds(rules)
  const polled = needs.funding.length + needs.oi.length + needs.ls.length > 0
  if (polled && !timer) {
    timer = setInterval(() => void poll(), DERIV_POLL_MS)
    void poll()
  } else if (!polled && timer) {
    clearInterval(timer)
    timer = null
  } else if (polled) {
    // A symbol added while polling: fetch it now rather than in up to 60 s.
    const fresh = (a: string[], b: string[]) => a.some((s) => !b.includes(s))
    if (fresh(needs.funding, prev.funding) || fresh(needs.oi, prev.oi) || fresh(needs.ls, prev.ls)) void poll()
  }
  // Forget data no rule asks for any more.
  for (const s of [...funding.keys()]) if (!needs.funding.includes(s)) funding.delete(s)
  for (const s of [...oi.keys()]) if (!needs.oi.includes(s)) oi.delete(s)
  for (const s of [...ls.keys()]) if (!needs.ls.includes(s)) ls.delete(s)
  if (needs.liq) startLiq()
  else stopLiq()
}

/** The data a rule is judged on. */
export function derivDataFor(r: DerivRuleLike): DerivData {
  const s = r.sym || ''
  return {
    funding: funding.get(s),
    oi: oi.get(s),
    ls: ls.get(s),
    liqs: r.condition === 'liq_total' ? liqs : undefined,
    liqLive: !!liqOff,
  }
}

/** Why a derivatives rule is not judged yet, for the rule list; '' when it is. */
export function derivWaiting(r: DerivRuleLike): string {
  const s = r.sym || ''
  if (badSyms.has(s)) return 'not a Binance futures symbol'
  if (r.condition === 'oi_rise' || r.condition === 'oi_drop') {
    const buf = oi.get(s)
    const span = buf && buf.length > 1 ? buf[buf.length - 1].t - buf[0].t : 0
    if (span < (r.value2 || 15) * 60_000 - 30_000) return 'collecting OI history'
    return ''
  }
  if (r.condition.startsWith('funding') && !funding.has(s)) return 'waiting for data'
  if (r.condition.startsWith('ls_') && !ls.has(s)) return 'waiting for data'
  return ''
}
