// serverBot.ts: the loaders read /api/bot-summary first, fall back to the
// database only when the function is missing or failing, and stop asking
// altogether while the database is over quota.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const DB = 'https://abcd.supabase.co'
type Mod = typeof import('./serverBot')

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })

/** A fresh module (its caches and back-off marks start empty) with the database pair configured. */
async function fresh(): Promise<Mod> {
  vi.resetModules()
  vi.stubEnv('VITE_WHALE_DB_URL', DB)
  vi.stubEnv('VITE_WHALE_DB_KEY', 'eyJ.anon')
  return import('./serverBot')
}

const calls = (): string[] => (fetch as unknown as { mock: { calls: Array<[RequestInfo | URL]> } }).mock.calls.map((c) => String(c[0]))

beforeEach(() => {
  vi.useRealTimers()
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('serverBot via /api/bot-summary', () => {
  it('reads the bot view from the function, not the database', async () => {
    const m = await fresh()
    expect(m.SERVER_BOT).toBe(true)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/bot-summary?view=bot') return json({ view: 'bot', trades: [{ id: 1, symbol: 'BTCUSDT', side: 1, status: 'open', entry: 1 }], events: [{ id: 2, t: 'x', level: 'info', msg: 'hi' }] })
        throw new Error('unexpected ' + url)
      }),
    )
    const d = await m.loadBot()
    expect(d?.trades[0].id).toBe(1)
    expect(d?.events[0].msg).toBe('hi')
    // A compact row has no null fields: the reader sees undefined, which every `== null` check accepts.
    expect(d?.trades[0].closed_at).toBeUndefined()
    expect(calls()).toEqual(['/api/bot-summary?view=bot'])
    expect(calls().some((u) => u.startsWith(DB))).toBe(false)
  })

  it('falls back to the database when the function is missing (404) and remembers it', async () => {
    const m = await fresh()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('/api/bot-summary')) return new Response('not found', { status: 404 })
        if (url.startsWith(DB + '/rest/v1/bot_state?select=value&key=like.plan:*')) return json([{ value: { symbol: 'BTCUSDT', t: 2 } }, { value: { symbol: 'ETHUSDT', t: 5 } }])
        throw new Error('unexpected ' + url)
      }),
    )
    const plans = await m.loadPlans()
    expect(plans?.map((p) => p.symbol)).toEqual(['ETHUSDT', 'BTCUSDT'])
    expect(calls().filter((u) => u.startsWith('/api/bot-summary')).length).toBe(1)
    expect(calls().some((u) => u.startsWith(DB))).toBe(true)
    // The next loader goes straight to the database: no second 404 round trip.
    ;(fetch as unknown as { mockClear(): void }).mockClear()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith(DB + '/rest/v1/bot_state?select=value&key=like.strategy:*')) return json([{ value: { id: 'f1', state: 'live' } }])
        throw new Error('unexpected ' + url)
      }),
    )
    const strategies = await m.loadStrategies()
    expect(strategies?.[0]?.id).toBe('f1')
    expect(calls().some((u) => u.startsWith('/api/bot-summary'))).toBe(false)
  })

  it('falls back to the database when the function fails (5xx)', async () => {
    const m = await fresh()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('/api/bot-summary')) return new Response('{"error":"upstream"}', { status: 502 })
        if (url.startsWith(DB + '/rest/v1/bot_state?select=key,value&key=in.(report:daily,report:weekly)')) return json([])
        throw new Error('unexpected ' + url)
      }),
    )
    const r = await m.loadReports()
    expect(r).toEqual({ daily: [], weekly: null })
    expect(calls().some((u) => u.startsWith(DB))).toBe(true)
  })

  it('503 supabase_restricted: every loader shows the shared line and nothing is fetched for five minutes', async () => {
    const m = await fresh()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith('/api/bot-summary')) return json({ error: 'unavailable', reason: 'supabase_restricted' }, 503)
        throw new Error('database must not be asked: ' + url)
      }),
    )
    await expect(m.loadOutcomes()).rejects.toThrow(m.SERVICE_UNAVAILABLE)
    expect(m.serviceRestricted()).toBe(true)
    // The database was never tried.
    expect(calls().some((u) => u.startsWith(DB))).toBe(false)
    const before = calls().length
    await expect(m.loadJournal()).rejects.toBeInstanceOf(m.ServiceUnavailableError)
    await expect(m.loadStrategies()).rejects.toThrow(m.SERVICE_UNAVAILABLE)
    await expect(m.loadCalendarReactions(0, 1)).rejects.toThrow(m.SERVICE_UNAVAILABLE)
    expect(calls().length).toBe(before)
    expect(m.RESTRICTED_BACKOFF_MS).toBe(5 * 60_000)
    expect(m.serviceRestricted(Date.now() + m.RESTRICTED_BACKOFF_MS + 1)).toBe(false)
  })

  it('status view feeds the status bar and the account heartbeat', async () => {
    const m = await fresh()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/bot-summary?view=status') return json({ heartbeat: { t: Date.now() - 1000, mode: 'hybrid', venue: 'v' }, strategies: [{ id: 'f1', state: 'live' }], todayR: [1, -0.5] })
        if (url === '/api/bot-account') return json({ account: { t: 1, positions: [{}, {}] } })
        throw new Error('unexpected ' + url)
      }),
    )
    const s = await m.loadBotStatus()
    expect(s?.positions).toBe(2)
    expect(s?.live).toEqual(['f1'])
    expect(s?.todayN).toBe(2)
    expect(s?.health).toBe('ok')
    const a = await m.loadAccount()
    expect(a?.heartbeat?.mode).toBe('hybrid')
    // Both share one status read (REST_TTL_MS) and one account read each.
    expect(calls().filter((u) => u === '/api/bot-summary?view=status').length).toBe(1)
  })

  it('journal view rows build the journal; the limit is clamped to the function cap', async () => {
    const m = await fresh()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/bot-summary?view=journal&limit=500')
          return json({
            real: [{ id: 1, symbol: 'BTCUSDT', side: 1, status: 'closed', opened_at: '2026-12-01T00:00:00Z', entry: 1, sl: 0.9, tp: 1.2, r_multiple: 1.5, mode: 'explore', model_id: 7 }],
            shadow: [{ id: 2, symbol: 'ETHUSDT', side: -1, status: 'closed', bar_time: '2026-12-01T00:00:00Z', entry: 1, sl: 1.1, tp: 0.8, r_net: -1 }],
            models: [{ id: 7, version: 3 }],
          })
        throw new Error('unexpected ' + url)
      }),
    )
    const rows = await m.loadJournal(9999)
    expect(rows?.map((r) => r.key).sort()).toEqual(['r1', 's2'])
    expect(rows?.find((r) => r.key === 'r1')?.modelVersion).toBe(3)
  })
})

describe('serverBot pure shapes (shared by the function and the direct read)', () => {
  it('outcomesFrom clusters on the decision candle and tolerates compact rows', async () => {
    const m = await fresh()
    const out = m.outcomesFrom(
      [{ p_win: 0.6, r_multiple: 1, opened_at: '2026-12-01T04:00:00Z' }, { p_win: 0.5, opened_at: '2026-12-01T08:00:00Z' }],
      [{ p_cal: 0.55, r_net: -1, bar_time: '2026-12-01T00:00:00Z', exit_reason: 'sl' }],
    )
    expect(out.real.length).toBe(1)
    expect(out.real[0].exit).toBeNull()
    expect(out.real[0].bar).toBe(Date.parse('2026-12-01T00:00:00Z'))
    expect(out.shadow[0].bar).toBe(Date.parse('2026-12-01T00:00:00Z'))
  })

  it('newsIntelFrom maps events, reactions, context and trades', async () => {
    const m = await fresh()
    const d = m.newsIntelFrom({
      events: [{ event_time: '2026-12-01T13:30:00Z', category: 'cpi', title: 'CPI', source: 'bls', actual_num: 3.1, forecast_num: '3.0' }],
      reactions: [{ event_time: '2026-12-01T13:30:00Z', asset: 'BTCUSDT', horizon_min: 60, ret_pct: 0.5 }],
      context: [{ bar_time: '2026-12-01T12:00:00Z', regime: 'up-hi' }],
      real: [{ id: 1, mode: 'trend', symbol: 'BTCUSDT', side: 1, opened_at: '2026-12-01T16:00:00Z', r_multiple: 2 }],
      shadow: [{ id: 2, symbol: 'ETHUSDT', side: -1, bar_time: '2026-12-01T12:00:00Z', interval: '1h', r_net: -1 }],
      missing: ['econ_reactions'],
    }, 5)
    expect(d.now).toBe(5)
    expect(d.events[0]).toMatchObject({ category: 'cpi', actual: 3.1, forecast: 3, previous: null, impact: null })
    expect(d.reactions[0]).toMatchObject({ horizon: 60, ret: 0.5, z: null })
    expect(d.context[0].btcDir4h).toBeNull()
    expect(d.trades.map((t) => t.key)).toEqual(['s2', 'r1'])
    expect(d.trades[0].entryTime).toBe(Date.parse('2026-12-01T13:00:00Z'))
    expect(d.trades[1].strategy).toBe('f1')
    expect(d.missing).toEqual(['econ_reactions'])
  })

  it('readinessFrom parses the heartbeat, equity times and strategy bands', async () => {
    const m = await fresh()
    const r = m.readinessFrom(
      {
        trades: [],
        errors: [],
        stopEvents: [],
        equityTimes: ['2026-12-01T00:00:00Z'],
        state: [
          { key: 'heartbeat', value: { t: 123 } },
          { key: 'strategy:f1', value: JSON.stringify({ id: 'f1', state: 'live', bands: { roll30P5: -2, ddP95: 0.1 } }) },
        ],
      },
      999,
    )
    expect(r.now).toBe(999)
    expect(r.heartbeat).toBe(123)
    expect(r.equityTimes).toEqual([Date.parse('2026-12-01T00:00:00Z')])
    expect(r.strategies[0]).toMatchObject({ id: 'f1', bands: { roll30P5: -2, ddP95: 0.1 } })
  })

  it('direct fallback caps are 2 000 trade rows / 5 000 news rows', async () => {
    const m = await fresh()
    expect(m.DIRECT_CAPS).toEqual({ trades: 2000, news: 5000, equity: 5000 })
  })
})
