// GET /api/bot-summary?view=<name> → the rows one Self Learning / Neural card
// needs, read from the bot tables once and shared by every visitor.
//
// Before this, each open Neural tab read the bot tables itself with the anon
// key (features/selflearn/serverBot.ts): the trade journal with select=*,
// the metrics and ledger up to 20 000 rows, the news intelligence up to
// 50 000 — every 2–10 minutes, per visitor — which is what spent the free
// tier's 5 GB egress (HTTP 402 exceed_egress_quota). Here the same queries run
// server-side with the named columns only, numbers rounded, nulls dropped,
// and the answer is cached by Vercel's CDN (s-maxage, stale-while-revalidate)
// and an in-memory LRU, so the database is read about once per view per
// cache window however many people are looking.
//
// Env (server; the anon pair is the one the site is built with):
//   SUPABASE_SERVICE_ROLE_KEY   preferred when set (sees every table)
//   VITE_SUPABASE_ANON_KEY / VITE_WHALE_DB_KEY  the public anon key otherwise
//   SUPABASE_URL / VITE_SUPABASE_URL / VITE_WHALE_DB_URL  the project URL
// Without a URL and a key: 503 { error: 'not_configured' }.
// Supabase 402 (egress quota): 503 { reason: 'supabase_restricted' }.
//
// Views and their CDN TTL (seconds): status 30; bot, plans, strategies 60;
// journal, metrics, ledger, ontrack, readiness, newsintel, newsstudy,
// reports, equity, state 300. Shapes are the serverBot.ts loaders' raw
// inputs, so the client normalizers are unchanged.
import { appCors } from './_cors.mjs'
import { compactRows, createLru, etagOf, intParam, newAcc, queryOf, sendCached, sendFailure, supaConfig, supaGet, supaPages } from './_egress.mjs'

/** When the current strategy went live (serverBot.ts STRATEGY_SINCE). */
export const STRATEGY_SINCE = '2026-10-31T06:12:00.000Z'

/** bot_state keys the anon policy allows (radar-worker/sql/013_bot_private.sql) that a card reads whole. */
export const STATE_KEYS = ['context:latest', 'audit:latest', 'study:latest', 'news:study', 'ml:eval', 'report:daily', 'report:weekly']

/** Row caps: Supabase pages are 1000 rows; a journal/metrics read stops at 2000, a news read at 5000. */
export const CAPS = { journal: 500, trades: 2000, news: 5000, equity: 5000, models: 500 }

const JOURNAL_REAL = 'id,symbol,side,status,mode,strategy,opened_at,closed_at,bar_time,entry,planned_entry,sl,tp,exit,exit_reason,r_multiple,pnl_usd,fees_usd,p_win,p_raw,ev_r,regime,rr_net,cost_r,mae_r,mfe_r,bars_held,slippage_bps,model_id,model_version,interval,decision,notes,features'
const JOURNAL_SHADOW = 'id,symbol,side,status,strategy,created_at,bar_time,closed_at,entry,sl,tp,exit,exit_reason,r_net,p_cal,p_raw,ev_r,regime,rr_net,cost_r,mae_r,mfe_r,bars_held,model_id,model_version,interval,decision,reject_reason,features'
const MODELS = 'id,symbol,interval,version,role,created_at,promoted_at,gate_pass,holdout'

const iso = (ms) => new Date(ms).toISOString()
const values = (rows) => (Array.isArray(rows) ? rows.map((r) => r && r.value).filter((v) => v != null) : [])
/** Newest-first pages, so a cap keeps the recent rows, handed back oldest-first as the readers expect. */
const recent = async (cfg, path, acc, cap) => compactRows((await supaPages(cfg, path, acc, cap)).reverse())
/** The same cap, kept newest-first (what the metrics reader expects). */
const newest = async (cfg, path, acc, cap) => compactRows(await supaPages(cfg, path, acc, cap))

/**
 * Each view: its TTL (seconds at the CDN; stale-while-revalidate is 4× that
 * or at least 120 s) and how to build it from the database.
 */
export const VIEWS = {
  status: {
    ttl: 30,
    async build(cfg, acc, q, now) {
      const day = iso(now - (now % 86_400_000))
      const [state, today] = await Promise.all([
        supaGet(cfg, 'bot_state?select=key,value&or=(key.eq.heartbeat,key.like.strategy:*)', acc),
        supaGet(cfg, `bot_trades?select=r_multiple&status=eq.closed&closed_at=gte.${day}&limit=1000`, acc),
      ])
      const rows = Array.isArray(state) ? state : []
      return {
        heartbeat: rows.find((r) => r.key === 'heartbeat')?.value ?? null,
        strategies: values(rows.filter((r) => String(r.key).startsWith('strategy:'))),
        todayR: (Array.isArray(today) ? today : []).filter((x) => x && x.r_multiple != null).map((x) => Number(x.r_multiple)).filter(Number.isFinite),
      }
    },
  },
  bot: {
    ttl: 60,
    async build(cfg, acc) {
      const [trades, events] = await Promise.all([
        supaGet(cfg, 'bot_trades?select=id,symbol,side,status,opened_at,closed_at,entry,exit,sl,tp,exit_reason,pnl_usd,r_multiple,p_win,mode&order=opened_at.desc&limit=100', acc),
        supaGet(cfg, 'bot_events?select=id,t,symbol,level,msg&order=t.desc&limit=40', acc),
      ])
      return { trades: compactRows(trades), events: compactRows(events) }
    },
  },
  plans: {
    ttl: 60,
    async build(cfg, acc) {
      return { plans: values(await supaGet(cfg, 'bot_state?select=value&key=like.plan:*', acc)) }
    },
  },
  strategies: {
    ttl: 60,
    async build(cfg, acc) {
      return { strategies: values(await supaGet(cfg, 'bot_state?select=value&key=like.strategy:*', acc)) }
    },
  },
  state: {
    ttl: 300,
    async build(cfg, acc, q) {
      const key = String(q.key || '')
      if (!STATE_KEYS.includes(key)) throw Object.assign(new Error('bad key'), { status: 400 })
      const rows = await supaGet(cfg, 'bot_state?select=value&key=eq.' + encodeURIComponent(key), acc)
      return { key, value: Array.isArray(rows) && rows.length ? rows[0].value : null }
    },
  },
  reports: {
    ttl: 300,
    async build(cfg, acc) {
      const rows = await supaGet(cfg, 'bot_state?select=key,value&key=in.(report:daily,report:weekly)', acc)
      const get = (k) => (Array.isArray(rows) ? rows.find((r) => r.key === k)?.value ?? null : null)
      return { daily: get('report:daily'), weekly: get('report:weekly') }
    },
  },
  newsstudy: {
    ttl: 300,
    async build(cfg, acc) {
      const [rows, signals] = await Promise.all([
        supaGet(cfg, 'bot_state?select=value&key=eq.news:study', acc),
        supaGet(cfg, 'news_signals?select=event_time,asset,category,side,reason,z60,net_pct&order=event_time.desc&limit=60', acc).catch(() => []),
      ])
      return { study: Array.isArray(rows) && rows.length ? rows[0].value : null, signals: compactRows(signals) }
    },
  },
  journal: {
    ttl: 300,
    async build(cfg, acc, q) {
      const limit = intParam(q.limit, CAPS.journal, 50, CAPS.journal)
      const [real, shadow, models] = await Promise.all([
        supaGet(cfg, `bot_trades?select=${JOURNAL_REAL}&order=opened_at.desc&limit=${limit}`, acc),
        supaGet(cfg, `bot_shadow_trades?select=${JOURNAL_SHADOW}&order=bar_time.desc&limit=${limit}`, acc),
        supaGet(cfg, 'bot_models?select=id,version&order=id.desc&limit=1000', acc).catch(() => []),
      ])
      return { real: compactRows(real), shadow: compactRows(shadow), models: compactRows(models) }
    },
  },
  metrics: {
    ttl: 300,
    async build(cfg, acc) {
      const [real, shadow, models] = await Promise.all([
        newest(cfg, 'bot_trades?select=id,symbol,status,mode,strategy,opened_at,closed_at,exit_reason,r_multiple,p_win,p_raw,ev_r,bars_held,mae_r,mfe_r&status=eq.closed&order=closed_at.desc,id.desc', acc, CAPS.trades),
        newest(cfg, 'bot_shadow_trades?select=id,symbol,status,strategy,bar_time,closed_at,exit_reason,r_gross,r_net,p_cal,p_raw,ev_r,bars_held,mae_r,mfe_r&status=eq.closed&order=closed_at.desc,id.desc', acc, CAPS.trades),
        supaGet(cfg, `bot_models?select=${MODELS}&order=id.desc&limit=${CAPS.models}`, acc).catch(() => []),
      ])
      return { real, shadow, models: compactRows(models) }
    },
  },
  ledger: {
    ttl: 300,
    async build(cfg, acc) {
      const [real, shadow] = await Promise.all([
        recent(cfg, `bot_trades?select=id,symbol,mode,strategy,side,entry,exit,sl,initial_sl,planned_sl,bar_time,opened_at,closed_at,exit_reason,r_multiple,fees_usd,risk_usd,slippage_bps&status=eq.closed&opened_at=gte.${STRATEGY_SINCE}&order=id.desc`, acc, CAPS.trades),
        recent(cfg, `bot_shadow_trades?select=id,symbol,strategy,side,entry,exit,sl,interval,bar_time,closed_at,exit_reason,r_net&status=eq.closed&bar_time=gte.${STRATEGY_SINCE}&order=id.desc`, acc, CAPS.trades),
      ])
      return { real, shadow }
    },
  },
  ontrack: {
    ttl: 300,
    async build(cfg, acc) {
      const [real, shadow] = await Promise.all([
        supaGet(cfg, `bot_trades?select=p_win,r_multiple,opened_at,exit_reason&status=eq.closed&p_win=not.is.null&opened_at=gte.${STRATEGY_SINCE}&order=opened_at.desc&limit=1000`, acc),
        supaGet(cfg, `bot_shadow_trades?select=p_cal,r_net,bar_time,exit_reason&status=eq.closed&p_cal=not.is.null&bar_time=gte.${STRATEGY_SINCE}&order=bar_time.desc&limit=1000`, acc),
      ])
      return { real: compactRows(real), shadow: compactRows(shadow) }
    },
  },
  readiness: {
    ttl: 300,
    async build(cfg, acc, q, now) {
      const ev = 'bot_events?select=t,symbol,level,msg&level=eq.error'
      const [trades, errors, stopEvents, equity, state] = await Promise.all([
        recent(cfg, 'bot_trades?select=strategy,status,opened_at,closed_at,r_multiple,slippage_bps,sl_algo_id&strategy=not.is.null&order=opened_at.desc', acc, CAPS.trades),
        supaGet(cfg, `${ev}&t=gte.${iso(now - 7 * 86_400_000)}&order=t.desc&limit=1000`, acc),
        supaGet(cfg, `${ev}&msg=ilike.${encodeURIComponent('*stop could not be placed*')}&order=t.desc&limit=1000`, acc),
        supaGet(cfg, `bot_equity?select=t&t=gte.${iso(now - 15 * 86_400_000)}&order=t.asc&limit=1000`, acc),
        supaGet(cfg, 'bot_state?select=key,value&or=(key.eq.heartbeat,key.like.strategy:*)', acc),
      ])
      return { now, trades, errors: compactRows(errors), stopEvents: compactRows(stopEvents), equityTimes: (Array.isArray(equity) ? equity : []).map((r) => r.t), state: Array.isArray(state) ? state : [] }
    },
  },
  newsintel: {
    ttl: 300,
    async build(cfg, acc, q) {
      const cats = String(q.cats || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^[A-Za-z0-9_-]+$/.test(s))
      const missing = []
      const soft = (name, p) => p.catch(() => (missing.push(name), []))
      const [events, reactions, context, real, shadow] = await Promise.all([
        soft('econ_events', recent(cfg, `econ_events?select=category,title,source,impact,event_time,unit,forecast_num,actual_num,previous_num,revised_previous_num,surprise,decision&country=eq.USD${cats.length ? '&category=in.(' + cats.join(',') + ')' : ''}&order=event_time.desc`, acc, CAPS.news)),
        soft('econ_reactions', recent(cfg, 'econ_reactions?select=event_time,asset,horizon_min,ret_pct,z,range_pct&order=event_time.desc', acc, CAPS.news)),
        soft('market_context', recent(cfg, 'market_context?select=bar_time,regime,btc_dir_4h&order=bar_time.desc', acc, CAPS.news)),
        recent(cfg, 'bot_trades?select=id,strategy,mode,symbol,side,opened_at,r_multiple&status=eq.closed&order=id.desc', acc, CAPS.trades),
        recent(cfg, 'bot_shadow_trades?select=id,strategy,symbol,side,bar_time,interval,r_net&status=eq.closed&order=id.desc', acc, CAPS.trades),
      ])
      return { events, reactions, context, real, shadow, missing }
    },
  },
  equity: {
    ttl: 300,
    async build(cfg, acc) {
      return { equity: await recent(cfg, 'bot_equity?select=t,equity&order=t.desc', acc, CAPS.equity) }
    },
  },
}

const lru = createLru({ max: 32 })
/**
 * The history views (TTL 300 s at the CDN) stay in the instance's memory for
 * 15 min: a CDN revalidation every 5 min then costs no database read on a
 * warm instance, so even one open tab reads each table about 4× an hour.
 * The rows change once per 4h bar; the status / bot / plans views keep their
 * own short TTL.
 */
export const LRU_HISTORY_MS = 15 * 60_000
/** Test hook: forgets every cached view. */
export const clearCache = () => lru.clear()

/** The cache key: the view plus the parameters that change its answer. */
export function cacheKey(view, q) {
  const extra = ['key', 'limit', 'cats'].filter((k) => q[k] != null && q[k] !== '').map((k) => k + '=' + String(q[k]))
  return view + (extra.length ? '?' + extra.join('&') : '')
}

export default async function handler(req, res) {
  if (appCors(req, res)) return
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.end()
    return
  }
  const q = queryOf(req)
  const view = String(q.view || '')
  const spec = VIEWS[view]
  res.setHeader('x-content-type-options', 'nosniff')
  if (!spec) {
    res.setHeader('cache-control', 'no-store')
    res.statusCode = 400
    res.end(JSON.stringify({ error: 'bad_view', views: Object.keys(VIEWS) }))
    return
  }
  const cfg = supaConfig()
  if (!cfg) {
    res.setHeader('cache-control', 'no-store')
    res.statusCode = 503
    res.end(JSON.stringify({ error: 'not_configured', message: 'The bot records are not configured on this deployment.' }))
    return
  }
  const route = 'bot-summary/' + view
  const ttl = spec.ttl
  const swr = Math.max(120, ttl * 4)
  try {
    const entry = await lru.once(cacheKey(view, q), ttl >= 300 ? LRU_HISTORY_MS : ttl * 1000, async () => {
      const acc = newAcc()
      const data = await spec.build(cfg, acc, q, Date.now())
      const body = JSON.stringify({ view, t: Date.now(), ...data })
      return { body, etag: etagOf(body), bytes: acc.bytes, requests: acc.requests }
    })
    sendCached(req, res, entry, { route, ttl, swr })
  } catch (e) {
    if (e && e.status === 400) {
      res.setHeader('cache-control', 'no-store')
      res.statusCode = 400
      res.end(JSON.stringify({ error: 'bad_request' }))
      return
    }
    sendFailure(res, e, route)
  }
}
