// The model interface the bot and the evaluation harness share.
//
// One Predictor scores one side (long or short) of the bot's bracket trade:
// pWin is the probability the trade makes money before costs (target first, or
// a green time exit — the same label as the training data), expectedR is the
// value in R after fees and slippage. The implementations live in ./models/.
//
// NOTE: created on feature/bot-model-upgrade because predictor.ts was not on
// master yet; the eval-harness branch may reconcile the two definitions.
export type { TrainRow } from './models/common.ts'
import type { TrainRow } from './models/common.ts'

export interface Predictor {
  name: string
  fit(rows: TrainRow[]): Promise<void> | void
  predict(f: number[]): { pWin: number; expectedR: number }
  toJSON(): unknown
}

export { createPredictor, loadPredictor, DEFAULT_PREDICTOR, PREDICTOR_KINDS } from './models/index.ts'
export type { PredictorKind, PredictorOpts } from './models/index.ts'
