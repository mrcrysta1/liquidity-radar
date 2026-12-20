// npm run corr-cap — does a correlation-aware heat cap help F1's portfolio?
// Read-only research on cached public Binance data; writes
// docs/research/correlation-cap-<date>.md. The bot uses the cap only when
// BOT_MAX_CORR_RISK is set (src/bot/correlation.ts).
//
// Replay (fixed before the first run):
//   - Candidates: every bar where F1 signals on each of the 24 markets (the
//     bot's own F1_STRATEGY.signal), each with the trade it would make from
//     there (the bot's stop / trail / exit rules, as ruleBacktest), net of
//     conservative costs (0.10% per leg) and the market's real funding.
//   - Portfolio, as the bot runs it: one position per market; on each 4h bar,
//     exits first, then markets in alphabetical order; 1 unit = 0.75% risk;
//     BOT_MAX_OPEN 4, BOT_MAX_TRADES_DAY 10, side cap 2.4% (3 trades), total
//     3.15%. A refused signal can be taken on a later bar if it still signals.
//   - The cap: sqrt(wᵀρw) of the open longs + the candidate, ρ from the last
//     180 4h returns (30 days) up to the signal bar, clipped to [0, 1].
//     "refuse" skips the trade; "scale" takes it at the size that just fits
//     (skipped under a quarter of a unit).
//   - Design: entries before 2025-01-01 (the limit is chosen here, by
//     return / drawdown); unseen: 2025-01-01 on, reported once.
//   - R: per trade, its size in units × net R. Drawdown: on the closed-trade
//     curve by exit time. Worst month: calendar month of exit.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { F1_STRATEGY } from '../src/bot/strategies.ts'
import type { ManagedPos } from '../src/bot/strategies.ts'
import type { Bar } from '../src/bot/features.ts'
import { fundingR } from '../src/bot/c6.ts'
import { PROFILES, netR } from '../src/research/audit.ts'
import { CORR_WINDOW, effectiveRisk, returnCorr } from '../src/bot/correlation.ts'
import { ROOT, STEP, SYMBOLS, load, log, sortFund } from './research-data.ts'

const HOLDOUT = Date.UTC(2025, 0, 1)
const CONS = PROFILES[1]
const UNIT = 0.0075
const DAY = 86_400_000

interface Cand {
  sym: string
  /** Signal bar open time; the entry is at T = t + STEP. */
  t: number
  T: number
  tExit: number
  r: number
}

function tradeFrom(b: Bar[], i: number): { exitBar: number; exit: number; entry: number; dist: number; why: string } | null {
  const sg = F1_STRATEGY.signal(b, i)
  if (!sg || i + 1 >= b.length) return null
  const side = sg.side
  const entry = b[i + 1].o
  const dist = sg.dist
  if (!(dist > 0)) return null
  const initialStop = entry - side * dist
  let p: ManagedPos = { side, entry, stop: initialStop, initialStop, best: side > 0 ? -Infinity : Infinity }
  for (let j = i + 1; j < b.length; j++) {
    const op = j === i + 1 ? entry : b[j].o
    if (side > 0 ? b[j].l <= p.stop : b[j].h >= p.stop) return { exitBar: j, exit: side > 0 ? Math.min(op, p.stop) : Math.max(op, p.stop), entry, dist, why: p.stop === initialStop ? 'sl' : 'trail' }
    if (j + 1 >= b.length) return null
    const m = F1_STRATEGY.manage(p, b, j)
    if (m.exit) return { exitBar: j, exit: b[j + 1].o, entry, dist, why: 'signal' }
    p = { ...p, stop: m.stop, best: m.best }
  }
  return null
}

const { bars, fund } = await load()
const cands: Cand[] = []
for (const sym of SYMBOLS) {
  const b = bars[sym]
  const F = sortFund(fund[sym])
  for (let i = 1; i < b.length - 1; i++) {
    const x = tradeFrom(b, i)
    if (!x) continue
    const T = b[i + 1].t
    const tExit = x.why === 'signal' ? (b[x.exitBar + 1]?.t ?? b[x.exitBar].t + STEP) : b[x.exitBar].t + STEP
    const gross = (x.exit - x.entry) / x.dist
    const r = netR({ strategy: 'f1', symbol: sym, side: 1, t: T, tExit, entry: x.entry, exit: x.exit, dist: x.dist, r: gross, exitWhy: x.why, fundLongR: fundingR(F, T, tExit, x.entry, x.dist), regime: '' }, CONS)
    cands.push({ sym, t: b[i].t, T, tExit, r })
  }
}
cands.sort((a, b) => a.T - b.T || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0))
log(cands.length, 'F1 signal bars on', SYMBOLS.length, 'markets')

interface Variant {
  name: string
  /** Effective-risk cap in % of equity; null = off. */
  cap: number | null
  mode: 'refuse' | 'scale'
  maxOpen: number
  sideCap: number
}
interface Taken {
  sym: string
  T: number
  tExit: number
  w: number
  r: number
}

const corrMemo = new Map<string, number | null>()
function corr(a: string, b: string, t: number): number | null {
  if (a === b) return 1
  const k = (a < b ? a + '|' + b : b + '|' + a) + '|' + t
  if (!corrMemo.has(k)) corrMemo.set(k, returnCorr(bars[a], bars[b], t, CORR_WINDOW))
  return corrMemo.get(k)!
}
const clip = (c: number | null) => (c == null || !Number.isFinite(c) ? 1 : Math.min(1, Math.max(0, c)))

let blockedCorr = 0
function replay(v: Variant): Taken[] {
  const open: Taken[] = []
  const out: Taken[] = []
  const day = new Map<number, number>()
  blockedCorr = 0
  let k = 0
  while (k < cands.length) {
    const T = cands[k].T
    for (let q = open.length - 1; q >= 0; q--) if (open[q].tExit <= T) open.splice(q, 1)
    for (; k < cands.length && cands[k].T === T; k++) {
      const c = cands[k]
      if (open.some((p) => p.sym === c.sym)) continue
      const d = Math.floor(T / DAY)
      if ((day.get(d) ?? 0) >= 10) continue
      if (open.length >= v.maxOpen) continue
      const side = open.reduce((s, p) => s + p.w, 0)
      let w = Math.min(1, v.sideCap / UNIT - side, Math.max(4.2, v.sideCap / UNIT) - side)
      if (w < 1 - 1e-9) continue // the bot's heat cap refuses, it never scales
      if (v.cap != null) {
        const L = v.cap / UNIT
        const syms = [...open.map((p) => p.sym), c.sym]
        const ws = [...open.map((p) => p.w), 1]
        const eff = effectiveRisk(ws, (i, j) => corr(syms[i], syms[j], c.t))
        if (eff > L * (1 + 1e-9)) {
          blockedCorr++
          if (v.mode === 'refuse') continue
          // Largest w with sqrt(a + 2 w b + w²) <= L.
          const ow = open.map((p) => p.w)
          const a = effectiveRisk(ow, (i, j) => corr(open[i].sym, open[j].sym, c.t)) ** 2
          const bb = open.reduce((s, p) => s + p.w * clip(corr(p.sym, c.sym, c.t)), 0)
          const disc = bb * bb - a + L * L
          w = disc > 0 ? -bb + Math.sqrt(disc) : 0
          if (w < 0.25) continue
          w = Math.min(1, w)
        }
      }
      const tk = { sym: c.sym, T, tExit: c.tExit, w, r: c.r }
      open.push(tk)
      out.push(tk)
      day.set(d, (day.get(d) ?? 0) + 1)
    }
  }
  return out
}

interface Stats {
  n: number
  units: number
  totalR: number
  meanR: number
  maxDd: number
  worstMonth: string
  worstMonthR: number
  retDd: number
}
function stats(xs: Taken[]): Stats {
  const s = [...xs].sort((a, b) => a.tExit - b.tExit)
  let eq = 0
  let peak = 0
  let dd = 0
  const months = new Map<string, number>()
  for (const x of s) {
    eq += x.w * x.r
    peak = Math.max(peak, eq)
    dd = Math.max(dd, peak - eq)
    const m = new Date(x.tExit).toISOString().slice(0, 7)
    months.set(m, (months.get(m) ?? 0) + x.w * x.r)
  }
  let wm = ''
  let wr = Infinity
  for (const [m, r] of months) if (r < wr) [wm, wr] = [m, r]
  const units = s.reduce((a, x) => a + x.w, 0)
  return { n: s.length, units, totalR: eq, meanR: s.length ? eq / s.length : 0, maxDd: dd, worstMonth: wm, worstMonthR: wr === Infinity ? 0 : wr, retDd: dd > 0 ? eq / dd : 0 }
}

const BASE = { mode: 'refuse' as const, maxOpen: 4, sideCap: 0.024 }
const CAPS = [0.0225, 0.02, 0.0175, 0.015, 0.0125, 0.01]
const variants: Variant[] = [
  { name: 'base (no corr cap)', cap: null, ...BASE },
  ...CAPS.map((cap) => ({ name: `refuse ${(cap * 100).toFixed(2)}%`, cap, ...BASE })),
  ...CAPS.map((cap) => ({ name: `scale ${(cap * 100).toFixed(2)}%`, cap, ...BASE, mode: 'scale' as const })),
  // Controls: fewer slots without any correlation (does rho add anything over less exposure?).
  { name: 'control: 2 longs max (1.5% side)', cap: null, ...BASE, sideCap: 0.015 },
  { name: 'control: 1 long max (0.75% side)', cap: null, ...BASE, sideCap: 0.0075 },
  // Diversification making room: more slots, the corr cap as the limit.
  { name: 'base, 6 open / 4.5% side', cap: null, mode: 'refuse', maxOpen: 6, sideCap: 0.045 },
  ...[0.0225, 0.02, 0.0175].map((cap) => ({ name: `refuse ${(cap * 100).toFixed(2)}%, 6 open / 4.5% side`, cap, mode: 'refuse' as const, maxOpen: 6, sideCap: 0.045 })),
]


const rows: Array<{ v: Variant; dev: Stats; hold: Stats; all: Stats; blocked: number }> = []
for (const v of variants) {
  const t = replay(v)
  const blocked = blockedCorr
  rows.push({ v, dev: stats(t.filter((x) => x.T < HOLDOUT)), hold: stats(t.filter((x) => x.T >= HOLDOUT)), all: stats(t), blocked })
  log(v.name, t.length, 'trades')
}

// Correlation context: mean pairwise ρ at each base entry vs the positions it joined.
const baseT = replay(variants[0])
const rhos: number[] = []
{
  const open: Taken[] = []
  for (const x of [...baseT].sort((a, b) => a.T - b.T)) {
    for (let q = open.length - 1; q >= 0; q--) if (open[q].tExit <= x.T) open.splice(q, 1)
    for (const p of open) rhos.push(clip(corr(p.sym, x.sym, x.T - STEP)))
    open.push(x)
  }
}
rhos.sort((a, b) => a - b)
const q = (p: number) => rhos[Math.min(rhos.length - 1, Math.floor(p * rhos.length))]

const f = (x: number, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d)
const line = (name: string, s: Stats) =>
  `| ${name} | ${s.n} | ${s.units.toFixed(1)} | ${f(s.totalR, 1)} | ${f(s.meanR, 3)} | ${s.maxDd.toFixed(1)} | ${s.worstMonth} ${f(s.worstMonthR, 1)} | ${s.retDd.toFixed(2)} |`
const head = '| Variant | Trades | Units | Total R | R / trade | Max DD (R) | Worst month (R) | Return / DD |\n|---|---|---|---|---|---|---|---|'

const bestRefuse = rows.filter((r) => r.v.maxOpen === 4 && r.v.cap != null && r.v.mode === 'refuse').reduce((a, r) => (r.dev.retDd > a.dev.retDd ? r : a))
const bestDev = rows.slice(1).filter((r) => r.v.maxOpen === 4 && r.v.cap != null).reduce((a, r) => (r.dev.retDd > a.dev.retDd ? r : a))
const base = rows[0]
const first = new Date(Math.min(...cands.map((c) => c.T))).toISOString().slice(0, 10)
const last = new Date(Math.max(...cands.map((c) => c.T))).toISOString().slice(0, 10)
const date = new Date().toISOString().slice(0, 10)

const md = `# Correlation-aware heat cap for F1 — ${date}

Generated by \`npm run corr-cap\` (radar-worker/scripts/corr-cap.ts) on cached
public Binance 4h data, ${SYMBOLS.length} markets, F1 signals ${first} → ${last}.
Design = entries before 2025-01-01 (the limit is chosen here); unseen =
2025-01-01 on.

## Findings

- Best design setting (by return / drawdown, same slots as the bot; the rule fixed before the run):
  **${bestDev.v.name}** — design ${f(bestDev.dev.totalR, 1)}R, DD ${bestDev.dev.maxDd.toFixed(1)}R, return/DD ${bestDev.dev.retDd.toFixed(2)}
  vs base ${f(base.dev.totalR, 1)}R, DD ${base.dev.maxDd.toFixed(1)}R, return/DD ${base.dev.retDd.toFixed(2)}.
- Unseen 2025–2026, same setting: ${f(bestDev.hold.totalR, 1)}R, DD ${bestDev.hold.maxDd.toFixed(1)}R, return/DD ${bestDev.hold.retDd.toFixed(2)}
  vs base ${f(base.hold.totalR, 1)}R, DD ${base.hold.maxDd.toFixed(1)}R, return/DD ${base.hold.retDd.toFixed(2)}.
- Best "refuse" setting on design (the mode the bot implements): **${bestRefuse.v.name}** — design ${f(bestRefuse.dev.totalR, 1)}R, DD ${bestRefuse.dev.maxDd.toFixed(1)}R, return/DD ${bestRefuse.dev.retDd.toFixed(2)};
  unseen ${f(bestRefuse.hold.totalR, 1)}R, DD ${bestRefuse.hold.maxDd.toFixed(1)}R, return/DD ${bestRefuse.hold.retDd.toFixed(2)}.
- Correlation of a new F1 long with each long already open (base, 30-day 4h
  returns): median ${q(0.5).toFixed(2)}, p10 ${q(0.1).toFixed(2)}, p90 ${q(0.9).toFixed(2)} (${rhos.length} pairs).

## Design (entries before 2025)

${head}
${rows.map((r) => line(r.v.name, r.dev)).join('\n')}

## Unseen (entries 2025-01-01 on)

${head}
${rows.map((r) => line(r.v.name, r.hold)).join('\n')}

## Whole period

${head}
${rows.map((r) => line(r.v.name, r.all)).join('\n')}

Corr-cap hits over the whole period (signals the cap refused or scaled):
${rows.slice(1).filter((r) => r.v.cap != null).map((r) => `${r.v.name}: ${r.blocked}`).join(' · ')}

## Method

- Candidates: every bar where the bot's F1 signals (${cands.length} signal bars),
  each with the trade the bot's F1 stop / trail / exit would make from the next
  bar's open; net R under the conservative profile (0.10% per leg) with the
  market's real funding.
- Portfolio as the bot: one position per market, exits before entries on each
  bar, markets alphabetical, 1 unit = 0.75% risk, max 4 open, 10 entries a
  UTC day, side cap 2.4% (3 units), total 3.15%. A refused signal can be taken
  on a later bar while F1 still signals there.
- Cap: sqrt(wᵀρw) over the open longs plus the candidate, ρ = correlation of
  the last ${CORR_WINDOW} 4h log returns (30 days) up to the signal bar,
  clipped to [0, 1]; fewer than 60 shared returns counts as 1. "refuse"
  skips the entry; "scale" takes the size that just fits (min 0.25 unit).
  "6 open / 4.5% side" variants loosen the count caps so the correlation cap
  is the binding limit.
- R per trade = units × net R. Max drawdown on the closed-trade curve (by exit
  time), within each period. Worst month = calendar month of exit.
`
const out = resolve(ROOT, `../docs/research/correlation-cap-${date}.md`)
writeFileSync(out, md)
log('wrote', out)
console.log(md)
