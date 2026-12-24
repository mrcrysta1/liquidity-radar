// Pure logic for the live whale-trade tape: parsing Hyperliquid `trades`
// WebSocket frames, the size filter, the rolling buy/sell totals per coin and
// the coin/threshold settings. No network, no DOM: everything is tested.
import { normAddress } from './math'

export type WhaleTrade = {
  id: string // Hyperliquid trade id (tid) as a string; falls back to hash+time
  coin: string
  side: 'buy' | 'sell' // the taker's side: "B" = taker bought, "A" = taker sold
  px: number
  size: number // coin units
  notional: number // USD = px × size
  time: number // ms epoch from the exchange
  buyer: string | null
  seller: string | null
}

/** Threshold choices (USD). The feed keeps everything ≥ the smallest one so switching is instant. */
export const TAPE_THRESHOLDS = [100_000, 250_000, 1_000_000, 5_000_000] as const
export type TapeThreshold = (typeof TAPE_THRESHOLDS)[number]
export const DEFAULT_THRESHOLD: TapeThreshold = 250_000
export const MIN_THRESHOLD: TapeThreshold = TAPE_THRESHOLDS[0]

export const DEFAULT_COINS = ['BTC', 'ETH', 'SOL']
export const MAX_COINS = 8
export const TAPE_MAX = 400
export const FLOW_WINDOW_MS = 60 * 60_000

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}

/**
 * Trades from one `{"channel":"trades","data":[...]}` frame. Anything that is
 * not such a frame (subscriptionResponse, pong, garbage) gives an empty list.
 * Trades below `minNotional` are dropped here so the store never grows with
 * retail prints.
 */
export function parseTradesFrame(raw: unknown, minNotional = MIN_THRESHOLD): WhaleTrade[] {
  if (!raw || typeof raw !== 'object') return []
  const o = raw as { channel?: unknown; data?: unknown }
  if (o.channel !== 'trades' || !Array.isArray(o.data)) return []
  const out: WhaleTrade[] = []
  for (const t of o.data) {
    if (!t || typeof t !== 'object') continue
    const r = t as Record<string, unknown>
    if (typeof r.coin !== 'string') continue
    const px = num(r.px)
    const size = num(r.sz)
    const notional = px * size
    if (!(notional >= minNotional)) continue
    const users = Array.isArray(r.users) ? r.users : []
    const addr = (v: unknown) => (typeof v === 'string' ? normAddress(v) : null)
    const time = num(r.time)
    const tid = r.tid
    const id =
      typeof tid === 'number' || typeof tid === 'string'
        ? String(tid)
        : (typeof r.hash === 'string' ? r.hash : '') + ':' + time + ':' + size
    out.push({
      id,
      coin: r.coin,
      side: r.side === 'B' ? 'buy' : 'sell',
      px,
      size,
      notional,
      time,
      buyer: addr(users[0]),
      seller: addr(users[1]),
    })
  }
  return out
}

/**
 * Newest first, capped at `max`, duplicates (same id) dropped — Hyperliquid
 * resends the last trades after a reconnect.
 */
export function pushTrades(tape: WhaleTrade[], add: WhaleTrade[], max = TAPE_MAX): WhaleTrade[] {
  if (!add.length) return tape
  const seen = new Set(tape.map((t) => t.id))
  const fresh = add.filter((t) => !seen.has(t.id) && (seen.add(t.id), true))
  if (!fresh.length) return tape
  fresh.sort((a, b) => b.time - a.time)
  return [...fresh, ...tape].slice(0, max)
}

/** Trades at or above the chosen threshold and in the chosen coin list. */
export function filterTape(tape: WhaleTrade[], threshold: number, coins: string[]): WhaleTrade[] {
  const set = new Set(coins)
  return tape.filter((t) => t.notional >= threshold && set.has(t.coin))
}

export type CoinFlow = { coin: string; buy: number; sell: number; net: number; trades: number }

/**
 * Whale buy vs sell notional per coin over the trailing `windowMs` ending at
 * `now`, for trades ≥ `threshold`. Coins with no trade are still listed (all
 * zero) and the list keeps the `coins` order, so the bars never jump around.
 */
export function flowByCoin(tape: WhaleTrade[], coins: string[], threshold: number, now: number, windowMs = FLOW_WINDOW_MS): CoinFlow[] {
  const m = new Map<string, CoinFlow>()
  for (const c of coins) m.set(c, { coin: c, buy: 0, sell: 0, net: 0, trades: 0 })
  const from = now - windowMs
  for (const t of tape) {
    if (t.notional < threshold || t.time < from) continue
    const e = m.get(t.coin)
    if (!e) continue
    if (t.side === 'buy') e.buy += t.notional
    else e.sell += t.notional
    e.trades++
  }
  for (const e of m.values()) e.net = e.buy - e.sell
  return [...m.values()]
}

/** Which of the trade's two users are known whales (leaderboard or watch list). */
export function knownSides(t: WhaleTrade, known: ReadonlySet<string>): { buyer: boolean; seller: boolean } {
  return { buyer: !!t.buyer && known.has(t.buyer), seller: !!t.seller && known.has(t.seller) }
}

/**
 * A coin ticker as Hyperliquid names it: upper-case, no "USDT"/"-PERP"
 * suffix, 1–12 chars of A–Z, 0–9. Null when it cannot be one.
 */
export function normCoin(s: string): string | null {
  let c = s.trim().toUpperCase()
  c = c.replace(/[-_/ ]?(USDT|USDC|USD|PERP)$/u, '').replace(/-PERP$/u, '')
  return /^[A-Z0-9]{1,12}$/u.test(c) ? c : null
}

/** Add a coin to the list (max MAX_COINS, no duplicates); unchanged list when it cannot be added. */
export function addCoin(coins: string[], raw: string): string[] {
  const c = normCoin(raw)
  if (!c || coins.includes(c) || coins.length >= MAX_COINS) return coins
  return [...coins, c]
}

export const removeCoin = (coins: string[], c: string): string[] => coins.filter((x) => x !== c)

/** Validate a persisted settings blob (localStorage can hold anything). */
export function readTapeSettings(raw: unknown): { coins: string[]; threshold: TapeThreshold } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as { coins?: unknown; threshold?: unknown }
  const coins = Array.isArray(o.coins)
    ? o.coins.map((c) => (typeof c === 'string' ? normCoin(c) : null)).filter((c): c is string => !!c)
    : []
  const uniq = [...new Set(coins)].slice(0, MAX_COINS)
  const th = TAPE_THRESHOLDS.find((t) => t === o.threshold) ?? DEFAULT_THRESHOLD
  return { coins: uniq.length ? uniq : [...DEFAULT_COINS], threshold: th }
}
