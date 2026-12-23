// Cross-sectional (market-neutral) ranking research.
// Plan (fixed before the run): docs/research/xs-ranking-plan-2026-12-20.md
//
//   npm run xs-ranking                 → design period only (≤ 2024-12-31): grid, choices
//   npm run xs-ranking -- --unseen     → the frozen choices on 2025-01-01 → now, once
//
// Data is cached in .scratch/xs (gitignored); --refresh re-downloads it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { log } from './research-data.ts'
import { START, XS_CACHE, dailyKlines, funding, perpSymbols, pool } from './xs-data.ts'
import { fitGbdt, gbdtProb } from '../src/bot/models/gbdt.ts'
import {
  DAY,
  FACTORS,
  type CoinSeries,
  type Factor,
  type SimResult,
  beta,
  betaNeutralLong,
  factorAt,
  fitRidge,
  legWeights,
  maxDrawdown,
  quarterly,
  rankScores,
  ridgePredict,
  sharpe,
  simulate,
  trailingBeta,
  weeklyBootstrap,
} from '../src/research/xs.ts'

const argv = new Set(process.argv.slice(2))
const PHASE = argv.has('--unseen') ? 'unseen' : argv.has('--diag') ? 'diag' : 'design'
const REFRESH = argv.has('--refresh')
const DESIGN_END = Date.UTC(2024, 11, 31)
const UNSEEN_START = Date.UTC(2025, 0, 1)
const COST = 0.001
const KS = [1, 3, 7]
const QS = [0.2, 0.3]
const BOT = 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,AAVEUSDT,ADAUSDT,ARBUSDT,AVAXUSDT,BCHUSDT,DOTUSDT,ETCUSDT,INJUSDT,NEARUSDT,UNIUSDT,APTUSDT,ATOMUSDT,DOGEUSDT,FILUSDT,LINKUSDT,LTCUSDT,OPUSDT,SUIUSDT,TRXUSDT,XRPUSDT'.split(',')
const CHOICES = resolve(XS_CACHE, 'choices.json')

// ── Data and panel ──────────────────────────────────────────────────────
const today = Math.floor(Date.now() / DAY) * DAY
const syms = await perpSymbols(REFRESH)
log(syms.length, 'USDT perpetual coins (', syms.filter((s) => s.status !== 'TRADING').length, 'delisted / settling )')
let done = 0
const kl = await pool(syms, 4, async (s) => {
  const r = await dailyKlines(s.symbol, today, REFRESH)
  if (++done % 100 === 0) log('klines', done, '/', syms.length)
  return r
})
const nD = Math.round((today - START) / DAY)
const nC = syms.length
const dayT = (d: number) => START + d * DAY
const dayIdx = (t: number) => Math.round((t - START) / DAY)
const designEnd = dayIdx(DESIGN_END)
const unseenStart = dayIdx(UNSEEN_START)
const last = nD - 1
log('panel', nC, 'coins ×', nD, 'days,', new Date(START).toISOString().slice(0, 10), '→', new Date(dayT(last)).toISOString().slice(0, 10))

const series: CoinSeries[] = []
const ret: Float64Array[] = []
const fund: Float64Array[] = []
const first = new Int32Array(nC).fill(-1)
for (let c = 0; c < nC; c++) {
  const close = new Float64Array(nD).fill(NaN)
  const qvol = new Float64Array(nD).fill(NaN)
  for (const [t, cl, qv] of kl[c]) {
    const d = dayIdx(t)
    if (d < 0 || d >= nD) continue
    close[d] = cl
    qvol[d] = qv
    if (first[c] < 0 && qv > 0) first[c] = d
  }
  const r = new Float64Array(nD).fill(NaN)
  for (let d = 1; d < nD; d++) if (close[d] > 0 && close[d - 1] > 0) r[d] = close[d] / close[d - 1] - 1
  series.push({ close, qvol, fundSum: new Float64Array(nD), fundN: new Float64Array(nD) })
  ret.push(r)
  fund.push(series[c].fundSum)
}
const btc = syms.findIndex((s) => s.symbol === 'BTCUSDT')
const btcRet = ret[btc]

/** Listed at d: a bar at d and volume on each of the 7 days up to d. */
function listed(c: number, d: number): boolean {
  if (first[c] < 0 || d - 6 < 0) return false
  const q = series[c].qvol
  for (let k = d - 6; k <= d; k++) if (!(q[k] > 0)) return false
  return true
}
function avgQvol(c: number, d: number): number {
  let s = 0
  for (let k = d - 29; k <= d; k++) s += series[c].qvol[k] > 0 ? series[c].qvol[k] : 0
  return s / 30
}

interface Universe {
  id: 'U24' | 'U80'
  members: number[][]
  minN: number
}
const botSet = new Set(BOT.map((s) => syms.findIndex((x) => x.symbol === s)))
const U24: Universe = { id: 'U24', members: [], minN: 10 }
const U80: Universe = { id: 'U80', members: [], minN: 25 }
for (let d = 0; d < nD; d++) {
  const a: number[] = []
  const b: Array<[number, number]> = []
  for (let c = 0; c < nC; c++) {
    if (!listed(c, d)) continue
    const age = d - first[c]
    if (botSet.has(c) && age >= 120) a.push(c)
    if (age >= 365 && d >= 29) b.push([c, avgQvol(c, d)])
  }
  b.sort((x, y) => y[1] - x[1] || x[0] - y[0])
  U24.members.push(a)
  U80.members.push(b.slice(0, 80).map((x) => x[0]))
}
const UNIS = [U24, U80]

// Funding only for coins that are ever ranked.
const need = [...new Set(UNIS.flatMap((u) => u.members.flat()))].sort((a, b) => a - b)
log('funding for', need.length, 'coins')
done = 0
await pool(need, 1, async (c) => {
  const rows = await funding(syms[c].symbol, today, REFRESH)
  for (const [t, rate] of rows) {
    const e = Math.ceil((t - START) / DAY) - 1
    if (e < 0 || e >= nD) continue
    series[c].fundSum[e] += rate
    series[c].fundN[e] += 1
  }
  if (++done % 25 === 0) log('funding', done, '/', need.length)
})

// ── Factor rank scores per universe ─────────────────────────────────────
const at = (d: number, c: number) => d * nC + c
type Ranks = Record<Factor, Float32Array>
function rankPanel(u: Universe): Ranks {
  const out = {} as Ranks
  for (const f of FACTORS) {
    const a = new Float32Array(nD * nC).fill(NaN)
    for (let d = 0; d < nD; d++) {
      const m = u.members[d]
      if (m.length < u.minN) continue
      const rs = rankScores(m.map((c) => factorAt(f, series[c], d)))
      m.forEach((c, k) => {
        if (rs[k] != null) a[at(d, c)] = rs[k]!
      })
    }
    out[f] = a
  }
  return out
}
const ranks = new Map<Universe, Ranks>(UNIS.map((u) => [u, rankPanel(u)]))
log('factor ranks ready')

// ── Strategy runner ─────────────────────────────────────────────────────
type ScoreFn = (d: number) => Array<number | null>
interface Cfg {
  k: number
  q: number
  betaNeutral: boolean
}
function run(u: Universe, score: ScoreFn, cfg: Cfg, to: number, countFrom = 0): SimResult {
  return simulate({
    ret,
    fund,
    cost: COST,
    from: 0,
    to,
    countFrom,
    target: (d) => {
      if (d % cfg.k !== 0) return null
      const m = u.members[d]
      if (m.length < u.minN) return new Array<number>(nC).fill(0)
      const s = score(d)
      let w = legWeights(s, cfg.q)
      if (cfg.betaNeutral) {
        const bl: number[] = []
        const bs: number[] = []
        w.forEach((x, c) => {
          if (!x) return
          const b = trailingBeta(ret[c], btcRet, d)
          if (b != null) (x > 0 ? bl : bs).push(b)
        })
        const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN)
        w = legWeights(s, cfg.q, betaNeutralLong(mean(bl), mean(bs)))
      }
      return w
    },
  })
}
const factorScore =
  (u: Universe, parts: Array<{ f: Factor; sign: number }>): ScoreFn =>
  (d) => {
    const r = ranks.get(u)!
    return Array.from({ length: nC }, (_, c) => {
      let s = 0
      let n = 0
      for (const p of parts) {
        const v = r[p.f][at(d, c)]
        if (Number.isFinite(v)) {
          s += p.sign * v
          n++
        }
      }
      return n ? s / n : null
    })
  }

interface Stats {
  from: string
  to: string
  days: number
  sharpe: number | null
  meanBp: number
  cagr: number
  total: number
  maxDd: number
  beta: number | null
  lo: number
  hi: number
  quarters: Array<{ q: string; ret: number; days: number }>
  turnPerDay: number
  costPerYear: number
  fundPerYear: number
}
function stats(sim: SimResult, a: number, b: number): Stats | null {
  // From the first day a position is held.
  while (a <= b && !sim.active[a]) a++
  if (b - a < 30) return null
  const r = sim.daily.slice(a, b + 1)
  const t = Array.from({ length: r.length }, (_, k) => dayT(a + k))
  const bs = weeklyBootstrap(r, t)
  let eq = 1
  for (const x of r) eq *= 1 + x
  let turn = 0
  let fp = 0
  for (let d = a; d <= b; d++) {
    turn += sim.turn[d]
    fp += sim.fundPaid[d]
  }
  return {
    from: new Date(dayT(a)).toISOString().slice(0, 10),
    to: new Date(dayT(b)).toISOString().slice(0, 10),
    days: r.length,
    sharpe: sharpe(r),
    meanBp: bs.mean * 1e4,
    cagr: eq ** (365 / r.length) - 1,
    total: eq - 1,
    maxDd: maxDrawdown(r),
    beta: beta(r, btcRet.slice(a, b + 1)),
    lo: bs.lo * 1e4,
    hi: bs.hi * 1e4,
    quarters: quarterly(r, t),
    turnPerDay: turn / r.length,
    costPerYear: (COST * turn * 365) / r.length,
    fundPerYear: (fp * 365) / r.length,
  }
}

// ── ML ranker (walk-forward) ────────────────────────────────────────────
type Model = 'ridge' | 'gbdt'
const mlCache = new Map<string, Float32Array>()
/** Walk-forward scores for decisions up to `to`: retrained every 90 days on rows whose k-day target ended by the retrain day. */
function mlScores(u: Universe, model: Model, k: number, to: number): Float32Array {
  const key = `${u.id}:${model}:${k}:${to}`
  const hit = mlCache.get(key)
  if (hit) return hit
  const r = ranks.get(u)!
  const out = new Float32Array(nD * nC).fill(NaN)
  // Rows by decision day: inputs and the next-k-day relative return rank.
  const X: number[][] = []
  const Y: number[] = []
  const D: number[] = []
  let firstDay = -1
  for (let d = 0; d + k <= last; d++) {
    const m = u.members[d]
    if (m.length < u.minN) continue
    if (firstDay < 0) firstDay = d
    const fwd = m.map((c) => {
      const a = series[c].close[d]
      const b = series[c].close[d + k]
      return a > 0 && b > 0 ? Math.log(b / a) : null
    })
    const y = rankScores(fwd)
    m.forEach((c, j) => {
      if (y[j] == null) return
      X.push(FACTORS.map((f) => (Number.isFinite(r[f][at(d, c)]) ? r[f][at(d, c)] : 0)))
      Y.push(y[j]!)
      D.push(d)
    })
  }
  let fits = 0
  for (let d0 = firstDay + 365 + k; d0 <= to; d0 += 90) {
    // Training rows: decision day + k ≤ d0 (the target is known at close d0).
    let n = 0
    while (n < D.length && D[n] + k <= d0) n++
    const Xt = X.slice(0, n)
    let predict: (x: number[]) => number
    if (model === 'ridge') {
      const m = fitRidge(Xt, Y.slice(0, n), 0.01 * n)
      predict = (x) => ridgePredict(m, x)
    } else {
      const m = fitGbdt(
        Xt,
        Y.slice(0, n).map((y) => (y > 0 ? 1 : 0)),
        { seed: 7 },
      )
      predict = (x) => gbdtProb(m, x)
    }
    fits++
    for (let d = d0; d < Math.min(d0 + 90, to + 1); d++) {
      for (const c of u.members[d]) {
        if (u.members[d].length < u.minN) continue
        out[at(d, c)] = predict(FACTORS.map((f) => (Number.isFinite(r[f][at(d, c)]) ? r[f][at(d, c)] : 0)))
      }
    }
  }
  log('ml', u.id, model, 'k', k, fits, 'fits,', X.length, 'rows')
  mlCache.set(key, out)
  return out
}
const mlScore =
  (s: Float32Array): ScoreFn =>
  (d) =>
    Array.from({ length: nC }, (_, c) => (Number.isFinite(s[at(d, c)]) ? s[at(d, c)] : null))

// ── Formatting ──────────────────────────────────────────────────────────
const pct = (x: number, dp = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(dp) + '%'
const num = (x: number | null, dp = 2) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(dp))
const cfgStr = (c: Cfg) => `k=${c.k}d, q=${c.q * 100}%, ${c.betaNeutral ? 'beta-neutral' : 'equal $'}`
function statRow(name: string, s: Stats | null, extra = ''): string {
  if (!s) return `| ${name} | too few days |||||||||`
  const posQ = s.quarters.filter((q) => q.ret > 0).length
  return `| ${name}${extra} | ${s.from} → ${s.to} | ${num(s.sharpe)} | ${pct(s.cagr)} | ${pct(s.maxDd)} | ${num(s.beta)} | ${num(s.meanBp, 1)} (${num(s.lo, 1)} … ${num(s.hi, 1)}) | ${posQ}/${s.quarters.length} | ${s.turnPerDay.toFixed(2)} | ${pct(s.costPerYear)} / ${pct(-s.fundPerYear)} |`
}
const HEAD = '| Strategy | Period | Sharpe | Return / yr | Max DD | Beta to BTC | Mean bp/day (95% weekly-block range) | Quarters up | Turnover/day | Costs / funding per yr |\n|---|---|---|---|---|---|---|---|---|---|'

// ── Design phase ────────────────────────────────────────────────────────
interface UChoice {
  factors: Array<{ f: Factor; sign: number; best: number; cfg: Cfg }>
  composite: Array<{ f: Factor; sign: number }>
  factorCfg: Cfg
  ml: { model: Model; cfg: Cfg }
}

if (PHASE === 'design') {
  const md: string[] = [`# Design period (≤ ${new Date(DESIGN_END).toISOString().slice(0, 10)})`, '']
  const choices: Record<string, UChoice> = {}
  for (const u of UNIS) {
    const sizes = u.members.map((m) => m.length).filter((n) => n >= u.minN)
    md.push(`## ${u.id}`, '', `Eligible coins per traded day: ${Math.min(...sizes)}–${Math.max(...sizes)} (${sizes.length} traded days in the whole panel).`, '')
    // 1. Single factors: sign × k × q, equal dollar.
    md.push('### Single factors (best setting per factor, equal $)', '', '| Factor | Sign | k | q | Design Sharpe | Return / yr | Beta | Other sign best |', '|---|---|---|---|---|---|---|---|')
    const fac: UChoice['factors'] = []
    for (const f of FACTORS) {
      let best: { sign: number; cfg: Cfg; s: Stats } | null = null
      const bySign: Record<number, number> = { 1: -Infinity, [-1]: -Infinity }
      for (const sign of [1, -1])
        for (const k of KS)
          for (const q of QS) {
            const cfg = { k, q, betaNeutral: false }
            const s = stats(run(u, factorScore(u, [{ f, sign }]), cfg, designEnd), 0, designEnd)
            if (!s || s.sharpe == null) continue
            bySign[sign] = Math.max(bySign[sign], s.sharpe)
            if (!best || s.sharpe > best.s.sharpe!) best = { sign, cfg, s }
          }
      if (!best) continue
      fac.push({ f, sign: best.sign, best: best.s.sharpe!, cfg: best.cfg })
      md.push(`| ${f} | ${best.sign > 0 ? 'high long' : 'low long'} | ${best.cfg.k} | ${best.cfg.q * 100}% | ${num(best.s.sharpe)} | ${pct(best.s.cagr)} | ${num(best.s.beta)} | ${num(bySign[-best.sign])} |`)
    }
    // 2. Composite of the factors above 0.3 (else the best single one).
    let members = fac.filter((x) => x.best > 0.3).map(({ f, sign }) => ({ f, sign }))
    if (!members.length) {
      const b = [...fac].sort((a, z) => z.best - a.best)[0]
      members = [{ f: b.f, sign: b.sign }]
    }
    md.push('', `Composite members (design Sharpe > 0.3): ${members.map((m) => (m.sign > 0 ? '+' : '−') + m.f).join(', ')}`, '', '### Composite: k × q (equal $)', '', HEAD)
    let fBest: { cfg: Cfg; s: Stats } | null = null
    for (const k of KS)
      for (const q of QS) {
        const cfg = { k, q, betaNeutral: false }
        const s = stats(run(u, factorScore(u, members), cfg, designEnd), 0, designEnd)
        md.push(statRow(`composite ${cfgStr(cfg)}`, s))
        if (s?.sharpe != null && (!fBest || s.sharpe > fBest.s.sharpe!)) fBest = { cfg, s }
      }
    const factorCfg = { ...fBest!.cfg, betaNeutral: Math.abs(fBest!.s.beta ?? 0) > 0.2 }
    if (factorCfg.betaNeutral) md.push(statRow(`composite ${cfgStr(factorCfg)}`, stats(run(u, factorScore(u, members), factorCfg, designEnd), 0, designEnd)))
    md.push('', `**Chosen factor strategy: composite, ${cfgStr(factorCfg)}** (equal-$ design beta ${num(fBest!.s.beta)}).`, '')
    // 3. ML ranker: model × k × q.
    md.push('### ML ranker (walk-forward, equal $)', '', HEAD)
    let mBest: { model: Model; cfg: Cfg; s: Stats } | null = null
    for (const model of ['ridge', 'gbdt'] as Model[])
      for (const k of KS) {
        const sc = mlScores(u, model, k, designEnd)
        for (const q of QS) {
          const cfg = { k, q, betaNeutral: false }
          const s = stats(run(u, mlScore(sc), cfg, designEnd), 0, designEnd)
          md.push(statRow(`${model} ${cfgStr(cfg)}`, s))
          if (s?.sharpe != null && (!mBest || s.sharpe > mBest.s.sharpe!)) mBest = { model, cfg, s }
        }
      }
    const mlCfg = { ...mBest!.cfg, betaNeutral: Math.abs(mBest!.s.beta ?? 0) > 0.2 }
    if (mlCfg.betaNeutral) md.push(statRow(`${mBest!.model} ${cfgStr(mlCfg)}`, stats(run(u, mlScore(mlScores(u, mBest!.model, mlCfg.k, designEnd)), mlCfg, designEnd), 0, designEnd)))
    md.push('', `**Chosen ML strategy: ${mBest!.model}, ${cfgStr(mlCfg)}** (equal-$ design beta ${num(mBest!.s.beta)}).`, '')
    choices[u.id] = { factors: fac, composite: members, factorCfg, ml: { model: mBest!.model, cfg: mlCfg } }
  }
  writeFileSync(CHOICES, JSON.stringify({ frozenAt: new Date().toISOString(), choices }, null, 2))
  writeFileSync(resolve(XS_CACHE, 'design.md'), md.join('\n'))
  console.log(md.join('\n'))
  log('choices frozen →', CHOICES)
}

// ── Unseen phase (once) ─────────────────────────────────────────────────
if (PHASE === 'unseen') {
  if (!existsSync(CHOICES)) throw new Error('run the design phase first')
  const { choices } = JSON.parse(readFileSync(CHOICES, 'utf8')) as { choices: Record<string, UChoice> }
  const md: string[] = [`# Unseen period (${new Date(UNSEEN_START).toISOString().slice(0, 10)} → ${new Date(dayT(last)).toISOString().slice(0, 10)}), run once`, '']
  const verdicts: string[] = ['| Candidate | Sharpe > 0.5 | Range above 0 | abs(beta) < 0.2 | Most quarters up | Not one coin | Verdict |', '|---|---|---|---|---|---|---|']
  // BTC buy and hold, for context.
  const btcDaily = btcRet.slice(unseenStart, last + 1)
  for (const u of UNIS) {
    const ch = choices[u.id]
    md.push(`## ${u.id}`, '', HEAD)
    const cands: Array<{ name: string; score: ScoreFn; cfg: Cfg }> = [
      { name: `Factor composite (${ch.composite.map((m) => (m.sign > 0 ? '+' : '−') + m.f).join(', ')}), ${cfgStr(ch.factorCfg)}`, score: factorScore(u, ch.composite), cfg: ch.factorCfg },
      { name: `ML ${ch.ml.model}, ${cfgStr(ch.ml.cfg)}`, score: mlScore(mlScores(u, ch.ml.model, ch.ml.cfg.k, last)), cfg: ch.ml.cfg },
    ]
    const details: string[] = []
    for (const c of cands) {
      const sim = run(u, c.score, c.cfg, last, unseenStart)
      const s = stats(sim, unseenStart, last)!
      const d = stats(sim, 0, designEnd)
      md.push(statRow(`**${c.name}**`, s), statRow(`↳ same, design period`, d))
      const coins = [...sim.byCoin].map((v, i) => ({ s: syms[i].symbol, v })).filter((x) => x.v !== 0).sort((a, z) => z.v - a.v)
      const total = coins.reduce((a, x) => a + x.v, 0)
      const top = coins[0]
      const pass = [s.sharpe != null && s.sharpe > 0.5, s.lo > 0, s.beta != null && Math.abs(s.beta) < 0.2, s.quarters.filter((q) => q.ret > 0).length > s.quarters.length / 2, total - Math.max(0, top?.v ?? 0) > 0]
      verdicts.push(`| ${u.id} ${c.name} | ${pass.map((p) => (p ? 'yes' : '**no**')).join(' | ')} | ${pass.every(Boolean) ? '**PASS**' : '**FAIL**'} |`)
      details.push(
        `**${u.id} — ${c.name}**: total ${pct(s.total)} (arithmetic sum of daily net ${pct(total)}), Sharpe ${num(s.sharpe)}, max DD ${pct(s.maxDd)}, beta ${num(s.beta)}.`,
        `Quarters: ${s.quarters.map((q) => `${q.q} ${pct(q.ret)}`).join(', ')}.`,
        `Best coins: ${coins.slice(0, 3).map((x) => `${x.s} ${pct(x.v, 2)}`).join(', ')}; worst: ${coins.slice(-3).reverse().map((x) => `${x.s} ${pct(x.v, 2)}`).join(', ')}; total minus the best coin ${pct(total - Math.max(0, top?.v ?? 0), 2)}.`,
        '',
      )
    }
    // Context: single factors at their design setting, equal-weight long, BTC.
    for (const f of ch.factors) {
      const sim = run(u, factorScore(u, [{ f: f.f, sign: f.sign }]), f.cfg, last)
      md.push(statRow(`context: ${f.sign > 0 ? '+' : '−'}${f.f} ${cfgStr(f.cfg)}`, stats(sim, unseenStart, last)))
    }
    const ew = simulate({ ret, fund, cost: 0, from: 0, to: last, target: (d) => {
      const m = u.members[d]
      const w = new Array<number>(nC).fill(0)
      if (m.length >= u.minN) for (const c of m) w[c] = 1 / m.length
      return w
    } })
    md.push(statRow('context: equal-weight long of the universe (no costs)', stats(ew, unseenStart, last)))
    md.push('', ...details)
  }
  const bh = { sharpe: sharpe(btcDaily), dd: maxDrawdown(btcDaily), tot: btcDaily.reduce((a, x) => a * (1 + x), 1) - 1 }
  md.push(`BTC perp buy and hold over the unseen period: Sharpe ${num(bh.sharpe)}, total ${pct(bh.tot)}, max DD ${pct(bh.dd)}.`, '', '## Pass criteria', '', ...verdicts)
  writeFileSync(resolve(XS_CACHE, 'unseen.md'), md.join('\n'))
  console.log(md.join('\n'))
}

// ── Design-period diagnostics (no unseen data): per-year Sharpe, ML vs factors ──
if (PHASE === 'diag') {
  const { choices } = JSON.parse(readFileSync(CHOICES, 'utf8')) as { choices: Record<string, UChoice> }
  for (const u of UNIS) {
    const ch = choices[u.id]
    const rows: Array<[string, SimResult]> = [
      ['composite', run(u, factorScore(u, ch.composite), ch.factorCfg, designEnd)],
      ['ml ' + ch.ml.model, run(u, mlScore(mlScores(u, ch.ml.model, ch.ml.cfg.k, designEnd)), ch.ml.cfg, designEnd)],
      ['ridge k1', run(u, mlScore(mlScores(u, 'ridge', 1, designEnd)), { k: 1, q: 0.2, betaNeutral: false }, designEnd)],
      ...ch.factors.map((f) => [f.f, run(u, factorScore(u, [{ f: f.f, sign: f.sign }]), f.cfg, designEnd)] as [string, SimResult]),
    ]
    for (const [name, sim] of rows) {
      const ys: string[] = []
      for (let y = 2020; y <= 2024; y++) {
        const s = stats(sim, dayIdx(Date.UTC(y, 0, 1)), Math.min(designEnd, dayIdx(Date.UTC(y, 11, 31))))
        ys.push(`${y} ${s ? num(s.sharpe) : '—'}`)
      }
      console.log(u.id, name.padEnd(12), ys.join('  '))
    }
  }
}
