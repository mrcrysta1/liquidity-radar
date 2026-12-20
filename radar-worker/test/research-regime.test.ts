// Regime switching research (src/research/regime.ts): the classifiers never
// look ahead, the map follows its fixed rule, gating reads the signal bar.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Bar } from '../src/bot/features.ts'
import type { RuleStrategy } from '../src/bot/strategies.ts'
import { btcRegimes, regimeAt } from '../src/research/audit.ts'
import { allowedBy, btcFeatures, chooseMap, gated, kmeans, kmeansRegimes, quarters, stability } from '../src/research/regime.ts'

const H4 = 14_400_000
const DAY = 86_400_000
const T0 = Date.UTC(2018, 0, 1)

/** A deterministic random walk with changing drift and volatility. */
function walk(n: number, seed = 7): Bar[] {
  let s = seed
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  let c = 10_000
  const out: Bar[] = []
  for (let i = 0; i < n; i++) {
    const phase = Math.floor(i / 700) % 4
    const drift = [0.002, -0.002, 0.0005, -0.0005][phase]
    const vol = phase % 2 ? 0.03 : 0.008
    const o = c
    c = o * Math.exp(drift + vol * (rnd() - 0.5))
    out.push({ t: T0 + i * H4, o, h: Math.max(o, c) * (1 + vol * rnd() * 0.3), l: Math.min(o, c) * (1 - vol * rnd() * 0.3), c, v: 1 })
  }
  return out
}

test('btcRegimes: a bar\'s regime never changes when later bars are added (no look-ahead)', () => {
  const b = walk(2600)
  const full = btcRegimes(b)
  for (const cut of [901, 1700, 2500]) {
    const part = btcRegimes(b.slice(0, cut))
    for (let i = 0; i < cut; i++) assert.equal(part.get(b[i].t), full.get(b[i].t), `bar ${i} with data to ${cut}`)
  }
  // Future bars changed beyond recognition: earlier regimes unchanged.
  const wild = [...b.slice(0, 2000), ...b.slice(2000).map((x) => ({ ...x, c: x.c * 5, h: x.h * 5, l: x.l * 5 }))]
  const w = btcRegimes(wild)
  for (let i = 0; i < 2000; i++) assert.equal(w.get(b[i].t), full.get(b[i].t))
})

test('btcFeatures: 30-day return and volatility from bars up to i only', () => {
  const b = walk(400)
  assert.equal(btcFeatures(b, 179), null)
  const f = btcFeatures(b, 300)!
  assert.ok(Math.abs(f[0] - Math.log(b[300].c / b[120].c)) < 1e-9)
  const g = btcFeatures([...b.slice(0, 301), ...b.slice(301).map((x) => ({ ...x, c: 1 }))], 300)!
  assert.deepEqual(g, f)
  // Constant returns: zero volatility.
  const flat = Array.from({ length: 200 }, (_, i) => ({ t: i, o: 1, h: 1, l: 1, c: Math.exp(0.01 * i), v: 1 }))
  assert.ok(btcFeatures(flat, 190)![1] < 1e-6)
})

test('kmeans: finds two obvious groups, deterministically', () => {
  const pts = [...Array.from({ length: 50 }, (_, i) => [0 + (i % 5) * 0.01, 0]), ...Array.from({ length: 50 }, (_, i) => [10 + (i % 5) * 0.01, 1])]
  const c = kmeans(pts, 2)
  assert.ok(Math.abs(c[0][0] - 0.02) < 1e-9 && Math.abs(c[1][0] - 10.02) < 1e-9)
  assert.deepEqual(kmeans(pts, 2), c)
})

test('kmeansRegimes: unknown before the first refit, no look-ahead, labels ranked by return', () => {
  const b = walk(4000)
  const refits = [T0 + 1000 * H4, T0 + 2500 * H4, T0 + 3500 * H4]
  const full = kmeansRegimes(b, refits)
  assert.equal(full.get(b[999].t), 'unknown')
  assert.match(full.get(b[1000].t)!, /^k[1-4]$/)
  for (const cut of [1200, 2600, 3600]) {
    const part = kmeansRegimes(b.slice(0, cut), refits)
    for (let i = 0; i < cut; i++) assert.equal(part.get(b[i].t), full.get(b[i].t), `bar ${i} with data to ${cut}`)
  }
  // Later bars rewritten: nothing before them changes.
  const wild = [...b.slice(0, 3000), ...b.slice(3000).map((x) => ({ ...x, c: x.c * 3 }))]
  const w = kmeansRegimes(wild, refits)
  for (let i = 0; i < 3000; i++) assert.equal(w.get(b[i].t), full.get(b[i].t))
  // k4 bars have a higher mean 30-day return than k1 bars.
  const mean = (k: string) => {
    const xs = b.map((_, i) => i).filter((i) => i >= 1000 && full.get(b[i].t) === k).map((i) => btcFeatures(b, i)![0])
    return xs.reduce((a, x) => a + x, 0) / xs.length
  }
  assert.ok(mean('k4') > mean('k1'))
})

const trades = (n: number, regime: string, r: (i: number) => number, from = T0) => Array.from({ length: n }, (_, i) => ({ t: from + i * 3 * DAY, regime, r: r(i) }))

test('chooseMap: best qualifying long, C2 only where it clears the bar, design window only', () => {
  const longs = {
    f1: [...trades(60, 'bull', (i) => (i % 2 ? 1 : -0.7)), ...trades(60, 'bear', (i) => (i % 2 ? 0.5 : -0.6))],
    f1x: [...trades(60, 'bull', (i) => (i % 2 ? 1.2 : -0.7)), ...trades(20, 'bear', () => 1)],
  }
  const shorts = { c2: [...trades(60, 'bear', (i) => (i % 2 ? 0.8 : -0.5)), ...trades(60, 'bull', (i) => (i % 2 ? 0.52 : -0.5))] }
  const { map, stats } = chooseMap(['bull', 'bear'], longs, shorts, -Infinity, Infinity)
  // bull: F1X +0.25 beats F1 +0.15; bear: F1 −0.05 fails, F1X has too few trades (20 < 30).
  assert.deepEqual(map, { bull: { long: 'f1x', short: null }, bear: { long: null, short: 'c2' } })
  assert.equal(stats.bear.f1x.n, 20)
  // A window that ends before any trade: everything flat.
  const none = chooseMap(['bull', 'bear'], longs, shorts, -Infinity, T0).map
  assert.deepEqual(none, { bull: { long: null, short: null }, bear: { long: null, short: null } })
  assert.deepEqual(Object.fromEntries(Object.entries(allowedBy(map)).map(([k, v]) => [k, [...v]])), { f1x: ['bull'], c2: ['bear'] })
})

test('stability: each on/off needs 2 of 3 sub-periods', () => {
  const full = { bull: { long: 'f1', short: null }, bear: { long: null, short: 'c2' } }
  const subs = [
    { bull: { long: 'x2', short: null }, bear: { long: null, short: 'c2' } },
    { bull: { long: 'f1', short: null }, bear: { long: 'f1', short: null } },
    { bull: { long: null, short: null }, bear: { long: null, short: 'c2' } },
  ]
  const s = stability(full, subs)
  assert.equal(s.ok, true, 'which long variant is on does not matter, only on/off')
  const s2 = stability(full, [subs[1], subs[1], subs[2]])
  assert.equal(s2.ok, false)
  assert.deepEqual(s2.cells.filter((c) => c.agree < 2).map((c) => c.regime + ' ' + c.side), ['bear long', 'bear short'])
})

test('gated: an entry only when the signal bar\'s regime is allowed', () => {
  const seen: number[] = []
  const base = { id: 'f1', signal: (b: Bar[], i: number) => ({ side: 1, stop: 0, dist: 1, atr: 1, features: { i } }) } as unknown as RuleStrategy
  const reg = new Map([[0, 'bull'], [H4, 'bear'], [2 * H4, 'bull']])
  const g = gated(base, new Set(['bull']), (t) => {
    seen.push(t)
    return reg.get(t) ?? 'unknown'
  })
  const b = [0, 1, 2, 3].map((k) => ({ t: k * H4, o: 1, h: 1, l: 1, c: 1, v: 1 }))
  assert.deepEqual([0, 1, 2, 3].map((i) => g.signal(b, i) != null), [true, false, true, false])
  assert.deepEqual(seen, [0, H4, 2 * H4, 3 * H4], 'reads the regime at the signal bar itself')
  assert.equal(g.id, 'f1@regime')
  // The audit attributes a trade entering at t to the bar before it: the same bar.
  assert.equal(regimeAt(reg, 2 * H4, H4), 'bear')
})

test('quarters: total R per calendar quarter, sorted', () => {
  const q = quarters([{ t: Date.UTC(2025, 2, 31), r: 1 }, { t: Date.UTC(2025, 3, 1), r: -0.5 }, { t: Date.UTC(2025, 0, 1), r: 0.5 }])
  assert.deepEqual(q, { '2025-Q1': { n: 2, r: 1.5 }, '2025-Q2': { n: 1, r: -0.5 } })
})
