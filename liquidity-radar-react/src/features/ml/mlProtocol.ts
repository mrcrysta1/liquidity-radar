// Messages between mlClient.ts (main thread) and ml.worker.ts. Types only, so
// importing this pulls in no TensorFlow.
import type { Prediction, TrainedSummary } from './model'

/** Candles as plain data; the worker reads the OHLCV fields it needs. */
export type WireCandle = { t: number; o: number; h: number; l: number; c: number; v: number }

export type MLRequest =
  | { op: 'train'; id: number; symbol: string; tf: string; candles: WireCandle[]; horizon?: number; epochs?: number }
  | { op: 'predict'; id: number; modelId: number; candles: WireCandle[] }
  | { op: 'dispose'; id: number; modelId: number }

export interface TrainReply {
  modelId: number
  summary: TrainedSummary
}

export type MLResponse =
  | { id: number; ok: true; result: TrainReply | Prediction | null }
  | { id: number; ok: false; error: string }
