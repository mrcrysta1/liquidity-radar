// TSC scanner: the owner's MT5 scoreboard in the app. Every symbol × timeframe
// shows its newest TSC signal on closed bars (side, grade, entry line, age).
// "Alert me" adds one TSC alert rule per cell, so the normal alerts engine
// rings the phone (src/features/alerts/nativeNotify.ts) on each new 100% / 50%
// signal — the same grades the script alerted on.
import { useCallback, useEffect, useState } from 'react'
import { loadCandleWindow } from '../../services/marketData'
import { tscLatest, tscGradeText } from '../../services/tscMath'
import type { TscGrade, TscSide } from '../../services/tscMath'
import { addRule, removeAlert } from '../../features/alerts'
import { loadRules, normSym } from '../../features/alerts/alerts'
import { storageGet, storageSet } from '../../services/storage'
import { pfmt } from '../../utils/format'
import { showToast } from '../../utils/dom'

const SYMS_KEY = 'lr_tsc_syms'
const DEFAULT_SYMS = ['EURUSD', 'GBPUSD', 'XAUUSD']
const TFS = ['5m', '15m', '30m', '45m', '1h']
/** The script's ALERT_GRADES {100, 50}: alert on grade 50 and above. */
const ALERT_MIN = 50
const REFRESH_MS = 60_000

interface Cell {
  side: TscSide
  grade: TscGrade
  entry: number
  age: number
}
type Board = Record<string, Cell | null | undefined>

const cellKey = (s: string, tf: string) => s + '|' + tf
/** The rules "Alert me" made: TSC buy-or-sell, ≥ 50%, on bar close, on a scanned timeframe. */
const scannerRules = () =>
  loadRules().filter(
    (r) => r.kind === 'technical' && r.condition === 'tsc_any' && r.value === ALERT_MIN && r.freq === 'close' && TFS.includes(r.tf || ''),
  )

export function TscScanner() {
  const [syms, setSyms] = useState<string[]>(() => storageGet<string[]>(SYMS_KEY, DEFAULT_SYMS))
  const [draft, setDraft] = useState(() => syms.join(', '))
  const [board, setBoard] = useState<Board>({})
  const [updated, setUpdated] = useState(0)
  const [alertsOn, setAlertsOn] = useState(() => scannerRules().length > 0)

  const scan = useCallback(async () => {
    const next: Board = {}
    for (const s of syms) {
      for (const tf of TFS) {
        try {
          const c = await loadCandleWindow(s, tf, 200)
          // Drop the bar still forming, as the script does.
          const h = tscLatest(c.slice(0, -1), 1)
          next[cellKey(s, tf)] = h ? { side: h.side, grade: h.grade, entry: h.entry, age: h.age } : null
        } catch {
          next[cellKey(s, tf)] = undefined
        }
      }
    }
    setBoard(next)
    setUpdated(Date.now())
  }, [syms])

  useEffect(() => {
    const first = setTimeout(() => void scan(), 0)
    const id = setInterval(() => void scan(), REFRESH_MS)
    return () => {
      clearTimeout(first)
      clearInterval(id)
    }
  }, [scan])

  const saveSyms = () => {
    const list = [...new Set(draft.split(/[\s,]+/).map((x) => normSym(x)).filter(Boolean))].slice(0, 8)
    if (!list.length) return
    setSyms(list)
    setDraft(list.join(', '))
    storageSet(SYMS_KEY, list)
    if (alertsOn) syncAlerts(list, true)
  }

  /** One "TSC buy or sell, ≥ 50%" rule per cell, firing on each new bar close. */
  const syncAlerts = (list: string[], on: boolean) => {
    for (const r of scannerRules()) removeAlert(r.id)
    if (!on) return
    let err: string | null = null
    for (const s of list)
      for (const tf of TFS)
        err = err ?? addRule({ kind: 'technical', sym: s, tf, condition: 'tsc_any', value: ALERT_MIN, once: false, freq: 'close' })
    if (err) showToast(err)
  }

  const toggleAlerts = () => {
    const on = !alertsOn
    syncAlerts(syms, on)
    setAlertsOn(on)
    showToast(on ? `TSC alerts on: ${syms.length * TFS.length} charts, grades 100% and 50%` : 'TSC alerts off')
  }

  return (
    <div className="card tsc-card">
      <div className="sec-head">
        <div className="sec-title">TSC Scanner</div>
        <button type="button" className={'tsc-alert-btn' + (alertsOn ? ' on' : '')} onClick={toggleAlerts}>
          {alertsOn ? '🔔 Alerts on' : '🔕 Alert me'}
        </button>
      </div>
      <div className="tsc-syms">
        <input
          className="pf-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') saveSyms()
          }}
          aria-label="Symbols to scan"
          placeholder="EURUSD, GBPUSD, XAUUSD"
        />
        <button type="button" className="tb-btn" onClick={saveSyms}>
          Save
        </button>
      </div>
      <div className="table-scroll">
        <table className="fc-table tsc-table">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>TF</th>
              <th>Signal</th>
              <th>Grade</th>
              <th>Entry</th>
              <th>Age</th>
            </tr>
          </thead>
          <tbody>
            {syms.flatMap((s) =>
              TFS.map((tf, k) => {
                const v = board[cellKey(s, tf)]
                return (
                  <tr key={cellKey(s, tf)} className={k === 0 ? 'tsc-first' : undefined}>
                    <td>{k === 0 ? s : ''}</td>
                    <td>{tf}</td>
                    {v ? (
                      <>
                        <td className={v.side === 'BUY' ? 'up' : 'down'}>{v.side === 'BUY' ? 'BUY ▲' : 'SELL ▼'}</td>
                        <td className={'tsc-g' + v.grade}>{tscGradeText(v.grade)}</td>
                        <td>{pfmt(v.entry)}</td>
                        <td>{v.age === 0 ? 'now' : v.age + ' bars'}</td>
                      </>
                    ) : (
                      <td colSpan={4} className="muted">
                        {v === undefined ? (updated ? 'no data' : '…') : '—'}
                      </td>
                    )}
                  </tr>
                )
              }),
            )}
          </tbody>
        </table>
      </div>
      <div className="fc-note">
        Outside bar that closes beyond the previous bar: 100% = beyond its range, 50% = beyond its body, WEAK = inside
        its body. Entry = previous high (buy) / low (sell). Closed bars only
        {updated ? ' · updated ' + new Date(updated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}.
      </div>
    </div>
  )
}
