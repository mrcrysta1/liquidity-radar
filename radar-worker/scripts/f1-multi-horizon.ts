// npm run f1-multi-horizon — research test A: F1 at three trend speeds at once
// (an equal-risk blend) vs F1 at its single speed. Read-only research on
// cached public Binance data; the bot does not use any of this.
//
// Pre-registered in docs/research/f1-multi-horizon-plan-2026-12-20.md (fixed
// before any result was seen). Without --unseen only the design period
// (entries before 2025) is printed; --unseen runs the unseen period once and
// writes docs/research/f1-multi-horizon-<date>.md.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { F1, trendBacktest } from '../src/bot/strategy.ts'
import type { TrendParams } from '../src/bot/strategy.ts'
import { fundingR } from '../src/bot/c6.ts'
import { PROFILES, netR, summarize } from '../src/research/audit.ts'
import type { AuditTrade, CostProfile, Summary } from '../src/research/audit.ts'
import { ROOT, STEP, SYMBOLS, args, load, log, sortFund } from './research-data.ts'

const UNSEEN = Date.UTC(2025, 0, 1)
/** EMA 600 warm-up (3 × its length), for every strategy: the same days for all. */
const WARM = 1800
const CONS = PROFILES[1]
const STRESS = PROFILES[2]

const LEGS: Record<string, TrendParams> = {
  fast: { ...F1, emaLen: 100, entryLen: 20, exitLen: 10, warm: WARM },
  f1: { ...F1, warm: WARM },
  slow: { ...F1, emaLen: 600, entryLen: 55, exitLen: 20, warm: WARM },
}
type Leg = keyof typeof LEGS

interface T extends AuditTrade {
  leg: Leg
}

const { bars, fund } = await load()
const trades: T[] = []
for (const sym of SYMBOLS) {
  const b = bars[sym]
  const f = sortFund(fund[sym])
  for (const leg of Object.keys(LEGS) as Leg[]) {
    for (const x of trendBacktest(b, LEGS[leg])) {
      const t = b[x.i + 1].t
      const tExit = x.why === 'signal' ? (b[x.exitBar + 1]?.t ?? b[x.exitBar].t + STEP) : b[x.exitBar].t + STEP
      trades.push({ leg, strategy: leg, symbol: sym, side: 1, t, tExit, entry: x.entry, exit: x.exit, dist: x.dist, r: x.r, exitWhy: x.why, fundLongR: fundingR(f, t, tExit, x.entry, x.dist), regime: '' })
    }
  }
}
log(trades.length, 'leg trades', Object.fromEntries((Object.keys(LEGS) as Leg[]).map((l) => [l, trades.filter((x) => x.leg === l).length])))

interface W {
  t: number
  tExit: number
  r: number
  /** Net R of the trade in its own units (expectancy). */
  unit: number
}
/** F1 alone (1R) or the blend (each leg 1/3 R), net under profile p, entries in [from, to). */
function book(which: 'f1' | 'blend', p: CostProfile, from: number, to: number): W[] {
  return trades
    .filter((x) => x.t >= from && x.t < to && (which === 'blend' || x.leg === 'f1'))
    .map((x) => {
      const u = netR(x, p)
      return { t: x.t, tExit: x.tExit, unit: u, r: which === 'blend' ? u / 3 : u }
    })
}

const monthKey = (t: number) => {
  const d = new Date(t)
  return d.getUTCFullYear() * 12 + d.getUTCMonth()
}
/** R per calendar entry month over [from, to), empty months 0, keyed by the month's start. */
function monthly(xs: W[], from: number, to: number): Map<number, number> {
  const m = new Map<number, number>()
  for (let k = monthKey(from); k <= monthKey(to - 1); k++) m.set(k, 0)
  for (const x of xs) m.set(monthKey(x.t), (m.get(monthKey(x.t)) ?? 0) + x.r)
  return m
}
const monthStart = (k: number) => Date.UTC(Math.floor(k / 12), k % 12, 1)

interface Stats {
  n: number
  exp: Summary
  totalR: number
  maxDd: number
  sharpe: number | null
  retDd: number | null
}
function stats(xs: W[], from: number, to: number): Stats {
  const exp = summarize(xs.map((x) => ({ t: x.t, r: x.unit })))
  let cum = 0
  let peak = 0
  let maxDd = 0
  for (const x of [...xs].sort((a, b) => a.tExit - b.tExit || a.t - b.t)) {
    cum += x.r
    peak = Math.max(peak, cum)
    maxDd = Math.max(maxDd, peak - cum)
  }
  const ms = [...monthly(xs, from, to).values()]
  const mu = ms.reduce((a, v) => a + v, 0) / ms.length
  const sd = Math.sqrt(ms.reduce((a, v) => a + (v - mu) ** 2, 0) / Math.max(1, ms.length - 1))
  return { n: xs.length, exp, totalR: cum, maxDd, sharpe: sd > 0 ? (mu / sd) * Math.sqrt(12) : null, retDd: maxDd > 0 ? cum / maxDd : null }
}
/** Paired monthly difference blend − F1, as summarize() over the months. */
function diff(p: CostProfile, from: number, to: number): Summary {
  const a = monthly(book('blend', p, from, to), from, to)
  const b = monthly(book('f1', p, from, to), from, to)
  return summarize([...a.keys()].map((k) => ({ t: monthStart(k), r: a.get(k)! - b.get(k)! })))
}

const first = Math.min(...trades.map((x) => x.t))
const lastT = Math.max(...trades.map((x) => x.t))
const end = monthStart(monthKey(lastT) + 1)

const f3 = (v: number | null | undefined) => (v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(3))
const f2 = (v: number | null | undefined) => (v == null ? '—' : v.toFixed(2))
const rng = (s: Summary) => (s.lo == null ? 'too few' : `${f3(s.lo)} … ${f3(s.hi)}`)
const HEAD = '| Strategy | Trades | Expectancy R/trade (95%) | Total R | Max DD R | Return ÷ DD | Sharpe-like (monthly ×√12) |\n|---|---|---|---|---|---|---|'
const row = (name: string, s: Stats) => `| ${name} | ${s.n} | ${f3(s.exp.mean)} (${rng(s.exp)}) | ${s.totalR.toFixed(1)} | ${s.maxDd.toFixed(1)} | ${f2(s.retDd)} | ${f2(s.sharpe)} |`

function section(title: string, from: number, to: number, out: string[]) {
  const p = (s = '') => out.push(s)
  p(`## ${title}`)
  p()
  for (const prof of [CONS, STRESS]) {
    p(`**${prof.id === 'conservative' ? 'Conservative costs (the test)' : 'Stress costs (information)'}**`)
    p()
    p(HEAD)
    p(row('F1 (current, 1R)', stats(book('f1', prof, from, to), from, to)))
    p(row('Blend (3 legs × 1/3 R)', stats(book('blend', prof, from, to), from, to)))
    for (const leg of Object.keys(LEGS) as Leg[]) {
      const xs = trades.filter((x) => x.leg === leg && x.t >= from && x.t < to).map((x) => ({ t: x.t, tExit: x.tExit, unit: netR(x, prof), r: netR(x, prof) }))
      p(row(`· leg ${leg} alone (1R)`, stats(xs, from, to)))
    }
    const d = diff(prof, from, to)
    p()
    p(`Blend − F1, R per entry month: ${f3(d.mean)} (95% ${rng(d)}, ${d.n} months, widest grouping: ${d.cluster ?? '—'}).`)
    p()
  }
}

const design: string[] = []
section(`Design (entries ${new Date(first).toISOString().slice(0, 10)} → 2024-12-31)`, first, UNSEEN, design)
const dDiff = diff(CONS, first, UNSEEN)
console.log(design.join('\n'))

if (!args.has('--unseen')) {
  log('design only; run with --unseen once, after the plan is committed')
  process.exit(0)
}

const unseen: string[] = []
section(`Unseen (entries 2025-01-01 → ${new Date(lastT).toISOString().slice(0, 10)}), run once`, UNSEEN, end, unseen)
const uDiff = diff(CONS, UNSEEN, end)
const uF1 = stats(book('f1', CONS, UNSEEN, end), UNSEEN, end)
const uBl = stats(book('blend', CONS, UNSEEN, end), UNSEEN, end)
const crit: Array<[string, boolean, string]> = [
  ['0. Design: blend − F1 mean monthly R > 0', (dDiff.mean ?? -9) > 0, `${f3(dDiff.mean)} R/month (95% ${rng(dDiff)})`],
  ['1. Unseen: blend − F1 monthly R, 95% range above 0', uDiff.lo != null && uDiff.lo > 0, `${f3(uDiff.mean)} R/month (95% ${rng(uDiff)})`],
  ['2. Unseen: blend max DD ≤ 1.10 × F1 max DD', uBl.maxDd <= 1.1 * uF1.maxDd, `${uBl.maxDd.toFixed(1)}R vs ${uF1.maxDd.toFixed(1)}R (limit ${(1.1 * uF1.maxDd).toFixed(1)}R)`],
]
const passed = crit.every(([, ok]) => ok)

const out: string[] = []
const p = (s = '') => out.push(s)
p(`# F1 at several trend speeds — test A (${new Date().toISOString().slice(0, 10)})`)
p()
p(`Plan (fixed before the run): [f1-multi-horizon-plan-2026-12-20.md](f1-multi-horizon-plan-2026-12-20.md). Script: \`radar-worker/scripts/f1-multi-horizon.ts\` (\`npm run f1-multi-horizon -- --unseen\`). ${SYMBOLS.length} markets, 4h, F1's own engine (\`trendBacktest\`), conservative costs (0.10% per leg) + real funding. Blend: legs fast (EMA 100, 20-bar breakout, 10-bar exit), F1 (EMA 300 / 20 / 10) and slow (EMA 600 / 55 / 20), each at 1/3 R. No entry before bar ${WARM} of a market for any strategy.`)
p()
p(`## Verdict: **${passed ? 'PASSED — eligible as an experimental strategy behind an env flag (default OFF), owner decides' : 'NOT PASSED — the blend does not go to the bot'}**`)
p()
p('| Criterion | Pass | Value |\n|---|---|---|')
for (const [n, ok, v] of crit) p(`| ${n} | ${ok ? 'yes' : '**no**'} | ${v} |`)
p()
out.push(...design, ...unseen)
p('## Limits')
p()
p('- Survivorship (today\'s 24 coins); 4h bars; funding before ~2019-09 is a default rate.')
p('- F1 was chosen on data up to 2026-01, so the unseen period is unseen for the extra legs, not for F1 itself.')
p('- Three legs on one market are one netted position on the exchange; here they are separate (same R, no min-size rounding). No portfolio caps for either strategy.')
p('- The monthly-difference range treats months as independent (trend trades can span months).')
const md = out.join('\n') + '\n'
const file = resolve(ROOT, `../docs/research/f1-multi-horizon-${new Date().toISOString().slice(0, 10)}.md`)
writeFileSync(file, md)
console.log(md)
log('wrote', file)
