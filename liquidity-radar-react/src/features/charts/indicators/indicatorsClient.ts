// Built-in indicators computed off the main thread.
//
// Each indicator renderer (the main chart, every multi-chart and companion
// panel) opens a channel. A draw first asks for the catalogue instances over
// its candles (request), then draws what the last answer has (view):
//
//  - The channel compares the candles with what the worker already holds and
//    sends only the bars that changed (one on a live tick), plus the
//    instances and higher-timeframe bars when those changed.
//  - One request is in flight per channel. A request made meanwhile is held
//    (the newest replaces the one before) and sent when the answer lands, so
//    the newest state always wins and nothing piles up behind a slow phone.
//    The redraw an answer triggers asks for nothing itself: the worker runs
//    at the chart's refresh pace, not as fast as it can answer.
//  - Answers carry, per output, only the values that changed; the channel
//    patches its arrays and remembers from which bar each output changed, so
//    the renderer can hand the chart those points with series.update rather
//    than re-sending the whole history.
//
// Where no worker can be started (tests under jsdom, an old WebView), or once
// the worker fails, view() returns null and the renderer computes on the
// page exactly as before.
import type { CandleFlat } from '../../../services/market'
import type { Series } from './math'
import { applyPatch, computeSigs, wireItem } from './compute.ts'
import type { ComputeItem } from './compute.ts'
import type { IndRequest, IndResponse, WireCandle } from './indicatorsProtocol'
import type { ExtSeries } from './mathExtra'

let worker: Worker | null = null
let broken = false
let seq = 0
let chartSeq = 0
const channels = new Map<number, Channel>()

function getWorker(): Worker | null {
  if (worker || broken || typeof Worker === 'undefined') return worker
  try {
    worker = new Worker(new URL('./indicators.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<IndResponse>) => channels.get(e.data.chart)?.onReply(e.data)
    worker.onerror = () => breakAll()
  } catch {
    breakAll()
  }
  return worker
}

/** The worker died or could not start: every channel computes on the page. */
function breakAll(): void {
  broken = true
  try {
    worker?.terminate()
  } catch {
    /* already gone */
  }
  worker = null
  channels.forEach((ch) => ch.fail())
}

// Taker-buy volume rides along when the kline has it (delta indicators).
const wire = (c: CandleFlat): WireCandle =>
  c.tb != null ? { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v, tb: c.tb } : { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }
const same = (a: WireCandle, b: CandleFlat) =>
  a.t === b.t && a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c && a.v === b.v && a.tb === b.tb

/** What a request's higher-timeframe / external inputs look like right now. */
export interface SideInputs {
  sig: string
  bars: Record<string, CandleFlat[] | null>
  ext?: Record<string, ExtSeries | null>
}

/** One computed instance as the renderer draws it. */
export interface ChannelResult {
  host: string | null
  outputs: Record<string, Series>
}

/** What the renderer can draw right now. */
export interface ChannelView {
  /** Results that fit the candles asked about, by uid. A uid that is not
   *  here and not `pending` was skipped by the compute (a dangling source). */
  results: Map<string, ChannelResult>
  /** Instances whose values for these candles are still being computed. */
  pending: Set<string>
}

/** Where the bars and instances of a request stand, to match answers to draws. */
interface Shape {
  n: number
  first: number
  last: number
}
const shapeOf = (c: CandleFlat[]): Shape => ({ n: c.length, first: c[0]?.t ?? NaN, last: c[c.length - 1]?.t ?? NaN })
const sameShape = (a: Shape | null, b: Shape) => !!a && a.n === b.n && a.first === b.first && a.last === b.last

class Channel {
  readonly id = ++chartSeq
  /** Bumped whenever an answer lands (part of the renderer's memo key). */
  version = 0
  dead = false
  /** The bars the worker holds, as sent. */
  private sent: WireCandle[] = []
  private sentItemsSig = ''
  private sentHtfSig = ''
  private inFlight: { id: number; sigs: Map<string, string>; shape: Shape } | null = null
  /** The newest request made while one was in flight, sent when it answers. */
  private queued: { items: ComputeItem[]; candles: CandleFlat[]; htf: () => SideInputs } | null = null
  /** The last applied answer: outputs (patched in place), and what it was computed from. */
  private results = new Map<string, ChannelResult>()
  private appliedSigs = new Map<string, string>()
  private appliedShape: Shape | null = null
  /** Per output (`uid.key`): from which bar it changed, by answer version;
   *  `lost`: the newest version dropped off the front of the list. */
  private changes = new Map<string, { lost: number; list: Array<[number, number]> }>()
  private readonly onResult: () => void
  constructor(onResult: () => void) {
    this.onResult = onResult
  }

  /**
   * Have the worker compute `items` over `candles` (only what changed since
   * its copy is sent). False when there is no worker: compute on the page.
   */
  request(items: ComputeItem[], candles: CandleFlat[], htf: () => SideInputs): boolean {
    if (this.dead) return false
    const w = getWorker()
    if (!w) return false
    if (this.inFlight) this.queued = { items, candles, htf }
    else this.post(w, items, computeSigs(items), candles, shapeOf(candles), htf)
    return !this.dead
  }

  /** What the last answer has for these candles; null without a worker. */
  view(items: ComputeItem[], candles: CandleFlat[]): ChannelView | null {
    if (this.dead || !getWorker()) return null
    const sigs = computeSigs(items)
    const shape = shapeOf(candles)
    // Draw what the last answer has for these candles; anything computed
    // with other inputs, or over other bars, waits for its answer.
    const fits = sameShape(this.appliedShape, shape)
    const results = new Map<string, ChannelResult>()
    const pending = new Set<string>()
    for (const inst of items) {
      if (fits && this.appliedSigs.get(inst.uid) === sigs.get(inst.uid)) {
        const r = this.results.get(inst.uid)
        if (r) results.set(inst.uid, r)
      } else pending.add(inst.uid)
    }
    return { results, pending }
  }

  /** Send what changed since the worker's copy, if anything did. */
  private post(
    w: Worker,
    items: ComputeItem[],
    sigs: Map<string, string>,
    candles: CandleFlat[],
    shape: Shape,
    htf: () => SideInputs,
  ): void {
    const n = candles.length
    const m = this.sent.length
    let from = 0
    const lim = Math.min(n, m)
    while (from < lim && same(this.sent[from], candles[from])) from++
    const itemsSig = JSON.stringify([...sigs])
    const h = htf()
    const itemsChanged = itemsSig !== this.sentItemsSig
    const htfChanged = h.sig !== this.sentHtfSig
    if (from === n && n === m && !itemsChanged && !htfChanged) return
    const bars = new Array<WireCandle>(n - from)
    for (let i = from; i < n; i++) bars[i - from] = wire(candles[i])
    const req: IndRequest = { op: 'compute', id: ++seq, chart: this.id, from, bars }
    if (itemsChanged) req.items = items.map(wireItem)
    if (htfChanged) {
      const out: Record<string, WireCandle[] | null> = {}
      for (const tf in h.bars) out[tf] = h.bars[tf]?.map(wire) ?? null
      req.htf = out
      req.ext = h.ext ?? {}
    }
    try {
      w.postMessage(req)
    } catch {
      breakAll()
      return
    }
    this.sent.length = from
    for (const b of bars) this.sent.push(b)
    this.sentItemsSig = itemsSig
    this.sentHtfSig = h.sig
    this.inFlight = { id: req.id, sigs, shape }
  }

  onReply(res: IndResponse): void {
    const req = this.inFlight
    if (!req || req.id !== res.id) return
    this.inFlight = null
    if (!res.ok) {
      // The worker's copy can no longer be trusted: this chart computes on the page.
      this.fail()
      return
    }
    const v = this.version + 1
    const next = new Map<string, ChannelResult>()
    for (const r of res.results) {
      const had = this.results.get(r.uid)
      const outputs: Record<string, Series> = {}
      for (const key in r.outputs) {
        const p = r.outputs[key]
        const prevLen = had?.outputs[key]?.length ?? -1
        outputs[key] = applyPatch(had?.outputs[key] ?? [], p)
        // Unchanged (same values, same length): nothing to log.
        if (!p.tail.length && prevLen === p.from) continue
        const k = r.uid + '.' + key
        const log = this.changes.get(k) ?? { lost: 0, list: [] }
        log.list.push([v, p.from])
        // Enough history for a renderer a few answers behind; older means "redraw all".
        if (log.list.length > 8) log.lost = log.list.shift()![0]
        this.changes.set(k, log)
      }
      next.set(r.uid, { host: r.host, outputs })
    }
    for (const k of this.changes.keys()) {
      const uid = k.slice(0, k.indexOf('.'))
      if (!next.has(uid)) this.changes.delete(k)
    }
    this.results = next
    this.appliedSigs = req.sigs
    this.appliedShape = req.shape
    this.version = v
    // What was asked for meanwhile goes out now (the candles array is the
    // chart's own, so it carries every tick since).
    const q = this.queued
    this.queued = null
    if (q && worker) this.post(worker, q.items, computeSigs(q.items), q.candles, shapeOf(q.candles), q.htf)
    this.onResult()
  }

  /**
   * From which bar output `key` of `uid` may differ from what the renderer
   * drew at answer version `drawn`: Infinity when nothing changed, 0 when
   * that is too long ago to know.
   */
  changedSince(uid: string, key: string, drawn: number | undefined): number {
    if (drawn == null) return 0
    if (drawn >= this.version) return Infinity
    const log = this.changes.get(uid + '.' + key)
    if (!log) return Infinity
    if (log.lost > drawn) return 0
    let from = Infinity
    for (const [v, f] of log.list) if (v > drawn && f < from) from = f
    return from
  }

  fail(): void {
    if (this.dead) return
    this.dead = true
    this.inFlight = null
    this.queued = null
    this.results.clear()
    this.changes.clear()
    this.sent = []
    this.version++
    // Never from inside the draw that found the worker gone.
    queueMicrotask(this.onResult)
  }

  dispose(): void {
    channels.delete(this.id)
    this.results.clear()
    this.changes.clear()
    this.sent = []
    this.dead = true
    if (worker) {
      try {
        worker.postMessage({ op: 'drop', id: ++seq, chart: this.id } satisfies IndRequest)
      } catch {
        /* worker gone: the chart's state went with it */
      }
    }
  }
}

export type IndicatorChannel = Pick<Channel, 'request' | 'view' | 'changedSince' | 'dispose' | 'version' | 'dead'>

/** A channel for one renderer; `onResult` runs when an answer lands (redraw). */
export function openIndicatorChannel(onResult: () => void): IndicatorChannel {
  const ch = new Channel(onResult)
  channels.set(ch.id, ch)
  return ch
}
