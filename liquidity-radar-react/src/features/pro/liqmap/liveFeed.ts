// Live liquidations from Binance, Bybit and OKX for the Pro Desk.
//
// Binance comes from the app's one shared !forceOrder@arr socket
// (features/advanced/liquidations): this module only subscribes to it and
// never closes it, since the chart's layer uses it too. Bybit and OKX get
// their own sockets, opened while the panel is mounted (ref-counted) and
// closed when it unmounts. Each reconnects with exponential backoff; a venue
// that keeps failing shows as unavailable without holding the others up.
//
// Binance and OKX push at most the latest liquidation per contract per
// second, so their totals are a lower bound. The session starts when the
// panel opens: there is no public liquidation history to backfill from.
import { useSyncExternalStore } from 'react'
import { initLiquidations, liqStreamOpenedAt, onForceOrder } from '../../advanced/liquidations'
import { state } from '../../../services/store'
import { fetchBybitTop, fetchOkxSpecs } from './api'
import {
  addToBook,
  biggest,
  emptyBook,
  fromBinance,
  fromBybit,
  fromOkx,
  pushTape,
  type Book,
  type Exchange,
  type LiveLiq,
  type OkxSpec,
} from './liveMath'

export type VenueStatus = 'connecting' | 'open' | 'retrying' | 'unavailable'

const BYBIT_WS = 'wss://stream.bybit.com/v5/public/linear'
// OKX is retiring port 8443 (its own notice on connect); 443 is the same service.
const OKX_WS = 'wss://ws.okx.com:443/ws/v5/public'
const TAPE_MAX = 500
/** After this many failed connects in a row a venue is shown as unavailable (it keeps retrying). */
const FAILS_UNAVAILABLE = 3

export type LiveSnapshot = {
  book: Book
  tape: LiveLiq[]
  big: LiveLiq | null
  since: number
  status: Record<Exchange, VenueStatus>
  /** Bybit symbols subscribed. */
  bybitSyms: string[]
  /** When this snapshot was taken: windows are measured from here, not render time. */
  now: number
  version: number
}

let snap: LiveSnapshot = fresh()
let refs = 0
let stopFns: Array<() => void> = []
const listeners = new Set<() => void>()
let emitTimer: ReturnType<typeof setTimeout> | null = null

function fresh(): LiveSnapshot {
  return {
    book: emptyBook(),
    tape: [],
    big: null,
    since: Date.now(),
    status: { binance: 'connecting', bybit: 'connecting', okx: 'connecting' },
    bybitSyms: [],
    now: Date.now(),
    version: 0,
  }
}

// Liquidation bursts can be hundreds a second: repaint at most every 500ms.
function emit(): void {
  if (emitTimer) return
  emitTimer = setTimeout(() => {
    emitTimer = null
    snap = { ...snap, now: Date.now(), version: snap.version + 1 }
    listeners.forEach((fn) => fn())
  }, 500)
}

function setStatus(ex: Exchange, s: VenueStatus): void {
  if (snap.status[ex] === s) return
  snap.status = { ...snap.status, [ex]: s }
  emit()
}

function ingest(e: LiveLiq | null): void {
  if (!e || !(e.usd > 0)) return
  const now = Date.now()
  addToBook(snap.book, e, now)
  snap.tape = pushTape(snap.tape, e, TAPE_MAX)
  snap.big = biggest(snap.big, e)
  emit()
}

type SocketOpts = {
  ex: Exchange
  url: string
  onOpen: (ws: WebSocket) => void
  onMessage: (data: string) => void
  pingMs: number
  ping: string
}

/** A socket that reconnects with backoff until the returned stop() is called. */
function keepSocket(o: SocketOpts): () => void {
  let ws: WebSocket | null = null
  let alive = true
  let fails = 0
  let retry: ReturnType<typeof setTimeout> | null = null
  let ping: ReturnType<typeof setInterval> | null = null
  const schedule = () => {
    fails++
    setStatus(o.ex, fails >= FAILS_UNAVAILABLE ? 'unavailable' : 'retrying')
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(fails, 5))
    retry = setTimeout(connect, delay)
  }
  function connect(): void {
    retry = null
    if (!alive) return
    try {
      ws = new WebSocket(o.url)
    } catch {
      schedule()
      return
    }
    const self = ws
    self.onopen = () => {
      fails = 0
      setStatus(o.ex, 'open')
      o.onOpen(self)
      ping = setInterval(() => {
        if (self.readyState === WebSocket.OPEN) self.send(o.ping)
      }, o.pingMs)
    }
    self.onmessage = (ev: MessageEvent) => {
      if (typeof ev.data === 'string') o.onMessage(ev.data)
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
  connect()
  return () => {
    alive = false
    if (retry) clearTimeout(retry)
    if (ping) clearInterval(ping)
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
}

const parse = (s: string): unknown => {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

function start(): void {
  snap = fresh()
  let stopped = false
  stopFns.push(() => {
    stopped = true
  })

  // Binance: the shared socket (initLiquidations is idempotent).
  stopFns.push(onForceOrder((o) => ingest(fromBinance(o))))
  initLiquidations()
  // The shared socket reports its own state; poll it, and repaint so the
  // rolling windows move on even when nothing is being liquidated.
  const tick = () => {
    setStatus('binance', state.liqWs === 'open' ? 'open' : liqStreamOpenedAt() ? 'retrying' : 'connecting')
    emit()
  }
  tick()
  const tickId = setInterval(tick, 5_000)
  stopFns.push(() => clearInterval(tickId))

  // Bybit: one topic per symbol, so subscribe to the current top by turnover.
  void fetchBybitTop().then((syms) => {
    if (stopped) return
    snap.bybitSyms = syms
    stopFns.push(
      keepSocket({
        ex: 'bybit',
        url: BYBIT_WS,
        pingMs: 20_000,
        ping: JSON.stringify({ op: 'ping' }),
        // Chunks of 10 topics per request, Bybit's per-request cap.
        onOpen: (ws) => {
          for (let i = 0; i < syms.length; i += 10)
            ws.send(JSON.stringify({ op: 'subscribe', args: syms.slice(i, i + 10).map((s) => 'allLiquidation.' + s) }))
        },
        onMessage: (d) => fromBybit(parse(d)).forEach(ingest),
      }),
    )
  })

  // OKX sizes are in contracts: without the contract specs nothing can be
  // priced in USD, so OKX is shown unavailable instead of guessed.
  void fetchOkxSpecs().then((specs: Map<string, OkxSpec>) => {
    if (stopped) return
    if (!specs.size) {
      setStatus('okx', 'unavailable')
      return
    }
    stopFns.push(
      keepSocket({
        ex: 'okx',
        url: OKX_WS,
        pingMs: 25_000,
        ping: 'ping',
        onOpen: (ws) => ws.send(JSON.stringify({ op: 'subscribe', args: [{ channel: 'liquidation-orders', instType: 'SWAP' }] })),
        onMessage: (d) => {
          if (d !== 'pong') fromOkx(parse(d), specs).forEach(ingest)
        },
      }),
    )
  })
}

function stop(): void {
  stopFns.forEach((fn) => fn())
  stopFns = []
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  if (refs++ === 0) start()
  return () => {
    listeners.delete(fn)
    if (--refs === 0) stop()
  }
}

/** Live liquidation state; mounting the first consumer opens the sockets, the last unmount closes them. */
export function useLiveLiqs(): LiveSnapshot {
  return useSyncExternalStore(subscribe, () => snap)
}
