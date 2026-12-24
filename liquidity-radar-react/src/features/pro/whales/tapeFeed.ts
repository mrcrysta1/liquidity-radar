// Live whale trades from Hyperliquid's WebSocket (wss://api.hyperliquid.xyz/ws,
// free, no key). One socket for the panel, opened by the first consumer and
// closed by the last unmount; it subscribes to the `trades` channel per coin
// and sends `{"method":"ping"}` every 30 s (the server drops idle sockets
// after 60 s). Reconnects with exponential backoff, re-subscribing on open.
//
// The store keeps only trades ≥ MIN_THRESHOLD (the smallest selectable
// threshold), so a tighter filter is applied client-side with no reconnect.
// The tape starts when the panel opens: Hyperliquid has no public trade
// history endpoint for a backfill.
import { useEffect, useSyncExternalStore } from 'react'
import { MIN_THRESHOLD, TAPE_MAX, parseTradesFrame, pushTrades } from './tapeMath'
import type { WhaleTrade } from './tapeMath'

export const HL_WS_URL = 'wss://api.hyperliquid.xyz/ws'
const PING_MS = 30_000
const FAILS_UNAVAILABLE = 3

export type TapeStatus = 'connecting' | 'open' | 'retrying' | 'unavailable'

export type TapeSnapshot = {
  tape: WhaleTrade[]
  status: TapeStatus
  /** When the current socket opened (ms epoch), 0 before the first open. */
  since: number
  /** Coins currently subscribed on the open socket. */
  coins: string[]
  /** Time the snapshot was taken, so rolling windows are measured from one clock. */
  now: number
  version: number
}

let snap: TapeSnapshot = fresh()
let refs = 0
let wanted: string[] = []
let ws: WebSocket | null = null
let alive = false
let fails = 0
let retry: ReturnType<typeof setTimeout> | null = null
let ping: ReturnType<typeof setInterval> | null = null
let emitTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function fresh(): TapeSnapshot {
  return { tape: [], status: 'connecting', since: 0, coins: [], now: Date.now(), version: 0 }
}

// Active coins print many times a second; repaint at most every 400 ms.
function emit(): void {
  if (emitTimer) return
  emitTimer = setTimeout(() => {
    emitTimer = null
    snap = { ...snap, now: Date.now(), version: snap.version + 1 }
    listeners.forEach((fn) => fn())
  }, 400)
}

function setStatus(s: TapeStatus): void {
  if (snap.status === s) return
  snap.status = s
  emit()
}

const sub = (coin: string, on: boolean) =>
  JSON.stringify({ method: on ? 'subscribe' : 'unsubscribe', subscription: { type: 'trades', coin } })

/** Bring the open socket's subscriptions in line with `wanted`. */
function sync(): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  const have = new Set(snap.coins)
  const want = new Set(wanted)
  for (const c of want) if (!have.has(c)) ws.send(sub(c, true))
  for (const c of have) if (!want.has(c)) ws.send(sub(c, false))
  snap.coins = [...wanted]
  emit()
}

function schedule(): void {
  fails++
  setStatus(fails >= FAILS_UNAVAILABLE ? 'unavailable' : 'retrying')
  retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(fails, 5)))
}

function connect(): void {
  retry = null
  if (!alive) return
  try {
    ws = new WebSocket(HL_WS_URL)
  } catch {
    schedule()
    return
  }
  const self = ws
  self.onopen = () => {
    fails = 0
    snap.since = Date.now()
    snap.coins = []
    setStatus('open')
    sync()
    ping = setInterval(() => {
      if (self.readyState === WebSocket.OPEN) self.send('{"method":"ping"}')
    }, PING_MS)
  }
  self.onmessage = (ev: MessageEvent) => {
    if (typeof ev.data !== 'string') return
    let raw: unknown
    try {
      raw = JSON.parse(ev.data)
    } catch {
      return
    }
    const add = parseTradesFrame(raw, MIN_THRESHOLD)
    if (!add.length) return
    snap.tape = pushTrades(snap.tape, add, TAPE_MAX)
    emit()
  }
  self.onclose = () => {
    if (ping) clearInterval(ping)
    ping = null
    if (ws !== self) return
    ws = null
    if (alive) schedule()
  }
  self.onerror = () => {
    /* onclose follows and schedules the retry */
  }
}

function start(): void {
  snap = fresh()
  alive = true
  fails = 0
  connect()
}

function stop(): void {
  alive = false
  if (retry) clearTimeout(retry)
  retry = null
  if (ping) clearInterval(ping)
  ping = null
  const old = ws
  ws = null
  if (old) {
    old.onopen = old.onmessage = old.onclose = old.onerror = null
    try {
      old.close()
    } catch {
      /* ignore */
    }
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  if (refs++ === 0) start()
  return () => {
    listeners.delete(fn)
    if (--refs === 0) stop()
  }
}

/** Replace the coin list the socket should follow. Safe to call before open: applied on open. */
export function setTapeCoins(coins: string[]): void {
  wanted = [...coins]
  sync()
}

/**
 * The live tape for `coins`. Mounting the first consumer opens the socket, the
 * last unmount closes it; changing `coins` (un)subscribes in place.
 */
export function useWhaleTape(coins: string[]): TapeSnapshot {
  const key = coins.join(',')
  const s = useSyncExternalStore(subscribe, () => snap)
  useEffect(() => {
    setTapeCoins(key ? key.split(',') : [])
  }, [key])
  return s
}
