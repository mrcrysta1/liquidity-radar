// Research test C: funding-rate carry (long spot + short USDT-M perp) on the
// coins with persistently high funding. Plan (fixed before the run):
// docs/research/funding-carry-plan-2026-12-20.md. Research only — nothing in
// the bot reads this.
//
//   node scripts/funding-carry.ts --design   the 6 design variants (2021–2024)
//   node scripts/funding-carry.ts --unseen   the chosen variant on 2025-01+ (run once)
//
// Data: Binance's public archive (data.binance.vision, same host and zip
// format as PR #278's fundingArchive.ts), cached under .scratch/carry/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE = resolve(ROOT, '.scratch/carry')
const HOST = 'https://data.binance.vision'
const S3 = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision'
const DAY = 86_400_000
const args = new Set(process.argv.slice(2))
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a)

// ---- Fixed rules (plan) ----------------------------------------------------
const LEV = 2
const MMR = 0.01
const SPOT_FEE = 0.001
const PERP_FEE = 0.0005
const SLIP = 0.0005
const MIN_QV = 10_000_000
const BASIS_GUARD = 0.02
const REHEDGE_AT = 0.5 // share of margin used
const TBILL = 0.04
const PASS_RETURN = 0.07
const PASS_DD = 0.1
const GRID_N = [3, 5, 10]
const GRID_THR = [0.1, 0.2]
const D_FIRST = Date.UTC(2020, 11, 1) / DAY // first data day (look-back)
const D_END = Date.UTC(2026, 11, 1) / DAY // exclusive: data through 2026-11-30
const DESIGN = { from: Date.UTC(2021, 0, 4) / DAY, to: Date.UTC(2025, 0, 6) / DAY }
const UNSEEN = { from: Date.UTC(2025, 0, 6) / DAY, to: D_END }

// ---- Archive access ---------------------------------------------------------
/** The text of the first file in a zip (stored or deflated), as in fundingArchive.ts. */
export function unzipFirst(buf: Uint8Array): string {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('zip: no end of central directory')
  const cd = v.getUint32(eocd + 16, true)
  const method = v.getUint16(cd + 10, true)
  const size = v.getUint32(cd + 20, true)
  const local = v.getUint32(cd + 42, true)
  const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
  const data = buf.subarray(start, start + size)
  if (method === 0) return Buffer.from(data).toString('utf8')
  if (method === 8) return inflateRawSync(data).toString('utf8')
  throw new Error('zip: unsupported method ' + method)
}

async function get(url: string): Promise<Response> {
  let err: unknown
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60_000) })
      if (r.ok || r.status === 404) return r
      err = new Error(url + ' → HTTP ' + r.status)
    } catch (e) {
      err = e
    }
    await new Promise((res) => setTimeout(res, 500 * 2 ** a))
  }
  throw err
}

/** S3 listing (paged): sub-directories or file keys under a prefix; cached. */
async function list(prefix: string, dirs: boolean): Promise<string[]> {
  const p = resolve(CACHE, 'list', prefix.replace(/[/]/g, '_') + (dirs ? 'D' : 'F') + '.json')
  if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8'))
  const out: string[] = []
  let marker = ''
  for (;;) {
    const r = await get(`${S3}?delimiter=/&prefix=${encodeURIComponent(prefix)}&marker=${encodeURIComponent(marker)}`)
    const x = await r.text()
    const re = dirs ? /<Prefix>([^<]+)<\/Prefix><\/CommonPrefixes>/g : /<Key>([^<]+)<\/Key>/g
    for (const m of x.matchAll(re)) out.push(m[1])
    const next = /<NextMarker>([^<]+)<\/NextMarker>/.exec(x)?.[1]
    if (!/<IsTruncated>true/.test(x)) break
    marker = next ?? out[out.length - 1]
  }
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, JSON.stringify(out))
  return out
}

/** A CSV from an archive zip, cached on disk as text ('' when missing). */
async function csv(key: string): Promise<string> {
  const p = resolve(CACHE, 'raw', key.replace(/\.zip$/, '.csv'))
  if (existsSync(p)) return readFileSync(p, 'utf8')
  const r = await get(`${HOST}/${key}`)
  const t = r.status === 404 ? '' : unzipFirst(new Uint8Array(await r.arrayBuffer()))
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, t)
  return t
}

async function pool<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let k = 0
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (k < items.length) {
        const i = k++
        out[i] = await f(items[i])
      }
    }),
  )
  return out
}

const rows = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => l.split(','))
    .filter((c) => isFinite(Number(c[0])))

/** Monthly zips (YYYY-MM in the key) in the study window. */
const inWindow = (key: string) => {
  const m = /(\d{4})-(\d{2})\.zip$/.exec(key)
  if (!m) return false
  const t = Date.UTC(+m[1], +m[2] - 1, 1) / DAY
  return t >= D_FIRST - 31 && t < D_END
}

// ---- Market series ------------------------------------------------------------
const NDAYS = D_END - D_FIRST
interface Market {
  sym: string
  spot: string
  mult: number
  firstFund: number // first day with a settlement
  fund: Float64Array // summed rate per day bucket
  sc: Float64Array
  sqv: Float64Array
  pc: Float64Array
  ph: Float64Array
  pqv: Float64Array
}
const nan = () => new Float64Array(NDAYS).fill(NaN)

function klines(text: string, close: Float64Array, qv: Float64Array, high?: Float64Array) {
  for (const c of rows(text)) {
    let t = Number(c[0])
    if (t > 1e14) t = Math.floor(t / 1000) // spot files from 2025 are in µs
    const d = Math.floor(t / DAY) - D_FIRST
    if (d < 0 || d >= NDAYS) continue
    close[d] = Number(c[4])
    qv[d] = Number(c[7])
    if (high) high[d] = Number(c[2])
  }
}

async function loadMarkets(): Promise<Market[]> {
  const perps = (await list('data/futures/um/monthly/fundingRate/', true)).map((p) => p.split('/').at(-2)!).filter((s) => s.endsWith('USDT'))
  const spots = new Set((await list('data/spot/monthly/klines/', true)).map((p) => p.split('/').at(-2)!))
  const pairs = perps
    .map((sym) => {
      const spot = spots.has(sym) ? sym : spots.has(sym.replace(/^(1000000|1000|1M)/, '')) ? sym.replace(/^(1000000|1000|1M)/, '') : ''
      return { sym, spot }
    })
    .filter((x) => x.spot)
  log(perps.length, 'USDT-M perps in the archive,', pairs.length, 'with a spot USDT pair')
  let done = 0
  const out = await pool(pairs, 32, async ({ sym, spot }) => {
    const m: Market = { sym, spot, mult: 1, firstFund: Infinity, fund: new Float64Array(NDAYS), sc: nan(), sqv: nan(), pc: nan(), ph: nan(), pqv: nan() }
    const fk = (await list(`data/futures/um/monthly/fundingRate/${sym}/`, false)).filter((k) => k.endsWith('.zip') && inWindow(k))
    for (const k of fk) {
      for (const c of rows(await csv(k))) {
        const d = Math.floor((Number(c[0]) - 60_000) / DAY) - D_FIRST
        if (d < 0 || d >= NDAYS) continue
        m.fund[d] += Number(c[2])
        m.firstFund = Math.min(m.firstFund, d)
      }
    }
    if (m.firstFund < NDAYS) {
      const pk = (await list(`data/futures/um/monthly/klines/${sym}/1d/`, false)).filter((k) => k.endsWith('.zip') && inWindow(k))
      for (const k of pk) klines(await csv(k), m.pc, m.pqv, m.ph)
      const sk = (await list(`data/spot/monthly/klines/${spot}/1d/`, false)).filter((k) => k.endsWith('.zip') && inWindow(k))
      for (const k of sk) klines(await csv(k), m.sc, m.sqv)
      const ratios: number[] = []
      for (let d = 0; d < NDAYS; d++) if (m.pc[d] > 0 && m.sc[d] > 0) ratios.push(m.pc[d] / m.sc[d])
      ratios.sort((a, b) => a - b)
      if (ratios.length) m.mult = 10 ** Math.round(Math.log10(ratios[ratios.length >> 1]))
      for (let d = 0; d < NDAYS; d++) m.sc[d] *= m.mult // spot price per perp unit
    }
    if (++done % 50 === 0) log(done, '/', pairs.length, 'markets loaded')
    return m
  })
  return out.filter((m) => m.firstFund < NDAYS)
}

// ---- Simulation -------------------------------------------------------------
interface Variant {
  name: string
  n: number
  thr: number
  fixed?: string[]
}
interface Pos {
  m: Market
  q: number
  margin: number
  f0: number
  s: number
  f: number
}
interface Result {
  variant: Variant
  days: number[]
  equity: number[]
  funding: number
  costs: number
  liquidations: number
  rehedges: number
  trades: number
  avgHeld: number
  selFunding: number[] // trailing annualised funding of each new entry
}

function simulate(markets: Market[], v: Variant, from: number, to: number): Result {
  const bySym = new Map(markets.map((m) => [m.sym, m]))
  let cash = 1
  const held = new Map<string, Pos>()
  const res: Result = { variant: v, days: [], equity: [], funding: 0, costs: 0, liquidations: 0, rehedges: 0, trades: 0, avgHeld: 0, selFunding: [] }
  const posEq = (p: Pos) => p.q * p.s + p.margin + p.q * (p.f0 - p.f)
  const total = () => cash + [...held.values()].reduce((a, p) => a + posEq(p), 0)
  /** Resize to a target equity at prices (s, f); fees + slippage on the traded quantity. */
  const resize = (p: Pos, target: number, s: number, f: number) => {
    p.s = s
    p.f = f
    const e = posEq(p)
    const q2 = target / (s + f / LEV)
    const dq = Math.abs(q2 - p.q)
    const cost = dq * s * (SPOT_FEE + SLIP) + dq * f * (PERP_FEE + SLIP)
    cash += e - q2 * (s + f / LEV) - cost
    res.costs += cost
    if (dq > 0) res.trades++
    p.q = q2
    p.margin = (q2 * f) / LEV
    p.f0 = f
  }
  const close = (p: Pos, s: number, f: number) => {
    resize(p, 0, s, f)
    held.delete(p.m.sym)
  }
  const trailing = (m: Market, d: number) => {
    if (m.firstFund > d - 30) return NaN
    let a = 0
    for (let k = d - 30; k < d; k++) a += m.fund[k]
    return (a * 365) / 30
  }
  const liquid = (m: Market, d: number) => {
    let s = 0
    let pq = 0
    let ns = 0
    let np = 0
    for (let k = d - 30; k < d; k++) {
      if (m.sqv[k] >= 0) (s += m.sqv[k]), ns++
      if (m.pqv[k] >= 0) (pq += m.pqv[k]), np++
    }
    return ns >= 25 && np >= 25 && s / 30 >= MIN_QV && pq / 30 >= MIN_QV
  }
  let heldDays = 0
  for (let D = from; D < to; D++) {
    const d = D - D_FIRST
    const y = d - 1 // the decision prices: yesterday's closes
    // Weekly rebalance (Mondays) at yesterday's closes.
    if (new Date(D * DAY).getUTCDay() === 1 || D === from) {
      if (v.fixed) {
        if (!held.size) {
          for (const sym of v.fixed) {
            const m = bySym.get(sym)!
            const p: Pos = { m, q: 0, margin: 0, f0: m.pc[y], s: m.sc[y], f: m.pc[y] }
            held.set(sym, p)
            resize(p, 1 / v.fixed.length, m.sc[y], m.pc[y])
          }
        }
      } else {
        const ranked = markets
          .filter((m) => m.sc[y] > 0 && m.pc[y] > 0 && Math.abs(m.pc[y] / m.sc[y] - 1) <= BASIS_GUARD && liquid(m, d))
          .map((m) => ({ m, tr: trailing(m, d) }))
          .filter((x) => isFinite(x.tr))
          .sort((a, b) => b.tr - a.tr)
        const rank = new Map(ranked.map((x, i) => [x.m.sym, { i, tr: x.tr }]))
        for (const p of [...held.values()]) {
          const r = rank.get(p.m.sym)
          if (!r || r.i >= 2 * v.n || r.tr < v.thr / 2) close(p, p.m.sc[y] > 0 ? p.m.sc[y] : p.s, p.m.pc[y] > 0 ? p.m.pc[y] : p.f)
        }
        const eq = total()
        const add = ranked.filter((x) => x.tr >= v.thr && !held.has(x.m.sym)).slice(0, Math.max(0, v.n - held.size))
        for (const [k, x] of add.entries()) {
          const target = Math.min(eq / v.n, cash / (add.length - k))
          if (target <= 0) break
          const p: Pos = { m: x.m, q: 0, margin: 0, f0: x.m.pc[y], s: x.m.sc[y], f: x.m.pc[y] }
          held.set(x.m.sym, p)
          resize(p, target, x.m.sc[y], x.m.pc[y])
          res.selFunding.push(x.tr)
        }
      }
    }
    // The day: funding, liquidation check, mark, re-hedge.
    for (const p of [...held.values()]) {
      const m = p.m
      const f = m.pc[d] > 0 ? m.pc[d] : p.f
      const s = m.sc[d] > 0 ? m.sc[d] : p.s
      const pay = p.q * f * m.fund[d]
      cash += pay
      res.funding += pay
      const liqPx = (p.f0 * (1 + 1 / LEV)) / (1 + MMR)
      if (m.ph[d] >= liqPx) {
        // Short liquidated: its margin is gone; spot sold at the close.
        res.liquidations++
        const spotCost = p.q * s * (SPOT_FEE + SLIP)
        cash += p.q * s - spotCost
        res.costs += spotCost
        held.delete(m.sym)
        continue
      }
      p.s = s
      p.f = f
      if (p.q * (f - p.f0) >= REHEDGE_AT * p.margin) {
        res.rehedges++
        resize(p, posEq(p), s, f)
      }
    }
    heldDays += held.size
    res.days.push(D)
    res.equity.push(total())
  }
  // Close everything at the end (costs paid).
  for (const p of [...held.values()]) close(p, p.s, p.f)
  res.equity[res.equity.length - 1] = total()
  res.avgHeld = heldDays / Math.max(1, to - from)
  return res
}

// ---- Statistics ---------------------------------------------------------------
const annual = (eq: number[], start = 1) => (eq[eq.length - 1] / start) ** (365 / eq.length) - 1
function maxDD(eq: number[]) {
  let peak = 1
  let dd = 0
  for (const e of eq) {
    peak = Math.max(peak, e)
    dd = Math.max(dd, 1 - e / peak)
  }
  return dd
}
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** Stationary block bootstrap (mean block 30 days) of the annualised return: 95% range. */
function bootstrap(eq: number[]) {
  const r = eq.map((e, i) => e / (i ? eq[i - 1] : 1) - 1)
  const rand = rng(20261220)
  const out: number[] = []
  for (let b = 0; b < 2000; b++) {
    let g = 0
    let i = Math.floor(rand() * r.length)
    for (let k = 0; k < r.length; k++) {
      if (rand() < 1 / 30) i = Math.floor(rand() * r.length)
      g += Math.log1p(r[i])
      i = (i + 1) % r.length
    }
    out.push(Math.exp((g * 365) / r.length) - 1)
  }
  out.sort((a, b) => a - b)
  return [out[50], out[1949]]
}
function yearly(res: Result) {
  const out: string[] = []
  let prev = 1
  let prevYear = new Date(res.days[0] * DAY).getUTCFullYear()
  let n = 0
  res.days.forEach((D, i) => {
    const yr = new Date(D * DAY).getUTCFullYear()
    const last = i === res.days.length - 1
    if (yr !== prevYear || last) {
      const e = last ? res.equity[i] : res.equity[i - 1]
      out.push(`${prevYear}: ${pct(e / prev - 1)}${n + (last ? 1 : 0) < 360 ? ` (${n + (last ? 1 : 0)} d)` : ''}`)
      prev = e
      prevYear = yr
      n = 0
    }
    n++
  })
  return out.join(' · ')
}
const pct = (x: number, dp = 1) => (x >= 0 ? '+' : '') + (x * 100).toFixed(dp) + '%'
function summary(res: Result) {
  const eq = res.equity
  const [lo, hi] = bootstrap(eq)
  const sel = res.selFunding
  return {
    name: res.variant.name,
    annual: annual(eq),
    lo,
    hi,
    dd: maxDD(eq),
    funding: res.funding,
    costs: res.costs,
    basis: eq[eq.length - 1] - 1 - res.funding + res.costs,
    trades: res.trades,
    rehedges: res.rehedges,
    liquidations: res.liquidations,
    avgHeld: res.avgHeld,
    selMedian: sel.length ? [...sel].sort((a, b) => a - b)[sel.length >> 1] : NaN,
    entries: sel.length,
    years: yearly(res),
  }
}
type Sum = ReturnType<typeof summary>
const header = '| Variant | Annual return on capital (95% range) | Max DD | Funding | Costs | Basis + liq. | Entries | Re-hedges | Liquidations | Avg coins held | Median entry funding/yr |\n|---|---|---|---|---|---|---|---|---|---|---|'
const row = (s: Sum) =>
  `| ${s.name} | ${pct(s.annual)} (${pct(s.lo)} … ${pct(s.hi)}) | ${pct(-s.dd)} | ${pct(s.funding)} | ${pct(-s.costs)} | ${pct(s.basis)} | ${s.entries} | ${s.rehedges} | ${s.liquidations} | ${s.avgHeld.toFixed(1)} | ${isFinite(s.selMedian) ? pct(s.selMedian, 0) : '—'} |`

// ---- Main ---------------------------------------------------------------------
const markets = await loadMarkets()
log(markets.length, 'markets with funding + prices')
const grid: Variant[] = GRID_N.flatMap((n) => GRID_THR.map((thr) => ({ name: `top ${n}, entry ≥ ${thr * 100}%/yr`, n, thr })))
const btcEth: Variant = { name: 'BTC + ETH always (context)', n: 2, thr: -Infinity, fixed: ['BTCUSDT', 'ETHUSDT'] }

const design = [...grid, btcEth].map((v) => summary(simulate(markets, v, DESIGN.from, DESIGN.to)))
const chosen = grid[design.slice(0, grid.length).reduce((b, s, i, a) => (s.annual > a[b].annual || (s.annual === a[b].annual && s.dd < a[b].dd) ? i : b), 0)]
const out: string[] = []
out.push('## Design 2021-01-04 → 2025-01-05', '', header, ...design.map(row), '', 'Per year: ', ...design.map((s) => `- ${s.name}: ${s.years}`), '', `**Chosen on design:** ${chosen.name}`)

if (args.has('--unseen')) {
  const main = summary(simulate(markets, chosen, UNSEEN.from, UNSEEN.to))
  const checks = [
    [`Annual return on capital ≥ ${pct(PASS_RETURN)}`, main.annual >= PASS_RETURN, pct(main.annual)],
    [`95% range lower end > T-bill ${pct(TBILL)}`, main.lo > TBILL, pct(main.lo)],
    [`Max drawdown ≤ ${pct(PASS_DD, 0)}`, main.dd <= PASS_DD, pct(-main.dd)],
  ] as const
  const pass = checks.every((c) => c[1])
  out.push('', '## Unseen 2025-01-06 → 2026-11-30 (run once)', '', header, row(main), '', `Per year: ${main.years}`, '', `## Verdict: **${pass ? 'PASS' : 'FAIL'}**`, '', '| Criterion | Pass | Value |', '|---|---|---|', ...checks.map((c) => `| ${c[0]} | ${c[1] ? 'yes' : '**no**'} | ${c[2]} |`))
  const ctx = [...grid.filter((v) => v !== chosen), btcEth].map((v) => summary(simulate(markets, v, UNSEEN.from, UNSEEN.to)))
  out.push('', '### Context only (not the test): the other variants and BTC + ETH on unseen', '', header, ...ctx.map(row), '', ...ctx.map((s) => `- ${s.name}: ${s.years}`))
}
const text = out.join('\n')
console.log('\n' + text)
mkdirSync(CACHE, { recursive: true })
writeFileSync(resolve(CACHE, args.has('--unseen') ? 'unseen.md' : 'design.md'), text)
