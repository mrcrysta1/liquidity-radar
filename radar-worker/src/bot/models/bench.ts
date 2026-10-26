// Out-of-sample comparison of the predictors, no keys or database needed:
//
//   node src/bot/models/bench.ts                       # bot symbols, 4h, since 2022
//   node src/bot/models/bench.ts BTCUSDT ETHUSDT --interval 1h --since 2024-06-01
//
// Public, unsigned USDⓈ-M futures endpoints only (klines, funding history),
// cached under radar-worker/.scratch/data (gitignored). Every model is run
// through the same purged walk-forward as walkforward.ts, with the bot's
// bracket, costs and EV gate, and scored on trading after costs and on the
// calibration of its out-of-sample probabilities.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { barFromKline } from '../features.ts'
import type { Bar, Context } from '../features.ts'
import { DEFAULT_WF } from '../walkforward.ts'
import type { Metrics } from '../walkforward.ts'
import { INTERVAL_MS } from '../data.ts'
import { runSpec, tradeAt, tradesAt } from './wf.ts'
import type { Spec, SpecResult } from './wf.ts'

const args = process.argv.slice(2)
const flag = (k: string, d: string) => {
  const i = args.indexOf(k)
  return i >= 0 ? args[i + 1] : d
}
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const SYMBOLS = positional.length ? positional.map((s) => s.toUpperCase()) : ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XAUUSDT']
const INTERVAL = flag('--interval', '4h')
const SINCE = Date.parse(flag('--since', '2022-01-01'))
const ONLY = flag('--specs', '')
const OUT = flag('--out', '')
const STEP = INTERVAL_MS[INTERVAL]
const DIR = new URL('../../../.scratch/data/', import.meta.url)
mkdirSync(DIR, { recursive: true })

async function getJson(url: string): Promise<unknown> {
  for (let a = 0; a < 5; a++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000) })
      if (r.status === 429 || r.status === 418) {
        await new Promise((res) => setTimeout(res, (Number(r.headers.get('retry-after')) || 30) * 1000))
        continue
      }
      if (!r.ok) throw new Error(url + ' → HTTP ' + r.status)
      return await r.json()
    } catch (e) {
      if (a === 4) throw e
      await new Promise((res) => setTimeout(res, 1000 * 2 ** a))
    }
  }
  throw new Error('unreachable')
}

/** Cached + topped-up closed futures klines from SINCE. */
async function klines(sym: string): Promise<Bar[]> {
  const f = new URL(`${sym}-${INTERVAL}.json`, DIR)
  let bars: Bar[] = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : []
  bars = bars.filter((x) => x.t >= SINCE)
  let start = bars.length && bars[0].t <= SINCE + STEP ? bars[bars.length - 1].t + STEP : SINCE
  if (!(bars.length && bars[0].t <= SINCE + STEP)) bars = []
  for (;;) {
    const rows = (await getJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${INTERVAL}&limit=1500&startTime=${start}`)) as unknown[][]
    if (!rows.length) break
    bars.push(...rows.map(barFromKline))
    start = Number(rows[rows.length - 1][0]) + STEP
    if (rows.length < 1500) break
  }
  const seen = new Set<number>()
  bars = bars.filter((x) => x.t + STEP <= Date.now() && !seen.has(x.t) && seen.add(x.t)).sort((a, b) => a.t - b.t)
  writeFileSync(f, JSON.stringify(bars))
  return bars
}

async function funding(sym: string): Promise<Array<{ t: number; rate: number }>> {
  const f = new URL(`${sym}-funding.json`, DIR)
  let ev: Array<{ t: number; rate: number }> = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : []
  if (ev.length && ev[0].t > SINCE + 86_400_000) ev = []
  let start = ev.length ? ev[ev.length - 1].t + 1 : SINCE - 30 * 86_400_000
  for (;;) {
    const rows = (await getJson(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${sym}&limit=1000&startTime=${start}`)) as Array<{ fundingTime: number; fundingRate: string }>
    if (!rows.length) break
    ev.push(...rows.map((x) => ({ t: +x.fundingTime, rate: +x.fundingRate })))
    start = rows[rows.length - 1].fundingTime + 1
    if (rows.length < 1000) break
  }
  writeFileSync(f, JSON.stringify(ev))
  return ev
}

const ALL_SPECS: Spec[] = [
  { label: 'mlp·v1 (current)', kind: 'mlp', features: 'v1' },
  { label: 'logreg·v1', kind: 'logreg', features: 'v1' },
  { label: 'gbdt·v1', kind: 'gbdt', features: 'v1' },
  { label: 'mlp·v2', kind: 'mlp', features: 'v2' },
  { label: 'logreg·v2', kind: 'logreg', features: 'v2' },
  { label: 'gbdt·v2', kind: 'gbdt', features: 'v2' },
  { label: 'ens·v2 avg+platt', kind: 'ensemble', features: 'v2', opts: { combine: 'avg-platt' } },
  { label: 'ens·v2 stack', kind: 'ensemble', features: 'v2', opts: { combine: 'stack' } },
  { label: 'ens·v1 avg+platt', kind: 'ensemble', features: 'v1', opts: { combine: 'avg-platt' } },
]
const SPECS = ALL_SPECS.filter((s) => !ONLY || ONLY.split(',').some((k) => s.label.startsWith(k)))

const THRESHOLDS = [0, DEFAULT_WF.minEvR, 0.15]
const fx = (v: number, d = 3) => (isFinite(v) ? v.toFixed(d) : '∞')
const row = (label: string, m: Metrics) =>
  `${label.padEnd(22)} ${String(m.trades).padStart(5)} ${(m.winRate * 100).toFixed(1).padStart(6)}% ${fx(m.expectancyR).padStart(7)} ${fx(m.profitFactor, 2).padStart(6)} ${m.totalR.toFixed(1).padStart(7)} ${m.maxDrawdownR.toFixed(1).padStart(6)} ${`${m.positiveFolds}/${m.folds}`.padStart(6)}`
const HEAD = `${'model'.padEnd(22)} ${'trades'.padStart(5)} ${'win'.padStart(7)} ${'E[R]'.padStart(7)} ${'PF'.padStart(6)} ${'totR'.padStart(7)} ${'maxDD'.padStart(6)} ${'+folds'.padStart(6)}`

const all: Record<string, SpecResult[]> = {}
const btc = await klines('BTCUSDT')
for (const sym of SYMBOLS) {
  const t0 = Date.now()
  const b = sym === 'BTCUSDT' ? btc : await klines(sym)
  const ctx: Context = { btc: sym === 'BTCUSDT' ? undefined : btc, funding: await funding(sym), stepMs: STEP }
  const cfg = { ...DEFAULT_WF, trainBars: Math.min(DEFAULT_WF.trainBars, Math.floor(b.length * 0.6)) }
  const d = (t: number) => new Date(t).toISOString().slice(0, 10)
  console.log(`\n=== ${sym} · ${b.length} × ${INTERVAL} futures bars ${d(b[0].t)} → ${d(b[b.length - 1].t)} · train ${cfg.trainBars} / test ${cfg.testBars} bars`)
  all[sym] = []
  for (const spec of SPECS) {
    const s0 = Date.now()
    const res = runSpec(b, cfg, spec, ctx)
    all[sym].push(res)
    const c = res.calib
    console.log(
      `  ${spec.label.padEnd(20)} oos rows ${c.n}  logloss ${c.logLoss.toFixed(4)} (base ${c.baseLogLoss.toFixed(4)})  brier ${c.brier.toFixed(4)}  AUC ${c.auc.toFixed(3)}  ECE ${c.ece.toFixed(3)}  · ${Math.round((Date.now() - s0) / 1000)}s`,
    )
  }
  for (const th of THRESHOLDS) {
    console.log(`  -- trading at EV ≥ ${th}R after costs\n  ${HEAD}`)
    for (const r of all[sym]) console.log('  ' + row(r.spec.label, tradeAt(r, th)))
  }
  console.log(`  (${Math.round((Date.now() - t0) / 1000)}s)`)
}

// Pooled over symbols: every symbol's trades concatenated.
console.log(`\n=== pooled over ${SYMBOLS.join(', ')} (maxDD column = symbols with positive total R)`)
const pooled: Record<string, unknown> = {}
for (const th of THRESHOLDS) {
  console.log(`  -- EV ≥ ${th}R\n  ${HEAD}`)
  for (let k = 0; k < SPECS.length; k++) {
    const per = SYMBOLS.map((s) => tradesAt(all[s][k], th))
    const r = per.flatMap((x) => x.r)
    const gains = r.filter((v) => v > 0).reduce((a, v) => a + v, 0)
    const pains = -r.filter((v) => v < 0).reduce((a, v) => a + v, 0)
    const tot = gains - pains
    const n = r.length
    const pf = pains ? gains / pains : 0
    const pos = per.reduce((a, x) => a + x.metrics.positiveFolds, 0)
    const folds = per.reduce((a, x) => a + x.metrics.folds, 0)
    const posSym = per.filter((x) => x.metrics.totalR > 0).length
    const label = SPECS[k].label
    console.log(
      `  ${label.padEnd(22)} ${String(n).padStart(5)} ${((r.filter((v) => v > 0).length / Math.max(1, n)) * 100).toFixed(1).padStart(6)}% ${fx(tot / Math.max(1, n)).padStart(7)} ${fx(pf, 2).padStart(6)} ${tot.toFixed(1).padStart(7)} ${`${posSym}/${per.length}`.padStart(6)} ${`${pos}/${folds}`.padStart(6)}`,
    )
    pooled[`${label}@${th}`] = { trades: n, expectancyR: tot / Math.max(1, n), totalR: tot, profitFactor: pf, positiveSymbols: posSym, positiveFolds: pos, folds }
  }
}
console.log('\n  calibration, pooled (mean over symbols): logloss − base (negative = better than base rate), AUC, ECE')
for (let k = 0; k < SPECS.length; k++) {
  const cs = SYMBOLS.map((s) => all[s][k].calib)
  const mean = (f: (c: (typeof cs)[number]) => number) => cs.reduce((a, c) => a + f(c), 0) / cs.length
  console.log(`  ${SPECS[k].label.padEnd(22)} Δlogloss ${mean((c) => c.logLoss - c.baseLogLoss).toFixed(4)}  AUC ${mean((c) => c.auc).toFixed(3)}  ECE ${mean((c) => c.ece).toFixed(3)}`)
}
if (OUT) writeFileSync(OUT, JSON.stringify({ interval: INTERVAL, symbols: SYMBOLS, pooled, calib: Object.fromEntries(SYMBOLS.map((s) => [s, all[s].map((r) => ({ label: r.spec.label, ...r.calib }))])) }, null, 1))
