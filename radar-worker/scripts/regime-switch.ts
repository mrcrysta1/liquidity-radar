// npm run regime-switch — run each strategy only in the BTC regimes where it
// earned on the design period (docs/research/regime-switch-plan-2026-12-20.md,
// fixed before the first run). Read-only research on cached public Binance
// data; writes docs/research/regime-switch-<date>.md and
// .scratch/audit/regime-switch.json. The bot does not use any of this.
//
//   node scripts/regime-switch.ts [--refresh]
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { STRATEGIES } from '../src/bot/strategies.ts'
import type { RuleStrategy } from '../src/bot/strategies.ts'
import { c6Rows } from '../src/bot/c6.ts'
import { PROFILES, btcRegimes, netR, regimeAt, summarize } from '../src/research/audit.ts'
import type { AuditTrade, Summary } from '../src/research/audit.ts'
import { MAP_RULES, allowedBy, chooseMap, gated, kmeansRegimes, quarters, retDd, stability } from '../src/research/regime.ts'
import type { RegimeCell } from '../src/research/regime.ts'
import { CACHE, MODERATE, ROOT, STEP, SYMBOLS, c6Trades, load, log, ruleTrades, sortFund } from './research-data.ts'

const UNSEEN = Date.UTC(2025, 0, 1)
const SUBS: Array<[string, number, number]> = [
  ['2018–2020', Date.UTC(2018, 0, 1), Date.UTC(2021, 0, 1)],
  ['2021–2022', Date.UTC(2021, 0, 1), Date.UTC(2023, 0, 1)],
  ['2023–2024', Date.UTC(2023, 0, 1), UNSEEN],
]
const SUB_MIN_EFF = 10
const LONGS = ['f1', 'f1x', 'x2', 'c6']
const SHORTS = ['c2']
const ALL = ['f1', 'f1x', 'c2', 'x1', 'x2', 'c6']
const CONS = PROFILES[1]

const { bars, fund } = await load()
for (const s of SYMBOLS) fund[s] = sortFund(fund[s])
const btc = bars.BTCUSDT
const regA = btcRegimes(btc)
const refits = Array.from({ length: 8 }, (_, k) => Date.UTC(2019 + k, 0, 1))
const regB = kmeansRegimes(btc, refits)
const SYS = {
  A: { name: 'A: BTC EMA(300) × ATR% vs trailing-year median', reg: regA, regimes: ['bull-calm', 'bull-volatile', 'bear-calm', 'bear-volatile'] },
  B: { name: 'B: k-means (k = 4) on BTC 30-day return / volatility, refit yearly', reg: regB, regimes: ['k1', 'k2', 'k3', 'k4'] },
}
type SysId = keyof typeof SYS

// Every candidate's ungated trades (the bot's code), as in the audit.
const base: Record<string, AuditTrade[]> = {}
for (const id of ['f1', 'f1x', 'c2', 'x1', 'x2']) {
  base[id] = SYMBOLS.flatMap((sym) => ruleTrades(id, STRATEGIES[id] as RuleStrategy, sym, bars[sym], btc, fund[sym], regA))
  log(id, base[id].length, 'trades')
}
const rows = SYMBOLS.flatMap((sym) => c6Rows(sym, bars[sym], fund[sym], sym === 'BTCUSDT' ? undefined : btc, MODERATE, STEP))
base.c6 = c6Trades(base.f1, rows)
log('c6', base.c6.length, 'trades')

const net = (xs: AuditTrade[]) => xs.map((x) => ({ t: x.t, r: netR(x, CONS) }))
const tagged = (xs: AuditTrade[], reg: Map<number, string>) => xs.map((x) => ({ t: x.t, r: netR(x, CONS), regime: regimeAt(reg, x.t, STEP) }))

interface SysResult {
  map: Record<string, RegimeCell>
  stats: Record<string, Record<string, Summary>>
  subMaps: Array<Record<string, RegimeCell>>
  stable: ReturnType<typeof stability>
  trades: AuditTrade[]
}

function run(sys: SysId): SysResult {
  const { reg, regimes } = SYS[sys]
  const T = Object.fromEntries(ALL.map((id) => [id, tagged(base[id], reg)]))
  const pickL = Object.fromEntries(LONGS.map((id) => [id, T[id]]))
  const pickS = Object.fromEntries(SHORTS.map((id) => [id, T[id]]))
  const { map, stats } = chooseMap(regimes, pickL, pickS, -Infinity, UNSEEN)
  const subMaps = SUBS.map(([, a, b]) => chooseMap(regimes, pickL, pickS, a, b, { ...MAP_RULES, minEff: SUB_MIN_EFF }).map)
  const stable = stability(map, subMaps)
  const at = (t: number) => reg.get(t) ?? 'unknown'
  const trades: AuditTrade[] = []
  for (const [id, allowed] of Object.entries(allowedBy(map))) {
    if (id === 'c6') {
      trades.push(...base.c6.filter((x) => allowed.has(regimeAt(reg, x.t, STEP))))
    } else {
      const g = gated(STRATEGIES[id] as RuleStrategy, allowed, at)
      trades.push(...SYMBOLS.flatMap((sym) => ruleTrades(id, g, sym, bars[sym], btc, fund[sym], reg)))
    }
  }
  log(sys, 'map', JSON.stringify(map), 'trades', trades.length)
  return { map, stats, subMaps, stable, trades }
}

const R = { A: run('A'), B: run('B') }

const unseen = (xs: Array<{ t: number; r: number }>) => xs.filter((x) => x.t >= UNSEEN)
const design = (xs: Array<{ t: number; r: number }>) => xs.filter((x) => x.t < UNSEEN)
const f1Net = net(base.f1)
const allNet = ALL.flatMap((id) => net(base[id]))
const rowsFor = (pick: (xs: Array<{ t: number; r: number }>) => Array<{ t: number; r: number }>) => ({
  'Regime switch A': summarize(pick(net(R.A.trades))),
  'Regime switch B (secondary)': summarize(pick(net(R.B.trades))),
  'F1 alone (live today)': summarize(pick(f1Net)),
  'All strategies everywhere (stacked)': summarize(pick(allNet)),
  'X1 (F1 in bull regimes, reference)': summarize(pick(net(base.x1))),
})
const U = rowsFor(unseen)
const D = rowsFor(design)
const QA = quarters(unseen(net(R.A.trades)))
const QB = quarters(unseen(net(R.B.trades)))
const QF = quarters(unseen(f1Net))
const QALL = quarters(unseen(allNet))

function criteria(sys: SysId) {
  const m = U[sys === 'A' ? 'Regime switch A' : 'Regime switch B (secondary)']
  const f = U['F1 alone (live today)']
  const q = Object.values(sys === 'A' ? QA : QB)
  const pos = q.filter((x) => x.r > 0).length
  return [
    ['1. Return / max drawdown better than F1 alone', (retDd(m) ?? -Infinity) > (retDd(f) ?? Infinity), `${f2(retDd(m))} vs ${f2(retDd(f))}`],
    ['2. Total R not lower than F1 alone', m.totalR >= f.totalR, `${m.totalR.toFixed(1)} vs ${f.totalR.toFixed(1)}`],
    ['3. 95% range of mean R above 0, or its low end above F1 alone\'s', m.lo != null && (m.lo > 0 || (f.lo != null && m.lo > f.lo)), `${f3(m.mean)} (${rng(m)}) vs F1 ${f3(f.mean)} (${rng(f)})`],
    ['4. Positive in most unseen quarters', pos > q.length / 2, `${pos} of ${q.length}`],
    ['5. Map stable (each on/off matches ≥ 2 of 3 sub-periods)', R[sys].stable.ok, R[sys].stable.cells.filter((c) => c.agree < 2).map((c) => `${c.regime} ${c.side} ${c.on ? 'on' : 'off'}: ${c.agree}/3`).join('; ') || 'all cells agree'],
  ] as Array<[string, boolean, string]>
}
const CA = criteria('A')
const CB = criteria('B')
const passA = CA.every(([, ok]) => ok)
const passB = CB.every(([, ok]) => ok)

function f3(v: number | null | undefined) {
  return v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(3)
}
function f2(v: number | null | undefined) {
  return v == null ? '—' : v.toFixed(2)
}
function rng(s: Summary) {
  return s.lo == null ? 'too few' : `${f3(s.lo)} … ${f3(s.hi)}`
}
const NAME: Record<string, string> = { f1: 'F1', f1x: 'F1X', x2: 'X2', c6: 'C6', c2: 'C2', x1: 'X1' }
const cell = (c: RegimeCell) => [c.long ? NAME[c.long] : 'flat', c.short ? NAME[c.short] : 'flat']

const out: string[] = []
const p = (s = '') => out.push(s)
const date = new Date().toISOString().slice(0, 10)
const span = (xs: AuditTrade[]) => `${new Date(Math.min(...xs.map((x) => x.t))).toISOString().slice(0, 10)} → ${new Date(Math.max(...xs.map((x) => x.t))).toISOString().slice(0, 10)}`
p(`# Regime switching (${date})`)
p()
p('<!-- FINDINGS -->')
p()
p(`Plan fixed before the run: docs/research/regime-switch-plan-2026-12-20.md. ${SYMBOLS.length} markets, 4h, the bot's own strategy code, conservative costs (0.10% per leg) + real funding. F1 entries ${span(base.f1)}. Design: entries before 2025-01-01; unseen: 2025-01-01 → now, run once. Ranges 95%, clustered by day / week / month (the widest). Return / DD = total R ÷ max drawdown in R, trades in entry order.`)
p()
p(`## Verdict: **${passA ? 'PASSED' : 'NOT PASSED — regime switching stops here'}**${passB && !passA ? ' (B passed, but B cannot rescue a fail: a hypothesis for a new pre-registered test only)' : ''}`)
p()
p('| Criterion (A, primary) | Pass | Value |\n|---|---|---|')
for (const [n, ok, v] of CA) p(`| ${n} | ${ok ? 'yes' : '**no**'} | ${v} |`)
p()
for (const sys of ['A', 'B'] as SysId[]) {
  p(`## Regime map ${SYS[sys].name}`)
  p()
  p(`Chosen on the design period: mean ≥ +${MAP_RULES.minMean}R and ≥ ${MAP_RULES.minEff} independent trades (sub-periods ≥ ${SUB_MIN_EFF}).`)
  p()
  p(`| Regime | Long | Short | ${SUBS.map(([n]) => n + ' long / short').join(' | ')} |`)
  p(`|---|---|---|${SUBS.map(() => '---').join('|')}|`)
  for (const reg of SYS[sys].regimes) {
    const [l, s] = cell(R[sys].map[reg])
    p(`| ${reg} | **${l}** | **${s}** | ${R[sys].subMaps.map((m) => cell(m[reg]).join(' / ')).join(' | ')} |`)
  }
  p()
  p('Design-period evidence (ungated trades, mean R conservative, ≈ independent trades):')
  p()
  p(`| Regime | ${[...LONGS, ...SHORTS].map((id) => NAME[id]).join(' | ')} |`)
  p(`|---|${[...LONGS, ...SHORTS].map(() => '---').join('|')}|`)
  for (const reg of SYS[sys].regimes) {
    const st = R[sys].stats[reg] ?? {}
    p(`| ${reg} | ${[...LONGS, ...SHORTS].map((id) => (st[id] ? `${f3(st[id].mean)} (n ${st[id].n}, ≈${st[id].eff})` : '—')).join(' | ')} |`)
  }
  p()
}
const HEAD = '| Portfolio | Trades | ≈ indep. | Mean R (95%) | Total R | Max DD R | Return / DD | Win % |\n|---|---|---|---|---|---|---|---|'
const line = (n: string, s: Summary) => `| ${n} | ${s.n} | ${s.eff} | ${f3(s.mean)} (${rng(s)}) | ${s.totalR.toFixed(1)} | ${s.maxDdR.toFixed(1)} | ${f2(retDd(s))} | ${(s.win * 100).toFixed(0)} |`
p('## Unseen (2025-01-01 → now), run once')
p()
p(HEAD)
for (const [n, s] of Object.entries(U)) p(line(n, s))
p()
const qs = [...new Set([...Object.keys(QA), ...Object.keys(QF), ...Object.keys(QALL), ...Object.keys(QB)])].sort()
p('| Quarter | Regime switch A | F1 alone | All everywhere | Regime switch B |\n|---|---|---|---|---|')
const qv = (q: Record<string, { n: number; r: number }>, k: string) => (q[k] ? `${q[k].r >= 0 ? '+' : ''}${q[k].r.toFixed(1)}R (${q[k].n})` : '—')
for (const k of qs) p(`| ${k} | ${qv(QA, k)} | ${qv(QF, k)} | ${qv(QALL, k)} | ${qv(QB, k)} |`)
p()
p('## Design period (before 2025) — in-sample for the switch, shown for scale')
p()
p(HEAD)
for (const [n, s] of Object.entries(D)) p(line(n, s))
p()
p('## Secondary: B on the same pass criteria')
p()
p(`B: **${passB ? 'passes' : 'does not pass'}** (reported only).`)
p()
p('| Criterion (B) | Pass | Value |\n|---|---|---|')
for (const [n, ok, v] of CB) p(`| ${n} | ${ok ? 'yes' : '**no**'} | ${v} |`)
p()
p('## Limits')
p()
p('- 2025–2026 is not truly unseen: earlier studies reported every strategy\'s 2025–2026 results and regime tables over the whole history, and C2, F1X, X1, X2 and C6 were designed after 2025 was seen. Only the map itself was chosen on pre-2025 trades.')
p('- Survivorship (today\'s 24 coins); funding before ~2019-09 is a default rate; 4h candles.')
p('- "All strategies everywhere" stacks 1R positions from six strategies that share most entries; compare its return / DD, not its total R.')
p('- Gating is on entries only; a gated trade can still be open into a different regime, and two long sleeves can briefly hold the same market at a regime change.')
const md = out.join('\n') + '\n'
const file = resolve(ROOT, `../docs/research/regime-switch-${date}.md`)
writeFileSync(file, md)
mkdirSync(CACHE, { recursive: true })
writeFileSync(resolve(CACHE, 'regime-switch.json'), JSON.stringify({ A: { map: R.A.map, stable: R.A.stable, pass: passA }, B: { map: R.B.map, stable: R.B.stable, pass: passB }, unseen: U, design: D, quarters: { A: QA, B: QB, F1: QF, all: QALL } }, null, 1))
console.log(md)
log('wrote', file)
