// Pine Screener — the run itself. Klines for every symbol of the universe
// come from Binance (spot or USDⓈ-M, one small page each, 'low' priority so
// they never queue ahead of the chart's own history), cached for three
// minutes so a re-run or a tweak to the condition does not re-spend weight.
// The script runs in a Pine worker of the screener's own (the chart keeps
// its worker undisturbed), one symbol at a time while the next klines pages
// are already downloading; the worker is terminated — not asked — when a
// script overruns its budget or the user cancels, so a runaway script can
// never pin the thread. Where there is no Worker (tests, old browsers), the
// script runs on the page between yields.
import { jget } from '../../api/client'
import { isStaleRequest } from '../../api/slotQueue'
import { state } from '../../services/store'
import { getWatchlists } from '../favorites/favorites'
import { loadCryptoPerpSet, loadTicker24h } from '../pro/shared/binance'
import { pickUniverse } from '../pro/heatmaps/rsiMath'
import { runPine } from '../charts/pine/runtime'
import type { InputValue, PineBar, PineResult, RunOptions } from '../charts/pine/runtime'
import { buildUniverse, pinePeriod, rowFromResult, type PsConfig, type PsRow, type PsTicker } from './pineScreen'

export const SPOT_API = 'https://api.binance.com/api/v3'
export const FAPI = 'https://fapi.binance.com/fapi/v1'
export const KLINE_CACHE_MS = 3 * 60_000
/** Klines pages in flight ahead of the script. */
const PREFETCH = 2

// ---- klines ------------------------------------------------------------------

const klineCache = new Map<string, { at: number; bars: PineBar[] }>()

export function parseBars(raw: unknown): PineBar[] {
  if (!Array.isArray(raw)) return []
  const out: PineBar[] = []
  for (const k of raw) {
    if (!Array.isArray(k) || k.length < 6) continue
    const b = { t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[5]) }
    if ([b.t, b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.c > 0) out.push(b)
  }
  return out
}

export async function loadBars(
  symbol: string,
  tf: string,
  limit: number,
  market: PsConfig['market'],
  isStale?: () => boolean,
): Promise<PineBar[]> {
  const key = market + '|' + symbol + '|' + tf + '|' + limit
  const hit = klineCache.get(key)
  if (hit && Date.now() - hit.at < KLINE_CACHE_MS) return hit.bars
  const base = market === 'perp' ? FAPI : SPOT_API
  const raw = await jget(base + '/klines?symbol=' + symbol + '&interval=' + tf + '&limit=' + limit, { isStale, priority: 'low' })
  const bars = parseBars(raw)
  if (bars.length < 3) throw new Error('No candles for ' + symbol)
  if (klineCache.size > 400) klineCache.clear()
  klineCache.set(key, { at: Date.now(), bars })
  return bars
}

// ---- universe + tickers -------------------------------------------------------

export interface Universe {
  symbols: string[]
  tickers: Map<string, PsTicker>
}

/** Tracked spot pairs with a live price, from the app's own ticker poll. */
export function spotTickers(): PsTicker[] {
  const out: PsTicker[] = []
  for (const [symbol, t] of Object.entries(state.tickers)) {
    if (!/USDT$/.test(symbol) || !Number.isFinite(t.last) || t.last <= 0) continue
    out.push({ symbol, last: t.last, pct: Number.isFinite(t.pct) ? t.pct : 0, qvol: Number.isFinite(t.qvol) ? t.qvol : 0 })
  }
  return out
}

/** The symbols a config covers plus whatever tickers are known for them. */
export async function resolveUniverse(cfg: PsConfig, isStale?: () => boolean): Promise<Universe> {
  const spot = spotTickers()
  let perps: PsTicker[] | null = null
  if (cfg.universe.kind === 'perps' || cfg.market === 'perp') {
    try {
      const allow = await loadCryptoPerpSet()
      const raw = await loadTicker24h({ isStale })
      perps = pickUniverse(raw, 400, Date.now(), allow).map((r) => ({ symbol: r.symbol, last: r.last, pct: r.changePct, qvol: r.quoteVolume }))
    } catch (e) {
      if (isStaleRequest(e) || cfg.universe.kind === 'perps') throw e
      // A watchlist on the perp market still runs; prices then come from the klines.
    }
  }
  const symbols = buildUniverse(cfg.universe, {
    watchlists: getWatchlists().lists,
    perps,
    spot,
  })
  const tickers = new Map<string, PsTicker>()
  const prefer = cfg.market === 'perp' ? [perps ?? [], spot] : [spot, perps ?? []]
  for (const rows of prefer) for (const r of rows) if (!tickers.has(r.symbol)) tickers.set(r.symbol, r)
  return { symbols, tickers }
}

// ---- the worker ------------------------------------------------------------------

type Answer = { id: number; result?: PineResult; error?: string; ms: number }

class PineRunner {
  private worker: Worker | null | undefined
  private seq = 0
  private pending = new Map<number, { resolve: (a: Answer) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  private spawn(): Worker | null {
    if (this.worker !== undefined) return this.worker
    try {
      this.worker =
        typeof Worker === 'function'
          ? new Worker(new URL('../charts/pine/pine.worker.ts', import.meta.url), { type: 'module' })
          : null
    } catch {
      this.worker = null
    }
    if (this.worker) {
      this.worker.onmessage = (e: MessageEvent<Answer>) => {
        const p = this.pending.get(e.data.id)
        if (!p) return
        clearTimeout(p.timer)
        this.pending.delete(e.data.id)
        p.resolve(e.data)
      }
      this.worker.onerror = () => this.kill(new Error('Pine worker failed'))
    }
    return this.worker
  }

  /** Terminate the worker and fail everything in flight; the next run spawns a new one. */
  kill(reason: Error): void {
    this.worker?.terminate()
    this.worker = undefined
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(reason)
    }
    this.pending.clear()
  }

  async run(script: string, candles: PineBar[], inputs: Record<string, InputValue>, opts: RunOptions): Promise<PineResult> {
    const w = this.spawn()
    if (!w) {
      // No Worker (tests, old browsers): run on the page, after a yield so the
      // UI breathes. runPine is a static import: the runtime already ships in
      // the chart's shared chunk (indicator.ts), so this adds no chunk.
      await new Promise((r) => setTimeout(r, 0))
      return runPine(script, candles, inputs, opts)
    }
    const id = ++this.seq
    const budget = (opts.maxMs ?? 2000) + 3000
    const answer = await new Promise<Answer>((resolve, reject) => {
      // A script stuck past its budget (the engine checks the clock between
      // bars, not inside a loop) is cut by terminating the worker.
      const timer = setTimeout(() => {
        this.pending.delete(id)
        this.kill(new Error('Script took too long (' + budget + ' ms)'))
      }, budget)
      this.pending.set(id, { resolve, reject, timer })
      w.postMessage({ id, script, candles, inputs, opts })
    })
    if (answer.error != null || !answer.result) throw new Error(answer.error || 'Script failed')
    return answer.result
  }
}

// ---- a run ---------------------------------------------------------------------------

export interface RunProgress {
  done: number
  total: number
  rows: PsRow[]
  /** Symbols with a script or data error (also in rows, with `error`). */
  errors: number
  phase: 'universe' | 'scan' | 'done' | 'cancelled' | 'failed'
  message?: string
}

export interface RunHandle {
  cancel(): void
  done: Promise<RunProgress>
}

/**
 * Scan every symbol of the config's universe. `onProgress` fires after each
 * symbol with the rows so far; `done` resolves with the final state (never
 * rejects — a failure is reported as phase 'failed').
 */
export function runScreen(cfg: PsConfig, onProgress: (p: RunProgress) => void): RunHandle {
  let cancelled = false
  const isStale = () => cancelled
  const runner = new PineRunner()
  const prog: RunProgress = { done: 0, total: 0, rows: [], errors: 0, phase: 'universe' }
  const emit = () => onProgress({ ...prog, rows: prog.rows.slice() })

  const done = (async (): Promise<RunProgress> => {
    try {
      const { symbols, tickers } = await resolveUniverse(cfg, isStale)
      if (cancelled) return { ...prog, phase: 'cancelled' }
      prog.total = symbols.length
      prog.phase = 'scan'
      if (!symbols.length) {
        prog.phase = 'done'
        prog.message = 'The universe is empty'
        emit()
        return prog
      }
      emit()
      // Klines for the next symbols download while this one's script runs.
      const pages: Array<Promise<PineBar[]> | undefined> = []
      const fetchAt = (i: number) => {
        if (i < symbols.length && !pages[i]) {
          const p = loadBars(symbols[i], cfg.tf, cfg.bars, cfg.market, isStale)
          p.catch(() => undefined)
          pages[i] = p
        }
      }
      for (let i = 0; i <= PREFETCH; i++) fetchAt(i)
      for (let i = 0; i < symbols.length; i++) {
        if (cancelled) break
        fetchAt(i + PREFETCH + 1)
        const symbol = symbols[i]
        const ticker = tickers.get(symbol) ?? null
        let row: PsRow
        const t0 = performance.now()
        try {
          const bars = await pages[i]!
          if (cancelled) break
          const result = await runner.run(cfg.script, bars, cfg.inputs, {
            maxMs: cfg.maxMs,
            ticker: symbol,
            period: pinePeriod(cfg.tf),
          })
          row = rowFromResult(cfg, symbol, bars, result, ticker)
        } catch (e) {
          if (cancelled) break
          row = {
            symbol,
            price: ticker?.last ?? null,
            pct: ticker?.pct ?? null,
            match: false,
            barsSince: null,
            values: cfg.columns.map(() => null),
            error: e instanceof Error ? e.message : String(e),
          }
          prog.errors++
        }
        row.ms = Math.round(performance.now() - t0)
        prog.rows.push(row)
        prog.done = i + 1
        emit()
      }
      prog.phase = cancelled ? 'cancelled' : 'done'
      emit()
      return prog
    } catch (e) {
      prog.phase = cancelled ? 'cancelled' : 'failed'
      prog.message = e instanceof Error ? e.message : String(e)
      emit()
      return prog
    } finally {
      runner.kill(new Error('Run finished'))
    }
  })()

  return {
    cancel() {
      cancelled = true
      runner.kill(new Error('Cancelled'))
    },
    done,
  }
}
