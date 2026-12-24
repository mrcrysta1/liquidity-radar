// The journal's CSV import preview: the round trips a Binance futures Trade
// History or Bybit Closed P&L export becomes, the ones already in the journal
// flagged, and the confirm. The file is read in Journal.tsx with FileReader
// and never leaves the device — the parsing is features/pro/tools/journalImport.
import { useState } from 'react'
import { tradePnl } from '../../../features/pro/tools/journal'
import type { Trade } from '../../../features/pro/tools/journal'
import type { ParsedImport, PreviewRow } from '../../../features/pro/tools/journalImport'
import { fmt, pfmt } from '../../../utils/format'

export type Preview = { fileName: string; parsed: ParsedImport; rows: PreviewRow[] }

const usd = (n: number) => (n < 0 ? '-$' : '$') + fmt(Math.abs(n), 2)
const tone = (n: number | null) => (n == null ? '' : n > 0 ? 'pro-up' : n < 0 ? 'pro-down' : '')

export function ImportPreview({ preview, onConfirm, onCancel }: { preview: Preview; onConfirm: (trades: Trade[]) => void; onCancel: () => void }) {
  const [skipDup, setSkipDup] = useState(true)
  const { parsed, rows, fileName } = preview
  const dups = rows.filter((r) => r.duplicate).length
  const opens = rows.filter((r) => r.trade.exit == null).length
  const chosen = rows.filter((r) => !(skipDup && r.duplicate)).map((r) => r.trade)
  return (
    <div className="tl-import" role="region" aria-label="Import preview">
      <div className="tl-jhead">
        <h4 className="tl-h4">
          Import preview — {fileName} ({parsed.source} {parsed.format === 'fills' ? 'fills' : 'closed positions'})
        </h4>
        <span className="tl-lbl">
          {parsed.rows} row{parsed.rows === 1 ? '' : 's'} → {rows.length} trade{rows.length === 1 ? '' : 's'}
          {opens ? `, ${opens} still open` : ''}
          {parsed.skipped ? `, ${parsed.skipped} row${parsed.skipped === 1 ? '' : 's'} unreadable` : ''}
          {dups ? `, ${dups} already in the journal` : ''}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="tl-err">No complete trades found in this file.</p>
      ) : (
        <div className="table-scroll tl-importscroll">
          <table className="pro-table tl-trades">
            <thead>
              <tr>
                <th scope="col">Entry (local)</th>
                <th scope="col">Exit (local)</th>
                <th scope="col">Symbol</th>
                <th scope="col">Side</th>
                <th scope="col">Entry</th>
                <th scope="col">Exit</th>
                <th scope="col">Size</th>
                <th scope="col">Fees</th>
                <th scope="col">PnL (USDT)</th>
                <th scope="col">Exchange PnL</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const t = r.trade
                const p = tradePnl(t)
                const off = skipDup && r.duplicate
                return (
                  <tr key={i} className={off ? 'tl-dup' : ''}>
                    <td>{t.date.replace('T', ' ')}</td>
                    <td>{t.exitDate ? t.exitDate.replace('T', ' ') : '—'}</td>
                    <td>{t.symbol}</td>
                    <td className={t.side === 'long' ? 'pro-up' : 'pro-down'}>{t.side}</td>
                    <td>{pfmt(t.entry)}</td>
                    <td>{t.exit == null ? 'open' : pfmt(t.exit)}</td>
                    <td>{fmt(t.size, t.size >= 100 ? 2 : 4)}</td>
                    <td>{fmt(t.fees, 4)}</td>
                    <td className={tone(p)}>{p == null ? '—' : usd(p)}</td>
                    <td className={tone(r.imported.exchangePnl)}>{r.imported.exchangePnl == null ? '—' : usd(r.imported.exchangePnl)}</td>
                    <td>{r.duplicate ? (off ? 'duplicate · skipped' : 'duplicate') : t.exit == null ? 'open' : 'new'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="tl-formbtns">
        <label className="tl-check">
          <input type="checkbox" checked={skipDup} onChange={(e) => setSkipDup(e.target.checked)} disabled={!dups} />
          <span>Skip duplicates (same symbol, entry / exit time and size)</span>
        </label>
        <button type="button" className="tl-btn tl-primary" disabled={!chosen.length} onClick={() => onConfirm(chosen)}>
          Import {chosen.length} trade{chosen.length === 1 ? '' : 's'}
        </button>
        <button type="button" className="tl-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="pro-note">
        Parsed in this browser — the file is not uploaded anywhere. Fills are grouped into round trips per symbol (position 0 → open → 0); entry / exit are
        volume-weighted averages, size is the total opened, fees are summed. PnL is recomputed from those (Binance&apos;s Realized Profit is before fees, so it
        should match within the fees). Times are converted from UTC to your local time. No stop is known, so imported trades have no R until you add one.
      </p>
    </div>
  )
}
