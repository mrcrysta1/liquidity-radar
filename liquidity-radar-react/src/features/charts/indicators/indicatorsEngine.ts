// The indicator worker's state and request handling (see indicators.worker.ts),
// kept apart from the worker's message plumbing so tests run it in-process.
//
// Per chart it holds the bars, the instances and the last outputs it sent, so
// a live tick costs the page one bar in and, per output, only the values that
// changed out: the full history is recomputed here, off the main thread.
import type { CandleFlat } from '../../../services/market'
import type { Series } from './math'
import { computeBuiltins, diffFrom } from './compute.ts'
import type { ComputeItem, OutPatch } from './compute.ts'
import type { IndRequest, IndResponse, IndResult, WireCandle } from './indicatorsProtocol'
import type { ExtSeries } from './mathExtra'

interface ChartState {
  candles: CandleFlat[]
  items: ComputeItem[]
  htf: Record<string, WireCandle[] | null>
  ext: Record<string, ExtSeries | null>
  /** The outputs last sent, by uid then output key. */
  prev: Map<string, Record<string, Series>>
}

export function createIndicatorsEngine() {
  const charts = new Map<number, ChartState>()

  function handle(req: IndRequest): IndResponse | null {
    if (req.op === 'drop') {
      charts.delete(req.chart)
      return null
    }
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    let st = charts.get(req.chart)
    if (!st) {
      st = { candles: [], items: [], htf: {}, ext: {}, prev: new Map() }
      charts.set(req.chart, st)
    }
    if (req.from > st.candles.length) throw new Error('indicator bars out of step')
    st.candles.length = req.from
    for (const b of req.bars) st.candles.push(b)
    if (req.items) st.items = req.items
    if (req.htf) st.htf = req.htf
    if (req.ext) st.ext = req.ext
    const htf = st.htf
    const computed = computeBuiltins(st.items, st.candles, (tf) => (htf[tf] as CandleFlat[] | null) ?? null, st.ext)
    const results: IndResult[] = []
    const next = new Map<string, Record<string, Series>>()
    for (const c of computed) {
      const before = st.prev.get(c.inst.uid)
      const outputs: Record<string, OutPatch> = {}
      for (const key in c.outputs) {
        const values = c.outputs[key]
        const from = diffFrom(before?.[key], values)
        outputs[key] = { from, tail: values.slice(from) }
      }
      next.set(c.inst.uid, c.outputs)
      results.push({ uid: c.inst.uid, host: c.host, outputs })
    }
    st.prev = next
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
    return { id: req.id, chart: req.chart, ok: true, results, ms }
  }

  return { handle }
}
