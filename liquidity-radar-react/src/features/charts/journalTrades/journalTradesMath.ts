// Pure helpers for the "My journal trades" chart layer: which journal trades
// belong to the charted market, where their entry / exit sit on the bars, and
// what their label says. No DOM or chart library, so it is unit-tested as is.
import { sameMarket } from '../../selflearn/botChart'
import { tradePnl, tradeR, type Trade } from '../../pro/tools/journal'

export type JournalMark = {
  id: string
  side: 'long' | 'short'
  /** true won, false lost, null open or break-even. */
  win: boolean | null
  open: boolean
  entryT: number
  entry: number
  exitT: number | null
  exit: number | null
  pnl: number | null
  r: number | null
  label: string
}

/** Journal trades on the charted market as marks, oldest first; junk dates are dropped. */
export function journalMarks(trades: Trade[], chartSymbol: string): JournalMark[] {
  const out: JournalMark[] = []
  for (const t of trades) {
    if (!t.symbol || !sameMarket(t.symbol, chartSymbol)) continue
    const entryT = new Date(t.date).getTime()
    if (!Number.isFinite(entryT)) continue
    const pnl = tradePnl(t)
    const r = tradeR(t)
    const open = t.exit == null
    const exitT = !open && t.exitDate ? new Date(t.exitDate).getTime() : null
    out.push({
      id: t.id,
      side: t.side,
      win: pnl == null || pnl === 0 ? null : pnl > 0,
      open,
      entryT,
      entry: t.entry,
      exitT: exitT != null && Number.isFinite(exitT) ? exitT : null,
      exit: t.exit,
      pnl,
      r,
      label: markLabel(pnl, r),
    })
  }
  return out.sort((a, b) => a.entryT - b.entryT)
}

/** "+2.10R · +$120.00", "−$35.00" without a stop, or "open". */
export function markLabel(pnl: number | null, r: number | null): string {
  if (pnl == null) return 'open'
  const usd = (pnl < 0 ? '−$' : '+$') + Math.abs(pnl).toFixed(2)
  return r == null ? usd : (r >= 0 ? '+' : '−') + Math.abs(r).toFixed(2) + 'R · ' + usd
}

/**
 * Index of the bar containing time t in sorted bar open times, clamped: a
 * time before the first bar gives 0, one after the last bar gives the last
 * index (the trade is still drawn, at the edge). -1 only with no bars.
 */
export function barIndexAt(times: number[], t: number): number {
  if (!times.length) return -1
  let lo = 0
  let hi = times.length - 1
  let ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

/**
 * The x offset of an event inside its bar as a fraction of the bar width, in
 * −0.5…0.5 (a fill at the bar's open sits on its left edge). `span` is the
 * bar's duration in ms; with no exit time the exit sits at the bar's centre.
 */
export function withinBar(barOpen: number, span: number, t: number | null): number {
  if (t == null || !(span > 0)) return 0
  return Math.max(-0.5, Math.min(0.5, (t - barOpen) / span - 0.5))
}
