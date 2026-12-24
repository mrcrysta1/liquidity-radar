// Manual trade journal: the trade shape, its browser storage, JSON/CSV
// export and import, and the statistics the panel shows. Stats are pure so
// they are tested without a DOM.
import type { Side } from './calc'

export type Trade = {
  id: string
  /** Local date-time as typed in a datetime-local input: "2026-12-24T14:30". */
  date: string
  symbol: string
  side: Side
  entry: number
  /** null while the trade is still open — open trades stay out of the stats. */
  exit: number | null
  /** Local date-time the trade was closed, same shape as `date`; null when unknown or open. Gives hold time. */
  exitDate: string | null
  /** Size in coins. */
  size: number
  /** null when no stop was set; such trades have no R multiple. */
  stop: number | null
  /** Total fees paid in dollars. */
  fees: number
  setup: string
  notes: string
  emotion: string
}

export const EMOTIONS = ['calm', 'confident', 'fomo', 'fear', 'greed', 'revenge', 'bored', 'tired'] as const

export const JOURNAL_KEY = 'lr.pro.journal.v1'

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '')

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

/** A validated trade from untrusted input (storage or an imported file), or null. */
export function sanitizeTrade(raw: unknown): Trade | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const num = (v: unknown) => (finite(v) ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
  const entry = num(r.entry)
  const size = num(r.size)
  const exit = r.exit == null || r.exit === '' ? null : num(r.exit)
  const stop = r.stop == null || r.stop === '' ? null : num(r.stop)
  const fees = r.fees == null || r.fees === '' ? 0 : num(r.fees)
  const date = str(r.date, 32)
  if (!(entry > 0) || !(size > 0) || !date || Number.isNaN(new Date(date).getTime())) return null
  // Journals saved before exitDate existed have none: keep them, just without hold time.
  const exitDate = str(r.exitDate, 32)
  const exitOk = exitDate && exit !== null && !Number.isNaN(new Date(exitDate).getTime())
  if (exit !== null && !(exit > 0)) return null
  if (stop !== null && !(stop > 0)) return null
  if (!finite(fees) || fees < 0) return null
  return {
    id: str(r.id, 64) || newId(),
    date,
    symbol: str(r.symbol, 20).toUpperCase(),
    side: r.side === 'short' ? 'short' : 'long',
    entry,
    exit,
    exitDate: exitOk ? exitDate : null,
    size,
    stop,
    fees,
    setup: str(r.setup, 60).trim(),
    notes: str(r.notes, 2000),
    emotion: str(r.emotion, 30),
  }
}

export function sanitizeTrades(raw: unknown): Trade[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? (raw as { trades?: unknown }).trades : null
  if (!Array.isArray(list)) return []
  return list.map(sanitizeTrade).filter((t): t is Trade => t !== null)
}

// Storage can be blocked (private mode, quota) — the journal then just lives
// for the session instead of breaking the panel.
export function loadTrades(): Trade[] {
  try {
    const s = localStorage.getItem(JOURNAL_KEY)
    return s ? sanitizeTrades(JSON.parse(s)) : []
  } catch {
    return []
  }
}

// Whoever shows the journal elsewhere (the chart's "My journal trades" layer)
// hears about every save without polling storage.
const listeners = new Set<() => void>()
export function onJournalChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function saveTrades(trades: Trade[]): boolean {
  let ok = true
  try {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(trades))
  } catch {
    ok = false
  }
  listeners.forEach((fn) => fn())
  return ok
}

/** Milliseconds from entry to exit, or null without an exit time. */
export function holdMs(t: Trade): number | null {
  if (!t.exitDate) return null
  const d = new Date(t.exitDate).getTime() - new Date(t.date).getTime()
  return Number.isFinite(d) && d >= 0 ? d : null
}

/** Imported trades replace stored ones with the same id; new ids are added. */
export function mergeTrades(current: Trade[], incoming: Trade[]): Trade[] {
  const byId = new Map(current.map((t) => [t.id, t]))
  for (const t of incoming) byId.set(t.id, t)
  return sortTrades([...byId.values()])
}

export const sortTrades = (ts: Trade[]) => [...ts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

export const exportJson = (trades: Trade[]) => JSON.stringify({ version: 1, trades }, null, 2)

const CSV_COLS = ['date', 'symbol', 'side', 'entry', 'exit', 'exitDate', 'size', 'stop', 'fees', 'pnl', 'r', 'setup', 'emotion', 'notes'] as const

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  // Spreadsheet apps run cells starting with = + - @ as formulas; a leading
  // quote keeps a typed note from becoming one.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? "'" + s : s
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe
}

export function exportCsv(trades: Trade[]): string {
  const rows = trades.map((t) => {
    const p = tradePnl(t)
    const r = tradeR(t)
    const rec: Record<(typeof CSV_COLS)[number], unknown> = {
      ...t,
      pnl: p == null ? '' : +p.toFixed(8),
      r: r == null ? '' : +r.toFixed(4),
    }
    return CSV_COLS.map((c) => csvCell(rec[c])).join(',')
  })
  return [CSV_COLS.join(','), ...rows].join('\n')
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

/** Net dollar PnL after fees, or null for an open trade. */
export function tradePnl(t: Trade): number | null {
  if (t.exit == null) return null
  const d = t.side === 'long' ? 1 : -1
  return (t.exit - t.entry) * t.size * d - t.fees
}

/** Net PnL in units of the planned risk (|entry − stop| × size); null without a usable stop. */
export function tradeR(t: Trade): number | null {
  const p = tradePnl(t)
  if (p == null || t.stop == null || t.stop === t.entry) return null
  return p / (Math.abs(t.entry - t.stop) * t.size)
}

export type GroupStats = { key: string; count: number; wins: number; winRate: number; net: number; avgR: number | null }

/** One bar of the R-multiple histogram: trades whose R fell in [from, to). */
export type RBucket = { label: string; from: number; to: number; count: number }
/** Bucket edges: whole R from −3 to +3, with open-ended tails. */
export const R_EDGES = [-3, -2, -1, 0, 1, 2, 3]

export type Streaks = {
  longestWin: number
  longestLoss: number
  /** The run the journal ends on: positive = wins in a row, negative = losses, 0 = none or break-even. */
  current: number
}

export type JournalStats = {
  closed: number
  open: number
  wins: number
  losses: number
  /** Share of closed trades with PnL above zero, 0–1; break-evens count as non-wins. */
  winRate: number
  net: number
  grossWin: number
  grossLoss: number
  /** grossWin / grossLoss; Infinity with wins and no losses; null with neither. */
  profitFactor: number | null
  /** Average net dollars per closed trade. */
  expectancy: number
  avgWin: number | null
  avgLoss: number | null
  /** Mean R over closed trades that had a stop; null when none did. */
  avgR: number | null
  rCount: number
  /** Largest peak-to-trough fall of the cumulative PnL, in dollars (≥ 0). */
  maxDrawdown: number
  /** Cumulative net PnL after each closed trade, oldest first. */
  equity: { date: string; value: number }[]
  bySetup: GroupStats[]
  byWeekday: GroupStats[]
  byHour: GroupStats[]
  bySymbol: GroupStats[]
  /** Closed trades with a stop, bucketed by R (R_EDGES); every bucket is present, maybe empty. */
  rHistogram: RBucket[]
  streaks: Streaks
  /** Mean entry→exit time over closed trades with an exit time; null when none has one. */
  avgHoldMs: number | null
  holdCount: number
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function group(rows: { t: Trade; pnl: number; r: number | null }[], keyOf: (t: Trade) => string): GroupStats[] {
  const m = new Map<string, { count: number; wins: number; net: number; rSum: number; rN: number }>()
  for (const { t, pnl, r } of rows) {
    const k = keyOf(t)
    const g = m.get(k) ?? { count: 0, wins: 0, net: 0, rSum: 0, rN: 0 }
    g.count++
    if (pnl > 0) g.wins++
    g.net += pnl
    if (r != null) {
      g.rSum += r
      g.rN++
    }
    m.set(k, g)
  }
  return [...m.entries()].map(([key, g]) => ({
    key,
    count: g.count,
    wins: g.wins,
    winRate: g.wins / g.count,
    net: g.net,
    avgR: g.rN ? g.rSum / g.rN : null,
  }))
}

/** Every bucket of R_EDGES, with the given R values counted in. */
export function rHistogram(rs: number[]): RBucket[] {
  const e = R_EDGES
  const buckets: RBucket[] = [{ label: `< ${e[0]}R`, from: -Infinity, to: e[0], count: 0 }]
  for (let i = 0; i + 1 < e.length; i++) buckets.push({ label: `${e[i]} to ${e[i + 1]}R`, from: e[i], to: e[i + 1], count: 0 })
  buckets.push({ label: `≥ ${e[e.length - 1]}R`, from: e[e.length - 1], to: Infinity, count: 0 })
  for (const r of rs) {
    const b = buckets.find((x) => r >= x.from && r < x.to)
    if (b) b.count++
  }
  return buckets
}

/** Longest winning / losing runs over PnLs in date order; a break-even ends both. */
export function streaks(pnls: number[]): Streaks {
  let longestWin = 0
  let longestLoss = 0
  let run = 0
  for (const p of pnls) {
    if (p > 0) run = run > 0 ? run + 1 : 1
    else if (p < 0) run = run < 0 ? run - 1 : -1
    else run = 0
    longestWin = Math.max(longestWin, run)
    longestLoss = Math.max(longestLoss, -run)
  }
  return { longestWin, longestLoss, current: run }
}

export function journalStats(trades: Trade[]): JournalStats {
  const sorted = sortTrades(trades)
  const rows = sorted.flatMap((t) => {
    const p = tradePnl(t)
    return p == null ? [] : [{ t, pnl: p, r: tradeR(t) }]
  })
  let grossWin = 0
  let grossLoss = 0
  let wins = 0
  let losses = 0
  let rSum = 0
  let rCount = 0
  let cum = 0
  let peak = 0
  let maxDrawdown = 0
  const equity: { date: string; value: number }[] = []
  for (const { t, pnl, r } of rows) {
    if (pnl > 0) {
      wins++
      grossWin += pnl
    } else if (pnl < 0) {
      losses++
      grossLoss -= pnl
    }
    if (r != null) {
      rSum += r
      rCount++
    }
    cum += pnl
    // The curve starts at 0, so a first losing trade is already a drawdown.
    peak = Math.max(peak, cum)
    maxDrawdown = Math.max(maxDrawdown, peak - cum)
    equity.push({ date: t.date, value: cum })
  }
  const closed = rows.length
  const dateOf = (t: Trade) => new Date(t.date)
  const bySetup = group(rows, (t) => t.setup || '(untagged)').sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
  const byWeekday = group(rows, (t) => String(dateOf(t).getDay()))
    .sort((a, b) => +a.key - +b.key)
    .map((g) => ({ ...g, key: WEEKDAYS[+g.key] }))
  const byHour = group(rows, (t) => String(dateOf(t).getHours()))
    .sort((a, b) => +a.key - +b.key)
    .map((g) => ({ ...g, key: g.key.padStart(2, '0') + ':00' }))
  const bySymbol = group(rows, (t) => t.symbol || '(none)').sort((a, b) => b.net - a.net || a.key.localeCompare(b.key))
  const holds = rows.map(({ t }) => holdMs(t)).filter((h): h is number => h != null)
  return {
    closed,
    open: sorted.length - closed,
    wins,
    losses,
    winRate: closed ? wins / closed : 0,
    net: cum,
    grossWin,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : null,
    expectancy: closed ? cum / closed : 0,
    avgWin: wins ? grossWin / wins : null,
    avgLoss: losses ? -grossLoss / losses : null,
    avgR: rCount ? rSum / rCount : null,
    rCount,
    maxDrawdown,
    equity,
    bySetup,
    byWeekday,
    byHour,
    bySymbol,
    rHistogram: rHistogram(rows.flatMap(({ r }) => (r == null ? [] : [r]))),
    streaks: streaks(rows.map(({ pnl }) => pnl)),
    avgHoldMs: holds.length ? holds.reduce((a, b) => a + b, 0) / holds.length : null,
    holdCount: holds.length,
  }
}
