// npm run f1-meta-label — research test B: meta-labeling on F1.
// F1 decides direction; a small model sizes each F1 signal 0.5× / 1× / 1.5×.
// Read-only research on cached public Binance data; writes
// docs/research/f1-meta-label-<date>.md. The bot does not use any of this.
//
// Every choice is fixed in docs/research/f1-meta-label-plan-2026-12-20.md
// (written and committed before the first run):
//   - Trades: F1's own historical entries on 24 markets (the bot's code), net
//     of the conservative profile (0.10% per leg) and real funding.
//   - Inputs (10), candidates A / B / C, tercile sizing, half-year
//     walk-forward with purge + 7-day embargo, ≥ 300 training trades.
//   - Design: half-years before 2025, choose one candidate by out-of-fold
//     mean (sized − plain) R per trade. Unseen: 2025-01-01 on, run once.
//   - Pass: design diff > 0; unseen sized total R > plain; unseen diff range
//     above zero; unseen sized max DD ≤ 1.10 × plain.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { F1_STRATEGY } from '../src/bot/strategies.ts'
import { indicators } from '../src/bot/features.ts'
import { fitGbdt, gbdtLogit } from '../src/bot/models/gbdt.ts'
import { applyScaler, fitScaler } from '../src/bot/mlp.ts'
import { sigmoid } from '../src/bot/models/common.ts'
import { PROFILES, btcRegimes, netR } from '../src/research/audit.ts'
import type { Summary } from '../src/research/audit.ts'
import { fitLogit, logitProb, ml2Inputs } from '../src/research/ml2.ts'
import { ema300, f1Inputs, halfYears } from '../src/research/f1filter.ts'
import { atrRank, passChecks, recentHit, sizedReport, walkSize } from '../src/research/metalabel.ts'
import type { MetaRow, SizedReport } from '../src/research/metalabel.ts'
import { ROOT, STEP, SYMBOLS, load, log, ruleTrades, sortFund } from './research-data.ts'

const HOLDOUT = Date.UTC(2025, 0, 1)
const EMBARGO = 7 * 86_400_000
const MIN_ROWS = 300
const DD_FACTOR = 1.1
const [, CONS] = PROFILES
const MOD = PROFILES[0]
const INPUTS = ['coin_atr_pct', 'coin_atr_rank_1y', 'above_ema300_atr', 'ema300_slope30_atr', 'breakout_atr', 'range20_atr', 'btc_dist_ema200_atr', 'breadth_above_ema50', 'coin_funding_3d_bps', 'f1_hit30']

const { bars, fund } = await load()
const F = Object.fromEntries(SYMBOLS.map((s) => [s, sortFund(fund[s])]))
const btc = bars.BTCUSDT
const reg = btcRegimes(btc)
const X2 = ml2Inputs(bars, F, STEP)
const f1 = SYMBOLS.flatMap((sym) => ruleTrades('f1', F1_STRATEGY, sym, bars[sym], btc, fund[sym], reg))
log(f1.length, 'F1 trades')
const hit = recentHit(f1.map((t) => ({ tExit: t.tExit, r: netR(t, CONS) })), f1.map((t) => t.t), 30)
const hitAt = new Map(f1.map((t, k) => [t.symbol + ':' + t.t, hit[k]]))

interface Row extends MetaRow {
  sym: string
  rMod: number
}
const rows: Row[] = []
for (const sym of SYMBOLS) {
  const b = bars[sym]
  const at = new Map(b.map((x, k) => [x.t, k]))
  const atr = indicators(b).atr
  const atrPct = atr.map((a, k) => a / b[k].c)
  const e = ema300(b)
  for (const t of f1.filter((x) => x.symbol === sym)) {
    const i = at.get(t.t - STEP)
    if (i == null) continue
    const a = X2[sym][i]
    const c = f1Inputs(b, atr, e, i)
    const rk = atrRank(atrPct, i)
    const h = hitAt.get(sym + ':' + t.t)
    if (!a || !c || rk == null || h == null) continue
    // [coin_atr_pct, rank, above_ema300, slope, breakout, range20, btc_dist_ema200, breadth_ema50, funding_3d, hit30]
    rows.push({ sym, t: t.t, tExit: t.tExit, r: netR(t, CONS), rMod: netR(t, MOD), x: [a[2], rk, c[1], c[2], c[0], c[3], a[4], a[7], a[11], h] })
  }
}
rows.sort((a, b) => a.t - b.t)
log(rows.length, 'F1 trades with all inputs, from', new Date(rows[0].t).toISOString().slice(0, 10), 'to', new Date(rows.at(-1)!.t).toISOString().slice(0, 10))

const logistic = (lab: (r: MetaRow) => number) => (tr: MetaRow[]) => {
  const sc = fitScaler(tr.map((r) => r.x))
  const m = fitLogit(tr.map((r) => applyScaler(sc, r.x)), tr.map(lab), 10)
  return (x: number[]) => logitProb(m, applyScaler(sc, x))
}
const models = {
  A: logistic((r) => (r.r > 0 ? 1 : 0)),
  B: logistic((r) => (r.r >= 1 ? 1 : 0)),
  C: (tr: MetaRow[]) => {
    const g = fitGbdt(tr.map((r) => r.x), tr.map((r) => (r.r > 0 ? 1 : 0)), { trees: 60, maxDepth: 2, lr: 0.1, seed: 7 })
    return (x: number[]) => sigmoid(gbdtLogit(g, x))
  },
}
type Id = keyof typeof models
const IDS = Object.keys(models) as Id[]
const NAMES: Record<Id, string> = { A: 'A logistic, R > 0', B: 'B logistic, R ≥ +1', C: 'C GBDT depth 2, R > 0' }
const starts = halfYears(rows[0].t, rows.at(-1)!.t)
const designStarts = starts.filter((s) => s < HOLDOUT)
const holdStarts = starts.filter((s) => s >= HOLDOUT)

type Sized = { t: number; r: number; rMod: number; size: number; row: Row }
const run = (id: Id, st: number[], keep: (r: Row) => boolean): Sized[] => {
  const v = walkSize(rows, models[id], st, EMBARGO, MIN_ROWS)
  return rows.filter((r) => v.has(r) && keep(r)).map((r) => ({ t: r.t, r: r.r, rMod: r.rMod, size: v.get(r)!, row: r }))
}
const D = Object.fromEntries(IDS.map((id) => [id, run(id, designStarts, (r) => r.t < HOLDOUT)])) as Record<Id, Sized[]>
const dRep = Object.fromEntries(IDS.map((id) => [id, sizedReport(D[id])])) as Record<Id, SizedReport>
const chosen = [...IDS].sort((a, b) => (dRep[b].diff.mean ?? -9) - (dRep[a].diff.mean ?? -9))[0]
log('chosen on design:', chosen, 'design diff', dRep[chosen].diff.mean)

// ---- Unseen: run once, chosen candidate only ----------------------------------
const H = run(chosen, holdStarts, (r) => r.t >= HOLDOUT)
const h = sizedReport(H)
const hMod = sizedReport(H.map((x) => ({ ...x, r: x.rMod })))
const hSkip = sizedReport(H.map((x) => ({ ...x, size: x.size === 0.5 ? 0 : 1 })))
const dSkip = sizedReport(D[chosen].map((x) => ({ ...x, size: x.size === 0.5 ? 0 : 1 })))
const checks = passChecks({ designDiffMean: dRep[chosen].diff.mean, unseen: h, ddFactor: DD_FACTOR })
const passed = checks.every((c) => c.ok)

function f3(v: number | null | undefined) {
  return v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(3)
}
const rng = (s: Summary) => (s.lo == null ? 'too few' : `${f3(s.lo)} … ${f3(s.hi)}`)
const value = [
  `${f3(dRep[chosen].diff.mean)} R/trade (${rng(dRep[chosen].diff)})`,
  `${h.sized.totalR.toFixed(1)} vs ${h.plain.totalR.toFixed(1)} R`,
  `${f3(h.diff.mean)} (${rng(h.diff)})`,
  `${h.sized.maxDdR.toFixed(1)} vs ${h.plain.maxDdR.toFixed(1)} R (limit ${(DD_FACTOR * h.plain.maxDdR).toFixed(1)})`,
]
const HEAD = '| Variant | Trades | Avg size | Plain R/trade | Sized R/trade (95%) | Difference/trade (95%) | Total R plain / sized | Max DD R plain / sized |\n|---|---|---|---|---|---|---|---|'
const line = (name: string, r: SizedReport) =>
  `| ${name} | ${r.plain.n} | ${r.avgSize.toFixed(2)} | ${f3(r.plain.mean)} | ${f3(r.sized.mean)} (${rng(r.sized)}) | ${f3(r.diff.mean)} (${rng(r.diff)}) | ${r.plain.totalR.toFixed(1)} / ${r.sized.totalR.toFixed(1)} | ${r.plain.maxDdR.toFixed(1)} / ${r.sized.maxDdR.toFixed(1)} |`
const byYear = (xs: Sized[]) => {
  const ys = [...new Set(xs.map((x) => new Date(x.t).getUTCFullYear()))].sort()
  return ys.map((y) => [String(y), sizedReport(xs.filter((x) => new Date(x.t).getUTCFullYear() === y))] as const)
}
const sizeMix = (xs: Sized[]) => [0.5, 1, 1.5].map((s) => {
  const g = xs.filter((x) => x.size === s)
  const m = g.length ? g.reduce((a, x) => a + x.r, 0) / g.length : null
  return `${s}×: ${g.length} trades, plain ${f3(m)} R/trade`
}).join(' · ')

const out: string[] = []
const p = (s = '') => out.push(s)
p(`# F1 meta-labeling — results (${new Date().toISOString().slice(0, 10)})`)
p()
p(`Plan: docs/research/f1-meta-label-plan-2026-12-20.md (committed before this run). ${rows.length} F1 trades with all inputs on ${SYMBOLS.length} markets (${new Date(rows[0].t).toISOString().slice(0, 10)} → ${new Date(rows.at(-1)!.t).toISOString().slice(0, 10)}), net of 0.05% fee + 0.05% slippage per leg and real funding. Inputs (${INPUTS.length}): ${INPUTS.join(', ')}. Refit each half-year on trades closed ≥ 7 days before it (purge + embargo), ≥ ${MIN_ROWS} trades; sizes 0.5× / 1× / 1.5× by the training terciles. Ranges 95%, clustered by entry day / week / 30 days (widest).`)
p()
p(`## Verdict: **${passed ? 'PASS — eligible for an env flag (default OFF) and a paper-trading proposal, on the owner\'s approval' : 'FAIL — meta-label sizing does not go further'}**`)
p()
p('| Check | Pass | Value |\n|---|---|---|')
checks.forEach((c, k) => p(`| ${c.name} | ${c.ok ? 'yes' : '**no**'} | ${value[k]} |`))
p()
p('## Design (half-years before 2025, out-of-fold)')
p()
p(HEAD)
for (const id of IDS) p(line(NAMES[id], dRep[id]))
p(line(`Skip bottom third (${chosen}, info only)`, dSkip))
p()
p(`Chosen by the fixed rule: **${NAMES[chosen]}** (highest out-of-fold mean difference).`)
p()
p(`Size buckets (${chosen}, design): ${sizeMix(D[chosen])}`)
p()
p('By year (chosen, design):')
p()
p(HEAD.replace('Variant', 'Year'))
for (const [y, r] of byYear(D[chosen])) p(line(y, r))
p()
p('## Unseen (2025-01-01 on), run once')
p()
p(HEAD)
p(line(`${NAMES[chosen]} — conservative costs`, h))
p(line(`${NAMES[chosen]} — moderate (bot) costs, info`, hMod))
p(line('Skip bottom third (info only)', hSkip))
p()
p(`Size buckets (unseen): ${sizeMix(H)}`)
p()
p(HEAD.replace('Variant', 'Year'))
for (const [y, r] of byYear(H)) p(line(y, r))
p()
p('## Limits')
p()
p('- 2025+ is unseen by this model but not by the research team (the Nov 21 F1 filter study reported it). Nothing here was tuned to it.')
p("- Survivorship (today's 24 coins); funding before ~2019-09 is a default rate; 4h candles; per-trade R sums ignore the bot's position limits.")
p('- Few F1 trades per half-year, so ranges are wide; a fail means "not proven", not "proven useless".')
const md = out.join('\n') + '\n'
const file = resolve(ROOT, `../docs/research/f1-meta-label-${new Date().toISOString().slice(0, 10)}.md`)
writeFileSync(file, md)
console.log(md)
log('wrote', file)
