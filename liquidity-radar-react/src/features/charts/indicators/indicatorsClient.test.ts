// indicatorsClient: built-in indicators through the worker protocol, one
// request in flight per chart, only changed bars sent, results matching a
// page compute; without a worker, view() hands the work back to the page.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CandleFlat } from '../../../services/market'
import { createIndicatorsEngine } from './indicatorsEngine'
import type { IndRequest, IndResponse } from './indicatorsProtocol'
import { computeBuiltins } from './compute'
import type { ComputeItem } from './compute'
import { defaultParams, indicatorDef } from './registry'

const bars = (n: number, t0 = 0): CandleFlat[] =>
  Array.from({ length: n }, (_, i) => {
    const p = 100 + Math.sin(i / 9) * 8 + i * 0.02
    return { t: t0 + i * 60000, o: p - 0.3, h: p + 1, l: p - 1, c: p, v: 10 + (i % 5) }
  })
const item = (uid: string, type: string, extra: Partial<ComputeItem> = {}): ComputeItem => ({
  uid,
  type,
  params: defaultParams(indicatorDef(type)!),
  source: 'close',
  visible: true,
  ...extra,
})
const noHtf = () => ({ sig: '', bars: {} })

/** A worker that runs the real engine, answering on a later microtask. */
class FakeWorker {
  static instances: FakeWorker[] = []
  static failConstruct = false
  engine = createIndicatorsEngine()
  received: IndRequest[] = []
  onmessage: ((e: MessageEvent<IndResponse>) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    if (FakeWorker.failConstruct) throw new Error('no workers here')
    FakeWorker.instances.push(this)
  }
  postMessage(req: IndRequest): void {
    // Structured clone, as the real channel does.
    const copy = structuredClone(req)
    this.received.push(copy)
    const res = this.engine.handle(copy)
    if (res) queueMicrotask(() => this.onmessage?.({ data: structuredClone(res) } as MessageEvent<IndResponse>))
  }
  terminate(): void {}
}
const flush = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  FakeWorker.instances = []
  FakeWorker.failConstruct = false
})

describe('indicatorsClient with a worker', () => {
  it('computes in the worker, then sends only the changed bars, and matches the page', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const { openIndicatorChannel } = await import('./indicatorsClient')
    const onResult = vi.fn()
    const ch = openIndicatorChannel(onResult)
    const items = [item('e', 'ema'), item('m', 'macd'), item('s', 'sma', { source: 'm.m' })]
    let candles = bars(500)
    /** A draw: ask for these candles, then read what is there. */
    const draw = (its: ComputeItem[], c: CandleFlat[]) => {
      expect(ch.request(its, c, noHtf)).toBe(true)
      return ch.view(its, c)!
    }

    // First draw: nothing yet, everything pending, the full history sent.
    const v0 = draw(items, candles)
    expect(v0.results.size).toBe(0)
    expect([...v0.pending].sort()).toEqual(['e', 'm', 's'])
    const w = FakeWorker.instances[0]
    const first = w.received[0]
    expect(first.op === 'compute' && first.from === 0 && first.bars.length === 500 && first.items?.length === 3).toBe(true)
    if (first.op === 'compute') expect(Object.keys(first.bars[0]).sort()).toEqual(['c', 'h', 'l', 'o', 't', 'v'])
    await flush()
    expect(onResult).toHaveBeenCalledTimes(1)

    const want = (c: CandleFlat[]) =>
      Object.fromEntries(computeBuiltins(items, c, null).map((r) => [r.inst.uid, { host: r.host, outputs: r.outputs }]))
    const got = (c: CandleFlat[]) => Object.fromEntries(draw(items, c).results)
    expect(got(candles)).toEqual(want(candles))
    // Nothing changed: no new request.
    expect(w.received).toHaveLength(1)

    // A live tick on the forming bar: one bar goes out; until the answer,
    // the last result still fits these candles and is drawn.
    const drawn = ch.version
    const last = candles[candles.length - 1]
    candles = candles.slice(0, -1).concat([{ ...last, c: last.c + 0.7, h: last.h + 0.7, v: last.v + 3 }])
    const v1 = draw(items, candles)
    expect(v1.pending.size).toBe(0)
    const tick = w.received[1]
    expect(tick.op === 'compute' && tick.from === 499 && tick.bars.length === 1 && !tick.items).toBe(true)
    // In flight: another draw does not post again.
    draw(items, candles)
    expect(w.received).toHaveLength(2)
    await flush()
    expect(got(candles)).toEqual(want(candles))
    expect(ch.changedSince('e', 'v', drawn)).toBe(499)
    expect(ch.changedSince('e', 'v', ch.version)).toBe(Infinity)
    expect(ch.changedSince('e', 'v', undefined)).toBe(0)

    // A new bar: not the shape of the last answer, so pending until it lands.
    candles = candles.concat(bars(501).slice(500))
    const v2 = draw(items, candles)
    expect(v2.results.size).toBe(0)
    expect(v2.pending.size).toBe(3)
    await flush()
    expect(got(candles)).toEqual(want(candles))

    // An edit to MACD: it and the SMA reading it wait; the EMA stays drawn.
    const edited = items.map((i) => (i.uid === 'm' ? { ...i, params: { ...i.params, fast: 8 } } : i))
    const v3 = draw(edited, candles)
    expect([...v3.pending].sort()).toEqual(['m', 's'])
    expect(v3.results.has('e')).toBe(true)
    await flush()
    const v4 = draw(edited, candles)
    expect(v4.pending.size).toBe(0)
    expect(ch.changedSince('e', 'v', ch.version - 1)).toBe(Infinity)
    expect(Object.fromEntries(v4.results)).toEqual(
      Object.fromEntries(computeBuiltins(edited, candles, null).map((r) => [r.inst.uid, { host: r.host, outputs: r.outputs }])),
    )

    ch.dispose()
    expect(w.received[w.received.length - 1].op).toBe('drop')
  })

  it('holds the newest request made while one is in flight, and only that one', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const { openIndicatorChannel } = await import('./indicatorsClient')
    const ch = openIndicatorChannel(() => {})
    const items = [item('e', 'ema')]
    const candles = bars(300)
    ch.request(items, candles, noHtf)
    const w = FakeWorker.instances[0]
    // Three ticks while the first request runs: one request follows it.
    for (let k = 0; k < 3; k++) {
      const last = candles[candles.length - 1]
      candles[candles.length - 1] = { ...last, c: last.c + 1 }
      ch.request(items, candles, noHtf)
    }
    expect(w.received).toHaveLength(1)
    await flush()
    expect(w.received).toHaveLength(2)
    const second = w.received[1]
    expect(second.op === 'compute' && second.from === 299 && second.bars[0].c === candles[299].c).toBe(true)
    await flush()
    // Answered and nothing new asked: no further request, and a read never asks.
    ch.view(items, candles)
    expect(w.received).toHaveLength(2)
    expect(Object.fromEntries(ch.view(items, candles)!.results)).toEqual(
      Object.fromEntries(computeBuiltins(items, candles, null).map((r) => [r.inst.uid, { host: r.host, outputs: r.outputs }])),
    )
  })

  it('a failed answer hands the chart back to the page', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const { openIndicatorChannel } = await import('./indicatorsClient')
    const onResult = vi.fn()
    const ch = openIndicatorChannel(onResult)
    ch.request([item('e', 'ema')], bars(50), noHtf)
    const w = FakeWorker.instances[0]
    w.onmessage?.({ data: { id: 1, chart: 1, ok: false, error: 'boom' } } as MessageEvent<IndResponse>)
    await flush()
    expect(ch.dead).toBe(true)
    expect(onResult).toHaveBeenCalled()
    expect(ch.view([item('e', 'ema')], bars(50))).toBeNull()
    expect(ch.request([item('e', 'ema')], bars(50), noHtf)).toBe(false)
  })
})

describe('indicatorsClient without a worker', () => {
  it('returns null so the renderer computes on the page', async () => {
    FakeWorker.failConstruct = true
    vi.stubGlobal('Worker', FakeWorker)
    const { openIndicatorChannel } = await import('./indicatorsClient')
    const ch = openIndicatorChannel(() => {})
    expect(ch.request([item('e', 'ema')], bars(50), noHtf)).toBe(false)
    expect(ch.view([item('e', 'ema')], bars(50))).toBeNull()
  })
  it('and when Worker does not exist at all', async () => {
    vi.stubGlobal('Worker', undefined)
    const { openIndicatorChannel } = await import('./indicatorsClient')
    expect(openIndicatorChannel(() => {}).request([item('e', 'ema')], bars(50), noHtf)).toBe(false)
  })
})
