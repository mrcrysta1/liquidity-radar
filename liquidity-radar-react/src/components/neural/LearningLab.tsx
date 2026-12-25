// The Self Learning tab: the server bot's status bar, then sub-tabs — Overview
// (Binance Demo account and activity, planned trades, daily report),
// Strategies (health, ledger, audit, readiness), Market & News (context, news
// intelligence), Model (on track, metrics, calibration study), Journal, and the
// in-browser paper engine (controls, models, performance, log, records,
// backtest lab). Only the open sub-tab is mounted, so only its cards load.
import { useState } from 'react'
import { pfmt, timeAgo } from '../../utils/format'
import { usePolled } from '../common/usePolled'
import { STRATS, stats } from '../../features/selflearn/strategy'
import type { StratId } from '../../features/selflearn/strategy'
import {
  clearRecords,
  closeTrade,
  minEVFor,
  proven,
  retrainAll,
  runBt,
  setConfig,
  trainModel,
} from '../../features/selflearn/engine'
import type { SLEventKind, SLModel, SLTrade } from '../../features/selflearn/engine'
import { useSL } from '../../features/selflearn/useSL'
import { SL_MARKETS, badgeSym, marketLabel, perpPrice } from '../../features/selflearn/perp'
import { SERVER_BOT, loadBot } from '../../features/selflearn/serverBot'
import { BinanceAccount } from './BinanceAccount'
import { OnTrackPanel } from './OnTrack'
import { PlannedTrades } from './PlannedTrades'
import { StrategiesCard } from './StrategiesCard'
import { StrategyLedgerCard } from './StrategyLedger'
import { StrategyAuditCard } from './StrategyAudit'
import { MarketContextCard } from './MarketContext'
import { NewsIntelCard } from './NewsIntel'
import { NewsStudyCard } from './NewsStudy'
import { StrategyStudyCard } from './StrategyStudy'
import { MlEvalCard } from './MlEvalCard'
import { BotReportsCard } from './BotReports'
import { BotStatusBar } from './BotStatusBar'
import { TrackRecordCard } from './TrackRecord'
import { TRACK_HASH } from '../../features/selflearn/trackRecord'
import './mobileTables.css'
import { ReadinessCard } from './ReadinessCard'
import { ModelMetricsCard } from './ModelMetricsCard'
import { TradeJournal } from './TradeJournal'
import type { BotEvent, BotTrade } from '../../features/selflearn/serverBot'
import { useTick } from '../useTick'
import { CoinPicker } from '../chart/CoinPicker'
import { Guard } from '../ErrorBoundary'
import { CoinBadge, EquityCurve, Ico, NnCard } from './parts'
import { NI } from './icons'
import { DashHead } from '../DashHead'
import { Empty } from '../common/State'

const LAB = ['selflearn']
const short = marketLabel
const dt = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const ago = (t: number, now: number) => timeAgo(t, now, 'minutes')
const sgn = (v: number, d = 2, u = '') => (v >= 0 ? '+' : '') + v.toFixed(d) + u

// ---- header & controls ----------------------------------------------------------

function LabHead() {
  const sl = useSL()
  const toggleStrat = (s: StratId) => {
    const on = sl.config.strats.includes(s)
    const next = on ? sl.config.strats.filter((x) => x !== s) : [...sl.config.strats, s]
    if (next.length) setConfig({ strats: next })
  }
  // The page heading is the shared DashHead at the top of LearningLab (the
  // big Brain lives on the Neural Net tab); this card keeps the controls
  // under the same card header every other card uses.
  const status = sl.status === 'running' ? 'Engine running' : sl.status === 'warming' ? 'Engine warming up' : 'Engine idle'
  return (
    <header className="card nn-card lab-head">
      <div className="sec-head">
        <h3 className="sec-title"><span className="nn-ico"><Ico d={NI.cpu} size={16} /></span>Learning engine</h3>
        <span className="badge b-cyan">{status}{sl.busy ? ` · training ${sl.busy}` : ''}</span>
      </div>
      <div className="lab-ctl">
        <button type="button" className={'lab-tog' + (sl.config.auto ? ' on' : '')} onClick={() => setConfig({ auto: !sl.config.auto })}>
          <Ico d={sl.config.auto ? NI.pause : NI.play} size={14} /> {sl.config.auto ? 'Auto trading ON' : 'Auto trading paused'}
        </button>
        <button type="button" className={'lab-tog' + (sl.config.provenOnly ? ' on' : '')} onClick={() => setConfig({ provenOnly: !sl.config.provenOnly })}
          title="When on, only models that made money on history they never saw may open trades">
          <Ico d={NI.shield} size={14} /> {sl.config.provenOnly ? 'Proven models only' : 'All models trade'}
        </button>
        <label className="lab-sel">Leverage
          <select value={sl.config.leverage} onChange={(e) => setConfig({ leverage: Number(e.target.value) })}>
            {[1, 2, 3, 5, 10, 20, 25, 50].map((v) => <option key={v} value={v}>{v}x</option>)}
          </select>
        </label>
        <button type="button" className="lab-btn" onClick={retrainAll} disabled={!!sl.busy}><Ico d={NI.refresh} size={14} /> Retrain all</button>
      </div>
      <div className="lab-chips">
        <small>Markets</small>
        <span className="lab-fixed" title="BTCUSDT and XAUUSDT perpetuals on Binance futures; XAUUSDT follows spot gold (XAUUSD)">BTCUSDT.P · Gold XAUUSD (XAUUSDT.P)</span>
        <small>Styles</small>
        {(Object.keys(STRATS) as StratId[]).map((k) => (
          <button key={k} type="button" className={sl.config.strats.includes(k) ? 'on' : ''} onClick={() => toggleStrat(k)} title={STRATS[k].blurb}>
            {STRATS[k].label}
          </button>
        ))}
      </div>
    </header>
  )
}

// ---- models ---------------------------------------------------------------------

function ModelCard({ m, open, now }: { m: SLModel; open?: SLTrade; now: number }) {
  const st = STRATS[m.strat]
  const l = m.last
  const ok = proven(m)
  return (
    <div className={'lab-model' + (ok ? ' proven' : '')}>
      <div className="lab-mh">
        <CoinBadge sym={badgeSym(m.sym)} size={26} />
        <b>{short(m.sym)} · {st.label}</b>
        <span className={'lab-badge ' + (ok ? 'g' : 'a')}>{ok ? 'Edge proven' : 'Learning'}</span>
      </div>
      <small className="lab-mm">v{m.version} · trained {ago(m.trainedAt, now)} on {m.rows.toLocaleString()} {st.tf} bars · {m.updates} live updates</small>
      <div className="lab-mk">
        <span><small>Unseen test</small><b>{m.holdout.n} trades</b></span>
        <span><small>Win rate</small><b>{m.holdout.n ? Math.round(m.holdout.winRate * 100) + '%' : '—'}</b></span>
        <span><small>Avg R</small><b className={m.holdout.n ? (m.holdout.avgR >= 0 ? 'up' : 'dn') : ''}>{m.holdout.n ? sgn(m.holdout.avgR) : '—'}</b></span>
      </div>
      {l ? (
        <div className="lab-read">
          <span className={l.evLong > l.evShort ? 'lead' : ''}><small>Long</small><b>{Math.round(l.pLong * 100)}%</b><i className={l.evLong >= 0 ? 'up' : 'dn'}>EV {sgn(l.evLong)}R</i></span>
          <span className={l.evShort > l.evLong ? 'lead' : ''}><small>Short</small><b>{Math.round(l.pShort * 100)}%</b><i className={l.evShort >= 0 ? 'up' : 'dn'}>EV {sgn(l.evShort)}R</i></span>
          <span><small>Bar to trade</small><b>{minEVFor(m.key).toFixed(2)}R</b><i>read {ago(l.at, now)}</i></span>
        </div>
      ) : <Empty as="p" className="nn-empty">First read on the next closed {st.tf} bar.</Empty>}
      {open && (
        <div className={'lab-open ' + (open.side === 1 ? 'g' : 'r')}>
          <b>{open.side === 1 ? 'LONG' : 'SHORT'} open</b>
          <span>entry {pfmt(open.entry)} · SL {pfmt(open.sl)} · TP {pfmt(open.tp)}</span>
          <button type="button" onClick={() => closeTrade(open.id)}>Close</button>
        </div>
      )}
      <button type="button" className="lab-mini" onClick={() => void trainModel(m.sym, m.strat, 'Manual retrain')}><Ico d={NI.refresh} size={12} /> Retrain</button>
    </div>
  )
}

function Models() {
  const now = useTick(10000, LAB)
  const sl = useSL()
  const keys = sl.config.symbols.flatMap((s) => sl.config.strats.map((k) => s + '|' + k))
  return (
    <NnCard title="Models" icon={NI.cpu} className="lab-models" right={<span className="nn-chip">{keys.length} market × style pairs · long + short each</span>}>
      <div className="lab-mgrid">
        {keys.map((k) => {
          const m = sl.models[k]
          if (!m) return <div key={k} className="lab-model pending"><b>{short(k.split('|')[0])} · {STRATS[k.split('|')[1] as StratId].label}</b><Empty as="p" className="nn-empty">{sl.busy ? 'Queued for training…' : 'Trains on the next scan.'}</Empty></div>
          return <ModelCard key={k} m={m} now={now} open={sl.trades.find((t) => t.closedAt == null && t.sym === m.sym && t.strat === m.strat)} />
        })}
      </div>
    </NnCard>
  )
}

// ---- performance ------------------------------------------------------------------

function Performance() {
  const sl = useSL()
  const closed = sl.trades.filter((t) => t.r != null).sort((a, b) => (a.closedAt as number) - (b.closedAt as number))
  const all = stats(closed.map((t) => ({ r: t.r as number, side: t.side })), sl.config.riskPct)
  const by = (f: (t: SLTrade) => boolean) => stats(closed.filter(f).map((t) => ({ r: t.r as number, side: t.side })))
  const groups: Array<[string, ReturnType<typeof stats>]> = [
    ['Scalp', by((t) => t.strat === 'scalp')],
    ['Swing', by((t) => t.strat === 'swing')],
    ['Long', by((t) => t.side === 1)],
    ['Short', by((t) => t.side === -1)],
  ]
  return (
    <NnCard title="Performance · every closed trade" icon={NI.trend} className="lab-perf">
      <div className="nn-kpis">
        <span><small>Trades</small><b>{all.n}</b></span>
        <span><small>Win rate</small><b>{all.n ? (all.winRate * 100).toFixed(1) + '%' : '—'}</b></span>
        <span><small>Avg R</small><b className={all.avgR >= 0 ? 'up' : 'dn'}>{all.n ? sgn(all.avgR) + 'R' : '—'}</b></span>
        <span><small>Total R</small><b className={all.totalR >= 0 ? 'up' : 'dn'}>{all.n ? sgn(all.totalR, 1) + 'R' : '—'}</b></span>
        <span><small>Profit factor</small><b>{all.n ? (isFinite(all.profitFactor) ? all.profitFactor.toFixed(2) : '∞') : '—'}</b></span>
        <span><small>Max drawdown</small><b className="dn">{all.n ? (all.maxDD * 100).toFixed(1) + '%' : '—'}</b></span>
      </div>
      <EquityCurve equity={all.equity} height={140} />
      <div className="lab-split">
        {groups.map(([l, s]) => (
          <span key={l}><small>{l}</small><b>{s.n} trades</b><i className={s.avgR >= 0 ? 'up' : 'dn'}>{s.n ? `${Math.round(s.winRate * 100)}% · ${sgn(s.avgR)}R` : '—'}</i></span>
        ))}
      </div>
      <p className="nn-note">Equity risks {sl.config.riskPct}% of the account per trade, compounded. R = result in multiples of the risk taken, after fees.</p>
    </NnCard>
  )
}

// ---- records ------------------------------------------------------------------------

function csv(rows: SLTrade[]): string {
  const head = ['opened', 'closed', 'market', 'style', 'side', 'setup', 'entry', 'sl', 'tp', 'exit', 'reason', 'r', 'pnl_pct', 'p_win', 'ev_r', 'model_v', 'note']
  const q = (v: unknown) => (v == null ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v))
  return [head.join(',')]
    .concat(
      rows.map((t) =>
        [new Date(t.openedAt).toISOString(), t.closedAt ? new Date(t.closedAt).toISOString() : '', t.sym, t.strat, t.side === 1 ? 'long' : 'short',
          t.setup, t.entry, t.sl, t.tp, t.exit ?? '', t.reason ?? 'open', t.r?.toFixed(3) ?? '', t.pnlPct?.toFixed(3) ?? '', t.p.toFixed(3), t.ev.toFixed(3), t.model, t.note]
          .map(q)
          .join(','),
      ),
    )
    .join('\n')
}

function download(name: string, text: string, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Records() {
  useTick(3000, LAB)
  const sl = useSL()
  const [f, setF] = useState({ state: 'all', strat: 'all', side: 'all', sym: 'all' })
  const [page, setPage] = useState(0)
  const syms = Array.from(new Set(sl.trades.map((t) => t.sym)))
  const rows = sl.trades
    .filter((t) => f.state === 'all' || (f.state === 'open' ? t.closedAt == null : t.closedAt != null))
    .filter((t) => f.strat === 'all' || t.strat === f.strat)
    .filter((t) => f.side === 'all' || String(t.side) === f.side)
    .filter((t) => f.sym === 'all' || t.sym === f.sym)
    .sort((a, b) => b.openedAt - a.openedAt)
  const PER = 15
  const pages = Math.max(1, Math.ceil(rows.length / PER))
  const view = rows.slice(page * PER, page * PER + PER)
  const sel = (k: keyof typeof f, opts: Array<[string, string]>) => (
    <select value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setPage(0) }} aria-label={k}>
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
  return (
    <NnCard title="Trade Records" icon={NI.list} className="lab-rec" id="labRecords"
      right={
        <span className="lab-acts">
          <button type="button" onClick={() => download('self-learning-trades.csv', csv(rows), 'text/csv')}><Ico d={NI.download} size={13} /> CSV</button>
          <button type="button" onClick={() => download('self-learning.json', JSON.stringify({ trades: sl.trades, log: sl.events, config: sl.config }, null, 1), 'application/json')}><Ico d={NI.download} size={13} /> JSON</button>
          <button type="button" className="dn" onClick={() => { if (confirm('Clear all closed trades and the learning log? Models are kept.')) clearRecords() }}><Ico d={NI.trash} size={13} /> Clear</button>
        </span>
      }>
      <div className="lab-filters">
        {sel('state', [['all', 'All trades'], ['open', 'Open'], ['closed', 'Closed']])}
        {sel('strat', [['all', 'All styles'], ['scalp', 'Scalp'], ['swing', 'Swing']])}
        {sel('side', [['all', 'Long & short'], ['1', 'Long'], ['-1', 'Short']])}
        {sel('sym', [['all', 'All markets'], ...syms.map((s): [string, string] => [s, short(s)])])}
        <small>{rows.length} trades</small>
      </div>
      <div className="nn-tbl">
        <table className="lab-table">
          <thead>
            <tr><th>Opened</th><th>Market</th><th>Side</th><th>Setup</th><th>Entry</th><th>Stop</th><th>Target</th><th>Exit</th><th>Result</th><th>P/L ({sl.config.leverage}x)</th><th>Chance</th><th>Learned</th><th /></tr>
          </thead>
          <tbody>
            {view.map((t) => {
              const open = t.closedAt == null
              const px = perpPrice(t.sym)
              const live = open && px ? t.side * (px / t.entry - 1) * 100 : null
              const p = open ? live : t.pnlPct
              return (
                <tr key={t.id}>
                  <td>{dt(t.openedAt)}</td>
                  <td><b>{short(t.sym)}</b><small>{STRATS[t.strat].label} · v{t.model}</small></td>
                  <td className={t.side === 1 ? 'up' : 'dn'}>{t.side === 1 ? 'Long' : 'Short'}</td>
                  <td title={t.note}>{t.setup}</td>
                  <td>{pfmt(t.entry)}</td>
                  <td className="dn">{pfmt(t.sl)}</td>
                  <td className="up">{pfmt(t.tp)}</td>
                  <td>{t.exit != null ? pfmt(t.exit) : open ? <i className="a">open</i> : '—'}<small>{t.reason && t.reason !== 'manual' ? { tp: 'target', sl: 'stop', time: 'time' }[t.reason] : t.reason ?? ''}</small></td>
                  <td className={open ? 'a' : (t.r ?? 0) > 0 ? 'up' : 'dn'}>{open ? '—' : sgn(t.r ?? 0) + 'R'}</td>
                  <td className={(p ?? 0) >= 0 ? 'up' : 'dn'}>{p == null ? '—' : sgn(p * sl.config.leverage, 1, '%')}</td>
                  <td>{Math.round(t.p * 100)}%<small>EV {sgn(t.ev)}R</small></td>
                  <td>{t.learned ? `${(t.learned.before * 100).toFixed(0)}→${(t.learned.after * 100).toFixed(0)}%` : open ? '' : '—'}</td>
                  <td>{open && <button type="button" className="lab-mini" onClick={() => closeTrade(t.id)}>Close</button>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <Empty as="p" className="nn-empty">No trades match. Records are kept in this browser, up to the last 600.</Empty>}
      </div>
      {pages > 1 && (
        <div className="lab-pager">
          <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>‹</button>
          <span>{page + 1} / {pages}</span>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>›</button>
        </div>
      )}
    </NnCard>
  )
}

// ---- backtest lab ---------------------------------------------------------------------

function BacktestLab() {
  const sl = useSL()
  const [o, setO] = useState({
    sym: 'BTCUSDT',
    strat: 'swing' as StratId,
    bars: 3000,
    minEV: STRATS.swing.minEV,
    online: true,
    trainFrac: 0.5,
    riskPct: 1,
    tpM: STRATS.swing.tpM,
    slM: STRATS.swing.slM,
    maxHold: STRATS.swing.maxHold,
    trend: true,
  })
  const setStrat = (k: StratId) => setO({ ...o, strat: k, minEV: STRATS[k].minEV, tpM: STRATS[k].tpM, slM: STRATS[k].slM, maxHold: STRATS[k].maxHold, trend: STRATS[k].trend })
  const r = sl.bt.result
  const s = r?.stats
  const [page, setPage] = useState(0)
  const PER = 12
  const trades = r ? r.trades.slice().reverse() : []
  const num = (k: 'bars' | 'minEV' | 'trainFrac' | 'riskPct' | 'tpM' | 'slM' | 'maxHold', label: string, step: number, min: number, max: number) => (
    <label>{label}<input type="number" value={o[k]} step={step} min={min} max={max} onChange={(e) => setO({ ...o, [k]: Number(e.target.value) })} /></label>
  )
  return (
    <NnCard title="Backtest Lab" icon={NI.flask} className="lab-bt" id="labBacktest">
      <div className="lab-btf">
        <div className="lab-fld">Market<CoinPicker value={o.sym} markets={SL_MARKETS} onPick={(sym) => setO({ ...o, sym })} tabs={['selflearn']} compact label="Backtest market" /></div>
        <label>Style<select value={o.strat} onChange={(e) => setStrat(e.target.value as StratId)}>{(Object.keys(STRATS) as StratId[]).map((k) => <option key={k} value={k}>{STRATS[k].label} · {STRATS[k].tf}</option>)}</select></label>
        {num('bars', 'Bars', 500, 600, 6000)}
        {num('trainFrac', 'Train share', 0.05, 0.3, 0.8)}
        {num('slM', 'Stop × ATR', 0.25, 0.5, 5)}
        {num('tpM', 'Target × ATR', 0.25, 0.5, 10)}
        {num('maxHold', 'Max bars held', 1, 4, 200)}
        {num('minEV', 'Min EV (R)', 0.05, -0.5, 1)}
        {num('riskPct', 'Risk % / trade', 0.25, 0.25, 5)}
        <label className="lab-chk"><input type="checkbox" checked={o.online} onChange={(e) => setO({ ...o, online: e.target.checked })} /> Learn from each trade</label>
        <label className="lab-chk"><input type="checkbox" checked={o.trend} onChange={(e) => setO({ ...o, trend: e.target.checked })} /> With the trend only</label>
        <button type="button" className="nn-btn" disabled={sl.bt.running} onClick={() => { setPage(0); void runBt(o) }}>
          <Ico d={NI.play} size={14} /> {sl.bt.running ? 'Running…' : 'Run backtest'}
        </button>
      </div>
      {sl.bt.error && <p className="nn-err">{sl.bt.error}</p>}
      {r && s ? (
        <>
          <p className="nn-btp-t">
            {short(r.opts.sym)} · {r.st.label} ({r.st.tf}) · {dt(r.from)} → {dt(r.to)} · trained on {r.trainBars.toLocaleString()} bars, traded {r.testBars.toLocaleString()} it never saw
          </p>
          <div className="nn-kpis">
            <span><small>Trades</small><b>{s.n}</b></span>
            <span><small>Win rate</small><b>{(s.winRate * 100).toFixed(1)}%</b></span>
            <span><small>Avg R</small><b className={s.avgR >= 0 ? 'up' : 'dn'}>{sgn(s.avgR)}R</b></span>
            <span><small>Total R</small><b className={s.totalR >= 0 ? 'up' : 'dn'}>{sgn(s.totalR, 1)}R</b></span>
            <span><small>Profit factor</small><b>{isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '∞'}</b></span>
            <span><small>Max drawdown</small><b className="dn">{(s.maxDD * 100).toFixed(1)}%</b></span>
            <span><small>Return</small><b className={s.growth >= 0 ? 'up' : 'dn'}>{(s.growth * 100).toFixed(1)}%</b></span>
            <span><small>Buy &amp; hold</small><b className={r.hold >= 0 ? 'up' : 'dn'}>{(r.hold * 100).toFixed(1)}%</b></span>
            <span><small>Long · short</small><b>{s.long.n} · {s.short.n}</b></span>
            <span><small>Avg hold</small><b>{s.avgBars.toFixed(1)} bars</b></span>
          </div>
          <EquityCurve equity={s.equity} height={170} />
          <div className="nn-tbl">
            <table className="lab-table">
              <thead><tr><th>Entry</th><th>Side</th><th>Entry px</th><th>Exit px</th><th>Exit</th><th>Bars</th><th>Chance</th><th>Result</th></tr></thead>
              <tbody>
                {trades.slice(page * PER, page * PER + PER).map((t) => (
                  <tr key={t.i}>
                    <td>{dt(t.t)}</td>
                    <td className={t.side === 1 ? 'up' : 'dn'}>{t.side === 1 ? 'Long' : 'Short'}</td>
                    <td>{pfmt(t.entry)}</td>
                    <td>{pfmt(t.exit)}</td>
                    <td>{{ tp: 'Target', sl: 'Stop', time: 'Time' }[t.reason]}</td>
                    <td>{t.bars}</td>
                    <td>{Math.round(t.p * 100)}%</td>
                    <td className={t.r > 0 ? 'up' : 'dn'}>{sgn(t.r)}R</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {trades.length > PER && (
            <div className="lab-pager">
              <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>‹</button>
              <span>{page + 1} / {Math.ceil(trades.length / PER)}</span>
              <button type="button" disabled={(page + 1) * PER >= trades.length} onClick={() => setPage(page + 1)}>›</button>
            </div>
          )}
        </>
      ) : !sl.bt.running && (
        <Empty as="p" className="nn-empty">Pick a market and style, then run. The replay uses the live engine’s exact code: train on the first part, trade the rest bar by bar, with fees.</Empty>
      )}
    </NnCard>
  )
}

// ---- log ---------------------------------------------------------------------------------

const KINDS: Array<[SLEventKind | 'all', string]> = [['all', 'All'], ['open', 'Opened'], ['close', 'Closed'], ['learn', 'Learned'], ['train', 'Training'], ['risk', 'Risk'], ['error', 'Errors']]

function FullLog() {
  const now = useTick(15000, LAB)
  const sl = useSL()
  const [k, setK] = useState<SLEventKind | 'all'>('all')
  const list = sl.events.filter((e) => k === 'all' || e.kind === k).slice().reverse().slice(0, 80)
  return (
    <NnCard title="Learning Log" icon={NI.brain} className="lab-log">
      <div className="nn-seg">
        {KINDS.map(([v, l]) => <button key={v} type="button" className={k === v ? 'on' : ''} onClick={() => setK(v)}>{l}</button>)}
      </div>
      <ul className="nn-logl lab-logl">
        {list.map((e) => (
          <li key={e.id} className={'k-' + e.kind}>
            <span className="nn-logi"><Ico d={{ train: NI.cpu, open: NI.play, close: NI.flag, learn: NI.brain, risk: NI.shield, info: NI.bolt, error: NI.close }[e.kind]} size={13} /></span>
            <span><b>{e.title}</b><small>{e.msg}</small></span>
            <em title={dt(e.t)}>{ago(e.t, now)}</em>
          </li>
        ))}
        {!list.length && <Empty as="li" className="nn-empty">Nothing logged yet.</Empty>}
      </ul>
    </NnCard>
  )
}

// ---- server bot -------------------------------------------------------------------------

/** The server bot's own trades and activity, shown inside the Binance account panel. */
function BotActivity() {
  const [d, setD] = useState<{ trades: BotTrade[]; events: BotEvent[] } | null>(null)
  const [err, setErr] = useState('')
  usePolled(
    (alive) => loadBot().then((x) => { if (alive()) { setD(x); setErr('') } }).catch((e) => alive() && setErr(String(e))),
    60_000,
    LAB,
    { enabled: SERVER_BOT },
  )
  if (err) return <p className="nn-err">{err}</p>
  if (!d) return null
  return (
    <>
      {d.trades.length > 0 && (
        <>
          <h4>Bot trades <i>{d.trades.length}</i></h4>
          <div className="nn-tbl">
            <table className="lab-table bx-table">
              <thead><tr><th>Opened</th><th>Market</th><th>Side</th><th>Entry</th><th>Exit</th><th>R</th><th>P/L</th></tr></thead>
              <tbody>
                {d.trades.slice(0, 15).map((t) => (
                  <tr key={t.id}>
                    <td>{dt(Date.parse(t.opened_at))}</td>
                    <td><b>{short(t.symbol)}</b><small>{t.mode}</small></td>
                    <td className={t.side === 1 ? 'up' : 'dn'}>{t.side === 1 ? 'Long' : 'Short'}</td>
                    <td>{pfmt(t.entry)}</td>
                    <td>{t.exit != null ? pfmt(t.exit) : <i className="a">{t.status}</i>}</td>
                    <td>{t.r_multiple != null ? sgn(t.r_multiple) + 'R' : '—'}</td>
                    <td className={(t.pnl_usd ?? 0) >= 0 ? 'up' : 'dn'}>{t.pnl_usd != null ? '$' + t.pnl_usd.toFixed(2) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h4>Bot activity <i>latest</i></h4>
      <ul className="nn-logl bx-log">
        {d.events.slice(0, 6).map((e) => (
          <li key={e.id} className={'k-' + (e.level === 'error' ? 'error' : 'info')}>
            <span className="nn-logi"><Ico d={NI.bolt} size={12} /></span>
            <span><b>{e.symbol ? short(e.symbol) : 'bot'}</b><small>{e.msg}</small></span>
            <em>{dt(Date.parse(e.t))}</em>
          </li>
        ))}
        {!d.events.length && <Empty as="li" className="nn-empty">No bot activity yet.</Empty>}
      </ul>
    </>
  )
}

// Sub-tabs: only the open one is mounted, so only its cards fetch data.
const LAB_TABS = [
  ['overview', 'Overview'],
  ['strategies', 'Strategies'],
  ['market', 'Market & News'],
  ['model', 'Model'],
  ['journal', 'Journal'],
  ['track', 'Track record'],
  ['engine', 'Browser engine'],
] as const
type LabTab = (typeof LAB_TABS)[number][0]
const TAB_KEY = 'lab:tab'

function savedTab(): LabTab {
  // A shared track-record link opens that sub-tab.
  if (typeof location !== 'undefined' && location.hash === TRACK_HASH) return 'track'
  try {
    const v = localStorage.getItem(TAB_KEY)
    return LAB_TABS.some(([k]) => k === v) ? (v as LabTab) : 'overview'
  } catch {
    return 'overview'
  }
}

export function LearningLab() {
  const [tab, setTab] = useState<LabTab>(savedTab)
  const pick = (t: LabTab) => {
    setTab(t)
    try {
      localStorage.setItem(TAB_KEY, t)
    } catch {
      // Private mode: the tab is just not remembered.
    }
  }
  return (
    <div className="nn-page lab-page">
      <DashHead zone="analytics" name="Self Learning" sub="Paper trading on live Binance futures prices: the server bot's record and the on-device learning engine, no exchange orders" />
      <Guard name="Bot status"><BotStatusBar /></Guard>
      <nav className="lab-tabs" aria-label="Self Learning sections">
        <div className="nn-seg" role="tablist">
          {LAB_TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => pick(k)}>{label}</button>
          ))}
        </div>
      </nav>
      {tab === 'overview' && !SERVER_BOT && (
        // Every Overview card needs the server bot's database; without it the
        // tab used to be blank, with nothing to say why or where to go.
        <div className="card lab-offline" role="status">
          <b>No trading bot is connected to this deployment</b>
          <p>The Overview, Strategies, Market &amp; News, Model, Journal and Track record sections show the server bot's work. This build has no bot database configured, so they stay empty. The on-device learning engine still runs here.</p>
          <button type="button" className="dt-cta" onClick={() => pick('engine')}>Open the learning engine</button>
        </div>
      )}
      {tab === 'overview' && (
        <>
          <Guard name="Binance account"><BinanceAccount><BotActivity /></BinanceAccount></Guard>
          <Guard name="Planned trades"><PlannedTrades /></Guard>
          <Guard name="Daily report"><BotReportsCard /></Guard>
        </>
      )}
      {tab === 'strategies' && (
        <>
          <Guard name="Strategies"><StrategiesCard /></Guard>
          <Guard name="Strategy ledger"><StrategyLedgerCard /></Guard>
          <Guard name="Strategy audit"><StrategyAuditCard /></Guard>
          <Guard name="Strategy study"><StrategyStudyCard /></Guard>
          <Guard name="Go-live readiness"><ReadinessCard /></Guard>
        </>
      )}
      {tab === 'market' && (
        <>
          <Guard name="Market context"><MarketContextCard /></Guard>
          <Guard name="News intelligence"><NewsIntelCard /></Guard>
          <Guard name="News reaction study"><NewsStudyCard /></Guard>
        </>
      )}
      {tab === 'model' && (
        <>
          <Guard name="On track"><OnTrackPanel /></Guard>
          <Guard name="Model metrics"><ModelMetricsCard /></Guard>
          <Guard name="Model calibration study"><MlEvalCard /></Guard>
        </>
      )}
      {tab === 'journal' && <Guard name="Trade journal"><TradeJournal /></Guard>}
      {tab === 'track' && <Guard name="Track record"><TrackRecordCard /></Guard>}
      {tab === 'engine' && (
        <>
          <Guard name="Lab header"><LabHead /></Guard>
          <Guard name="Models"><Models /></Guard>
          <div className="lab-row">
            <Guard name="Performance"><Performance /></Guard>
            <Guard name="Learning log"><FullLog /></Guard>
          </div>
          <Guard name="Trade records"><Records /></Guard>
          <details className="lab-adv">
            <summary><Ico d={NI.flask} size={14} /> Advanced · Backtest lab <small>replay BTC or Gold history through the engine</small></summary>
            <Guard name="Backtest lab"><BacktestLab /></Guard>
          </details>
        </>
      )}
    </div>
  )
}
