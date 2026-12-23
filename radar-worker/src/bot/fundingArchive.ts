// Funding history from Binance's public archive host (data.binance.vision),
// for when fapi.binance.com refuses the request (HTTP 451 on GitHub's US
// runners). The archive host is not geo-blocked.
//
//   Completed months  futures/um/monthly/fundingRate/<SYM>/<SYM>-fundingRate-YYYY-MM.zip
//                     (calc_time,funding_interval_hours,last_funding_rate) —
//                     the real settlements.
//   Recent days       the monthly file appears after the month ends, so the
//                     current month (and last month until its file is out) is
//                     rebuilt from daily 1m premium-index klines
//                     (futures/um/daily/premiumIndexKlines/<SYM>/1m/...), which
//                     run ~1-2 days behind: F = P + clamp(I − P, ±0.05%), with
//                     P the weighted average premium of the interval (later
//                     minutes weigh more) and I = 0.01% per 8 h. The days not
//                     yet published are a gap (no invented values).
//
// Each file is a zip with one CSV, inflated with node:zlib (no dependency).
// Files are fetched one at a time and kept per process (the bot runs ~5.5 h).
import { inflateRawSync } from 'node:zlib'
import type { Funding } from './data.ts'

export const ARCHIVE_HOST = 'https://data.binance.vision'
const DAY = 86_400_000
const HOUR = 3_600_000
/** Interest component per 8 h (Binance default, 0.03% a day). */
export const INTEREST_8H = 0.0001
/** The clamp on (interest − premium) in Binance's formula. */
export const CLAMP = 0.0005

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>

/** The text of the first file in a zip (stored or deflated; no zip64). */
export function unzipFirst(buf: Uint8Array): string {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('zip: no end of central directory')
  if (v.getUint16(eocd + 10, true) < 1) throw new Error('zip: empty')
  const cd = v.getUint32(eocd + 16, true)
  if (v.getUint32(cd, true) !== 0x02014b50) throw new Error('zip: bad central directory')
  const method = v.getUint16(cd + 10, true)
  const size = v.getUint32(cd + 20, true)
  const local = v.getUint32(cd + 42, true)
  if (v.getUint32(local, true) !== 0x04034b50) throw new Error('zip: bad local header')
  const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
  const data = buf.subarray(start, start + size)
  if (method === 0) return Buffer.from(data).toString('utf8')
  if (method === 8) return inflateRawSync(data).toString('utf8')
  throw new Error('zip: unsupported method ' + method)
}

/** Rows of a CSV with a header line, as {column: value}. */
function csvRows(text: string): Array<Record<string, string>> {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (!lines.length) return []
  // Old archive files have no header; the columns are then positional.
  const first = lines[0].split(',')
  const head = /^[a-z_]+$/i.test(first[0]) ? first : null
  return (head ? lines.slice(1) : lines).map((l) => {
    const c = l.split(',')
    const o: Record<string, string> = {}
    c.forEach((x, k) => (o[head ? head[k] : String(k)] = x))
    return o
  })
}

/** A monthly fundingRate CSV: settlements plus each one's interval (hours). */
export function parseFundingCsv(text: string): Array<Funding & { hours: number }> {
  return csvRows(text)
    .map((r) => ({
      t: Number(r.calc_time ?? r['0']),
      hours: Number(r.funding_interval_hours ?? r['1']) || 8,
      rate: Number(r.last_funding_rate ?? r['2']),
    }))
    .filter((x) => isFinite(x.t) && isFinite(x.rate))
}

/** A premiumIndexKlines CSV: minute open time and close premium. */
export function parsePremiumCsv(text: string): Array<{ t: number; p: number }> {
  return csvRows(text)
    .map((r) => ({ t: Number(r.open_time ?? r['0']), p: Number(r.close ?? r['4']) }))
    .filter((x) => isFinite(x.t) && isFinite(x.p))
}

/**
 * Binance's funding formula: F = P + clamp(I − P, −0.05%, +0.05%). I is the
 * interest per settlement interval (default 0.01% per 8 h, scaled).
 */
export function fundingFromPremium(p: number, hours = 8, interest = (INTEREST_8H * hours) / 8): number {
  const d = interest - p
  // Inside the clamp the rate is exactly the interest (no float residue).
  return Math.abs(d) <= CLAMP ? interest : p + Math.sign(d) * CLAMP
}

/**
 * A market's settlement interval and interest rate, read from its real
 * settlements: while the premium is small the rate is exactly the interest,
 * so the most common rate is it (0.01%/8 h for most markets; 0 for some, e.g.
 * BNB and gold). The default when there is no clear mode (< 20% of rows).
 */
export function calibrate(rows: Array<Funding & { hours?: number }>): { hours: number; interest: number } {
  const hours = rows.length ? rows[rows.length - 1].hours || 8 : 8
  const count = new Map<number, number>()
  for (const r of rows) count.set(r.rate, (count.get(r.rate) ?? 0) + 1)
  let mode = NaN
  let best = 0
  for (const [rate, n] of count) {
    if (n > best) {
      best = n
      mode = rate
    }
  }
  const interest = rows.length && best >= rows.length * 0.2 ? mode : (INTEREST_8H * hours) / 8
  return { hours, interest }
}

/**
 * Settlements rebuilt from 1m premium closes (sorted by t) at every interval
 * boundary (UTC, aligned to 00:00) in (from, to] whose window is fully covered
 * (at least 95% of its minutes present). P is weighted 1..n, later minutes
 * weighing more, as Binance averages its premium samples.
 */
export function reconstructFunding(prem: Array<{ t: number; p: number }>, from: number, to: number, hours = 8, interest = (INTEREST_8H * hours) / 8): Funding[] {
  const step = hours * HOUR
  const out: Funding[] = []
  let k = 0
  for (let T = Math.floor(from / step) * step + step; T <= to; T += step) {
    while (k < prem.length && prem[k].t < T - step) k++
    let num = 0
    let den = 0
    let n = 0
    for (let j = k; j < prem.length && prem[j].t < T; j++) {
      n++
      num += n * prem[j].p
      den += n
    }
    if (n < (step / 60_000) * 0.95) continue
    out.push({ t: T, rate: fundingFromPremium(num / den, hours, interest) })
  }
  return out
}

const ym = (t: number) => {
  const d = new Date(t)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10)
const monthPath = (symbol: string, m: number) => `/data/futures/um/monthly/fundingRate/${symbol}/${symbol}-fundingRate-${ym(m)}.zip`

type Settlements = Array<Funding & { hours: number }>

/**
 * Archive reader with a per-process cache of parsed files (a month of
 * settlements, or a day's rebuilt ones — not the raw minute CSVs). A missing
 * file (404) is "no data" for an hour, then asked again (a day or month file
 * appears once published); other failures throw and are not cached.
 */
export class FundingArchive {
  private files = new Map<string, { v: unknown; at: number }>()
  /** Files requested from the host (tests, logs). */
  requests = 0
  private fetchImpl: FetchLike
  private now: () => number
  private host: string
  private retryMs: number

  constructor(o: { fetch?: FetchLike; now?: () => number; host?: string; retryMs?: number } = {}) {
    this.fetchImpl = o.fetch ?? (fetch as unknown as FetchLike)
    this.now = o.now ?? Date.now
    this.host = o.host ?? ARCHIVE_HOST
    this.retryMs = o.retryMs ?? 500
  }

  /** An archive file's CSV, parsed (cached under `key`), or null when the file does not exist. */
  private async file<T>(path: string, parse: (csv: string) => T, key = path): Promise<T | null> {
    const held = this.files.get(key)
    if (held && (held.v !== null || this.now() - held.at < HOUR)) return held.v as T | null
    let err: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        this.requests++
        const r = await this.fetchImpl(this.host + path, { signal: AbortSignal.timeout(30_000) })
        if (r.status === 404) {
          this.files.set(key, { v: null, at: this.now() })
          return null
        }
        if (!r.ok) throw new Error('archive ' + path + ' → HTTP ' + r.status)
        const v = parse(unzipFirst(new Uint8Array(await r.arrayBuffer())))
        this.files.set(key, { v, at: this.now() })
        return v
      } catch (e) {
        err = e
        if (attempt < 2) await new Promise((res) => setTimeout(res, this.retryMs * 2 ** attempt))
      }
    }
    throw err
  }

  private month(symbol: string, m: number): Promise<Settlements | null> {
    return this.file(monthPath(symbol, m), parseFundingCsv)
  }

  /** The real settlements of the latest monthly file before month `m` (two tries), for calibration. */
  private async lastMonth(symbol: string, m: number): Promise<Settlements | null> {
    for (let k = 1; k <= 2; k++) {
      const d = new Date(m)
      const rows = await this.month(symbol, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - k, 1))
      if (rows?.length) return rows
    }
    return null
  }

  /**
   * Settlements in [startTime, endTime], oldest first: real ones from the
   * monthly files; for the current month (and the last one while its file is
   * not out) rebuilt from daily premium klines.
   */
  async funding(symbol: string, startTime: number, endTime = this.now()): Promise<Funding[]> {
    const now = this.now()
    const end = Math.min(endTime, now)
    const out: Funding[] = []
    let last: Settlements | null = null
    const d0 = new Date(startTime)
    for (let m = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), 1); m <= end; ) {
      const d = new Date(m)
      const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
      const recent = next > now - 40 * DAY
      // The current month never has a monthly file yet.
      const rows = next <= now ? await this.month(symbol, m) : null
      if (rows !== null) {
        if (rows.length) last = rows
        out.push(...rows)
      } else if (recent) {
        // Interval and interest from the latest real month (read now if the
        // range started inside this month).
        if (!last) last = await this.lastMonth(symbol, m)
        const { hours, interest } = calibrate(last ?? [])
        // Day by day from the premium index, oldest first, until the first
        // day that is not published yet. A day's klines give the settlements
        // in (day, day + 1d]; the day before the month gives the 1st's 00:00.
        for (let day = Math.max(m, Math.floor(startTime / DAY) * DAY) - DAY; day < Math.min(next, end); day += DAY) {
          const path = `/data/futures/um/daily/premiumIndexKlines/${symbol}/1m/${symbol}-1m-${ymd(day)}.zip`
          const rebuilt = await this.file(path, (csv) => reconstructFunding(parsePremiumCsv(csv).sort((a, z) => a.t - z.t), day, day + DAY, hours, interest), `${path}|${hours}|${interest}`)
          if (rebuilt === null) {
            if (day > now - 3 * DAY) break
            continue
          }
          out.push(...rebuilt)
        }
      }
      m = next
    }
    // Real settlements come first and win over a rebuilt one at the same
    // hour (archive times carry a few ms of jitter).
    const seen = new Set<number>()
    return out
      .map((f) => ({ t: f.t, rate: f.rate }))
      .filter((f) => f.t >= startTime && f.t <= end && !seen.has(Math.round(f.t / HOUR)) && seen.add(Math.round(f.t / HOUR)))
      .sort((a, z) => a.t - z.t)
  }
}
