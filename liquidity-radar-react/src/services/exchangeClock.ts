// The exchange's clock, not the device's.
//
// Bar open times, trade times and kline close flags all arrive stamped by the
// exchange, and the candle countdown, the "newest bar already closed" checks
// and the closed-bars-only filters compared them with Date.now(). A phone whose
// clock runs a few seconds fast showed SYNC (its bar "closed" seconds ago) or
// a short countdown while the data was fine; one running slow counted a closed
// bar as still forming. One round trip to /api/v3/time gives the offset, and
// everything that compares a bar time with "now" reads exchangeNow().
//
// No imports on purpose: this is pulled in by modules that also run inside the
// ML worker and in the plain-Node engine tests, so the fetcher is injected by
// startExchangeClock (engine/app passes the rate-limited jget).

export const TIME_URL = 'https://api.binance.com/api/v3/time'
/**
 * An answer further off than an hour is a bad sample (a proxy's cached reply,
 * a captive portal), not a clock reading: it is ignored and the previous
 * offset kept.
 */
export const MAX_OFFSET_MS = 3_600_000
/** The clock drifts slowly; a re-check every 15 minutes is plenty. */
export const RECHECK_MS = 15 * 60_000
/** On return to the tab a sample younger than this is still trusted. */
const REVISIT_FRESH_MS = 60_000

let offset = 0
let known = false
let sampledAt = 0

/** Now, by the exchange's clock: Date.now() corrected by the measured offset (0 until known). */
export function exchangeNow(): number {
  return Date.now() + offset
}

/** serverTime − device time in ms; positive when the device runs slow. 0 until measured. */
export function clockOffset(): number {
  return offset
}

/** Whether a sample has been accepted since boot. */
export function clockKnown(): boolean {
  return known
}

/**
 * offset = serverTime − (t0 + rtt/2): the server's reading, taken as of the
 * middle of the round trip, against the device's reading at that moment.
 */
export function offsetFrom(t0: number, t1: number, serverTime: number): number {
  return serverTime - (t0 + (t1 - t0) / 2)
}

/** The offset to keep after a sample: `next` when plausible, else `prev` unchanged. */
export function acceptOffset(prev: number, next: unknown): number {
  const n = typeof next === 'number' ? next : NaN
  if (!Number.isFinite(n) || Math.abs(n) > MAX_OFFSET_MS) return prev
  return Math.round(n)
}

/** The `serverTime` out of Binance's reply, or null for anything else. */
export function serverTimeOf(body: unknown): number | null {
  if (!body || typeof body !== 'object') return null
  const st = (body as { serverTime?: unknown }).serverTime
  return typeof st === 'number' && Number.isFinite(st) && st > 0 ? st : null
}

export type TimeFetch = (url: string) => Promise<unknown>

/** Label for diagnostics: "+0.3 s" (device slow), "−2.1 s" (device fast), "0.0 s", or "unknown". */
export function offsetLabel(ms: number, isKnown = known): string {
  if (!isKnown) return 'unknown'
  const s = Math.abs(ms) / 1000
  const sign = ms > 0 ? '+' : ms < 0 ? '−' : ''
  return sign + (s >= 100 ? Math.round(s) : s.toFixed(1)) + ' s'
}

/**
 * One round trip. Returns true when the offset was updated; on a failed
 * request, a malformed body or an absurd answer the previous offset stands.
 */
export async function sampleClock(fetchTime: TimeFetch): Promise<boolean> {
  const t0 = Date.now()
  let body: unknown
  try {
    body = await fetchTime(TIME_URL)
  } catch {
    return false
  }
  const t1 = Date.now()
  const st = serverTimeOf(body)
  if (st == null) return false
  const raw = offsetFrom(t0, t1, st)
  if (!Number.isFinite(raw) || Math.abs(raw) > MAX_OFFSET_MS) return false
  offset = acceptOffset(offset, raw)
  known = true
  sampledAt = t1
  return true
}

let started = false
let timer: ReturnType<typeof setInterval> | null = null

/**
 * Measure once now, again every RECHECK_MS while the page is visible, and on
 * return to the tab when the last sample is older than a minute.
 */
export function startExchangeClock(fetchTime: TimeFetch): void {
  if (started) return
  started = true
  const hidden = (): boolean => typeof document !== 'undefined' && document.hidden
  const run = (): void => {
    void sampleClock(fetchTime)
  }
  run()
  timer = setInterval(() => {
    if (!hidden()) run()
  }, RECHECK_MS)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!hidden() && Date.now() - sampledAt > REVISIT_FRESH_MS) run()
    })
  }
}

/** Tests only: back to "nothing measured". */
export function __resetExchangeClock(): void {
  offset = 0
  known = false
  sampledAt = 0
  started = false
  if (timer) clearInterval(timer)
  timer = null
}
