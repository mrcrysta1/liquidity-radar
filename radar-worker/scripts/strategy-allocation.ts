// npm run strategy-allocation — the pre-registered allocation test
// (docs/research/strategy-allocation-plan-2026-12-20.md). Splits a fixed risk
// budget between F1, F1X, C2, X1, X2 and C6 (the audit's trade lists,
// conservative costs + real funding) with five allocators; the learning ones'
// settings are chosen on the design period (to 2024-12) and the unseen period
// (2025-01 on) is run once.
//
//   node scripts/strategy-allocation.ts [--design-only] [--refresh]
//
// Data: public Binance klines and funding (cached in .scratch/audit, gitignored).
// Writes .scratch/audit/allocation.json and, unless --design-only,
// .scratch/audit/allocation-tables.md (the tables for the write-up in
// docs/research/strategy-allocation-2026-12-20.md).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { STRATEGIES } from '../src/bot/strategies.ts'
import type { RuleStrategy } from '../src/bot/strategies.ts'
import { c6Rows } from '../src/bot/c6.ts'
import { PROFILES, btcRegimes, netR } from '../src/research/audit.ts'
import type { AuditTrade } from '../src/research/audit.ts'
import { TURNOVER_MAX, fixedAllocator, hedge, invVol, passes, periodStats, simulate, thompson } from '../src/research/allocation.ts'
import type { AllocTrade, Allocator, PeriodStats } from '../src/research/allocation.ts'
import { CACHE, MODERATE, STEP, SYMBOLS, args, c6Trades, load, log, ruleTrades, sortFund } from './research-data.ts'

const IDS = ['f1', 'f1x', 'c2', 'x1', 'x2', 'c6']
const K = IDS.length
const DESIGN_FROM = Date.UTC(2019, 0, 1)
const UNSEEN_FROM = Date.UTC(2025, 0, 1)
const GRID = {
  thompson: [90, 180, 365, 730],
  hedge: [0.01, 0.02, 0.05, 0.1, 0.2],
  invvol: [90, 180, 365],
}

async function trades(): Promise<AllocTrade[]> {
  const p = resolve(CACHE, 'allocation-trades.json')
  if (!args.has('--refresh') && existsSync(p)) return JSON.parse(readFileSync(p, 'utf8')) as AllocTrade[]
  const { bars, fund } = await load()
  for (const s of SYMBOLS) fund[s] = sortFund(fund[s])
  const btc = bars.BTCUSDT
  const reg = btcRegimes(btc)
  const by: Record<string, AuditTrade[]> = {}
  for (const id of ['f1', 'f1x', 'c2', 'x1', 'x2']) {
    by[id] = SYMBOLS.flatMap((sym) => ruleTrades(id, STRATEGIES[id] as RuleStrategy, sym, bars[sym], btc, fund[sym], reg))
    log(id, by[id].length, 'trades')
  }
  const rows = SYMBOLS.flatMap((sym) => c6Rows(sym, bars[sym], fund[sym], sym === 'BTCUSDT' ? undefined : btc, MODERATE, STEP))
  by.c6 = c6Trades(by.f1, rows)
  log('c6', by.c6.length, 'trades')
  const out = IDS.flatMap((id, s) => by[id].map((x) => ({ s, t: x.t, tExit: x.tExit, r: netR(x, PROFILES[1]) })))
  mkdirSync(CACHE, { recursive: true })
  writeFileSync(p, JSON.stringify(out))
  return out
}

interface Run {
  id: string
  name: string
  design: PeriodStats
  unseen?: PeriodStats
}

function run(ts: AllocTrade[], a: Allocator, withUnseen: boolean): Run & { sim: ReturnType<typeof simulate> } {
  const sim = simulate(ts, a)
  return {
    id: '',
    name: a.name,
    sim,
    design: periodStats(sim, K, DESIGN_FROM, UNSEEN_FROM, UNSEEN_FROM),
    unseen: withUnseen ? periodStats(sim, K, UNSEEN_FROM, Infinity) : undefined,
  }
}

const n2 = (x: number | null) => (x == null ? 'n/a' : x.toFixed(2))
const n1 = (x: number) => x.toFixed(1)
const pct = (w: number[]) => w.map((x, s) => `${IDS[s].toUpperCase()} ${Math.round(x * 100)}%`).join(', ')

function table(rows: Array<{ id: string; name: string; st: PeriodStats }>): string[] {
  const out = ['| Allocator | Total R | Max DD (R) | Return / DD | Best month | Total R w/o best | Max DD w/o best | Return / DD w/o best | Monthly turnover | Exposure (Σw) |', '|---|---|---|---|---|---|---|---|---|---|']
  for (const { id, name, st } of rows) {
    out.push(`| ${id} ${name} | ${n1(st.totalR)} | ${n1(st.maxDdR)} | ${n2(st.retDd)} | ${st.bestMonth ?? 'n/a'} (${n1(st.bestMonthR)}) | ${n1(st.exBest.totalR)} | ${n1(st.exBest.maxDdR)} | ${n2(st.exBest.retDd)} | ${st.turnover.toFixed(3)} | ${n1(st.exposure)} |`)
  }
  return out
}

async function main() {
  const ts = await trades()
  const end = Math.max(...ts.map((x) => x.t))
  log(ts.length, 'trades,', IDS.map((id, s) => `${id} ${ts.filter((x) => x.s === s).length}`).join(' '), '· last entry', new Date(end).toISOString().slice(0, 10))
  const full = !args.has('--design-only')
  const baseline = [
    { ...run(ts, fixedAllocator('equal weight', new Array(K).fill(1 / K)), full), id: 'A' },
    { ...run(ts, fixedAllocator('F1 only', IDS.map((id) => (id === 'f1' ? 1 : 0))), full), id: 'B' },
  ]
  const tune = (id: string, make: (p: number) => Allocator, grid: number[]) => {
    const tried = grid.map((p) => ({ p, ...run(ts, make(p), false) }))
    for (const t of tried) log(id, t.name, 'design R', n1(t.design.totalR), 'DD', n1(t.design.maxDdR), 'R/DD', n2(t.design.retDd), 'turnover', t.design.turnover.toFixed(3))
    const ok = tried.filter((t) => t.design.turnover <= TURNOVER_MAX)
    const pick = (ok.length ? ok : tried).reduce((a, b) => ((b.design.retDd ?? -Infinity) > (a.design.retDd ?? -Infinity) ? b : a))
    return { id, chosen: pick.p, tried, final: { ...run(ts, make(pick.p), full), id } }
  }
  const tuned = [
    tune('C', (h) => thompson({ k: K, halfLifeDays: h }), GRID.thompson),
    tune('D', (eta) => hedge({ k: K, eta }), GRID.hedge),
    tune('E', (w) => invVol({ k: K, windowDays: w }), GRID.invvol),
  ]
  for (const t of tuned) log(t.id, 'chosen', t.final.name)
  const all = [...baseline, ...tuned.map((t) => t.final)]
  const out: string[] = []
  out.push('## Design period (entries 2019-01 → 2024-12, exits before 2025)', '')
  out.push(...table(all.map((r) => ({ id: r.id, name: r.name, st: r.design }))), '')
  out.push('### Settings tried on the design period', '', '| Allocator | Setting | Total R | Max DD | Return / DD | Turnover |', '|---|---|---|---|---|---|')
  for (const t of tuned) for (const x of t.tried) out.push(`| ${t.id} | ${x.name}${x.p === t.chosen ? ' **(chosen)**' : ''} | ${n1(x.design.totalR)} | ${n1(x.design.maxDdR)} | ${n2(x.design.retDd)} | ${x.design.turnover.toFixed(3)} |`)
  out.push('')
  const json: Record<string, unknown> = { generatedAt: Date.now(), lastEntry: end, ids: IDS, chosen: Object.fromEntries(tuned.map((t) => [t.id, t.chosen])) }
  json.design = Object.fromEntries(all.map((r) => [r.id, { ...r.design, name: r.name }]))
  if (full) {
    const [A, B] = baseline
    out.push(`## Unseen period (entries 2025-01-01 → ${new Date(end).toISOString().slice(0, 10)}), run once`, '')
    out.push(...table(all.map((r) => ({ id: r.id, name: r.name, st: r.unseen! }))), '')
    out.push('### Average weights (unseen)', '', ...all.map((r) => `- ${r.id} ${r.name}: ${pct(r.unseen!.avgWeights)}`), '')
    out.push('### Each strategy alone at unit risk (unseen)', '', '| Strategy | Trades | Total R |', '|---|---|---|')
    for (let s = 0; s < K; s++) {
      const xs = ts.filter((x) => x.s === s && x.t >= UNSEEN_FROM)
      out.push(`| ${IDS[s].toUpperCase()} | ${xs.length} | ${n1(xs.reduce((a, x) => a + x.r, 0))} |`)
    }
    out.push('', '### Pass criteria (unseen)', '')
    const verdicts: Record<string, boolean> = {}
    for (const t of tuned) {
      const v = passes(t.final.unseen!, A.unseen!, B.unseen!)
      verdicts[t.id] = v.pass
      out.push(`**${t.id} ${t.final.name}: ${v.pass ? 'PASS' : 'FAIL'}**`, '', ...v.checks.map(([ok, m]) => `- ${ok ? '✓' : '✗'} ${m}`), '')
    }
    json.unseen = Object.fromEntries(all.map((r) => [r.id, { ...r.unseen, name: r.name }]))
    json.verdicts = verdicts
    const file = resolve(CACHE, 'allocation-tables.md')
    writeFileSync(file, out.join('\n'))
    log('wrote', file)
    log('verdicts', JSON.stringify(verdicts))
  }
  writeFileSync(resolve(CACHE, 'allocation.json'), JSON.stringify(json, null, 1))
  console.log(out.join('\n'))
}

await main()
