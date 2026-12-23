// npm run vol-sizing — does sizing F1 by a volatility forecast improve its
// risk-adjusted result? Pre-registered in docs/research/vol-sizing-plan-2026-12-20.md;
// read-only research on cached public Binance data (radar-worker/.scratch/),
// writes docs/research/vol-sizing-<date>.md.
//
// --refresh re-downloads the 24 markets (research-data cache) and the pool.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { F1_STRATEGY } from '../src/bot/strategies.ts'
import type { ManagedPos } from '../src/bot/strategies.ts'
import type { Bar } from '../src/bot/features.ts'
import { barFromKline } from '../src/bot/features.ts'
import { fundingRates } from '../src/bot/data.ts'
import type { Funding } from '../src/bot/data.ts'
import { fundingR } from '../src/bot/c6.ts'
import { PROFILES, netR } from '../src/research/audit.ts'
import { BOT_REPLAY, VOL_INPUTS, accuracy, fitRidge, halfYearStarts, logVol, passes, quantile, replay, stats, volScale, volSeries, walkRidge } from '../src/research/volsizing.ts'
import type { Cand, Stats, Taken, VolSeries } from '../src/research/volsizing.ts'
import { ROOT, STEP, SYMBOLS, args, load, log, sortFund } from './research-data.ts'

const DESIGN_FROM = Date.UTC(2020, 0, 1)
const HOLDOUT = Date.UTC(2025, 0, 1)
const POOL_ONBOARD_BY = Date.UTC(2024, 11, 20)
const POOL_SIZE = 100
const CONS = PROFILES[1]
const VCACHE = resolve(ROOT, '.scratch/vol')
const FAPI = 'https://fapi.binance.com'
const STABLE = new Set(['USDC', 'FDUSD', 'TUSD', 'BUSD', 'DAI', 'USDP', 'USDE', 'PYUSD', 'EUR', 'GBP'])

async function fapi<T>(path: string): Promise<T> {
  let err: unknown
  for (let a = 0; a < 5; a++) {
    try {
      const r = await fetch(FAPI + path, { signal: AbortSignal.timeout(30_000) })
      if (r.status === 429 || r.status === 418) {
        await new Promise((res) => setTimeout(res, (Number(r.headers.get('retry-after')) || 30) * 1000))
        continue
      }
      if (!r.ok) throw new Error(path + ' → HTTP ' + r.status)
      return (await r.json()) as T
    } catch (e) {
      err = e
      await new Promise((res) => setTimeout(res, 1000 * 2 ** a))
    }
  }
  throw err
}

function vcached<T>(name: string, get: () => Promise<T>): Promise<T> {
  const p = resolve(VCACHE, name + '.json')
  if (!args.has('--refresh') && existsSync(p)) return Promise.resolve(JSON.parse(readFileSync(p, 'utf8')) as T)
  return get().then((v) => {
    mkdirSync(VCACHE, { recursive: true })
    writeFileSync(p, JSON.stringify(v))
    return v
  })
}

interface PoolMarket {
  symbol: string
  onboard: number
  quoteVol: number
}

async function poolList(): Promise<PoolMarket[]> {
  return vcached('pool-list', async () => {
    const info = await fapi<{ symbols: Array<{ symbol: string; quoteAsset: string; baseAsset: string; contractType: string; status: string; onboardDate: number; underlyingType: string }> }>('/fapi/v1/exchangeInfo')
    const tick = await fapi<Array<{ symbol: string; quoteVolume: string }>>('/fapi/v1/ticker/24hr')
    const qv = new Map(tick.map((x) => [x.symbol, Number(x.quoteVolume)]))
    return info.symbols
      .filter((s) => s.quoteAsset === 'USDT' && s.contractType === 'PERPETUAL' && s.status === 'TRADING' && s.underlyingType === 'COIN' && s.onboardDate <= POOL_ONBOARD_BY && !STABLE.has(s.baseAsset))
      .map((s) => ({ symbol: s.symbol, onboard: s.onboardDate, quoteVol: qv.get(s.symbol) ?? 0 }))
      .sort((a, b) => b.quoteVol - a.quoteVol)
      .slice(0, POOL_SIZE)
  })
}

async function perpBars(sym: string, from: number): Promise<Bar[]> {
  return vcached(`perp-${sym}-4h`, async () => {
    const out: Bar[] = []
    let start = Math.floor(from / STEP) * STEP
    const now = Date.now()
    for (;;) {
      const rows = await fapi<unknown[][]>(`/fapi/v1/klines?symbol=${sym}&interval=4h&limit=1500&startTime=${start}`)
      if (!rows.length) break
      out.push(...rows.map(barFromKline))
      start = Number(rows[rows.length - 1][0]) + STEP
      if (rows.length < 1500) break
    }
    const seen = new Set<number>()
    return out.filter((b) => b.t + STEP <= now && !seen.has(b.t) && seen.add(b.t))
  })
}

async function mapLimit<T, U>(xs: T[], n: number, f: (x: T) => Promise<U>): Promise<U[]> {
  const out: U[] = new Array(xs.length)
  let k = 0
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (k < xs.length) {
        const i = k++
        out[i] = await f(xs[i])
      }
    }),
  )
  return out
}

// ---------- data ----------
const { bars, fund } = await load()
const btc = bars.BTCUSDT
const pool = await poolList()
log('pool', pool.length, 'perps, smallest 24h volume', Math.round(pool.at(-1)!.quoteVol / 1e6), 'M USDT')
const poolExtra = pool.filter((p) => !SYMBOLS.includes(p.symbol))
const poolData = await mapLimit(poolExtra, 4, async (p) => {
  const b = await perpBars(p.symbol, p.onboard)
  const f = await vcached(`perp-funding-${p.symbol}`, () => fundingRates(p.symbol, p.onboard).catch(() => [] as Funding[]))
  return { sym: p.symbol, b, f }
})
log('pool extra markets loaded', poolData.length, 'bars', poolData.reduce((a, p) => a + p.b.length, 0))

// ---------- F1 candidates (the bot's own rules, as corr-cap.ts) ----------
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

const cands: Cand[] = []
const holdBars: number[] = []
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
    holdBars.push((tExit - T) / STEP)
  }
}
cands.sort((a, b) => a.T - b.T || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0))
log(cands.length, 'F1 signal bars; median hold', quantile(holdBars, 0.5), 'bars')

// ---------- forecasts ----------
const s24: VolSeries[] = SYMBOLS.map((s) => volSeries(s, bars[s], btc, sortFund(fund[s]), STEP))
const sPool: VolSeries[] = poolData.map((p) => volSeries(p.sym, p.b, btc, sortFund(p.f), STEP))
const lastT = Math.max(...s24.map((s) => s.t.at(-1)!))
const folds = halfYearStarts(DESIGN_FROM, lastT)
log('ridge folds', folds.length, '· pooled train rows (all)', [...s24, ...sPool].reduce((a, s) => a + s.x.filter(Boolean).length, 0))
const ridge24 = walkRidge(s24, s24, folds)
log('ridge 24-only done')
const ridgePool = walkRidge([...s24, ...sPool], s24, folds)
log('ridge pooled done')

// Log-vol forecasts per method per market (aligned to s24[k].t).
const methods: Record<string, number[][]> = {
  'naive (rv42)': s24.map((s) => s.rv42.map((v) => (Number.isFinite(v) ? logVol(v) : NaN))),
  'EWMA (21-bar half-life)': s24.map((s) => s.ewma.map((v) => (Number.isFinite(v) ? logVol(v) : NaN))),
  'ridge, 24 markets': ridge24,
  [`ridge, pooled (24 + ${sPool.length})`]: ridgePool,
}
// Accuracy on bars where every method has a forecast (same rows for all).
function acc(from: number, to: number) {
  const res: Record<string, ReturnType<typeof accuracy>> = {}
  const keys = Object.keys(methods)
  const perMarket: Record<string, number[]> = {}
  for (const k of keys) {
    const F: number[] = []
    const Y: number[] = []
    s24.forEach((s, m) => {
      for (let i = 0; i < s.t.length; i++) {
        if (s.t[i] < from || s.t[i] >= to || !Number.isFinite(s.y[i])) continue
        if (keys.some((q) => !Number.isFinite(methods[q][m][i]))) continue
        F.push(methods[k][m][i])
        Y.push(s.y[i])
      }
    })
    res[k] = accuracy(F, Y)
  }
  // Per market: does pooled beat 24-only on QLIKE?
  const poolKey = keys[3]
  const better = s24.map((s, m) => {
    const ix = s.t.map((t, i) => i).filter((i) => s.t[i] >= from && s.t[i] < to && Number.isFinite(s.y[i]) && keys.every((q) => Number.isFinite(methods[q][m][i])))
    const a = accuracy(ix.map((i) => ridge24[m][i]), ix.map((i) => s.y[i]))
    const b = accuracy(ix.map((i) => methods[poolKey][m][i]), ix.map((i) => s.y[i]))
    return b.qlike < a.qlike ? 1 : 0
  })
  perMarket.poolBetter = better
  return { res, poolBetterMarkets: better.reduce((a: number, v) => a + v, 0) }
}
const accDesign = acc(DESIGN_FROM, HOLDOUT)
const accUnseen = acc(HOLDOUT, Infinity)
const poolKey = Object.keys(methods)[3]
const usePooled = accDesign.res[poolKey].qlike < accDesign.res['ridge, 24 markets'].qlike
const ridgeChosen = usePooled ? ridgePool : ridge24
log('ridge for sizing:', usePooled ? 'pooled' : '24-only')

// Forecast vol (not log) at a signal bar.
const idx = new Map(s24.map((s, m) => [s.sym, { m, at: new Map(s.t.map((t, i) => [t, i])) }]))
type Fc = (sym: string, t: number) => number
const fcEwma: Fc = (sym, t) => {
  const q = idx.get(sym)!
  const i = q.at.get(t)
  return i == null ? NaN : s24[q.m].ewma[i]
}
const fcRidge: Fc = (sym, t) => {
  const q = idx.get(sym)!
  const i = q.at.get(t)
  return i == null ? NaN : Math.exp(ridgeChosen[q.m][i])
}

// ---------- sizing configs ----------
type Source = 'coin' | 'btc' | 'both'
interface Config {
  name: string
  fc: 'ewma' | 'ridge'
  source: Source
  q: number
}
const QS = [0.35, 0.5, 0.65]
const SOURCES: Source[] = ['coin', 'btc', 'both']
const configs: Config[] = []
for (const fc of ['ewma', 'ridge'] as const) for (const source of SOURCES) for (const q of QS) configs.push({ name: `${fc === 'ewma' ? 'EWMA' : 'ridge'} ${source} q${q.toFixed(2)}`, fc, source, q })

const designCands = cands.filter((c) => c.T >= DESIGN_FROM && c.T < HOLDOUT)
function weightFor(cfg: Config): (c: Cand) => number {
  const f = cfg.fc === 'ewma' ? fcEwma : fcRidge
  const Tc = quantile(designCands.map((c) => f(c.sym, c.t)), cfg.q)
  const Tb = quantile(designCands.map((c) => f('BTCUSDT', c.t)), cfg.q)
  return (c) => {
    if (cfg.fc === 'ridge' && c.t < DESIGN_FROM) return 1
    const sc = Tc / f(c.sym, c.t)
    const sb = Tb / f('BTCUSDT', c.t)
    const raw = cfg.source === 'coin' ? sc : cfg.source === 'btc' ? sb : sc * sb
    return Number.isFinite(raw) ? volScale(raw, 1) : 1
  }
}

interface Row {
  name: string
  w: (c: Cand) => number
  d18: Stats
  d20: Stats
  unseen: Stats
  taken: Taken[]
}
function run(name: string, w: (c: Cand) => number, cs = cands): Row {
  const taken = replay(cs, w, BOT_REPLAY)
  return {
    name,
    w,
    taken,
    d18: stats(taken.filter((x) => x.T < HOLDOUT)),
    d20: stats(taken.filter((x) => x.T >= DESIGN_FROM && x.T < HOLDOUT)),
    unseen: stats(taken.filter((x) => x.T >= HOLDOUT)),
  }
}
const base = run('(a) base, 0.75% every trade', () => 1)
const rows = configs.map((c) => ({ cfg: c, row: run(c.name, weightFor(c)) }))
const pick = (fc: 'ewma' | 'ridge') => rows.filter((r) => r.cfg.fc === fc).reduce((a, r) => (r.row.d20.retDd > a.row.d20.retDd ? r : a))
const pickB = pick('ewma')
const pickC = pick('ridge')
log('picked', pickB.cfg.name, '|', pickC.cfg.name)

// Leave one market out (unseen), base vs each pick.
function loo(w: (c: Cand) => number) {
  let wins = 0
  const lines: string[] = []
  for (const s of SYMBOLS) {
    const cs = cands.filter((c) => c.sym !== s)
    const b = run('b', () => 1, cs).unseen
    const v = run('v', w, cs).unseen
    if (v.retDd > b.retDd) wins++
    lines.push(`${s}: base ${f(b.totalR, 1)}R / DD ${b.maxDd.toFixed(1)} (${b.retDd.toFixed(2)}) · variant ${f(v.totalR, 1)}R / DD ${v.maxDd.toFixed(1)} (${v.retDd.toFixed(2)})`)
  }
  return { wins, lines }
}
const f = (x: number, d = 2) => (x >= 0 ? '+' : '') + x.toFixed(d)
const looB = loo(pickB.row.w)
const looC = loo(pickC.row.w)

function perMarket(t: Taken[]) {
  const m = new Map<string, number>()
  for (const x of t) if (x.T >= HOLDOUT) m.set(x.sym, (m.get(x.sym) ?? 0) + x.w * x.r)
  return m
}
const pmBase = perMarket(base.taken)
const pmB = perMarket(pickB.row.taken)
const pmC = perMarket(pickC.row.taken)

// Do F1's R outcomes depend on forecast vol? (design 2020–2024 candidates, by forecast-vol tercile of the ridge/EWMA coin forecast)
function terciles(fc: Fc, cs: Cand[]) {
  const v = cs.map((c) => fc(c.sym, c.t))
  const a = quantile(v, 1 / 3)
  const b = quantile(v, 2 / 3)
  const g = [[], [], []] as number[][]
  cs.forEach((c, k) => {
    if (!Number.isFinite(v[k])) return
    g[v[k] <= a ? 0 : v[k] <= b ? 1 : 2].push(c.r)
  })
  return g.map((x) => ({ n: x.length, mean: x.reduce((s, y) => s + y, 0) / Math.max(1, x.length) }))
}
const unseenCands = cands.filter((c) => c.T >= HOLDOUT)
const terc = { designE: terciles(fcEwma, designCands), unseenE: terciles(fcEwma, unseenCands), designR: terciles(fcRidge, designCands), unseenR: terciles(fcRidge, unseenCands) }

// ---------- report ----------
const verdict = (r: Row, lo: { wins: number }) => {
  const p = passes(r.unseen, base.unseen)
  const ok = p.retDd && p.totalR && p.worstMonth && lo.wins >= 20
  return { p, ok, lo }
}
const vB = verdict(pickB.row, looB)
const vC = verdict(pickC.row, looC)
const head = '| Variant | Trades | Units | Total R | Max DD (R) | Return / DD | Worst month (R) |\n|---|---|---|---|---|---|---|'
const line = (name: string, s: Stats) => `| ${name} | ${s.n} | ${s.units.toFixed(1)} | ${f(s.totalR, 1)} | ${s.maxDd.toFixed(1)} | ${s.retDd.toFixed(2)} | ${s.worstMonth} ${f(s.worstMonthR, 1)} |`
const accHead = '| Forecaster | Rows | MSE log vol | QLIKE |\n|---|---|---|---|'
const accLine = (k: string, a: ReturnType<typeof accuracy>) => `| ${k} | ${a.n} | ${a.mse.toFixed(4)} | ${a.qlike.toFixed(4)} |`
const yes = (b: boolean) => (b ? 'yes' : 'no')
const first = new Date(Math.min(...cands.map((c) => c.T))).toISOString().slice(0, 10)
const last = new Date(Math.max(...cands.map((c) => c.T))).toISOString().slice(0, 10)
const date = new Date().toISOString().slice(0, 10)
const tercLine = (name: string, g: Array<{ n: number; mean: number }>) => `| ${name} | ${g.map((x) => `${f(x.mean, 3)} (${x.n})`).join(' | ')} |`

const md = `# Volatility-forecast sizing for F1 — ${date}

Generated by \`npm run vol-sizing\` (radar-worker/scripts/vol-sizing.ts) on
cached public Binance 4h data; plan: vol-sizing-plan-2026-12-20.md.
F1 candidates ${first} → ${last} on ${SYMBOLS.length} markets
(${cands.length} signal bars, median hold ${quantile(holdBars, 0.5)} bars).
Pool: ${pool.length} USDT-M perps (${poolExtra.length} beyond the 24).

## Pre-picked variants (design 2020–2024 best return / DD) on unseen 2025 →

${head}
${line(base.name, base.unseen)}
${line('(b) ' + pickB.cfg.name, pickB.row.unseen)}
${line('(c) ' + pickC.cfg.name, pickC.row.unseen)}

Pass checks (unseen vs base):

| Variant | Return/DD higher | Total R within 10% | Worst month not worse | LOO wins (≥ 20/24) | Pass |
|---|---|---|---|---|---|
| (b) ${pickB.cfg.name} | ${yes(vB.p.retDd)} | ${yes(vB.p.totalR)} | ${yes(vB.p.worstMonth)} | ${looB.wins}/24 | **${yes(vB.ok)}** |
| (c) ${pickC.cfg.name} | ${yes(vC.p.retDd)} | ${yes(vC.p.totalR)} | ${yes(vC.p.worstMonth)} | ${looC.wins}/24 | **${yes(vC.ok)}** |

## Forecast accuracy (out of sample, the 24 markets' bars, same rows for every forecaster)

Design 2020-01 → 2024-12 (pooled beats 24-only on QLIKE in ${accDesign.poolBetterMarkets}/24 markets):

${accHead}
${Object.entries(accDesign.res).map(([k, a]) => accLine(k, a)).join('\n')}

Unseen 2025-01 → (pooled beats 24-only on QLIKE in ${accUnseen.poolBetterMarkets}/24 markets):

${accHead}
${Object.entries(accUnseen.res).map(([k, a]) => accLine(k, a)).join('\n')}

Ridge used for sizing (lower design QLIKE): **${usePooled ? 'pooled' : '24-only'}**.

## Does F1's R depend on forecast vol? (mean net R per candidate, by coin forecast-vol tercile; count in brackets)

| Set | Low vol | Mid vol | High vol |
|---|---|---|---|
${tercLine('EWMA, design 2020–2024', terc.designE)}
${tercLine('EWMA, unseen', terc.unseenE)}
${tercLine('ridge, design 2020–2024', terc.designR)}
${tercLine('ridge, unseen', terc.unseenR)}

## All configs — design 2020–2024 (the choice is made here)

${head}
${line(base.name, base.d20)}
${rows.map((r) => line(r.cfg.name, r.row.d20)).join('\n')}

Base 2018–2024 for reference: ${f(base.d18.totalR, 1)}R, DD ${base.d18.maxDd.toFixed(1)}R, return/DD ${base.d18.retDd.toFixed(2)};
EWMA pick 2018–2024: ${f(pickB.row.d18.totalR, 1)}R, DD ${pickB.row.d18.maxDd.toFixed(1)}R, return/DD ${pickB.row.d18.retDd.toFixed(2)}.

## All configs — unseen 2025 → (shown for transparency; only the picks count)

${head}
${line(base.name, base.unseen)}
${rows.map((r) => line(r.cfg.name, r.row.unseen)).join('\n')}

## Per market, unseen total R

| Market | Base | (b) | (c) |
|---|---|---|---|
${SYMBOLS.map((s) => `| ${s} | ${f(pmBase.get(s) ?? 0, 1)} | ${f(pmB.get(s) ?? 0, 1)} | ${f(pmC.get(s) ?? 0, 1)} |`).join('\n')}

## Leave one market out (unseen)

(b) ${pickB.cfg.name}: variant return/DD above base in ${looB.wins}/24.

${looB.lines.map((l) => '- ' + l).join('\n')}

(c) ${pickC.cfg.name}: variant return/DD above base in ${looC.wins}/24.

${looC.lines.map((l) => '- ' + l).join('\n')}

## Method

As pre-registered. Candidates: every bar where the bot's F1 signals, the
trade its stop / trail / exit makes from the next open, net R at 0.10% a leg
plus real funding. Portfolio as the bot: one position per market, exits
first, alphabetical, max 4 open, 10 entries a UTC day, long heat cap 3.2
units (2.4%), total 4.2 (3.15%); a sized trade that does not fit is refused.
Weight w = clip(scale, 0.5, 1.5); R of a trade = w × net R. Drawdown on the
closed-trade curve by exit time within each period; worst month by exit.
Targets T = q-quantile of the forecaster's forecasts over the design
(2020–2024) F1 signal bars. Ridge: 12 inputs, penalty 1e-3·n, refit every
half-year from 2020-01-01 on rows whose 42-bar target closed before the
fold; ${folds.length} folds. Before 2020 the ridge variants size 1 unit (only
affects which later trades fit, not the reported periods).
`
// --export: the bot's frozen model (src/bot/vol-model.json, BOT_VOL_SIZING=1):
// the plan's ridge (pooled or 24-only, as chosen above) fitted on every row whose
// target is known now, and the chosen ridge config's target vol (from design).
if (args.has('--export')) {
  const train = usePooled ? [...s24, ...sPool] : s24
  const X: number[][] = []
  const Y: number[] = []
  for (const s of train) for (let i = 0; i < s.t.length; i++) if (s.x[i] && Number.isFinite(s.y[i])) (X.push(s.x[i]!), Y.push(s.y[i]))
  const m = fitRidge(X, Y)
  const cfg = pickC.cfg
  const target = quantile(designCands.map((c) => fcRidge(c.sym, c.t)), cfg.q)
  const model = { version: date, inputs: VOL_INPUTS, source: cfg.source, q: cfg.q, target, clip: [0.5, 1.5], pooled: usePooled, rows: X.length, trainedTo: new Date(lastT).toISOString().slice(0, 10), ...m }
  if (cfg.source !== 'coin') throw new Error('the bot implements coin-vol sizing only')
  writeFileSync(resolve(ROOT, 'src/bot/vol-model.json'), JSON.stringify(model, null, 1) + '\n')
  log('exported src/bot/vol-model.json', 'target', target.toFixed(5), 'rows', X.length)
}
const out = resolve(ROOT, `../docs/research/vol-sizing-${date}.md`)
writeFileSync(out, md)
log('wrote', out)
console.log(md)
