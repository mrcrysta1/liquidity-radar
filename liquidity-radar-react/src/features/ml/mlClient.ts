// The direction model, trained and queried off the main thread.
//
// Every caller (the ML panel's store, the signal scanner's neural read) goes
// through here. A Web Worker holds the TensorFlow models; this side only ever
// sees a model id, the honest summary numbers and a prediction, so the main
// thread never loads tfjs and never runs a training batch. If a worker cannot
// be started or dies, the same calls fall back to model.ts on the main thread,
// exactly as before — slower, but never silently missing.
import type { CandleFlat } from '../../services/market'
import type { Prediction, TrainedModel, TrainedSummary } from './model'
import type { MLRequest, MLResponse, TrainReply, WireCandle } from './mlProtocol'

export type { TrainedSummary }

export interface TrainedHandle {
  /** Where the model lives: an id inside the worker (or the fallback map). */
  id: number
  summary: TrainedSummary
}

type Pending = { resolve: (r: unknown) => void; reject: (e: Error) => void }

let worker: Worker | null = null
let broken = false
let seq = 0
const pending = new Map<number, Pending>()

function getWorker(): Worker | null {
  if (worker || broken || typeof Worker === 'undefined') return worker
  try {
    worker = new Worker(new URL('./ml.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<MLResponse>) => {
      const p = pending.get(e.data.id)
      if (!p) return
      pending.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(new Error(e.data.error || 'ml worker failed'))
    }
    worker.onerror = () => {
      // The worker itself died (not one request): stop using it, fail what
      // was waiting so callers retry on the main thread.
      broken = true
      worker?.terminate()
      worker = null
      for (const p of pending.values()) p.reject(new Error('worker unavailable'))
      pending.clear()
    }
  } catch {
    broken = true
    worker = null
  }
  return worker
}

// Omit over each member of the union, not over the union as a whole.
type WithoutId<T> = T extends { id: number } ? Omit<T, 'id'> : never
function ask<T>(w: Worker, req: WithoutId<MLRequest>): Promise<T> {
  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (r: unknown) => void, reject })
    w.postMessage({ ...req, id })
  })
}

/** Only the fields the model reads cross to the worker (structured clone is
 * per property; a 5000-bar array with extra fields cost more than it needed). */
function wire(candles: CandleFlat[]): WireCandle[] {
  const out: WireCandle[] = new Array(candles.length)
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]
    out[i] = { t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v }
  }
  return out
}

// ---- main-thread fallback -------------------------------------------------
const local = new Map<number, TrainedModel>()
let localSeq = 0
async function localTrain(symbol: string, tf: string, candles: CandleFlat[], horizon?: number, epochs?: number): Promise<TrainedHandle | null> {
  const m = await import('./model')
  const trained = await m.trainModel(symbol, tf, candles, horizon, epochs)
  if (!trained) return null
  const id = -++localSeq
  local.set(id, trained)
  return { id, summary: m.summarizeTrained(trained) }
}
async function localPredict(id: number, candles: CandleFlat[]): Promise<Prediction | null> {
  const t = local.get(id)
  if (!t) return null
  const m = await import('./model')
  return m.predict(t, candles)
}
function localDispose(id: number): void {
  const t = local.get(id)
  if (!t) return
  local.delete(id)
  void import('./model').then((m) => m.disposeModel(t))
}

// ---- public API -----------------------------------------------------------

/** Train for one symbol + timeframe. Null when there is too little data. */
export async function train(symbol: string, tf: string, candles: CandleFlat[], horizon?: number, epochs?: number): Promise<TrainedHandle | null> {
  const w = getWorker()
  if (!w) return localTrain(symbol, tf, candles, horizon, epochs)
  try {
    const r = await ask<TrainReply | null>(w, { op: 'train', symbol, tf, candles: wire(candles), horizon, epochs })
    return r ? { id: r.modelId, summary: r.summary } : null
  } catch (e) {
    if (broken) return localTrain(symbol, tf, candles, horizon, epochs)
    throw e
  }
}

/** The live prediction from a trained model against fresh candles. */
export async function predict(handle: TrainedHandle | number, candles: CandleFlat[]): Promise<Prediction | null> {
  const id = typeof handle === 'number' ? handle : handle.id
  if (id < 0) return localPredict(id, candles)
  const w = getWorker()
  if (!w) return null
  try {
    return await ask<Prediction | null>(w, { op: 'predict', modelId: id, candles: wire(candles) })
  } catch {
    return null
  }
}

/** Free a model's tensors. Idempotent. */
export function dispose(handle: TrainedHandle | number | null | undefined): void {
  if (handle == null) return
  const id = typeof handle === 'number' ? handle : handle.id
  if (id < 0) {
    localDispose(id)
    return
  }
  const w = getWorker()
  if (!w) return
  try {
    w.postMessage({ op: 'dispose', id: ++seq, modelId: id } satisfies MLRequest)
  } catch {
    /* worker gone: its memory went with it */
  }
}
