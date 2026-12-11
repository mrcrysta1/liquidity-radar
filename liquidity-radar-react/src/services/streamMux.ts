// One combined-stream Binance socket for the focused symbol's live streams, and
// (KlineHub, below) the shared socket the companion charts ride on.
//
// The main chart used to open four sockets per symbol (ticker, trade tape,
// kline, depth) and close all four on every coin or timeframe switch. Binance
// takes ~2s to answer a client's Close frame and pings every connection on its
// own schedule; a ping landing inside that window makes Chrome fail the socket
// ("Ping received after close"), and a quick switch closed sockets that were
// still connecting. Here the socket stays up across switches: the wanted set
// is replaced and the difference is sent as one UNSUBSCRIBE and one SUBSCRIBE
// frame. The socket is only closed when nothing has been wanted for a while,
// when it stalls, or when the host changes.
//
// Binance drops a connection that sends more than 5 frames a second, so
// changes are coalesced and flushes are spaced at least `minGapMs` apart.
//
// Dependency-free so scripts/test-engines.mjs can load it in Node with a fake
// WebSocket.

export type StreamHandler = (data: unknown) => void

export interface MuxOptions {
  /** Combined-stream endpoint, e.g. wss://stream.binance.com:9443/stream */
  base: string
  /** Delay before a change is sent, so bursts coalesce. */
  flushMs: number
  /** Minimum spacing between flushes (each is at most two frames). */
  minGapMs: number
  /** Close the socket after this long with nothing wanted. */
  idleCloseMs: number
  /** Silence after which a stream counts as stalled (0 = never). */
  stallMs?: (stream: string) => number
  /** A stream went live (`up`) or stopped; `dropped` when the socket was lost rather than unsubscribed. */
  onLive?: (stream: string, up: boolean, dropped: boolean) => void
  /** The live set changed (open, drop, flush). */
  onChange?: () => void
  /** The socket was lost without being asked to close. */
  onDrop?: (reason: string) => void
  /**
   * Put the wanted streams on the connect URL (default), so the first data
   * needs no extra frame. `false` connects to the bare endpoint and sends one
   * SUBSCRIBE as soon as it opens (what the kline hub always did).
   */
  streamsInUrl?: boolean
  /** Streams per SUBSCRIBE / UNSUBSCRIBE frame (default: all in one frame). */
  maxPerFrame?: number
  /** Reconnect backoff: `retryBaseMs` x 2^attempt, capped at 30s, plus up to `retryJitterMs`. */
  retryBaseMs?: number
  retryJitterMs?: number
}

interface SocketLike {
  readyState?: number
  send(data: string): void
  close(): void
  onopen: ((ev?: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev?: unknown) => void) | null
  onerror: ((ev?: unknown) => void) | null
}

export class StreamMux {
  private opts: MuxOptions
  private ws: SocketLike | null = null
  private open = false
  private attempt = 0
  private msgId = 1
  private wanted = new Map<string, StreamHandler>()
  /** Streams the server is subscribed to on the current socket. */
  private server = new Set<string>()
  /** Last message (or subscription) time per subscribed stream. */
  private since = new Map<string, number>()
  private lastFlush = 0
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  /** Sockets created — the tests use it to prove switches reuse the socket. */
  socketsOpened = 0

  constructor(opts: Partial<MuxOptions> & { base: string }) {
    this.opts = { flushMs: 100, minGapMs: 600, idleCloseMs: 30_000, ...opts }
  }

  get connected(): boolean {
    return this.open
  }

  /** Wanted streams the open socket is actually subscribed to. */
  get liveCount(): number {
    if (!this.open) return 0
    let n = 0
    this.wanted.forEach((_h, k) => {
      if (this.server.has(k)) n++
    })
    return n
  }

  /** Replace the wanted set. A stream already subscribed keeps flowing to its new handler. */
  want(streams: Record<string, StreamHandler>): void {
    this.wanted = new Map(Object.entries(streams))
    if (this.wanted.size) {
      if (this.idleTimer) {
        clearTimeout(this.idleTimer)
        this.idleTimer = null
      }
      this.ensure()
    } else {
      // Nothing to reconnect for.
      if (this.retryTimer) {
        clearTimeout(this.retryTimer)
        this.retryTimer = null
      }
      this.scheduleIdleClose()
    }
    this.scheduleFlush()
  }

  /** Replace the socket if a live stream has gone quiet. Returns true when it did. */
  check(now = Date.now()): boolean {
    if (!this.open || !this.opts.stallMs) return false
    for (const k of this.server) {
      if (!this.wanted.has(k)) continue
      const limit = this.opts.stallMs(k)
      if (limit > 0 && now - (this.since.get(k) ?? now) > limit) {
        this.retire()
        this.opts.onDrop?.('stalled ' + k)
        this.retry()
        return true
      }
    }
    return false
  }

  /** Milliseconds since `stream` last delivered a message; Infinity while it is not live. */
  ageOf(stream: string, now = Date.now()): number {
    if (!this.open || !this.server.has(stream)) return Infinity
    const t = this.since.get(stream)
    return t == null ? Infinity : now - t
  }

  /** The network came back: skip the remaining backoff. */
  wake(): void {
    if (this.ws || !this.retryTimer) return
    clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.ensure()
  }

  /**
   * Back in view (tab shown again, app resumed): a socket whose every live
   * stream has been silent longer than `silenceMs` is replaced now, without
   * waiting for the per-stream stall limits (20–45 s) and the 5 s check. A
   * phone's socket is often half-dead after the app sat in the background:
   * the OS dropped the connection, but no close ever arrived, so the chart
   * sat on a closed bar ("SYNC") for most of a minute. Returns true when it
   * reconnected. A pending backoff is skipped instead (see wake()).
   */
  revive(silenceMs: number, now = Date.now()): boolean {
    if (!this.ws && this.retryTimer) {
      this.wake()
      return true
    }
    if (!this.open || !this.server.size) return false
    let newest = 0
    for (const k of this.server) newest = Math.max(newest, this.since.get(k) ?? 0)
    if (now - newest <= silenceMs) return false
    this.retire()
    this.opts.onDrop?.('silent on return')
    // Not a failing network: reconnect at once, not after a backoff (if the
    // host really is down, the close that follows starts the backoff afresh).
    this.attempt = 0
    this.ensure()
    return true
  }

  /** Close the socket and forget everything (e.g. the host changes). */
  dispose(): void {
    this.wanted.clear()
    for (const t of [this.flushTimer, this.retryTimer, this.idleTimer]) if (t) clearTimeout(t)
    this.flushTimer = this.retryTimer = this.idleTimer = null
    this.retire()
  }

  private scheduleFlush(): void {
    if (this.flushTimer || !this.open) return
    const wait = Math.max(this.opts.flushMs, this.lastFlush + this.opts.minGapMs - Date.now())
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.flush()
    }, wait)
  }

  /** Bring the server's subscriptions in line with the wanted set. */
  private flush(): void {
    if (!this.open || !this.ws) return
    // A socket already closing (Binance answers a client Close ~2s late)
    // logged "WebSocket is already in CLOSING or CLOSED state" for every
    // frame sent into it during a fast switch; its close handler reconnects
    // and resubscribes the wanted set, so there is nothing to send here.
    if (this.ws.readyState !== undefined && this.ws.readyState !== 1) return
    const add: string[] = []
    const del: string[] = []
    this.wanted.forEach((_h, k) => {
      if (!this.server.has(k)) add.push(k)
    })
    this.server.forEach((k) => {
      if (!this.wanted.has(k)) del.push(k)
    })
    if (!add.length && !del.length) return
    this.lastFlush = Date.now()
    const per = this.opts.maxPerFrame || Infinity
    for (let i = 0; i < del.length; i += per) {
      const params = del.slice(i, i + per)
      this.send({ method: 'UNSUBSCRIBE', params, id: this.msgId++ })
      params.forEach((k) => {
        this.server.delete(k)
        this.since.delete(k)
        this.opts.onLive?.(k, false, false)
      })
    }
    const now = Date.now()
    for (let i = 0; i < add.length; i += per) {
      const params = add.slice(i, i + per)
      this.send({ method: 'SUBSCRIBE', params, id: this.msgId++ })
      params.forEach((k) => {
        this.server.add(k)
        this.since.set(k, now)
        this.opts.onLive?.(k, true, false)
      })
    }
    this.opts.onChange?.()
  }

  private send(m: unknown): void {
    try {
      this.ws?.send(JSON.stringify(m))
    } catch (e) {
      /* the close handler recovers */
    }
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer || !this.ws) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (!this.wanted.size) this.retire()
    }, this.opts.idleCloseMs)
  }

  /** Forget the current socket and close it, without scheduling a reconnect. */
  private retire(): void {
    const ws = this.ws
    this.drop(false)
    if (!ws) return
    // Handlers are already detached, so nothing from this socket reaches the
    // app again. A socket still connecting is aborted outright; deferring the
    // close until it opens would only add a Close handshake (and its ping race).
    try {
      ws.close()
    } catch (e) {
      /* ignore */
    }
  }

  private drop(lost: boolean): void {
    const ws = this.ws
    if (ws) ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
    const was = this.open
    this.ws = null
    this.open = false
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    if (was) this.server.forEach((k) => this.opts.onLive?.(k, false, lost))
    this.server.clear()
    this.since.clear()
    if (was) this.opts.onChange?.()
  }

  private ensure(): void {
    if (this.ws || this.retryTimer || !this.wanted.size) return
    const inUrl = this.opts.streamsInUrl !== false
    const names = inUrl ? [...this.wanted.keys()] : []
    let ws: SocketLike
    try {
      const Ctor = (globalThis as unknown as { WebSocket: new (url: string) => SocketLike })
        .WebSocket
      // The streams ride on the URL, so the first data needs no extra frame.
      ws = new Ctor(inUrl ? this.opts.base + '?streams=' + names.join('/') : this.opts.base)
    } catch (e) {
      this.retry()
      return
    }
    this.socketsOpened++
    this.ws = ws
    this.server = new Set(names)
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.open = true
      this.attempt = 0
      const now = Date.now()
      this.server.forEach((k) => {
        this.since.set(k, now)
        this.opts.onLive?.(k, true, false)
      })
      this.opts.onChange?.()
      // The wanted set may have changed while connecting; a bare-URL socket
      // subscribes everything it wants right away.
      if (inUrl) this.scheduleFlush()
      else this.flush()
      if (!this.wanted.size) this.scheduleIdleClose()
    }
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return
      let m: { stream?: string; data?: unknown }
      try {
        m = JSON.parse(String(ev.data))
      } catch (e) {
        return
      }
      // Subscription acks ({result, id}) carry no stream.
      if (!m || !m.stream || m.data === undefined) return
      const h = this.wanted.get(m.stream)
      if (!h || !this.server.has(m.stream)) return // unsubscribed; frames still in flight
      this.since.set(m.stream, Date.now())
      h(m.data)
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.drop(true)
      this.opts.onDrop?.('closed')
      this.retry()
    }
    ws.onerror = () => {
      /* onclose follows and recovers */
    }
  }

  private retry(): void {
    if (this.retryTimer || !this.wanted.size) return
    // 1.2s x 2^attempt (hub: 0.5s x 2^attempt), capped at 30s, with jitter.
    // The exponent cap only keeps the power finite; the 30s cap bites first.
    const delay =
      Math.min(30_000, (this.opts.retryBaseMs ?? 1200) * Math.pow(2, Math.min(this.attempt++, 10))) +
      Math.floor(Math.random() * (this.opts.retryJitterMs ?? 400))
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.ensure()
    }, delay)
  }
}

// ---- Shared kline hub -------------------------------------------------------
//
// The companion / workspace charts share one socket, with subscriptions
// reference-counted per stream. This used to be its own multiplexer
// (services/klineHub.ts, ported from the Pro terminal); it is now a thin layer
// over StreamMux with the hub's own timings: a bare connect URL and one
// SUBSCRIBE on open, frames of at most 100 streams, 250ms coalescing, no
// minimum gap, a 15s idle close and a 0.5s x 2^n reconnect backoff.

/** A kline event exactly as Binance sends it (`{ e: 'kline', s, k: {...} }`). */
export type KlineEvent = { e: string; s?: string; k: Record<string, unknown> }
export type KlineHandler = (d: KlineEvent) => void
/** An aggTrade event as Binance sends it (`{ e: 'aggTrade', s, p, q, T, m }`). */
export type AggTradeEvent = { e: string; s?: string; p: string | number; q: string | number; T: number; m?: boolean; E?: number }

/** Binance allows 1024 streams per connection; stay well inside it. */
export const MAX_HUB_STREAMS = 200

export interface HubOptions {
  url: string
  /** Delay before pending (un)subscriptions are sent, so bursts coalesce. */
  flushMs: number
  /** Close the socket after this long with no subscriptions. */
  idleCloseMs: number
  onStatus?: (up: boolean, url: string) => void
}

export class KlineHub {
  private opts: HubOptions
  private mux: StreamMux
  private subs = new Map<string, Set<KlineHandler>>()
  private up = false

  constructor(opts: Partial<HubOptions> = {}) {
    this.opts = {
      url: 'wss://stream.binance.com:9443/stream',
      // A cell's switch used to wait 250ms before its SUBSCRIBE went out.
      flushMs: 100,
      idleCloseMs: 15_000,
      ...opts,
    }
    this.mux = new StreamMux({
      base: this.opts.url,
      flushMs: this.opts.flushMs,
      minGapMs: 0,
      idleCloseMs: this.opts.idleCloseMs,
      streamsInUrl: false,
      maxPerFrame: 100,
      retryBaseMs: 500,
      retryJitterMs: 300,
      onChange: () => {
        const now = this.mux.connected
        if (now === this.up) return
        this.up = now
        this.opts.onStatus?.(now, this.opts.url)
      },
    })
  }

  get streamCount(): number {
    return this.subs.size
  }
  get connected(): boolean {
    return this.mux.connected
  }
  /** Sockets created — the tests use it to prove multiplexing. */
  get socketsOpened(): number {
    return this.mux.socketsOpened
  }

  /** `sym` is a Binance symbol (BTCUSDT), `interval` a native Binance interval. */
  static key(sym: string, interval: string): string {
    return sym.toLowerCase() + '@kline_' + interval
  }
  static tradeKey(sym: string): string {
    return sym.toLowerCase() + '@aggTrade'
  }

  subscribe(sym: string, interval: string, h: KlineHandler): () => void {
    return this.follow(KlineHub.key(sym, interval), h)
  }

  /**
   * The symbol's trade tape (every fill, no cadence limit), for cells that
   * want their last bar to move between the 2s kline frames.
   */
  subscribeTrades(sym: string, h: (d: AggTradeEvent) => void): () => void {
    return this.follow(KlineHub.tradeKey(sym), h as unknown as KlineHandler)
  }

  private follow(k: string, h: KlineHandler): () => void {
    let set = this.subs.get(k)
    if (!set) {
      if (this.subs.size >= MAX_HUB_STREAMS)
        throw new Error('Stream limit reached (' + MAX_HUB_STREAMS + ')')
      set = new Set()
      this.subs.set(k, set)
      this.sync()
    }
    set.add(h)
    let done = false
    return () => {
      if (done) return
      done = true
      const s = this.subs.get(k)
      if (!s) return
      s.delete(h)
      if (s.size) return
      this.subs.delete(k)
      this.sync()
    }
  }

  /** Hand the mux the current stream set; each stream fans out to its subscribers. */
  private sync(): void {
    const want: Record<string, StreamHandler> = {}
    this.subs.forEach((_s, k) => {
      want[k] = (data) => this.deliver(k, data)
    })
    this.mux.want(want)
  }

  private deliver(k: string, data: unknown): void {
    const d = data as KlineEvent | null
    if (!d) return
    // Each key names its own event type; anything else on the stream is noise.
    if (k.endsWith('@aggTrade') ? d.e !== 'aggTrade' : d.e !== 'kline' || !d.k) return
    const set = this.subs.get(k)
    if (!set) return
    set.forEach((h) => {
      try {
        h(d)
      } catch (e) {
        /* one bad handler must not starve the rest */
      }
    })
  }
}
