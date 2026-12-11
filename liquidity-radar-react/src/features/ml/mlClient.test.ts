// mlClient: the direction model is trained and queried through the worker
// protocol; without a worker the same calls run model.ts on the main thread.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MLRequest, MLResponse } from './mlProtocol'

// model.ts pulls in TensorFlow; the fallback path is exercised with a stub.
vi.mock('./model', () => {
  let n = 0
  return {
    trainModel: vi.fn(async (symbol: string, tf: string, candles: unknown[]) =>
      candles.length < 5 ? null : { model: { id: ++n }, symbol, tf, backtestAccuracy: 0.61, backtestN: 40, baselineAccuracy: 0.5, backtestBrier: 0.24, baseRateBrier: 0.25, trainedAt: 1, horizon: 3 },
    ),
    summarizeTrained: (t: Record<string, unknown>) => {
      const { model: _m, ...rest } = t
      void _m
      return rest
    },
    predict: vi.fn(() => ({ direction: 'up', confidence: 0.7 })),
    disposeModel: vi.fn(),
  }
})

const candles = (n: number) => Array.from({ length: n }, (_, i) => ({ t: i * 60000, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 }))

/** A stand-in worker that answers like ml.worker.ts, recording what it got. */
class FakeWorker {
  static instances: FakeWorker[] = []
  static failConstruct = false
  received: MLRequest[] = []
  disposed: number[] = []
  onmessage: ((e: MessageEvent<MLResponse>) => void) | null = null
  onerror: (() => void) | null = null
  private models = 0
  constructor() {
    if (FakeWorker.failConstruct) throw new Error('no workers here')
    FakeWorker.instances.push(this)
  }
  postMessage(req: MLRequest): void {
    this.received.push(req)
    const reply = (res: MLResponse) => queueMicrotask(() => this.onmessage?.({ data: res } as MessageEvent<MLResponse>))
    if (req.op === 'train') {
      if (req.candles.length < 5) reply({ id: req.id, ok: true, result: null })
      else reply({ id: req.id, ok: true, result: { modelId: ++this.models, summary: { backtestAccuracy: 0.58, backtestN: 30, baselineAccuracy: 0.5, backtestBrier: null, baseRateBrier: null, trainedAt: 1, symbol: req.symbol, tf: req.tf, horizon: req.horizon ?? 3 } } })
    } else if (req.op === 'predict') reply({ id: req.id, ok: true, result: { direction: 'down', confidence: 0.64 } })
    else this.disposed.push(req.modelId)
  }
  terminate(): void {}
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  FakeWorker.instances = []
  FakeWorker.failConstruct = false
})

describe('mlClient with a worker', () => {
  it('trains, predicts and disposes through one worker, sending only OHLCV', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const ml = await import('./mlClient')
    const bars = candles(20).map((c) => ({ ...c, extra: 'not for the wire' }))
    const h = await ml.train('BTCUSDT', '1h', bars as never, 3, 40)
    expect(h).not.toBeNull()
    expect(h!.id).toBe(1)
    expect(h!.summary.symbol).toBe('BTCUSDT')
    const w = FakeWorker.instances[0]
    expect(FakeWorker.instances).toHaveLength(1)
    const sent = w.received[0]
    expect(sent.op).toBe('train')
    if (sent.op === 'train') {
      expect(sent.epochs).toBe(40)
      expect(Object.keys(sent.candles[0]).sort()).toEqual(['c', 'h', 'l', 'o', 't', 'v'])
    }
    const p = await ml.predict(h!, candles(20))
    expect(p).toEqual({ direction: 'down', confidence: 0.64 })
    ml.dispose(h)
    expect(w.disposed).toEqual([1])
    // A second training reuses the worker and gets a new model id.
    const h2 = await ml.train('ETHUSDT', '15m', candles(20))
    expect(h2!.id).toBe(2)
    expect(FakeWorker.instances).toHaveLength(1)
  })

  it('returns null for too little data and tolerates dispose(null)', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const ml = await import('./mlClient')
    expect(await ml.train('BTCUSDT', '1h', candles(3))).toBeNull()
    expect(() => ml.dispose(null)).not.toThrow()
  })
})

describe('mlClient without a worker', () => {
  it('falls back to model.ts on the main thread with the same results', async () => {
    FakeWorker.failConstruct = true
    vi.stubGlobal('Worker', FakeWorker)
    const ml = await import('./mlClient')
    const model = await import('./model')
    const h = await ml.train('BTCUSDT', '1h', candles(20), 3, 18)
    expect(h).not.toBeNull()
    expect(h!.id).toBeLessThan(0)
    expect(h!.summary.backtestAccuracy).toBe(0.61)
    expect(model.trainModel).toHaveBeenCalledWith('BTCUSDT', '1h', expect.any(Array), 3, 18)
    expect(await ml.predict(h!, candles(20))).toEqual({ direction: 'up', confidence: 0.7 })
    ml.dispose(h)
    // The fallback disposes through a dynamic import: give it a turn.
    await new Promise((r) => setTimeout(r, 0))
    expect(model.disposeModel).toHaveBeenCalledTimes(1)
    // Disposed: nothing to predict from.
    expect(await ml.predict(h!, candles(20))).toBeNull()
  })
})
