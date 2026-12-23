// npm run ml2-positioning — a positioning filter on F1's (long) and C2's
// (short) entries. Pre-registered in docs/research/ml2-positioning-plan-2026-12-20.md;
// writes docs/research/ml2-positioning-<date>.md. Read-only research on public
// Binance data; the bot does not use any of this.
//
// Fixed before the first run (see the plan):
//   - Trades: F1's and C2's own historical entries on the 24 markets (the
//     bot's code), net of 0.10% per leg and real funding. Label net R > 0.
//   - New inputs (7, src/research/positioning.ts) from the 5-minute futures
//     metrics archive, sampled at the 4h close with a 5-minute lag.
//   - Candidates per strategy: PF = ML2's 12 + 4 shape + 7 positioning,
//     PL = 7 positioning + 4 shape. Reference REF = 12 + 4 (never chosen).
//     Logistic, L2 λ = 10, scaled; take when p ≥ the training win rate.
//   - Walk-forward: refit every half-year on the strategy's trades closed
//     ≥ 7 days before it, at least 200 trades.
//   - Design: half-years before 2025 (choose PF / PL by taken − skipped gap).
//     Holdout: 2025-01-01 on, run once.
//   - Pass (each strategy): f1-filter's checks 0–4.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { C2_STRATEGY, F1_STRATEGY } from '../src/bot/strategies.ts'
import { indicators } from '../src/bot/features.ts'
import { applyScaler, fitScaler } from '../src/bot/mlp.ts'
import { PROFILES, btcRegimes, netR } from '../src/research/audit.ts'
import type { AuditTrade } from '../src/research/audit.ts'
import { ML2_INPUTS, fitLogit, logitProb, ml2Inputs } from '../src/research/ml2.ts'
import { F1_INPUTS, ema300, f1Inputs, filterReport, halfYears, walkFilter } from '../src/research/f1filter.ts'
import type { FilterReport, FilterRow } from '../src/research/f1filter.ts'
import { C2_INPUTS, POS_INPUTS, c2Inputs, days, dedupe, parseMetrics, posInputs, sampleAtCloses, unzipFirst } from '../src/research/positioning.ts'
import type { MetricRow } from '../src/research/positioning.ts'
import { ROOT, STEP, SYMBOLS, args, load, log, ruleTrades, sortFund } from './research-data.ts'

const HOLDOUT = Date.UTC(2025, 0, 1)
const EMBARGO = 7 * 86_400_000
const MIN_ROWS = 200
const CONS = PROFILES[1]
const ARCHIVE_FROM = Date.UTC(2020, 8, 1)
const METRICS = resolve(ROOT, '.cache/metrics')
const BASE = 'https://data.binance.vision/data/futures/um/daily/metrics'
const PARALLEL = 8

// ---- download ----------------------------------------------------------------

async function getZip(sym: string, day: string): Promise<'ok' | 'missing'> {
  const dir = resolve(METRICS, sym)
  const zip = resolve(dir, day + '.zip')
  const miss = resolve(dir, day + '.missing')
  if (existsSync(zip) || existsSync(miss)) return existsSync(zip) ? 'ok' : 'missing'
  mkdirSync(dir, { recursive: true })
  const recent = Date.now() - Date.parse(day + 'T00:00:00Z') < 3 * 86_400_000
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${BASE}/${sym}/${sym}-metrics-${day}.zip`, { signal: AbortSignal.timeout(30_000) })
      if (res.status === 404) {
        // A day not published yet is not recorded as missing for good.
        if (!recent) writeFileSync(miss, '')
        return 'missing'
      }
      if (!res.ok) throw new Error('HTTP ' + res.status)
      writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
      return 'ok'
    } catch (e) {
      if (attempt >= 4) throw new Error(`${sym} ${day}: ${(e as Error).message}`)
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt))
    }
  }
}

async function pool<T>(items: T[], n: number, f: (x: T) => Promise<void>) {
  let k = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (k < items.length) await f(items[k++])
  }))
}

// ---- data --------------------------------------------------------------------

const { bars, fund } = await load()
const btc = bars.BTCUSDT
const reg = btcRegimes(btc)
const yesterday = Date.now() - 86_400_000
const coverage: Record<string, { from: string; want: number; got: number; missing: number }> = {}
const jobs: Array<[string, string]> = []
for (const sym of SYMBOLS) {
  const ds = days(Math.max(ARCHIVE_FROM, bars[sym][0].t), yesterday)
  coverage[sym] = { from: ds[0], want: ds.length, got: 0, missing: 0 }
  for (const d of ds) jobs.push([sym, d])
}
log(jobs.length, 'metric days to check')
let done = 0
await pool(jobs, PARALLEL, async ([sym, d]) => {
  const r = await getZip(sym, d)
  coverage[sym][r === 'ok' ? 'got' : 'missing']++
  if (++done % 5000 === 0) log(done, '/', jobs.length)
})

const P: Record<string, Array<number[] | null>> = {}
const firstRow: Record<string, string> = {}
for (const sym of SYMBOLS) {
  const dir = resolve(METRICS, sym)
  const rows: MetricRow[] = []
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.zip')).sort()) {
    try {
      for (const r of parseMetrics(unzipFirst(readFileSync(resolve(dir, f))))) rows.push(r)
    } catch (e) {
      log(sym, f, 'unreadable:', (e as Error).message)
    }
  }
  const sorted = dedupe(rows)
  firstRow[sym] = sorted.length ? new Date(sorted[0].t).toISOString().slice(0, 10) : '—'
  P[sym] = posInputs(bars[sym], sampleAtCloses(sorted, bars[sym].map((x) => x.t), STEP))
  log(sym, sorted.length, 'metric rows,', P[sym].filter(Boolean).length, 'bars with all positioning inputs')
}
// --data: download and check the data only (no model is fitted, no result is seen).
if (args.has('--data')) {
  console.table(coverage)
  process.exit(0)
}

// ---- trades and rows ---------------------------------------------------------

const F = Object.fromEntries(SYMBOLS.map((s) => [s, sortFund(fund[s])]))
const X2 = ml2Inputs(bars, F, STEP)

type Cand = 'PF' | 'PL' | 'REF'
interface Row extends FilterRow {
  sym: string
  xs: Record<Cand, number[]>
}
const STRATS = {
  F1: { s: F1_STRATEGY, shape: f1Inputs, shapeNames: F1_INPUTS },
  C2: { s: C2_STRATEGY, shape: c2Inputs, shapeNames: C2_INPUTS },
} as const
type Sid = keyof typeof STRATS

const counts: Record<Sid, { all: number; since: number; withInputs: number; noPos: number }> = { F1: { all: 0, since: 0, withInputs: 0, noPos: 0 }, C2: { all: 0, since: 0, withInputs: 0, noPos: 0 } }
function buildRows(id: Sid): Row[] {
  const { s, shape } = STRATS[id]
  const trades: AuditTrade[] = SYMBOLS.flatMap((sym) => ruleTrades(id.toLowerCase(), s, sym, bars[sym], btc, fund[sym], reg))
  counts[id].all = trades.length
  const rows: Row[] = []
  for (const sym of SYMBOLS) {
    const b = bars[sym]
    const at = new Map(b.map((x, k) => [x.t, k]))
    const atr = indicators(b).atr
    const e = ema300(b)
    for (const t of trades.filter((x) => x.symbol === sym)) {
      if (t.t >= ARCHIVE_FROM) counts[id].since++
      const i = at.get(t.t - STEP)
      if (i == null) continue
      const a = X2[sym][i]
      const c = shape(b, atr, e, i)
      if (!a || !c) continue
      const p = P[sym][i]
      if (!p) {
        if (t.t >= ARCHIVE_FROM) counts[id].noPos++
        continue
      }
      rows.push({ sym, t: t.t, tExit: t.tExit, r: netR(t, CONS), x: [], xs: { PF: [...a, ...c, ...p], PL: [...p, ...c], REF: [...a, ...c] } })
    }
  }
  counts[id].withInputs = rows.length
  return rows.sort((a, b) => a.t - b.t)
}

const label = (r: FilterRow) => (r.r > 0 ? 1 : 0)
const logistic = (tr: FilterRow[]) => {
  const sc = fitScaler(tr.map((r) => r.x))
  const m = fitLogit(tr.map((r) => applyScaler(sc, r.x)), tr.map(label), 10)
  return (x: number[]) => logitProb(m, applyScaler(sc, x))
}

interface Result {
  rows: Row[]
  design: Record<Cand, FilterReport>
  chosen: 'PF' | 'PL'
  hold: FilterReport
  holdRef: FilterReport
  crit: Array<[string, boolean, string]>
  passed: boolean
  firstJudged: string
}
function run(id: Sid): Result {
  const rows = buildRows(id)
  log(id, rows.length, 'trades with all inputs, from', new Date(rows[0].t).toISOString().slice(0, 10))
  const starts = halfYears(rows[0].t, rows.at(-1)!.t)
  const judge = (c: Cand, st: number[], keep: (t: number) => boolean) => {
    const rs = rows.map((r) => ({ ...r, x: r.xs[c], orig: r }))
    const v = walkFilter(rs, logistic, st, EMBARGO, MIN_ROWS)
    return rs.filter((r) => v.has(r) && keep(r.t)).map((r) => ({ t: r.t, r: r.r, take: v.get(r)! }))
  }
  const dStarts = starts.filter((s) => s < HOLDOUT)
  const hStarts = starts.filter((s) => s >= HOLDOUT)
  const dj = { PF: judge('PF', dStarts, (t) => t < HOLDOUT), PL: judge('PL', dStarts, (t) => t < HOLDOUT), REF: judge('REF', dStarts, (t) => t < HOLDOUT) }
  const design = { PF: filterReport(dj.PF), PL: filterReport(dj.PL), REF: filterReport(dj.REF) }
  const chosen: 'PF' | 'PL' = (design.PL.gap.mean ?? -9) > (design.PF.gap.mean ?? -9) ? 'PL' : 'PF'
  log(id, 'chosen on design:', chosen)
  const hold = filterReport(judge(chosen, hStarts, (t) => t >= HOLDOUT))
  const holdRef = filterReport(judge('REF', hStarts, (t) => t >= HOLDOUT))
  const d = design[chosen]
  const crit: Array<[string, boolean, string]> = [
    [`0. Design: taken mean > ${id} and skipped mean ≤ 0`, (d.taken.mean ?? -9) > (d.all.mean ?? 9) && (d.skipped.mean ?? 9) <= 0, `taken ${f3(d.taken.mean)} vs ${id} ${f3(d.all.mean)}; skipped ${f3(d.skipped.mean)}`],
    [`1. Taken mean R above ${id} alone`, (hold.taken.mean ?? -9) > (hold.all.mean ?? 9), `${f3(hold.taken.mean)} vs ${f3(hold.all.mean)}`],
    ['2. Taken − skipped, range above zero', hold.gap.lo != null && hold.gap.lo > 0, `${f3(hold.gap.mean)} (${f3(hold.gap.lo)} … ${f3(hold.gap.hi)})`],
    ['3. Skipped trades not profitable (mean ≤ 0)', (hold.skipped.mean ?? 9) <= 0, `${f3(hold.skipped.mean)} over ${hold.skipped.n} trades`],
    [`4. Return / drawdown of taken ≥ ${id} alone`, (hold.retDd.taken ?? -9) >= (hold.retDd.all ?? 9), `${f2(hold.retDd.taken)} vs ${f2(hold.retDd.all)}`],
  ]
  const firstJudged = dj.PF.length ? new Date(Math.min(...dj.PF.map((x) => x.t))).toISOString().slice(0, 10) : '—'
  return { rows, design, chosen, hold, holdRef, crit, passed: crit.every(([, ok]) => ok), firstJudged }
}

function f3(v: number | null | undefined) {
  return v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(3)
}
function f2(v: number | null | undefined) {
  return v == null ? '—' : v.toFixed(2)
}

const res = { F1: run('F1'), C2: run('C2') }

// ---- report ------------------------------------------------------------------

const NAMES: Record<Cand, string> = { PF: 'PF: existing 16 + positioning 7', PL: 'PL: positioning 7 + shape 4', REF: 'REF: existing 16 only (reference)' }
const rng = (lo: number | null, hi: number | null) => (lo == null ? 'too few' : `${f3(lo)} … ${f3(hi)}`)
const line = (name: string, r: FilterReport) =>
  `| ${name} | ${r.all.n} | ${(r.takenShare * 100).toFixed(0)}% | ${f3(r.all.mean)} | ${f3(r.taken.mean)} (${rng(r.taken.lo, r.taken.hi)}) | ${f3(r.skipped.mean)} (${rng(r.skipped.lo, r.skipped.hi)}) | ${f3(r.gap.mean)} (${rng(r.gap.lo, r.gap.hi)}) | ${r.all.totalR.toFixed(0)} / ${r.taken.totalR.toFixed(0)} | ${f2(r.retDd.all)} / ${f2(r.retDd.taken)} |`
const head = (id: Sid) => `| Filter | ${id} trades | Taken | ${id} alone R | Taken R (95%) | Skipped R (95%) | Taken − skipped (95%) | Total R ${id} / taken | Return÷DD ${id} / taken |\n|---|---|---|---|---|---|---|---|---|`

const out: string[] = []
const p = (s = '') => out.push(s)
const today = new Date().toISOString().slice(0, 10)
p(`# Positioning filter on F1 and C2 (${today})`)
p()
p(`Pre-registered in [ml2-positioning-plan-2026-12-20.md](ml2-positioning-plan-2026-12-20.md). Inputs: positioning (${POS_INPUTS.join(', ')}); existing (${ML2_INPUTS.join(', ')}); shape F1 (${F1_INPUTS.join(', ')}) / C2 (${C2_INPUTS.join(', ')}). Net of 0.10% per leg and real funding. Logistic L2 λ = 10, refit every half-year on trades closed ≥ 7 days before (≥ ${MIN_ROWS}); take when p ≥ training win rate. Design: half-years before 2025; holdout 2025-01-01 on, run once. Ranges 95%, clustered by day / week / month.`)
p()
p('## Verdicts')
p()
p('| Strategy | Chosen | Verdict | Checks passed |\n|---|---|---|---|')
for (const id of ['F1', 'C2'] as Sid[]) p(`| ${id} | ${res[id].chosen} | **${res[id].passed ? 'PASSED' : 'NOT PASSED'}** | ${res[id].crit.filter(([, ok]) => ok).length} / 5 |`)
for (const id of ['F1', 'C2'] as Sid[]) {
  const r = res[id]
  p()
  p(`## ${id}`)
  p()
  p(`${counts[id].all} ${id} trades in all (${counts[id].since} since 2020-09-01, ${counts[id].noPos} of those without positioning inputs); ${counts[id].withInputs} with every input, ${new Date(r.rows[0].t).toISOString().slice(0, 10)} → ${new Date(r.rows.at(-1)!.t).toISOString().slice(0, 10)}. First judged trade (design): ${r.firstJudged}.`)
  p()
  p('| Criterion | Pass | Value |\n|---|---|---|')
  for (const [n, ok, v] of r.crit) p(`| ${n} | ${ok ? 'yes' : '**no**'} | ${v} |`)
  p()
  p('### Design (before 2025)')
  p()
  p(head(id))
  for (const c of ['PF', 'PL', 'REF'] as Cand[]) p(line(NAMES[c], r.design[c]))
  p()
  p(`Chosen: **${NAMES[r.chosen]}** (larger taken − skipped gap in design).`)
  p()
  p('### Holdout (2025-01-01 on), run once')
  p()
  p(head(id))
  p(line(NAMES[r.chosen], r.hold))
  p(line(NAMES.REF, r.holdRef))
}
p()
p('## Data coverage (metrics archive)')
p()
p('| Market | Days from | Days expected | Files | Missing (404) | First row |\n|---|---|---|---|---|---|')
for (const s of SYMBOLS) p(`| ${s} | ${coverage[s].from} | ${coverage[s].want} | ${coverage[s].got} | ${coverage[s].missing} | ${firstRow[s]} |`)
const md = out.join('\n') + '\n'
const file = resolve(ROOT, `../docs/research/ml2-positioning-${today}.md`)
writeFileSync(file, md)
console.log(md)
log('wrote', file)
