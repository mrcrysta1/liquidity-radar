// Orchestrates the direction model: trains it for the active symbol +
// timeframe, holds the one live model's handle, and disposes the previous one
// before replacing it — a tf.LayersModel is backend memory that a garbage
// collector won't reclaim on its own.
//
// Training and prediction run in the ML worker (mlClient.ts), so neither
// TensorFlow.js nor a training batch ever lands on the main thread: a
// timeframe or coin change used to cost ~3.7s of main-thread work here (×4 on
// a phone) on top of the chart's own redraw. The store keeps only the model's
// summary numbers and the prediction; the tensors stay in the worker.
import type { CandleFlat } from '../../services/market'
import type { Prediction, TrainedSummary } from './model'
import * as ml from './mlClient'

export type MLStatus = 'idle' | 'training' | 'ready' | 'insufficient-data' | 'error'

interface MLState {
  status: MLStatus
  /** The honest holdout numbers of the live model; null until one is ready. */
  trained: TrainedSummary | null
  prediction: Prediction | null
  symbol: string
  tf: string
  error?: string
}

let state: MLState = { status: 'idle', trained: null, prediction: null, symbol: '', tf: '' }
/** The live model inside the worker (mlClient handle), if any. */
let live: ml.TrainedHandle | null = null

type Listener = () => void
const listeners: Listener[] = []
function emit(): void {
  listeners.slice().forEach((fn) => fn())
}
export function onMLChange(fn: Listener): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

export function getMLState(): MLState {
  return state
}

let trainToken = 0
/** How many candles the current (or in-flight) training run was given. */
let trainBars = 0

/**
 * True when `n` candles are enough more history than the last run had to be
 * worth a retrain. On a reload the chart first paints the device's stored
 * copy (~300 bars) and the full history lands a moment later; training on the
 * stored copy and never again left the holdout at ~69 bars instead of ~119.
 */
export function moreHistory(n: number, trainedOn: number): boolean {
  return trainedOn > 0 && n >= trainedOn * 1.25 && n - trainedOn >= 40
}

export async function trainForSymbol(symbol: string, tf: string, candles: CandleFlat[]): Promise<void> {
  const token = ++trainToken
  trainBars = candles.length
  ml.dispose(live)
  live = null
  state = { status: 'training', trained: null, prediction: null, symbol, tf }
  emit()
  try {
    const handle = await ml.train(symbol, tf, candles)
    if (token !== trainToken) {
      // A newer request superseded this one — don't leak the model, and
      // don't clobber whatever the newer request already set.
      ml.dispose(handle)
      return
    }
    if (!handle) {
      state = { status: 'insufficient-data', trained: null, prediction: null, symbol, tf }
      emit()
      return
    }
    const prediction = await ml.predict(handle, candles)
    if (token !== trainToken) {
      ml.dispose(handle)
      return
    }
    live = handle
    state = { status: 'ready', trained: handle.summary, prediction, symbol, tf }
    emit()
  } catch (e) {
    if (token !== trainToken) return
    state = {
      status: 'error',
      trained: null,
      prediction: null,
      symbol,
      tf,
      error: e instanceof Error ? e.message : String(e),
    }
    emit()
  }
}

// --- when training is allowed to run ---------------------------------
//
// trainModel fits two 40-epoch networks. This used to be kicked off from the
// first kline load regardless of what the user was looking at, so a page
// opened on the Dashboard sat at ~7fps for its first minute and barely
// scrolled. Nothing trains until something that actually displays a
// prediction is on screen; engine/app.ts owns that call because it can see
// both the active tab and the overlay toggles without this module importing
// either. (The work itself is in a worker now, so it costs frames only on a
// single-core device; the gate still saves the battery and the bytes.)

let wanted = false
let latest: { symbol: string; tf: string; candles: CandleFlat[] } | null = null

/** Called on every kline load. Trains at most once per symbol+timeframe, and
 * only while a prediction is actually being shown. */
export function mlOnCandles(symbol: string, tf: string, candles: CandleFlat[]): void {
  latest = { symbol, tf, candles }
  if (wanted) runForLatest()
}

/** Told by app.ts when the ML panel or the neural-net page comes into or goes
 * out of view. Turning it on trains against whatever candles are already in
 * hand, so opening the panel doesn't wait for the next kline load. */
export function setMLWanted(v: boolean): void {
  if (v === wanted) return
  wanted = v
  if (v) runForLatest()
}

function runForLatest(now = false): void {
  if (!latest) return
  const { symbol, tf, candles } = latest
  const same = state.symbol === symbol && state.tf === tf
  // The full history arrived after a run on a shorter (stored) copy: retrain
  // on all of it, superseding a run still in flight.
  if (same && state.status !== 'error' && moreHistory(candles.length, trainBars)) {
    if (now) void trainForSymbol(symbol, tf, candles)
    else scheduleTrain()
    return
  }
  // Already training this pair, or already gave a verdict on it — either way
  // retraining from scratch would just burn the worker again.
  if (same && (state.status === 'training' || state.status === 'insufficient-data' || state.status === 'error')) return
  if (same && state.status === 'ready') {
    void refreshPrediction(candles)
    return
  }
  if (now) void trainForSymbol(symbol, tf, candles)
  else scheduleTrain()
}

// Training is wanted the moment the Radar tab opens, which is also the moment
// the tab and its chart are first rendering. Start it once the browser is
// idle instead, so the chart paints and responds first; the check is re-run
// then against whatever candles are latest by that point.
let trainScheduled = false
function scheduleTrain(): void {
  if (trainScheduled) return
  trainScheduled = true
  const run = () => {
    trainScheduled = false
    if (wanted) runForLatest(true)
  }
  const w = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number
  }
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 2000 })
  else setTimeout(run, 200)
}

/** Re-run the live prediction against fresh candles without retraining —
 * cheap, so it's fine to call on every new candle close. */
let predictPending = false
export async function refreshPrediction(candles: CandleFlat[]): Promise<void> {
  const handle = live
  if (!handle || predictPending) return
  predictPending = true
  try {
    const prediction = await ml.predict(handle, candles)
    // The model may have been replaced while the worker answered.
    if (live !== handle) return
    state = { ...state, prediction }
    emit()
  } finally {
    predictPending = false
  }
}

export async function resetML(): Promise<void> {
  trainToken++
  trainBars = 0
  ml.dispose(live)
  live = null
  state = { status: 'idle', trained: null, prediction: null, symbol: '', tf: '' }
  emit()
}
