// Manual trade journal: add / edit / delete trades, kept in this browser's
// storage, with JSON backup, CSV export, exchange CSV import (JournalImport)
// and the stats a trader reviews. Everything here is the user's own data —
// nothing is fetched or sent.
import { useMemo, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import type { Side } from '../../../features/pro/tools/calc'
import { downloadText, livePrice, num, priceStr } from '../../../features/pro/tools/helpers'
import {
  EMOTIONS,
  exportCsv,
  exportJson,
  holdMs,
  journalStats,
  loadTrades,
  mergeTrades,
  newId,
  sanitizeTrade,
  sanitizeTrades,
  saveTrades,
  sortTrades,
  tradePnl,
  tradeR,
} from '../../../features/pro/tools/journal'
import type { GroupStats, RBucket, Trade } from '../../../features/pro/tools/journal'
import { fmt, pfmt } from '../../../utils/format'
import { parseTradeExport, previewImport } from '../../../features/pro/tools/journalImport'
import { ImportPreview } from './JournalImport'
import type { Preview } from './JournalImport'

type Draft = { date: string; symbol: string; side: Side; entry: string; exit: string; exitDate: string; size: string; stop: string; fees: string; setup: string; notes: string; emotion: string }

/** The chosen file as text (FileReader: works in every browser the app supports, jsdom included). */
const readText = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result ?? ''))
    r.onerror = () => reject(r.error)
    r.readAsText(f)
  })

/** Parse a picked CSV against the current journal; throws a readable message. */
async function previewFile(e: ChangeEvent<HTMLInputElement>, trades: Trade[]): Promise<Preview | null> {
  const f = e.target.files?.[0]
  e.target.value = ''
  if (!f) return null
  const parsed = parseTradeExport(await readText(f))
  return { fileName: f.name, parsed, rows: previewImport(parsed, trades, parsed.source) }
}

/** Now, in the local "YYYY-MM-DDTHH:mm" shape a datetime-local input takes. */
function nowLocal(): string {
  const d = new Date()
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

function blankDraft(): Draft {
  const lp = livePrice()
  return { date: nowLocal(), symbol: lp?.symbol ?? '', side: 'long', entry: lp ? priceStr(lp.price) : '', exit: '', exitDate: '', size: '', stop: '', fees: '', setup: '', notes: '', emotion: '' }
}

const toDraft = (t: Trade): Draft => ({
  date: t.date,
  symbol: t.symbol,
  side: t.side,
  entry: String(t.entry),
  exit: t.exit == null ? '' : String(t.exit),
  exitDate: t.exitDate ?? '',
  size: String(t.size),
  stop: t.stop == null ? '' : String(t.stop),
  fees: t.fees ? String(t.fees) : '',
  setup: t.setup,
  notes: t.notes,
  emotion: t.emotion,
})

const usd = (n: number) => (n < 0 ? '-$' : '$') + fmt(Math.abs(n), 2)
const tone = (n: number | null) => (n == null ? '' : n > 0 ? 'pro-up' : n < 0 ? 'pro-down' : '')
const rFmt = (r: number | null) => (r == null ? '—' : (r > 0 ? '+' : '') + fmt(r, 2) + 'R')
/** A duration for the stats: "45m", "3.2h", "2.5d". */
const durFmt = (ms: number) => (ms < 3_600_000 ? Math.round(ms / 60_000) + 'm' : ms < 48 * 3_600_000 ? fmt(ms / 3_600_000, 1) + 'h' : fmt(ms / 86_400_000, 1) + 'd')

/** R-multiple distribution as bars, losses red and wins green. */
function RHistogram({ buckets }: { buckets: RBucket[] }) {
  const max = Math.max(...buckets.map((b) => b.count))
  if (!max) return <p className="pro-note">The R histogram needs closed trades with a stop.</p>
  return (
    <div className="tl-hist" role="img" aria-label={'R distribution: ' + buckets.map((b) => b.label + ' ' + b.count).join(', ')}>
      {buckets.map((b) => (
        <div key={b.label} className="tl-hcol" title={b.label + ': ' + b.count}>
          <span className="tl-hcount">{b.count || ''}</span>
          <div className={'tl-hbar ' + (b.to <= 0 ? 'down' : 'up')} style={{ height: Math.max(b.count ? 3 : 0, (b.count / max) * 80) + 'px' }} />
          <span className="tl-hlbl">{b.label.replace(' to ', '…').replace('R', '')}</span>
        </div>
      ))}
    </div>
  )
}

/** Cumulative net PnL as an inline SVG line with a zero baseline. */
function EquityCurve({ points }: { points: { date: string; value: number }[] }) {
  if (points.length < 2) return <p className="pro-note">The equity curve appears after two closed trades.</p>
  const W = 600
  const H = 160
  const pad = 6
  const vals = [0, ...points.map((p) => p.value)]
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const span = hi - lo || 1
  const x = (i: number) => pad + (i / (vals.length - 1)) * (W - 2 * pad)
  const y = (v: number) => pad + (1 - (v - lo) / span) * (H - 2 * pad)
  const d = vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ')
  const last = vals[vals.length - 1]
  return (
    <svg className="tl-curve" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={'Equity curve, ' + points.length + ' closed trades, net ' + usd(last)}>
      <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} className="tl-curve-zero" />
      <path d={d} className={'tl-curve-line ' + (last >= 0 ? 'up' : 'down')} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function GroupTable({ title, rows }: { title: string; rows: GroupStats[] }) {
  if (!rows.length) return null
  return (
    <div className="tl-group">
      <h4 className="tl-h4">{title}</h4>
      <div className="table-scroll">
        <table className="pro-table">
          <thead>
            <tr>
              <th scope="col">{title.replace(/^By /, '')}</th>
              <th scope="col">Trades</th>
              <th scope="col">Win %</th>
              <th scope="col">Net (USDT)</th>
              <th scope="col">Avg R</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.key}>
                <td>{g.key}</td>
                <td>{g.count}</td>
                <td>{fmt(g.winRate * 100, 0)}%</td>
                <td className={tone(g.net)}>{usd(g.net)}</td>
                <td className={tone(g.avgR)}>{rFmt(g.avgR)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function Journal() {
  const [trades, setTrades] = useState<Trade[]>(() => sortTrades(loadTrades()))
  const [draft, setDraft] = useState<Draft>(blankDraft)
  const [editing, setEditing] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const csvRef = useRef<HTMLInputElement>(null)
  const stats = useMemo(() => journalStats(trades), [trades])

  const commit = (next: Trade[]) => {
    const sorted = sortTrades(next)
    setTrades(sorted)
    if (!saveTrades(sorted)) setMsg({ text: "Browser storage is blocked — trades are kept only until you close this tab. Export a backup.", bad: true })
  }
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const t = sanitizeTrade({
      ...draft,
      id: editing ?? newId(),
      entry: num(draft.entry),
      exit: draft.exit.trim() ? num(draft.exit) : null,
      exitDate: draft.exitDate.trim() || null,
      size: num(draft.size),
      stop: draft.stop.trim() ? num(draft.stop) : null,
      fees: draft.fees.trim() ? num(draft.fees) : 0,
    })
    if (!t) {
      setMsg({ text: 'Check the trade: date, entry and size are required; prices and size must be above zero; fees zero or more.', bad: true })
      return
    }
    commit(editing ? trades.map((x) => (x.id === editing ? t : x)) : [...trades, t])
    setMsg({ text: editing ? 'Trade updated.' : 'Trade added.' })
    setEditing(null)
    setDraft(blankDraft())
  }

  const edit = (t: Trade) => {
    setEditing(t.id)
    setDraft(toDraft(t))
    setMsg(null)
  }
  const remove = (t: Trade) => {
    if (!window.confirm('Delete the ' + (t.symbol || 'trade') + ' trade from ' + t.date.replace('T', ' ') + '?')) return
    commit(trades.filter((x) => x.id !== t.id))
    if (editing === t.id) {
      setEditing(null)
      setDraft(blankDraft())
    }
  }

  const stamp = () => new Date().toISOString().slice(0, 10)
  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      const incoming = sanitizeTrades(JSON.parse(await f.text()))
      if (!incoming.length) {
        setMsg({ text: 'No valid trades found in ' + f.name + '.', bad: true })
        return
      }
      commit(mergeTrades(trades, incoming))
      setMsg({ text: 'Imported ' + incoming.length + ' trade' + (incoming.length === 1 ? '' : 's') + ' (same id replaces the stored one).' })
    } catch {
      setMsg({ text: "Couldn't read " + f.name + ' — expected a journal JSON export.', bad: true })
    }
  }

  const onImportCsv = async (e: ChangeEvent<HTMLInputElement>) => {
    try {
      const p = await previewFile(e, trades)
      if (p) {
        setPreview(p)
        setMsg(null)
      }
    } catch (err) {
      setMsg({ text: "Couldn't import: " + (err instanceof Error ? err.message : String(err)), bad: true })
    }
  }
  const confirmImport = (incoming: Trade[]) => {
    commit([...trades, ...incoming])
    setPreview(null)
    setMsg({ text: 'Imported ' + incoming.length + ' trade' + (incoming.length === 1 ? '' : 's') + ' from ' + (preview?.parsed.source ?? 'CSV') + '.' })
  }

  const pf = stats.profitFactor
  const newest = [...trades].reverse()
  const st = stats.streaks

  return (
    <div className="card tl-card tl-journal">
      <div className="tl-jhead">
        <h3 className="tl-h">Trade journal</h3>
        <div className="tl-actions">
          <button type="button" className="tl-btn" disabled={!trades.length} onClick={() => downloadText(exportJson(trades), 'trade-journal-' + stamp() + '.json', 'application/json')}>
            Export JSON
          </button>
          <button type="button" className="tl-btn" disabled={!trades.length} onClick={() => downloadText(exportCsv(trades), 'trade-journal-' + stamp() + '.csv', 'text/csv;charset=utf-8')}>
            Export CSV
          </button>
          <button type="button" className="tl-btn" onClick={() => fileRef.current?.click()}>
            Import JSON
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />
          <button type="button" className="tl-btn" onClick={() => csvRef.current?.click()} title="Binance USDⓈ-M Trade History or Bybit Closed P&L export">
            Import exchange CSV
          </button>
          <input ref={csvRef} type="file" accept="text/csv,.csv,text/plain,.txt" hidden onChange={onImportCsv} data-testid="journal-csv" />
        </div>
      </div>

      <form className="tl-form tl-jform" onSubmit={submit}>
        <label className="tl-field">
          <span className="tl-lbl">Date / time</span>
          <input className="tl-in" type="datetime-local" value={draft.date} onChange={set('date')} required />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Symbol</span>
          <input className="tl-in" type="text" value={draft.symbol} onChange={set('symbol')} placeholder="BTCUSDT" autoCapitalize="characters" />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Side</span>
          <select className="tl-sel tl-full" value={draft.side} onChange={set('side')}>
            <option value="long">Long</option>
            <option value="short">Short</option>
          </select>
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Entry</span>
          <input className="tl-in" type="text" inputMode="decimal" value={draft.entry} onChange={set('entry')} required />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Exit (blank = open)</span>
          <input className="tl-in" type="text" inputMode="decimal" value={draft.exit} onChange={set('exit')} />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Exit date / time (for hold)</span>
          <input className="tl-in" type="datetime-local" value={draft.exitDate} onChange={set('exitDate')} min={draft.date || undefined} />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Size (coin)</span>
          <input className="tl-in" type="text" inputMode="decimal" value={draft.size} onChange={set('size')} required />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Stop (for R)</span>
          <input className="tl-in" type="text" inputMode="decimal" value={draft.stop} onChange={set('stop')} />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Fees (USDT)</span>
          <input className="tl-in" type="text" inputMode="decimal" value={draft.fees} onChange={set('fees')} />
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Setup tag</span>
          <input className="tl-in" type="text" value={draft.setup} onChange={set('setup')} placeholder="breakout, range…" list="tl-setups" />
          <datalist id="tl-setups">
            {stats.bySetup
              .filter((g) => g.key !== '(untagged)')
              .map((g) => (
                <option key={g.key} value={g.key} />
              ))}
          </datalist>
        </label>
        <label className="tl-field">
          <span className="tl-lbl">Emotion</span>
          <select className="tl-sel tl-full" value={draft.emotion} onChange={set('emotion')}>
            <option value="">—</option>
            {EMOTIONS.map((em) => (
              <option key={em} value={em}>
                {em}
              </option>
            ))}
          </select>
        </label>
        <label className="tl-field tl-wide">
          <span className="tl-lbl">Notes</span>
          <textarea className="tl-in tl-notes" value={draft.notes} onChange={set('notes')} rows={2} />
        </label>
        <div className="tl-formbtns tl-wide">
          <button type="submit" className="tl-btn tl-primary">
            {editing ? 'Save changes' : 'Add trade'}
          </button>
          {editing ? (
            <button
              type="button"
              className="tl-btn"
              onClick={() => {
                setEditing(null)
                setDraft(blankDraft())
              }}
            >
              Cancel edit
            </button>
          ) : null}
        </div>
      </form>
      {msg ? <p className={msg.bad ? 'tl-err' : 'tl-ok'}>{msg.text}</p> : null}
      {preview ? <ImportPreview preview={preview} onConfirm={confirmImport} onCancel={() => setPreview(null)} /> : null}

      {trades.length === 0 ? (
        <p className="pro-empty">No trades yet. Add your first one above — they stay in this browser only.</p>
      ) : (
        <>
          <div className="tl-stats">
            <div className="tl-stat">
              <span className="tl-lbl">Closed / open</span>
              <span className="tl-val">
                {stats.closed} / {stats.open}
              </span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Win rate</span>
              <span className="tl-val">{stats.closed ? fmt(stats.winRate * 100, 1) + '%' : '—'}</span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Net PnL (USDT)</span>
              <span className={'tl-val ' + tone(stats.net)}>{usd(stats.net)}</span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Profit factor</span>
              <span className="tl-val">{pf == null ? '—' : pf === Infinity ? '∞ (no losses)' : fmt(pf, 2)}</span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Expectancy / trade</span>
              <span className={'tl-val ' + tone(stats.expectancy)}>{stats.closed ? usd(stats.expectancy) : '—'}</span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Avg R ({stats.rCount} with stop)</span>
              <span className={'tl-val ' + tone(stats.avgR)}>{rFmt(stats.avgR)}</span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Max drawdown (USDT)</span>
              <span className="tl-val pro-down">{stats.maxDrawdown ? usd(-stats.maxDrawdown) : '$0.00'}</span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Avg win / loss</span>
              <span className="tl-val">
                {stats.avgWin == null ? '—' : usd(stats.avgWin)} / {stats.avgLoss == null ? '—' : usd(stats.avgLoss)}
              </span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Longest win / loss streak</span>
              <span className="tl-val">
                <span className={st.longestWin ? 'pro-up' : ''}>{st.longestWin}</span> / <span className={st.longestLoss ? 'pro-down' : ''}>{st.longestLoss}</span>
                {st.current ? (
                  <small className="tl-dim">
                    {' '}
                    · now {Math.abs(st.current)} {st.current > 0 ? 'win' : 'loss'}
                    {Math.abs(st.current) === 1 ? '' : 'es'}
                  </small>
                ) : null}
              </span>
            </div>
            <div className="tl-stat">
              <span className="tl-lbl">Avg hold ({stats.holdCount} with exit time)</span>
              <span className="tl-val">{stats.avgHoldMs == null ? '—' : durFmt(stats.avgHoldMs)}</span>
            </div>
          </div>

          <h4 className="tl-h4">Equity curve (cumulative net PnL, USDT)</h4>
          <EquityCurve points={stats.equity} />

          <h4 className="tl-h4">R-multiple distribution ({stats.rCount} closed trades with a stop)</h4>
          <RHistogram buckets={stats.rHistogram} />

          <div className="tl-groups">
            <GroupTable title="By symbol" rows={stats.bySymbol} />
            <GroupTable title="By setup" rows={stats.bySetup} />
            <GroupTable title="By weekday" rows={stats.byWeekday} />
            <GroupTable title="By hour" rows={stats.byHour} />
          </div>

          <h4 className="tl-h4">Trades (newest first)</h4>
          <div className="table-scroll">
            <table className="pro-table tl-trades">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Symbol</th>
                  <th scope="col">Side</th>
                  <th scope="col">Entry</th>
                  <th scope="col">Exit</th>
                  <th scope="col">Size</th>
                  <th scope="col">PnL (USDT)</th>
                  <th scope="col">R</th>
                  <th scope="col">Hold</th>
                  <th scope="col">Setup</th>
                  <th scope="col">Emotion</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {newest.map((t) => {
                  const p = tradePnl(t)
                  return (
                    <tr key={t.id} className={editing === t.id ? 'tl-editing' : ''} title={t.notes || undefined}>
                      <td>{t.date.replace('T', ' ')}</td>
                      <td>{t.symbol || '—'}</td>
                      <td className={t.side === 'long' ? 'pro-up' : 'pro-down'}>{t.side}</td>
                      <td>{pfmt(t.entry)}</td>
                      <td>{t.exit == null ? 'open' : pfmt(t.exit)}</td>
                      <td>{fmt(t.size, t.size >= 100 ? 2 : 4)}</td>
                      <td className={tone(p)}>{p == null ? '—' : usd(p)}</td>
                      <td className={tone(tradeR(t))}>{rFmt(tradeR(t))}</td>
                      <td>{holdMs(t) == null ? '—' : durFmt(holdMs(t)!)}</td>
                      <td>{t.setup || '—'}</td>
                      <td>{t.emotion || '—'}</td>
                      <td className="tl-rowbtns">
                        <button type="button" className="tl-btn tl-sm" onClick={() => edit(t)}>
                          Edit
                        </button>
                        <button type="button" className="tl-btn tl-sm tl-danger" onClick={() => remove(t)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="pro-note">
        PnL = (exit − entry) × size (reversed for shorts) − fees. R = PnL ÷ (|entry − stop| × size). Win rate counts break-evens as non-wins; drawdown is measured from the curve's peak, starting at $0. Streaks count closed trades in date order (a break-even ends both). Hold = exit time − entry time where an exit time is set. Weekday / hour use the trade's local date-time. Stored only in this browser — export JSON to back up or move it; "Import exchange CSV" reads a Binance futures Trade History or Bybit Closed P&L export locally. Trades on the charted symbol can be shown on the chart via Panes &amp; overlays → My journal trades.
      </p>
    </div>
  )
}
