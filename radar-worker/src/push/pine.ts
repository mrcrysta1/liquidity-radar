// Conditions rules on the server: the series ./engine judges them on, built
// with the chart's own code over the klines ./data fetched — indicator
// outputs through indicators/graph computeAll (the catalogue's math, and a
// Pine plot through pine/indicator pineDefOf), Pine alertcondition()s, alert()
// calls, strategy fills and plot values (conditions.ts extractPine) from a run
// of pine/runtime runPine. The app's condRuntime.ts does the same on the
// page with a worker; here runs are synchronous and budgeted:
//   - one run per script + inputs + candle set per pass (several users'
//     rules on the same script and market share it),
//   - a wall-clock cap per run (runPine's maxMs) and a cap on runs per pass,
//   - a script that fails is reported, never thrown: the rule's state keeps
//     the error for the app to show.
// TradingView libraries a script imports are fetched once through the site's
// /api/pine-lib relay (PINE_LIB_BASE) and kept for the process's lifetime (a
// library version never changes).
import { computeAll } from '../../../liquidity-radar-react/src/features/charts/indicators/graph.ts'
import { indicatorDef, sourceSeries } from '../../../liquidity-radar-react/src/features/charts/indicators/registry.ts'
import type { IndicatorDef } from '../../../liquidity-radar-react/src/features/charts/indicators/registry.ts'
import { PINE_TYPE, mintickOf, pineDefOf, pinePeriod } from '../../../liquidity-radar-react/src/features/charts/pine/indicator.ts'
import { runPine } from '../../../liquidity-radar-react/src/features/charts/pine/runtime.ts'
import type { InputValue, PineBar, PineResult } from '../../../liquidity-radar-react/src/features/charts/pine/runtime.ts'
import { importsOf } from '../../../liquidity-radar-react/src/features/charts/pine/link.ts'
import { appTf, normSymbol } from '../../../liquidity-radar-react/src/features/charts/pine/security.ts'
import { condUidsOf } from '../../../liquidity-radar-react/src/features/alerts/conditions.ts'
import type { CondCtx } from '../../../liquidity-radar-react/src/features/alerts/conditions.ts'
import { extractPine } from '../../../liquidity-radar-react/src/features/alerts/condExtras.ts'
import type { AlertRule, IndSnap } from '../../../liquidity-radar-react/src/features/alerts/rules.ts'
import type { Candle, Market } from './engine.ts'
import { marketOf } from './engine.ts'
import type { FetchFn } from './fcm.ts'

/** Where TradingView library sources are relayed from (the site's api/pine-lib.mjs). */
export const DEFAULT_LIB_BASE = 'https://liquidity-radar-seven.vercel.app'
/** Wall-clock budget of one script run; scripts built on libraries get twice this. */
export const PINE_MAX_MS = 4000
/** Runs per pass before the remaining conditions rules wait for the next pass. */
export const PINE_MAX_RUNS = 40
/** request.security() re-runs a script may take (each fetches one more kline set). */
const SECURITY_ROUNDS = 2

export interface PineRunnerOpts {
  fetchFn?: FetchFn
  libBase?: string
  maxMs?: number
  maxRuns?: number
  /** Klines for request.security(): the symbol/interval a script asks for. */
  klines?: (m: Market, tf: string, limit: number) => Promise<Candle[] | null>
  log?: (...a: unknown[]) => void
}

type RunOutcome = { result: PineResult; ms: number } | { error: string }

/** Loads and remembers TradingView libraries (importsOf → /api/pine-lib). */
export class PineLibs {
  private fetchFn: FetchFn
  private base: string
  private sources = new Map<string, string>()
  private failures = new Map<string, string>()
  constructor(fetchFn: FetchFn = fetch, base = DEFAULT_LIB_BASE) {
    this.fetchFn = fetchFn
    this.base = base.replace(/\/+$/, '')
  }

  /** Every library `script` imports (transitively), or undefined for a script without imports. Throws when one cannot be had. */
  async forScript(script: string): Promise<Record<string, string> | undefined> {
    if (!/^[ \t]*import[ \t]/m.test(script)) return undefined
    const found: Record<string, string> = {}
    const seen = new Set<string>()
    const visit = async (src: string): Promise<void> => {
      for (const p of importsOf(src)) {
        if (seen.has(p)) continue
        seen.add(p)
        const s = await this.one(p)
        found[p] = s
        await visit(s)
      }
    }
    await visit(script)
    return found
  }

  private async one(path: string): Promise<string> {
    const hit = this.sources.get(path)
    if (hit !== undefined) return hit
    const failed = this.failures.get(path)
    if (failed) throw new Error(failed)
    try {
      const r = await this.fetchFn(this.base + '/api/pine-lib?path=' + encodeURIComponent(path), {
        signal: AbortSignal.timeout(15_000),
      })
      const body = (await r.json().catch(() => null)) as { source?: unknown; error?: unknown } | null
      if (r.ok && typeof body?.source === 'string') {
        this.sources.set(path, body.source)
        return body.source
      }
      const why = typeof body?.error === 'string' ? body.error : 'Library ' + path + ' could not be loaded (HTTP ' + r.status + ')'
      // A missing library stays missing; a relay hiccup (5xx) is tried again next pass.
      if (r.status < 500) this.failures.set(path, why)
      throw new Error(why)
    } catch (e) {
      throw e instanceof Error ? e : new Error(String(e))
    }
  }
}

/**
 * Runs Pine scripts for one pass. `reset()` starts a new pass: the run cache
 * and the budget are per pass, the libraries live on.
 */
export class PineRunner {
  readonly libs: PineLibs
  private maxMs: number
  private maxRuns: number
  private klines?: PineRunnerOpts['klines']
  private log: (...a: unknown[]) => void
  private runs = new Map<string, Promise<RunOutcome>>()
  /** Runs started this pass (cache hits are free). */
  count = 0
  /** Total runPine wall-clock this pass, ms. */
  ms = 0
  constructor(o: PineRunnerOpts = {}) {
    this.libs = new PineLibs(o.fetchFn ?? fetch, o.libBase ?? DEFAULT_LIB_BASE)
    this.maxMs = o.maxMs ?? PINE_MAX_MS
    this.maxRuns = o.maxRuns ?? PINE_MAX_RUNS
    this.klines = o.klines
    this.log = o.log ?? (() => {})
  }

  reset(): void {
    this.runs.clear()
    this.count = 0
    this.ms = 0
  }

  /** Whether another run fits in this pass's budget. */
  get exhausted(): boolean {
    return this.count >= this.maxRuns
  }

  /**
   * The script's result over these candles: cached per script + inputs +
   * candle set within the pass. Null when the budget is spent (judge later);
   * an error outcome when the script fails.
   */
  async run(inst: IndSnap, candles: Candle[], sym: string, tf: string): Promise<RunOutcome | null> {
    const n = candles.length
    const key = [inst.script || '', JSON.stringify(inst.pineInputs || {}), sym, tf, n, candles[0]?.t, candles[n - 1]?.t, candles[n - 1]?.c].join('\u0000')
    const hit = this.runs.get(key)
    if (hit) return hit
    if (this.exhausted) return null
    this.count++
    const p = this.execute(inst, candles, sym, tf)
    this.runs.set(key, p)
    return p
  }

  private async execute(inst: IndSnap, candles: Candle[], sym: string, tf: string): Promise<RunOutcome> {
    const script = inst.script || ''
    let libraries: Record<string, string> | undefined
    try {
      libraries = await this.libs.forScript(script)
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
    const bars: PineBar[] = candles.map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }))
    const inputs = (inst.pineInputs || {}) as Record<string, InputValue>
    const maxMs = libraries ? this.maxMs * 2 : this.maxMs
    const opts = { ticker: sym, period: pinePeriod(tf), mintick: mintickOf(candles), libraries, maxMs }
    const security: Record<string, PineBar[]> = {}
    const t0 = Date.now()
    try {
      for (let round = 0; ; round++) {
        const result = runPine(script, bars, inputs, { ...opts, security })
        const needs = result.securityNeeds?.filter((x) => !(x.key in security)) ?? []
        if (!needs.length || round >= SECURITY_ROUNDS || !this.klines) {
          if (needs.length) return { error: 'request.security() for ' + needs.map((x) => x.symbol + ' ' + x.tf).join(', ') + ' could not be loaded' }
          const ms = Date.now() - t0
          this.ms += ms
          return { result, ms }
        }
        // request.security(): fetch what it asked for and run again with it.
        for (const x of needs) {
          const m = marketOf(normSymbol(x.symbol))
          const bars2 = m ? await this.klines(m, appTf(x.tf) || tf, Math.min(1000, n)) : null
          security[x.key] = (bars2 || []).map((k) => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v }))
        }
      }
    } catch (e) {
      this.ms += Date.now() - t0
      const msg = e instanceof Error ? e.message : String(e)
      this.log('[push] pine failed for', sym, tf, ':', msg.slice(0, 200))
      return { error: msg }
    }
  }
}

/** The pine alertcondition operands a rule reads, by instance uid. */
const pineOperands = (rule: AlertRule) =>
  (rule.conds || []).flatMap((c) => [c.a, c.b, c.c]).filter((o): o is Extract<NonNullable<typeof o>, { t: 'pine' }> => o?.t === 'pine')
/** Every script a rule reads as a condition: alertconditions, alert() calls or strategy fills. */
const scriptUids = (rule: AlertRule) =>
  new Set([...condUidsOf(rule.conds || [], 'pine'), ...condUidsOf(rule.conds || [], 'pine_alert'), ...condUidsOf(rule.conds || [], 'strategy_fill')])

/**
 * The series a conditions rule reads over `candles` (condRuntime.ts
 * condContext, server edition). Null when a Pine run did not fit this pass's
 * budget; `{ error }` when a script the rule needs fails.
 */
export async function condContext(
  rule: AlertRule,
  candles: Candle[],
  runner: PineRunner,
): Promise<{ ctx: CondCtx; pineMessage?: string } | { error: string } | null> {
  const conds = rule.conds || []
  const inds = rule.inds || []
  const sym = rule.sym || ''
  const tf = rule.tf || '15m'
  const ctx: CondCtx = { candles, outputs: {}, pine: {} }
  // Every Pine instance the rule touches (as an output or as an alertcondition) runs once.
  const results = new Map<string, PineResult>()
  const needOut = conds.some((c) => [c.a, c.b, c.c].some((o) => o?.t === 'out'))
  const pineUids = scriptUids(rule)
  for (const inst of inds) {
    if (inst.type !== PINE_TYPE) continue
    const wanted = pineUids.has(inst.uid) || (needOut && conds.some((c) => [c.a, c.b, c.c].some((o) => o?.t === 'out' && o.uid === inst.uid)))
    if (!wanted) continue
    const out = await runner.run(inst, candles, sym, tf)
    if (!out) return null
    if ('error' in out) return { error: (inst.title || 'Pine script') + ': ' + out.error }
    results.set(inst.uid, out.result)
  }
  if (needOut && inds.length) {
    const defOf = (inst: IndSnap, c: Candle[]): IndicatorDef | null => {
      if (inst.type !== PINE_TYPE) return indicatorDef(inst.type)
      const r = results.get(inst.uid)
      return r ? pineDefOf({ ...inst, pineInputs: inst.pineInputs as Record<string, InputValue> | undefined }, r, c) : null
    }
    computeAll(inds, candles, defOf, sourceSeries).forEach(({ inst, outputs }) => {
      for (const k in outputs) ctx.outputs[inst.uid + '.' + k] = outputs[k]
    })
  }
  let pineMessage: string | undefined
  // alert() calls, fills and plots of every script read (engine.ts judges the pine_alert / strategy_fill operands on them).
  for (const uid of pineUids) {
    const r = results.get(uid)
    if (!r) continue
    const x = extractPine(r)
    ctx.pine[uid] = x.conds
    ;(ctx.alerts ??= {})[uid] = x.alerts
    ;(ctx.fills ??= {})[uid] = x.fills
    ;(ctx.plots ??= {})[uid] = x.plots
  }
  for (const op of pineOperands(rule)) {
    const list = ctx.pine[op.uid]
    if (!list) continue
    if (pineMessage === undefined) {
      // conditions.ts pineConditionOf: the index, unless the title moved.
      const at = list[op.idx]
      const match = at && at.title === op.title ? at : (list.find((x) => x.title === op.title) ?? at)
      if (match?.message) pineMessage = match.message
    }
  }
  return { ctx, pineMessage }
}
