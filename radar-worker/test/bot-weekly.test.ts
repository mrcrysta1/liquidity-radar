// Weekly bot report (src/bot/weekly.ts): stats, rules, Discord messages, and the loader on the real schema.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import type { Db } from '../src/db.ts'
import { buildWeeklyStats, formatWeekly, gatherWeekly, judge, packMessages } from '../src/bot/weekly.ts'
import type { WeeklyInput } from '../src/bot/weekly.ts'

const H = 3_600_000
const D = 24 * H
const NOW = Date.UTC(2026, 11, 20, 17)

/** A healthy week: F1 live and fine, C2 paper beating it, a recent backup, a trained model. */
const fixture = (o: Partial<WeeklyInput> = {}): WeeklyInput => ({
  now: NOW,
  maxDrawdown: 0.22,
  trades: [
    // F1 real this week: 2 wins, 1 loss.
    { strategy: 'f1', kind: 'real', symbol: 'BTCUSDT', closedAt: NOW - 1 * D, r: 2.1, pnl: 21 },
    { strategy: 'f1', kind: 'real', symbol: 'ETHUSDT', closedAt: NOW - 2 * D, r: -1, pnl: -10 },
    { strategy: 'f1', kind: 'real', symbol: 'SOLUSDT', closedAt: NOW - 3 * D, r: 0.5, pnl: 5 },
    // F1 earlier in the month, mostly flat.
    ...Array.from({ length: 12 }, (_, k) => ({ strategy: 'f1', kind: 'shadow' as const, symbol: 'XRPUSDT', closedAt: NOW - (10 + k) * D, r: k % 2 ? 0.3 : -0.3, pnl: null })),
    // C2 paper: 25 trades over the month at +0.4R, 4 of them this week.
    ...Array.from({ length: 25 }, (_, k) => ({ strategy: 'c2', kind: 'shadow' as const, symbol: 'BNBUSDT', closedAt: NOW - (k + 1) * 26 * H, r: 0.4, pnl: null })),
    // ML paper: losing.
    { strategy: 'ml', kind: 'shadow', symbol: 'BTCUSDT', closedAt: NOW - 2 * D, r: -0.8, pnl: null },
  ],
  opened: [
    { strategy: 'f1', symbol: 'BTCUSDT', openedAt: NOW - 4 * D, slippageBps: 2, planned: true, decision: 'F1 long · cost 0.05R · risk ×0.8 (vol sizing: forecast 1.10%/4h vs target 1.00%)' },
    { strategy: 'f1', symbol: 'ETHUSDT', openedAt: NOW - 3 * D, slippageBps: 4, planned: true, decision: 'F1 long · cost 0.05R · risk ×1.2 (vol sizing: forecast 0.80%/4h vs target 1.00%)' },
  ],
  f1Recent: Array.from({ length: 50 }, (_, k) => (k % 2 ? 0.4 : -0.2)),
  openPositions: [{ symbol: 'BTCUSDT', strategy: 'f1' }],
  equity: { now: 5_016, weekStart: 5_000, peak: 5_100 },
  heartbeat: NOW - 5 * 60_000,
  risk: { halted: false, haltReason: '' },
  controlEnabled: true,
  strategies: [
    { id: 'f1', state: 'live', configured: 'live', eligible: false },
    { id: 'c2', state: 'shadow', configured: 'shadow', eligible: false },
    { id: 'ml', state: 'shadow', configured: 'shadow', eligible: false },
  ],
  events: [
    { t: NOW - 2 * D, level: 'error', symbol: 'BTCUSDT', msg: 'tick failed: timeout 123' },
    { t: NOW - 9 * D, level: 'error', symbol: 'BTCUSDT', msg: 'tick failed: timeout 99' },
    { t: NOW - 10 * D, level: 'error', symbol: 'ETHUSDT', msg: 'tick failed: timeout 98' },
  ],
  backupAt: NOW - 3 * D,
  models: [{ symbol: 'BTCUSDT', role: 'challenger', createdAt: NOW - 2 * D, promotedAt: null }],
  ...o,
})

test('stats: live and paper per strategy, equity, journal checks', () => {
  const s = buildWeeklyStats(fixture())
  assert.deepEqual(s.live.map((l) => [l.strategy, l.n, l.wins, +l.sumR.toFixed(2), l.pnl]), [['f1', 3, 2, 1.6, 16]])
  const c2 = s.paper.find((p) => p.strategy === 'c2')!
  assert.deepEqual([c2.n, c2.n30, c2.beatsF1], [6, 25, true])
  assert.equal(s.paper.find((p) => p.strategy === 'ml')!.beatsF1, false)
  assert.equal(s.f1.refFrom, 'f1-30d')
  assert.equal(s.f1.n30, 15)
  assert.ok(Math.abs(s.f1.roll30! - 0.1) < 1e-9)
  assert.ok(Math.abs(s.equity.change! - 16) < 1e-9)
  assert.ok(Math.abs(s.equity.ddPct! - (1 - 5016 / 5100) * 100) < 1e-9)
  assert.deepEqual([s.errors.n, s.errors.prev], [1, 2])
  assert.deepEqual(s.vol && [s.vol.n, s.vol.min, s.vol.max], [2, 0.8, 1.2])
  assert.deepEqual([s.slippage.entries, s.slippage.unknown, s.slippage.avgBps], [2, 0, 3])
  assert.deepEqual([s.models.trained, s.models.challengers, s.models.promoted], [1, 1, 0])
})

test('rules: a healthy week is mostly good, and a paper strategy beating F1 is suggested', () => {
  const v = judge(buildWeeklyStats(fixture()))
  assert.ok(v.good.some((g) => /bot running/.test(g)))
  assert.ok(v.good.some((g) => /no halts/.test(g)))
  assert.ok(v.good.some((g) => /errors 1 \(down from 2\)/.test(g)))
  assert.ok(v.good.some((g) => /backup 3.0 days old/.test(g)))
  assert.ok(v.good.some((g) => /F1 last 30 trades avg \+0.10R: in line/.test(g)))
  assert.ok(v.good.some((g) => /vol sizing on 2 entries: ×0.80–×1.20/.test(g)))
  assert.deepEqual(v.bad, [])
  assert.equal(v.suggestions.length, 1)
  assert.match(v.suggestions[0], /C2 paper beat F1 for 25 trades \(\+0.40R vs \+0.11R\) — consider a live check/)
})

test('rules: every bad thing is flagged, suggestions are prioritised and capped at 5', () => {
  const s = buildWeeklyStats(
    fixture({
      heartbeat: NOW - 3 * H,
      risk: { halted: true, haltReason: 'daily loss limit: down 3.10% today' },
      controlEnabled: false,
      equity: { now: 4_000, weekStart: 4_600, peak: 5_000 },
      f1Recent: Array(50).fill(-0.5),
      backupAt: NOW - 9.5 * D,
      models: [],
      opened: [
        { strategy: 'f1', symbol: 'BTCUSDT', openedAt: NOW - D, slippageBps: null, planned: true, decision: null },
        { strategy: 'f1', symbol: 'ETHUSDT', openedAt: NOW - D, slippageBps: 25, planned: true, decision: null },
      ],
      events: [
        ...Array.from({ length: 9 }, (_, k) => ({ t: NOW - D - k * H, level: 'error', symbol: 'BTCUSDT', msg: `order rejected: margin ${k}` })),
        { t: NOW - 9 * D, level: 'error', symbol: 'BTCUSDT', msg: 'x' },
        { t: NOW - 9 * D, level: 'error', symbol: 'BTCUSDT', msg: 'y' },
        { t: NOW - D, level: 'warn', symbol: null, msg: 'entries halted — daily loss limit: down 3.10% today' },
        { t: NOW - D, level: 'warn', symbol: null, msg: 'strategy f1: live → probation — rolling 30 under p5' },
      ],
    }),
  )
  const v = judge(s)
  const has = (re: RegExp) => assert.ok(v.bad.some((b) => re.test(b)), 'missing bad: ' + re)
  has(/heartbeat is stale: 180 min/)
  has(/entries switched off/)
  has(/entries halted now: daily loss limit/)
  has(/1 halt\(s\) this week/)
  has(/strategy f1: live → probation/)
  has(/drawdown 20.0% from peak \(kill switch at 22.0%\)/)
  has(/9 errors \(up 4.5×; previous week 2\)/)
  has(/newest backup is 9 days old/)
  has(/model: no walk-forward/)
  has(/1 of 2 real entries have unknown slippage/)
  has(/average entry slippage 25.0 bps/)
  has(/F1 last 30 trades avg −0.50R: below its band/)
  assert.equal(v.suggestions.length, 5)
  assert.match(v.suggestions[0], /Bot silent for 180 min/)
  assert.ok(v.suggestions.some((x) => /Errors up 4.5× — look at "order rejected: margin #" \(9×\)/.test(x)))
  assert.ok(v.suggestions.some((x) => /No backup in 9 days — check the weekly backup step/.test(x)))
  assert.ok(!v.suggestions.some((x) => /unknown slippage/.test(x)), 'lowest priority dropped by the cap')
  const f1 = judge(buildWeeklyStats(fixture({ heartbeat: NOW, f1Recent: Array(50).fill(-0.5) }))).suggestions
  assert.ok(f1.some((x) => /F1 below its band for 50 trades \(avg −0.50R\) — review before any real money/.test(x)))
})

test('format: four sections, every message under the cap, split with a counter when long', () => {
  const msgs = formatWeekly(buildWeeklyStats(fixture()))
  assert.equal(msgs.length, 1)
  const m = msgs[0]
  for (const h of ['📊 **Week summary** 2026-12-13 → 2026-12-20 (UTC)', '📝 **Paper strategies**', '✅ **Good**', '⚠️ **Bad**', '💡 **Suggestions**']) assert.ok(m.includes(h), h)
  assert.match(m, /equity \$5016.00 · week \+\$16.00 \(\+0.32%\)/)
  assert.match(m, /F1: 3 real trades · win 67% · \+1.60R · avg \+0.53R · \+\$16.00/)
  assert.match(m, /open positions: BTCUSDT \(F1\)/)
  assert.match(m, /⭐ C2: 6 trades \+2.40R avg \+0.40R · 30d 25 avg \+0.40R — beat F1/)
  assert.ok(m.length <= 1760)

  // Many paper strategies and a long error: several messages, each within the cap.
  const many = fixture({
    strategies: Array.from({ length: 60 }, (_, k) => ({ id: 'x' + k, state: 'shadow', configured: 'shadow', eligible: false })),
    events: Array.from({ length: 6 }, (_, k) => ({ t: NOW - D, level: 'error', symbol: null, msg: 'E'.repeat(400) + k })),
  })
  const split = formatWeekly(buildWeeklyStats(many), 600)
  assert.ok(split.length > 1)
  split.forEach((x, k) => {
    assert.ok(x.length <= 600, `message ${k + 1} is ${x.length} chars`)
    assert.ok(x.endsWith(`(${k + 1}/${split.length})`))
  })
  assert.ok(split.join('\n').includes('💡 **Suggestions**'))
})

test('packMessages: sections kept whole when they fit, over-long lines cut', () => {
  assert.deepEqual(packMessages(['aaa', 'bbb'], 10), ['aaa\n\nbbb'])
  assert.deepEqual(packMessages(['aaaa', 'bbbbb'], 10), ['aaaa', 'bbbbb'])
  const p = packMessages(['x'.repeat(25)], 10)
  assert.ok(p.every((m) => m.length <= 10))
})

test('an empty database reads as unknowns, not a crash', () => {
  const s = buildWeeklyStats({
    now: NOW, maxDrawdown: 0.15, trades: [], opened: [], f1Recent: [], openPositions: [],
    equity: { now: null, weekStart: null, peak: null }, heartbeat: null, risk: null, controlEnabled: null,
    strategies: [], events: [], backupAt: null, models: [],
  })
  const v = judge(s)
  assert.ok(v.bad.includes('no heartbeat recorded'))
  assert.ok(v.bad.includes('no model backup found'))
  assert.match(formatWeekly(s)[0], /equity unknown[\s\S]*no live strategy/)
})

// ---- the loader, on the real schema --------------------------------------------------

async function freshDb() {
  const pg = new PGlite()
  await pg.exec('create role anon;')
  for (const f of ['002_bot.sql', '005_bot_learning.sql', '006_bot_journal.sql', '007_bot_trend.sql', '008_bot_strategies.sql', '012_bot_backups.sql'])
    await pg.exec(readFileSync(new URL('../sql/' + f, import.meta.url), 'utf8'))
  const q = (text: string, params?: unknown[]) => pg.query(text, params as never)
  return { db: { query: q, connect: async () => ({ query: q, release() {} }), end: async () => {} } as unknown as Db, pg }
}

test('gatherWeekly on the real schema: reads trades, state, events, backups and models, and writes nothing', async () => {
  const { db, pg } = await freshDb()
  const iso = (t: number) => new Date(t).toISOString()
  const trade = (strategy: string | null, mode: string, status: string, opened: number, closed: number | null, r: number | null, extra = '') =>
    pg.query(
      `insert into bot_trades (symbol, mode, venue, side, status, opened_at, closed_at, bar_time, entry, qty, sl, atr, risk_usd, r_multiple, pnl_usd, features, strategy, planned_entry, slippage_bps, decision)
       values ($1, $2, 'testnet', 1, $3, $4, $5, $4, 100, 1, 95, 2, 10, $6, $7, '{}', $8, 100, $9, $10)`,
      [extra || 'BTCUSDT', mode, status, iso(opened), closed == null ? null : iso(closed), r, r == null ? null : r * 10, strategy, status === 'open' ? null : 3, 'F1 · risk ×0.9 (vol sizing: forecast)'],
    )
  await trade('f1', 'trend', 'closed', NOW - 3 * D, NOW - 2 * D, 1.5, 'BTCUSDT')
  await trade(null, 'trend', 'closed', NOW - 5 * D, NOW - 4 * D, -1, 'ETHUSDT') // pre-008 row: F1's
  await trade('f1', 'trend', 'open', NOW - D, null, null, 'SOLUSDT')
  await trade('f1', 'trend', 'closed', NOW - 40 * D, NOW - 39 * D, 3, 'XRPUSDT') // older than 30 days
  for (let k = 0; k < 3; k++)
    await pg.query(
      `insert into bot_shadow_trades (symbol, side, status, bar_time, closed_at, entry, sl, atr, r_net, features, strategy) values ('BNBUSDT', 1, 'closed', $1, $2, 1, 0.9, 0.1, 0.5, '{}', 'c2')`,
      [iso(NOW - (k + 2) * D), iso(NOW - (k + 1) * D)],
    )
  await pg.query(`insert into bot_equity (t, equity) values ($1, 5000), ($2, 5200), ($3, 5100)`, [iso(NOW - 8 * D), iso(NOW - 4 * D), iso(NOW - H)])
  await pg.query(`insert into bot_state (key, value) values ('heartbeat', $1), ('risk', $2), ('strategy:f1', $3), ('strategy:c2', $4)`, [
    JSON.stringify({ t: NOW - 10 * 60_000 }),
    JSON.stringify({ halted: false, haltReason: '', peakEquity: 5300 }),
    JSON.stringify({ id: 'f1', state: 'live', configured: 'live' }),
    JSON.stringify({ id: 'c2', state: 'shadow', configured: 'shadow', eligible: true }),
  ])
  await pg.query(`insert into bot_events (t, level, symbol, msg) values ($1, 'error', 'BTCUSDT', 'tick failed'), ($2, 'error', null, 'old'), ($1, 'info', null, 'strategy c2: eligible — 30 shadow trades'), ($1, 'info', null, 'noise')`, [
    iso(NOW - D),
    iso(NOW - 10 * D),
  ])
  await pg.query(`insert into bot_backups (kind, label, taken_at, digest, payload) values ('models', 'weekly', $1, 'd', '{}')`, [iso(NOW - 2 * D)])
  await pg.query(
    `insert into bot_models (symbol, interval, created_at, trained_from, trained_to, cfg, metrics, gate_pass, model, role) values ('BTCUSDT', '4h', $1, $1, $1, '{}', '{}', true, '{}', 'challenger')`,
    [iso(NOW - D)],
  )
  const before = (await pg.query<{ n: number }>(`select (select count(*) from bot_state)::int + (select count(*) from bot_events)::int n`)).rows[0].n

  const s = await gatherWeekly(db, NOW, 0.22)
  assert.deepEqual(s.live.map((l) => [l.strategy, l.n, l.sumR, l.pnl]), [['f1', 2, 0.5, 5]])
  assert.deepEqual(s.paper.map((p) => [p.strategy, p.n, p.eligible]), [['c2', 3, true]])
  assert.deepEqual(s.openPositions, [{ symbol: 'SOLUSDT', strategy: 'f1' }])
  assert.deepEqual([s.equity.now, s.equity.change, s.equity.peak], [5100, 100, 5300])
  assert.ok(Math.abs(s.heartbeatAgeMin! - 10) < 1e-6)
  assert.deepEqual([s.errors.n, s.errors.prev], [1, 1])
  assert.deepEqual(s.transitions, ['c2: eligible — 30 shadow trades'])
  assert.ok(Math.abs(s.backupAgeDays! - 2) < 1e-9)
  assert.deepEqual([s.models.trained, s.models.challengers], [1, 1])
  assert.deepEqual([s.slippage.entries, s.slippage.unknown, s.slippage.avgBps], [3, 1, 3], 'opened this week: 2 closed + the open SOL trade (fill unseen)')
  assert.equal(s.vol?.n, 3)
  assert.deepEqual(s.f1.recentN, 3)
  const after = (await pg.query<{ n: number }>(`select (select count(*) from bot_state)::int + (select count(*) from bot_events)::int n`)).rows[0].n
  assert.equal(after, before, 'read-only')
  assert.ok(formatWeekly(s).every((m) => m.length <= 1760))
})
