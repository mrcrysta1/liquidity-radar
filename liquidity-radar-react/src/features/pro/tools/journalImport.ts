// Exchange trade-history CSV → journal trades, all in the browser (the file is
// never uploaded). Two shapes are understood:
//
// - Fills (Binance USDⓈ-M "Trade History" export): one row per fill with
//   Date(UTC), Symbol, Side, Price, Quantity, Amount, Fee, Realized Profit.
//   Fills are grouped per symbol into round trips — the position goes
//   0 → open → 0 — with entry / exit VWAPs, size, fees and PnL.
// - Closed positions (Bybit "Closed P&L" export and similar): one row per
//   closed trade with entry and exit price, quantity, direction and PnL.
//
// Comma, semicolon and tab delimiters, quoted cells and column-name variants
// are all accepted; numbers may carry a unit ("0.0012 USDT"). Everything here
// is pure so the fixtures in journalImport.test.ts cover it without a DOM.
import { newId, type Trade } from './journal'

export type Fill = {
  /** UTC ms. */
  t: number
  symbol: string
  side: 'buy' | 'sell'
  price: number
  qty: number
  /** Fee paid, always ≥ 0 (exports write it negative or positive). */
  fee: number
  /** The exchange's realized PnL for this fill (gross of fees on Binance), 0 when absent. */
  realized: number
}

export type ImportedTrade = {
  symbol: string
  side: 'long' | 'short'
  /** UTC ms of the first entry fill / the last exit fill. */
  entryT: number
  exitT: number | null
  entry: number
  /** null while the position never came back to zero within the file. */
  exit: number | null
  size: number
  fees: number
  /** Σ of the exchange's realized PnL over the trade's fills, or the file's Closed P&L; null when the file had none. */
  exchangePnl: number | null
  fills: number
}

export type ImportFormat = 'fills' | 'closed'

export type ParsedImport = {
  format: ImportFormat
  /** Where the header says the file came from: "Binance", "Bybit" or just "CSV". */
  source: string
  trades: ImportedTrade[]
  /** Rows that were skipped (bad number, missing date…). */
  skipped: number
  rows: number
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** RFC-4180-ish split: quoted cells may hold the delimiter, quotes ("") and newlines. */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const d = delimiter ?? detectDelimiter(src)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === d) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows.map((r) => r.map((c) => c.trim()))
}

/** The delimiter the header line uses most: comma, semicolon or tab. */
export function detectDelimiter(text: string): string {
  const head = text.split(/\r?\n/, 1)[0] ?? ''
  const counts: [string, number][] = [
    [',', (head.match(/,/g) ?? []).length],
    [';', (head.match(/;/g) ?? []).length],
    ['\t', (head.match(/\t/g) ?? []).length],
  ]
  counts.sort((a, b) => b[1] - a[1])
  return counts[0][1] > 0 ? counts[0][0] : ','
}

/** "0.0012 USDT", "-1,234.5", "-1,2" (decimal comma), "1.2e-3" → number; NaN when no number leads the cell. */
export function parseNum(cell: string): number {
  const m = String(cell ?? '').match(/-?[\d.,]*\d(?:e[-+]?\d+)?/i)
  if (!m) return NaN
  let s = m[0]
  if (s.includes(',')) {
    // Both separators, or comma-grouped thousands: drop the commas. A lone
    // comma with fewer than three digits after it is a decimal comma.
    s = s.includes('.') || /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.')
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}

/** A UTC timestamp from the export's text: "2026-12-01 14:22:31" (Binance / Bybit, UTC), ISO, or epoch ms / s. */
export function parseUtc(cell: string): number {
  const s = String(cell ?? '').trim()
  if (!s) return NaN
  if (/^\d{10,13}$/.test(s)) return s.length <= 10 ? +s * 1000 : +s
  const m = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/)
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], m[6] ? +m[6] : 0)
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : NaN
}

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

type Col = 'date' | 'symbol' | 'side' | 'price' | 'qty' | 'fee' | 'pnl' | 'entry' | 'exit' | 'closeDir'

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9%&]+/g, ' ').trim()

// First match wins per column; order matters where names overlap ("Entry
// Price" must not be taken for "Price").
const COLS: [Col, RegExp][] = [
  ['entry', /^(avg |average )?entry price$|^open price$|^avg entry$/],
  ['exit', /^(avg |average )?exit price$|^close price$|^avg exit$/],
  ['closeDir', /^closing direction$|^close direction$/],
  ['date', /^date|^time$|^trade time|^created|^timestamp|^filled time|^close time|^exit time|^update time/],
  ['symbol', /^symbol$|^contracts?$|^pair$|^market$|^instrument/],
  ['side', /^side$|^direction$|^buy sell$/],
  ['price', /^(filled |avg |average |fill |execution |exec )?price$/],
  ['qty', /^quantity$|^qty$|^filled( qty| quantity)?$|^size$|^amount coin$|^exec qty$|^closed size$/],
  ['fee', /^fee$|^fees$|^commission$|^trading fee$|^total fee/],
  ['pnl', /^realized profit$|^realized pnl$|^realised pnl$|^closed p&l$|^closed pnl$|^pnl$|^profit$|^realized p&l$/],
]

export type ColumnMap = Partial<Record<Col, number>> & { feeCols: number[] }

export function mapColumns(header: string[]): ColumnMap {
  const map: ColumnMap = { feeCols: [] }
  header.forEach((raw, i) => {
    const h = norm(raw)
    // Bybit splits fees into opening / closing (and funding): sum them all.
    if ((/fee/.test(h) && !/fee (coin|asset|currency)/.test(h)) || /^commission$/.test(h)) map.feeCols.push(i)
    for (const [col, re] of COLS) {
      if (map[col] == null && re.test(h)) {
        map[col] = i
        break
      }
    }
  })
  return map
}

/** Which shape a header describes, or null when it is not a trade export we know. */
export function detectFormat(map: ColumnMap): ImportFormat | null {
  if (map.entry != null && map.exit != null && map.symbol != null && map.qty != null) return 'closed'
  if (map.date != null && map.symbol != null && map.side != null && map.price != null && map.qty != null) return 'fills'
  return null
}

// ---------------------------------------------------------------------------
// Fills → round trips
// ---------------------------------------------------------------------------

function fillsFrom(rows: string[][], map: ColumnMap): { fills: Fill[]; skipped: number } {
  const fills: Fill[] = []
  let skipped = 0
  for (const r of rows) {
    const t = parseUtc(r[map.date!])
    const price = parseNum(r[map.price!])
    const qty = Math.abs(parseNum(r[map.qty!]))
    const sideRaw = (r[map.side!] ?? '').toLowerCase()
    const side = /buy|long/.test(sideRaw) ? 'buy' : /sell|short/.test(sideRaw) ? 'sell' : null
    const symbol = (r[map.symbol!] ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (!Number.isFinite(t) || !(price > 0) || !(qty > 0) || !side || !symbol) {
      skipped++
      continue
    }
    const fee = map.feeCols.reduce((a, i) => a + Math.abs(parseNum(r[i]) || 0), 0)
    const realized = map.pnl != null ? parseNum(r[map.pnl]) || 0 : 0
    fills.push({ t, symbol, side, price, qty, fee, realized })
  }
  return { fills, skipped }
}

const EPS = 1e-9

/**
 * Round trips from fills, per symbol in time order: a trade opens when the
 * position leaves zero and closes when it returns there. A fill that flips
 * the position (long 1 → sell 3) closes the old trade and opens a new one
 * with the remainder; its fee and realized PnL stay with the closing trade.
 */
export function groupFills(fills: Fill[], hasPnl = true): ImportedTrade[] {
  const bySym = new Map<string, Fill[]>()
  for (const f of fills) {
    const list = bySym.get(f.symbol) ?? []
    list.push(f)
    bySym.set(f.symbol, list)
  }
  const out: ImportedTrade[] = []
  for (const [symbol, list] of bySym) {
    list.sort((a, b) => a.t - b.t)
    let pos = 0
    type Open = ImportedTrade & { inCost: number; inQty: number; outCost: number; outQty: number }
    let cur = null as Open | null
    const open = (f: Fill, qty: number) => {
      cur = {
        symbol,
        side: f.side === 'buy' ? 'long' : 'short',
        entryT: f.t,
        exitT: null,
        entry: f.price,
        exit: null,
        size: qty,
        fees: 0,
        exchangePnl: hasPnl ? 0 : null,
        fills: 0,
        inCost: f.price * qty,
        inQty: qty,
        outCost: 0,
        outQty: 0,
      }
    }
    const finish = () => {
      if (!cur) return
      const c = cur
      out.push({
        symbol: c.symbol,
        side: c.side,
        entryT: c.entryT,
        exitT: c.outQty > 0 ? c.exitT : null,
        entry: c.inCost / c.inQty,
        exit: c.outQty > 0 ? c.outCost / c.outQty : null,
        size: c.inQty,
        fees: c.fees,
        exchangePnl: c.exchangePnl,
        fills: c.fills,
      })
      cur = null
    }
    for (const f of list) {
      const dir = f.side === 'buy' ? 1 : -1
      if (Math.abs(pos) < EPS) {
        open(f, f.qty)
        pos = dir * f.qty
      } else if (Math.sign(pos) === dir) {
        cur!.inCost += f.price * f.qty
        cur!.inQty += f.qty
        pos += dir * f.qty
      } else {
        const closeQty = Math.min(f.qty, Math.abs(pos))
        cur!.outCost += f.price * closeQty
        cur!.outQty += closeQty
        cur!.exitT = f.t
        pos += dir * f.qty
        if (Math.abs(pos) < EPS) pos = 0
      }
      cur!.fees += f.fee
      if (hasPnl) cur!.exchangePnl = (cur!.exchangePnl ?? 0) + f.realized
      cur!.fills++
      if (pos === 0) finish()
      else if (Math.sign(pos) === dir && cur!.outQty > 0) {
        // Flipped through zero: the remainder opens a new trade the other way
        // at this fill's price (its fee and PnL stayed with the closed trade).
        finish()
        open(f, Math.abs(pos))
        cur!.fills = 1
      }
    }
    // Still open at the end of the file: kept as an open trade. Partial exits
    // are dropped — an open journal trade has one entry and no exit yet.
    if (cur) {
      cur.outCost = 0
      cur.outQty = 0
      finish()
    }
  }
  return out.sort((a, b) => a.entryT - b.entryT)
}

// ---------------------------------------------------------------------------
// Closed-position rows
// ---------------------------------------------------------------------------

function closedFrom(rows: string[][], map: ColumnMap): { trades: ImportedTrade[]; skipped: number } {
  const trades: ImportedTrade[] = []
  let skipped = 0
  for (const r of rows) {
    const t = map.date != null ? parseUtc(r[map.date]) : NaN
    const entry = parseNum(r[map.entry!])
    const exit = parseNum(r[map.exit!])
    const qty = Math.abs(parseNum(r[map.qty!]))
    const symbol = (r[map.symbol!] ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const dir = ((map.closeDir != null ? r[map.closeDir] : '') + ' ' + (map.side != null ? r[map.side] : '')).toLowerCase()
    // "Close Long" / "Sell" both mean the position being closed was long.
    const side: 'long' | 'short' | null = /long/.test(dir) ? 'long' : /short/.test(dir) ? 'short' : /sell/.test(dir) ? 'long' : /buy/.test(dir) ? 'short' : null
    if (!Number.isFinite(t) || !(entry > 0) || !(exit > 0) || !(qty > 0) || !symbol || !side) {
      skipped++
      continue
    }
    const fees = map.feeCols.reduce((a, i) => a + Math.abs(parseNum(r[i]) || 0), 0)
    const pnl = map.pnl != null ? parseNum(r[map.pnl]) : NaN
    trades.push({ symbol, side, entryT: t, exitT: t, entry, exit, size: qty, fees, exchangePnl: Number.isFinite(pnl) ? pnl : null, fills: 1 })
  }
  return { trades: trades.sort((a, b) => a.entryT - b.entryT), skipped }
}

// ---------------------------------------------------------------------------
// Entry point + journal conversion
// ---------------------------------------------------------------------------

/** Parse an export; throws a readable message when the header is not a known trade export. */
export function parseTradeExport(text: string): ParsedImport {
  const rows = parseCsv(text)
  if (rows.length < 2) throw new Error('The file has no data rows.')
  const map = mapColumns(rows[0])
  const format = detectFormat(map)
  if (!format)
    throw new Error(
      'Unrecognised columns. Expected a Binance futures Trade History export (Date, Symbol, Side, Price, Quantity, Fee, Realized Profit) or a Bybit Closed P&L export (Contracts, Qty, Entry Price, Exit Price, Closed P&L).',
    )
  const head = rows[0].map(norm).join(' ')
  const source = /realized profit|date utc/.test(head) ? 'Binance' : /closed p&l|contracts/.test(head) ? 'Bybit' : 'CSV'
  const body = rows.slice(1)
  if (format === 'closed') {
    const { trades, skipped } = closedFrom(body, map)
    return { format, source, trades, skipped, rows: body.length }
  }
  const { fills, skipped } = fillsFrom(body, map)
  return { format, source, trades: groupFills(fills, map.pnl != null), skipped, rows: body.length }
}

/** UTC ms → the local "YYYY-MM-DDTHH:mm" a datetime-local input (and Trade.date) uses. */
export function msToLocalInput(ms: number): string {
  const d = new Date(ms)
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

export function toTrade(t: ImportedTrade, source: string): Trade {
  const closed = t.exit != null && t.exitT != null
  return {
    id: newId(),
    date: msToLocalInput(t.entryT),
    symbol: t.symbol,
    side: t.side,
    entry: +t.entry.toPrecision(10),
    exit: closed ? +t.exit!.toPrecision(10) : null,
    exitDate: closed ? msToLocalInput(t.exitT!) : null,
    size: +t.size.toPrecision(10),
    stop: null,
    fees: +t.fees.toFixed(8),
    setup: '',
    notes: `Imported from ${source}${t.fills > 1 ? ` (${t.fills} fills)` : ''}${t.exchangePnl != null ? `; exchange PnL ${t.exchangePnl.toFixed(2)}` : ''}`,
    emotion: '',
  }
}

/** Symbol + entry / exit times + size: the same round trip imported twice gets the same key. */
export const dupKey = (t: Pick<Trade, 'symbol' | 'date' | 'exitDate' | 'size'>): string =>
  [t.symbol, t.date, t.exitDate ?? '', t.size.toPrecision(8)].join('|')

export type PreviewRow = { trade: Trade; imported: ImportedTrade; duplicate: boolean }

/** Trades to show before importing, each flagged when the journal (or the file itself) already has it. */
export function previewImport(parsed: ParsedImport, existing: Trade[], source: string): PreviewRow[] {
  const seen = new Set(existing.map(dupKey))
  return parsed.trades.map((imported) => {
    const trade = toTrade(imported, source)
    const k = dupKey(trade)
    const duplicate = seen.has(k)
    seen.add(k)
    return { trade, imported, duplicate }
  })
}
