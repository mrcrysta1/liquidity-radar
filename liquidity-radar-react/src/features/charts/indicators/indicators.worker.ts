// Web Worker for the built-in chart indicators (see indicatorsClient.ts).
// Recomputing every indicator over the full history on each live refresh
// (every ~250 ms per chart) competed with painting on phones; here it runs
// off the main thread and only changed values go back.
import { createIndicatorsEngine } from './indicatorsEngine'
import type { IndRequest, IndResponse } from './indicatorsProtocol'

const engine = createIndicatorsEngine()

self.onmessage = (e: MessageEvent<IndRequest>) => {
  const req = e.data
  try {
    const res = engine.handle(req)
    if (res) self.postMessage(res)
  } catch (err) {
    self.postMessage({
      id: req.id,
      chart: req.chart,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies IndResponse)
  }
}
