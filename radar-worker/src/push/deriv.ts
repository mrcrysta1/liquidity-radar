// Data for derivatives rules (features/alerts/derivRules.ts evalDeriv):
// funding, open interest and the long/short account ratio of a USDⓈ-M
// perpetual. The app's derivFeed.ts polls Binance only; the server prefers
// Binance too, but fapi.binance.com refuses US addresses (HTTP 451: GitHub's
// runners), so each metric has keyless fallbacks for the same coin, with the
// units converted as the Pro Desk does (features/pro/derivatives/derivMath.ts,
// symbols.ts):
//   funding   fapi premiumIndex (+ fundingInfo intervals)
//             → Hyperliquid predictedFundings (Binance's own predicted rate,
//               then Bybit's, then Hyperliquid's; rates come with their
//               interval, normalised to % per 8 h)
//             → Bybit tickers fundingRate (+ instruments-info fundingInterval)
//   OI        fapi openInterest → Bybit tickers openInterest
//             → Hyperliquid metaAndAssetCtxs openInterest
//             (contracts / coins: the rule reads a % change, so only the
//             series' own consistency matters — the ring buffer restarts when
//             the venue it is built from changes)
//   L/S       fapi globalLongShortAccountRatio (5 m) → Bybit account-ratio
//             (buyRatio ÷ sellRatio, the same ratio)
// OI change needs history across passes: the buffers live in push_meta under
// one key (deriv_oi), loaded at the start of a pass and saved when they grew.
// No new table: push_meta is already the evaluator's small key/value store.
import {
  fundingPer8hPct,
  pushSample,
} from '../../../liquidity-radar-react/src/features/alerts/derivRules.ts'
import type { DerivData, Sample } from '../../../liquidity-radar-react/src/features/alerts/derivRules.ts'
import { parsePredictedFundings, to8hPct } from '../../../liquidity-radar-react/src/features/pro/derivatives/derivMath.ts'
import type { FundingRow } from '../../../liquidity-radar-react/src/features/pro/derivatives/derivMath.ts'
import { normalizeCoin, venueSymbols } from '../../../liquidity-radar-react/src/features/pro/derivatives/symbols.ts'
import type { AlertRule } from './engine.ts'
import type { FetchFn } from './fcm.ts'

export const OI_META_KEY = 'deriv_oi'

export interface DerivHosts {
  fapi?: string
  bybit?: string
  hl?: string
}

/** Open-interest ring buffers by Binance symbol, as kept in push_meta. */
export type OiBuffers = Record<string, { src: string; samples: Sample[] }>

interface MetaStore {
  meta(key: string): Promise<{ value: unknown; updated_at: string } | null>
  setMeta(key: string, value: unknown): Promise<void>
}

const num = (v: unknown): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : Number.NaN
}

export class DerivFeed {
  private fetchFn: FetchFn
  private hosts: Required<DerivHosts>
  /** fapi answered 451 (a US address): not asked again by this process. */
  fapiBlocked = false
  /** Symbols fapi said are not futures contracts (HTTP 400). */
  private notBinance = new Set<string>()
  private intervals: { at: number; map: Map<string, number> } | null = null
  // Per-pass caches (reset()).
  private hlFundings: Promise<FundingRow[]> | null = null
  private hlCtxs: Promise<Map<string, { oi: number }>> | null = null
  private bybitTickers = new Map<string, Promise<Record<string, unknown> | null>>()
  private bybitIntervals = new Map<string, number>()
  buffers: OiBuffers = {}
  private oiLoaded = false
  oiDirty = false

  constructor(fetchFn: FetchFn = fetch, hosts: DerivHosts = {}) {
    this.fetchFn = fetchFn
    this.hosts = {
      fapi: hosts.fapi || 'https://fapi.binance.com',
      bybit: hosts.bybit || 'https://api.bybit.com',
      hl: hosts.hl || 'https://api.hyperliquid.xyz',
    }
  }

  /** A new pass: venue snapshots are fetched afresh. */
  reset(): void {
    this.hlFundings = null
    this.hlCtxs = null
    this.bybitTickers.clear()
  }

  // ------------------------------------------------------------ persistence

  async load(store: MetaStore): Promise<void> {
    if (this.oiLoaded) return
    this.oiLoaded = true
    const row = await store.meta(OI_META_KEY).catch(() => null)
    const v = row?.value
    if (v && typeof v === 'object') {
      for (const [sym, b] of Object.entries(v as Record<string, unknown>)) {
        const o = b as { src?: unknown; samples?: unknown }
        if (!Array.isArray(o?.samples)) continue
        const samples = (o.samples as unknown[])
          .map((s) => ({ t: num((s as Sample)?.t), v: num((s as Sample)?.v) }))
          .filter((s) => Number.isFinite(s.t) && Number.isFinite(s.v))
        this.buffers[sym] = { src: typeof o.src === 'string' ? o.src : 'Binance', samples }
      }
    }
  }

  /** Write the buffers back when a sample was added (one small upsert). */
  async save(store: MetaStore, keep: Iterable<string>): Promise<void> {
    if (!this.oiDirty) return
    const wanted = new Set(keep)
    for (const sym of Object.keys(this.buffers)) if (!wanted.has(sym)) delete this.buffers[sym]
    await store.setMeta(OI_META_KEY, this.buffers)
    this.oiDirty = false
  }

  // ------------------------------------------------------------ venues

  private async getJson(url: string, init?: RequestInit): Promise<unknown> {
    const r = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(10_000) })
    if (!r.ok) {
      const e = new Error('HTTP ' + r.status + ' ' + url.split('?')[0]) as Error & { status?: number }
      e.status = r.status
      throw e
    }
    return r.json()
  }

  private async fapi(path: string, sym: string): Promise<unknown> {
    if (this.fapiBlocked) throw new Error('fapi blocked (451)')
    if (this.notBinance.has(sym)) throw new Error(sym + ' is not a Binance futures symbol')
    try {
      return await this.getJson(this.hosts.fapi + path)
    } catch (e) {
      const st = (e as { status?: number }).status
      if (st === 451) this.fapiBlocked = true
      if (st === 400) this.notBinance.add(sym)
      throw e
    }
  }

  private hlPost(body: object): Promise<unknown> {
    return this.getJson(this.hosts.hl + '/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  private bybitTicker(bySym: string): Promise<Record<string, unknown> | null> {
    let p = this.bybitTickers.get(bySym)
    if (!p) {
      p = this.getJson(this.hosts.bybit + '/v5/market/tickers?category=linear&symbol=' + encodeURIComponent(bySym))
        .then((raw) => {
          const list = (raw as { result?: { list?: Record<string, unknown>[] } })?.result?.list
          return list?.[0] ?? null
        })
        .catch(() => null)
      this.bybitTickers.set(bySym, p)
    }
    return p
  }

  /** Bybit's funding interval for a contract, hours (instruments-info gives minutes). */
  private async bybitIntervalH(bySym: string): Promise<number> {
    const hit = this.bybitIntervals.get(bySym)
    if (hit) return hit
    let h = 8
    try {
      const raw = (await this.getJson(this.hosts.bybit + '/v5/market/instruments-info?category=linear&symbol=' + encodeURIComponent(bySym))) as {
        result?: { list?: Array<{ fundingInterval?: unknown }> }
      }
      const min = num(raw?.result?.list?.[0]?.fundingInterval)
      if (min > 0) h = min / 60
    } catch {
      /* 8 h is Bybit's usual interval */
    }
    this.bybitIntervals.set(bySym, h)
    return h
  }

  /** fundingIntervalHours for the perps that differ from 8 h; refreshed hourly (derivFeed.ts). */
  private async fundingIntervals(): Promise<Map<string, number>> {
    if (this.intervals && Date.now() - this.intervals.at < 3600_000) return this.intervals.map
    const map = new Map<string, number>()
    try {
      const raw = await this.fapi('/fapi/v1/fundingInfo', '')
      if (Array.isArray(raw))
        for (const r of raw as Record<string, unknown>[]) {
          const h = num(r.fundingIntervalHours)
          if (typeof r.symbol === 'string' && h > 0) map.set(r.symbol, h)
        }
      this.intervals = { at: Date.now(), map }
    } catch {
      /* unknown intervals: 8 h until the next try */
    }
    return this.intervals?.map ?? map
  }

  // ------------------------------------------------------------ metrics

  /** Funding as % per 8 h and the venue it came from. */
  async funding(sym: string): Promise<{ pct: number; source: string } | null> {
    try {
      const d = (await this.fapi('/fapi/v1/premiumIndex?symbol=' + encodeURIComponent(sym), sym)) as Record<string, unknown>
      const rate = num(d.lastFundingRate)
      if (Number.isFinite(rate)) {
        const iv = await this.fundingIntervals()
        return { pct: fundingPer8hPct(rate, iv.get(sym) ?? 8), source: 'Binance' }
      }
    } catch {
      /* fall through to the other venues */
    }
    const coin = normalizeCoin(sym)
    const v = venueSymbols(coin)
    try {
      if (!this.hlFundings) this.hlFundings = this.hlPost({ type: 'predictedFundings' }).then(parsePredictedFundings)
      const rows = await this.hlFundings
      const row = rows.find((r) => r.coin === v.hl.sym || r.coin === coin)
      if (row) {
        if (row.venues.BinPerp) return { pct: row.venues.BinPerp.rate8h, source: 'Binance via Hyperliquid' }
        if (row.venues.BybitPerp) return { pct: row.venues.BybitPerp.rate8h, source: 'Bybit via Hyperliquid' }
        if (row.venues.HlPerp) return { pct: row.venues.HlPerp.rate8h, source: 'Hyperliquid' }
      }
    } catch {
      /* fall through */
    }
    if (v.bybit) {
      const t = await this.bybitTicker(v.bybit.sym)
      const rate = num(t?.fundingRate)
      if (Number.isFinite(rate)) return { pct: to8hPct(rate, await this.bybitIntervalH(v.bybit.sym)), source: 'Bybit' }
    }
    return null
  }

  /** One open-interest sample (venue units) with the venue's own time when it gives one. */
  async oiSample(sym: string, now: number): Promise<{ v: number; t: number; src: string } | null> {
    try {
      const d = (await this.fapi('/fapi/v1/openInterest?symbol=' + encodeURIComponent(sym), sym)) as Record<string, unknown>
      const v = num(d.openInterest)
      const t = num(d.time)
      if (v > 0) return { v, t: Number.isFinite(t) ? t : now, src: 'Binance' }
    } catch {
      /* fall through */
    }
    const coin = normalizeCoin(sym)
    const vs = venueSymbols(coin)
    if (vs.bybit) {
      const t = await this.bybitTicker(vs.bybit.sym)
      const v = num(t?.openInterest)
      if (v > 0) return { v, t: now, src: 'Bybit' }
    }
    try {
      if (!this.hlCtxs)
        this.hlCtxs = this.hlPost({ type: 'metaAndAssetCtxs' }).then((raw) => {
          const m = new Map<string, { oi: number }>()
          if (Array.isArray(raw)) {
            const [meta, ctxs] = raw as [{ universe?: { name: string }[] }, { openInterest?: unknown }[]]
            meta?.universe?.forEach((u, i) => {
              const oi = num(ctxs?.[i]?.openInterest)
              if (oi > 0) m.set(u.name, { oi })
            })
          }
          return m
        })
      const ctx = (await this.hlCtxs).get(vs.hl.sym)
      if (ctx) return { v: ctx.oi, t: now, src: 'Hyperliquid' }
    } catch {
      /* no venue */
    }
    return null
  }

  /** Add this pass's OI sample to the symbol's buffer; the buffer restarts when the venue changes. */
  async oi(sym: string, now: number): Promise<{ samples: Sample[]; source: string } | null> {
    const s = await this.oiSample(sym, now)
    const buf = this.buffers[sym]
    if (!s) return buf ? { samples: buf.samples, source: buf.src } : null
    let b = buf
    if (!b || b.src !== s.src) {
      b = { src: s.src, samples: [] }
      this.buffers[sym] = b
      this.oiDirty = true
    }
    const before = b.samples.length
    const last = b.samples[before - 1]
    pushSample(b.samples, { t: s.t, v: s.v })
    if (b.samples.length !== before || b.samples[b.samples.length - 1] !== last) this.oiDirty = true
    return { samples: b.samples, source: b.src }
  }

  /** Global long/short account ratio (the latest 5-minute bucket). */
  async longShort(sym: string): Promise<{ v: number; source: string } | null> {
    try {
      const raw = await this.fapi('/futures/data/globalLongShortAccountRatio?symbol=' + encodeURIComponent(sym) + '&period=5m&limit=1', sym)
      const r = Array.isArray(raw) ? (raw[raw.length - 1] as Record<string, unknown> | undefined) : undefined
      const v = num(r?.longShortRatio)
      if (v > 0) return { v, source: 'Binance' }
    } catch {
      /* fall through */
    }
    const vs = venueSymbols(normalizeCoin(sym))
    if (vs.bybit) {
      try {
        const raw = (await this.getJson(
          this.hosts.bybit + '/v5/market/account-ratio?category=linear&symbol=' + encodeURIComponent(vs.bybit.sym) + '&period=5min&limit=1',
        )) as { result?: { list?: Array<{ buyRatio?: unknown; sellRatio?: unknown }> } }
        const r = raw?.result?.list?.[0]
        const v = num(r?.buyRatio) / num(r?.sellRatio)
        if (v > 0 && Number.isFinite(v)) return { v, source: 'Bybit' }
      } catch {
        /* no venue */
      }
    }
    return null
  }

  /** The data one rule is judged on (null when no venue answered). */
  async collect(rule: AlertRule, now: number): Promise<{ data: DerivData; source: string } | null> {
    const sym = rule.sym || ''
    switch (rule.condition) {
      case 'funding_above':
      case 'funding_below': {
        const f = await this.funding(sym)
        return f ? { data: { funding: { pct: f.pct, t: now } }, source: f.source } : null
      }
      case 'oi_rise':
      case 'oi_drop': {
        const o = await this.oi(sym, now)
        return o ? { data: { oi: o.samples }, source: o.source } : null
      }
      case 'ls_above':
      case 'ls_below': {
        const l = await this.longShort(sym)
        return l ? { data: { ls: { v: l.v, t: now } }, source: l.source } : null
      }
      default:
        return null
    }
  }
}
