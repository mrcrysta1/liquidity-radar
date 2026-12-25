// Messages between indicatorsClient.ts (page) and indicators.worker.ts.
// Types only: importing this pulls in no indicator code.
import type { ComputeItem, OutPatch } from './compute'
import type { ExtSeries } from './mathExtra'

/** Candles as plain data; the indicators read only these fields (`tb`: the
 *  kline's taker-buy volume, for the delta / up-down volume indicators). */
export type WireCandle = { t: number; o: number; h: number; l: number; c: number; v: number; tb?: number }

export type IndRequest =
  | {
      op: 'compute'
      id: number
      /** One renderer (chart) per channel: the worker keeps its bars and last outputs. */
      chart: number
      /** The bars the worker holds are cut to `from`, then `bars` appended. */
      from: number
      bars: WireCandle[]
      /** The instances to compute; left out when unchanged since the last request. */
      items?: ComputeItem[]
      /** Higher-timeframe bars by timeframe; left out when unchanged. */
      htf?: Record<string, WireCandle[] | null>
      /** External series (open interest…) by feed; left out when unchanged. */
      ext?: Record<string, ExtSeries | null>
    }
  | { op: 'drop'; id: number; chart: number }

/** One computed instance: its pane host and what changed in each output. */
export interface IndResult {
  uid: string
  host: string | null
  outputs: Record<string, OutPatch>
}

export type IndResponse =
  | { id: number; chart: number; ok: true; results: IndResult[]; ms: number }
  | { id: number; chart: number; ok: false; error: string }
