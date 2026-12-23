// node scripts/maker-entries.ts — would F1's entries be cheaper as post-only
// limit orders (maker) than as market orders? Read-only research on public
// Binance data (src/research/maker.ts has the rules). Writes
// .scratch/maker/result.json (npm run maker-entries); the findings are in
// docs/research/maker-entries-2026-12-20.md.
//
//   Trades   F1's historical entries on the bot's 24 markets (the bot's code,
//            as in the strategy audit).
//   Prices   USDⓈ-M futures 1-minute klines (fapi) from each entry for 61
//            minutes; today's tick sizes (exchangeInfo).
//   Grid     k ∈ {0, 1, 2, 5, 10} ticks behind the price, wait N ∈ {1, 2, 5,
//            10, 15, 30, 60} minutes, then market.
//   Choice   the (k, N) with the best mean saving on entries before 2025;
//            2025-01-01 on is reported separately, untouched by the choice.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { F1_STRATEGY } from '../src/bot/strategies.ts'
import { btcRegimes } from '../src/research/audit.ts'
import type { AuditTrade } from '../src/research/audit.ts'
import { simulateMaker, summarizeMaker } from '../src/research/maker.ts'
import type { Fees, MakerResult, MinuteBar } from '../src/research/maker.ts'
import { ROOT, SYMBOLS, load, log, ruleTrades } from './research-data.ts'

const UNSEEN = Date.UTC(2025, 0, 1)
const KS = [0, 1, 2, 5, 10]
const NS = [1, 2, 5, 10, 15, 30, 60]
const WINDOW = 61
const DIR = resolve(ROOT, '.scratch/maker')
mkdirSync(DIR, { recursive: true })
/** The audit's moderate profile (the bot's own assumption) and its conservative slippage. */
const FEES: Record<string, Fees> = {
  moderate: { taker: 0.0005, maker: 0.0002, slip: 0.0002 },
  conservative: { taker: 0.0005, maker: 0.0002, slip: 0.0005 },
}

async function getJson(url: string): Promise<unknown> {
  for (let a = 0; ; a++) {
    const r = await fetch(url)
    if (r.ok) return r.json()
    if (a >= 4) throw new Error(`${r.status} ${url}`)
    await new Promise((res) => setTimeout(res, 2000 * (a + 1)))
  }
}

const info = (await getJson('https://fapi.binance.com/fapi/v1/exchangeInfo')) as { symbols: Array<{ symbol: string; filters: Array<{ filterType: string; tickSize?: string }> }> }
const TICK: Record<string, number> = {}
for (const s of info.symbols) TICK[s.symbol] = Number(s.filters.find((f) => f.filterType === 'PRICE_FILTER')?.tickSize)

const { bars, fund } = await load()
const btc = bars.BTCUSDT
const reg = btcRegimes(btc)
const f1: AuditTrade[] = SYMBOLS.flatMap((sym) => ruleTrades('f1', F1_STRATEGY, sym, bars[sym], btc, fund[sym], reg))
log(f1.length, 'F1 trades')

const cacheFile = resolve(DIR, 'klines.json')
const cache: Record<string, MinuteBar[]> = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {}
const todo = f1.filter((x) => !cache[x.symbol + ':' + x.t])
log(todo.length, 'windows to fetch')
let done = 0
async function worker() {
  for (;;) {
    const x = todo.pop()
    if (!x) return
    const rows = (await getJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${x.symbol}&interval=1m&startTime=${x.t}&limit=${WINDOW}`)) as Array<[number, string, string, string]>
    cache[x.symbol + ':' + x.t] = rows.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3] }))
    if (++done % 200 === 0) {
      log(done, 'fetched')
      writeFileSync(cacheFile, JSON.stringify(cache))
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker))
writeFileSync(cacheFile, JSON.stringify(cache))

// Entries whose minute bars start at the entry and cover the whole wait.
const usable = f1.filter((x) => {
  const w = cache[x.symbol + ':' + x.t]
  return w && w.length >= WINDOW && w[0].t === x.t && TICK[x.symbol] > 0
})
log(usable.length, 'entries with futures minute bars')
const design = usable.filter((x) => x.t < UNSEEN)
const unseen = usable.filter((x) => x.t >= UNSEEN)

const run = (xs: AuditTrade[], k: number, n: number, fees: Fees) => xs.map((x) => simulateMaker(x.side, x.dist, TICK[x.symbol], cache[x.symbol + ':' + x.t], k, n, fees)!)
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : null)
/** Gross R (the strategy's own result) of the filled vs missed entries: are the missed ones the best trades? */
const selection = (xs: AuditTrade[], rs: MakerResult[]) => ({
  filledGrossR: mean(xs.filter((_, j) => rs[j].filled).map((x) => x.r)),
  missedGrossR: mean(xs.filter((_, j) => !rs[j].filled).map((x) => x.r)),
})
/** 95% range of the mean saving, clustered by entry day. */
function range(xs: AuditTrade[], rs: MakerResult[]) {
  const m = mean(rs.map((r) => r.savingR)) ?? 0
  const g = new Map<number, number>()
  xs.forEach((x, j) => g.set(Math.floor(x.t / 86_400_000), (g.get(Math.floor(x.t / 86_400_000)) ?? 0) + rs[j].savingR - m))
  let s = 0
  for (const v of g.values()) s += v * v
  const n = rs.length
  const se = Math.sqrt((s / n ** 2) * (g.size / (g.size - 1)))
  return { lo: m - 1.96 * se, hi: m + 1.96 * se }
}

const out: Record<string, unknown> = { trades: f1.length, usable: usable.length, design: design.length, unseen: unseen.length, first: new Date(Math.min(...usable.map((x) => x.t))).toISOString() }
for (const [pid, fees] of Object.entries(FEES)) {
  const grid = []
  for (const k of KS)
    for (const n of NS) {
      const d = run(design, k, n, fees)
      const u = run(unseen, k, n, fees)
      grid.push({ k, n, design: { ...summarizeMaker(d), ...selection(design, d) }, unseen: { ...summarizeMaker(u), ...selection(unseen, u) } })
    }
  const best = grid.reduce((a, g) => (g.design.meanR > a.design.meanR ? g : a))
  const d = run(design, best.k, best.n, fees)
  const u = run(unseen, best.k, best.n, fees)
  // Upper bound: every entry filled at the price as maker (no miss, no wait).
  const ideal = (xs: AuditTrade[]) => mean(xs.map((x) => ((fees.taker + fees.slip - fees.maker) * cache[x.symbol + ':' + x.t][0].o) / x.dist))
  out[pid] = {
    best: { k: best.k, n: best.n, design: { ...best.design, ...range(design, d) }, unseen: { ...best.unseen, ...range(unseen, u) } },
    ideal: { design: ideal(design), unseen: ideal(unseen) },
    grid,
  }
  log(pid, 'best k', best.k, 'N', best.n, JSON.stringify(out[pid] && (out[pid] as { best: unknown }).best))
}
// Price-only view (no fees): how far the price runs from the bar close over the wait, in R, against the trade.
for (const n of [1, 5, 15, 60]) {
  const drift = (xs: AuditTrade[]) => mean(xs.map((x) => (x.side * (cache[x.symbol + ':' + x.t][n].o - cache[x.symbol + ':' + x.t][0].o)) / x.dist))
  out['drift' + n] = { design: drift(design), unseen: drift(unseen) }
}
out.stopPct = mean(usable.map((x) => x.dist / x.entry))
writeFileSync(resolve(DIR, 'result.json'), JSON.stringify(out, null, 1))
log('wrote', resolve(DIR, 'result.json'))
