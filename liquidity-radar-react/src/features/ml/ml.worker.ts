// Web Worker for the direction model (see mlClient.ts). Training two 40-epoch
// networks took ~3.7s of main-thread JavaScript on a desktop — four times that
// on a phone — after every timeframe or coin change, which is what made the
// chart feel slow to respond. Here the models live and train off the main
// thread; only candles go in and plain numbers come out.
import { disposeModel, predict, summarizeTrained, trainModel } from './model'
import type { TrainedModel } from './model'
import type { CandleFlat } from '../../services/market'
import type { MLRequest, MLResponse } from './mlProtocol'

const models = new Map<number, TrainedModel>()
let nextId = 1

async function handle(req: MLRequest): Promise<MLResponse | null> {
  switch (req.op) {
    case 'train': {
      const trained = await trainModel(req.symbol, req.tf, req.candles as CandleFlat[], req.horizon, req.epochs)
      if (!trained) return { id: req.id, ok: true, result: null }
      const modelId = nextId++
      models.set(modelId, trained)
      return { id: req.id, ok: true, result: { modelId, summary: summarizeTrained(trained) } }
    }
    case 'predict': {
      const t = models.get(req.modelId)
      return { id: req.id, ok: true, result: t ? predict(t, req.candles as CandleFlat[]) : null }
    }
    case 'dispose': {
      const t = models.get(req.modelId)
      if (t) {
        disposeModel(t)
        models.delete(req.modelId)
      }
      return null
    }
  }
}

self.onmessage = (e: MessageEvent<MLRequest>) => {
  const req = e.data
  handle(req).then(
    (res) => {
      if (res) self.postMessage(res)
    },
    (err) => {
      if (req.op !== 'dispose')
        self.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies MLResponse)
    },
  )
}
