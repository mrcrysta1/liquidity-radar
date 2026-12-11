// The indicator renderer with worker-computed values: live ticks and new bars
// reach the chart through series.update(), and the series end up holding
// exactly the points a full redraw of the same candles would give them.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CandleFlat } from '../../../services/market'
import { createIndicatorsEngine } from './indicatorsEngine'
import type { IndRequest, IndResponse } from './indicatorsProtocol'
import { defaultParams, indicatorDef } from './registry'
import type { IndicatorInstance } from './store'

type Any = any

class FakeWorker {
  engine = createIndicatorsEngine()
  onmessage: ((e: MessageEvent<IndResponse>) => void) | null = null
  onerror: (() => void) | null = null
  postMessage(req: IndRequest): void {
    const res = this.engine.handle(structuredClone(req))
    if (res) queueMicrotask(() => this.onmessage?.({ data: structuredClone(res) } as MessageEvent<IndResponse>))
  }
  terminate(): void {}
}

/** Series that keep their points the way lightweight-charts does. */
class FakeSeries {
  data: Any[] = []
  sets = 0
  updates = 0
  opts: Any
  pane: FakePane
  constructor(opts: Any, pane: FakePane) {
    this.opts = opts
    this.pane = pane
  }
  setData(d: Any[]) {
    this.data = d.map((p) => ({ ...p }))
    this.sets++
  }
  update(p: Any) {
    const last = this.data[this.data.length - 1]
    if (last && p.time === last.time) this.data[this.data.length - 1] = { ...p }
    else if (!last || p.time > last.time) this.data.push({ ...p })
    else throw new Error('update() of an older bar')
    this.updates++
  }
  applyOptions(o: Any) {
    Object.assign(this.opts, o)
  }
  createPriceLine() {
    return { applyOptions() {} }
  }
  removePriceLine() {}
  getPane() {
    return this.pane
  }
  priceScale() {
    return { applyOptions() {} }
  }
}
class FakePane {
  f = 1
  i: number
  constructor(i: number) {
    this.i = i
  }
  paneIndex() {
    return this.i
  }
  setStretchFactor(f: number) {
    this.f = f
  }
  getStretchFactor() {
    return this.f
  }
  getHeight() {
    return 100
  }
  moveTo(i: number) {
    this.i = i
  }
}
function fakeChart() {
  const panes = [new FakePane(0)]
  const series: FakeSeries[] = []
  const add = (_t: unknown, opts: Any, pane = 0) => {
    const s = new FakeSeries({ ...opts }, panes[pane])
    series.push(s)
    return s
  }
  return {
    series,
    panes: () => panes,
    addPane() {
      const p = new FakePane(panes.length)
      panes.push(p)
      return p
    },
    addSeries: add,
    addCustomSeries: add,
    removeSeries(s: FakeSeries) {
      series.splice(series.indexOf(s), 1)
    },
    priceScale: () => ({ applyOptions() {} }),
    chartElement: () => null,
  }
}

const bars = (n: number): CandleFlat[] =>
  Array.from({ length: n }, (_, i) => {
    const p = 100 + Math.sin(i / 7) * 6 + Math.cos(i / 3)
    return { t: Date.UTC(2025, 0, 1) + i * 60000, o: p - 0.4 * Math.sin(i), h: p + 1, l: p - 1, c: p, v: 5 + (i % 9) }
  })
const inst = (uid: string, type: string): IndicatorInstance =>
  ({ uid, type, params: defaultParams(indicatorDef(type)!), source: 'close', visible: true }) as IndicatorInstance
const flush = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('indicator renderer with the worker', () => {
  it('applies live ticks and new bars with update(), ending where a full redraw would', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const { createIndicatorRenderer } = await import('./render')
    const items = [inst('e', 'ema'), inst('r', 'rsi'), inst('m', 'macd'), inst('b', 'bb'), inst('v', 'volume'), inst('i', 'ichimoku')]
    const getItems = () => items
    const chartA = fakeChart()
    const a = createIndicatorRenderer(getItems)
    a.attach(chartA)
    let candles = bars(400)
    a.render(candles)
    // The first answer lands and the renderer redraws itself.
    await flush()
    const ema = () => chartA.series.find((s) => s.opts.color === '#FFD54F' && s.pane.i === 0)!
    expect(ema().data).toHaveLength(400 - 19)
    expect(ema().sets).toBe(1)

    for (let k = 0; k < 3; k++) {
      const last = candles[candles.length - 1]
      const c = last.c + (k % 2 ? -0.9 : 1.3)
      candles = candles.slice(0, -1).concat([{ ...last, c, h: Math.max(last.h, c), l: Math.min(last.l, c), v: last.v + 1 }])
      a.render(candles)
      await flush()
    }
    for (let k = 0; k < 2; k++) {
      candles = candles.concat([{ ...bars(401 + k)[400 + k] }])
      a.render(candles)
      await flush()
    }
    // The EMA never re-sent its history.
    expect(ema().sets).toBe(1)
    expect(ema().updates).toBeGreaterThanOrEqual(5)

    // A fresh renderer drawing the same candles in full.
    const chartB = fakeChart()
    const b = createIndicatorRenderer(getItems)
    b.attach(chartB)
    b.render(candles)
    await flush()
    expect(chartA.series.length).toBe(chartB.series.length)
    for (let k = 0; k < chartA.series.length; k++) {
      expect(chartA.series[k].data).toEqual(chartB.series[k].data)
    }
    // Same legend values too.
    expect(a.legend(candles)).toEqual(b.legend(candles))
    a.dispose()
    b.dispose()
  })

  it('keeps an edited instance drawn until its answer lands', async () => {
    vi.stubGlobal('Worker', FakeWorker)
    const { createIndicatorRenderer } = await import('./render')
    let items = [inst('e', 'ema'), inst('r', 'rsi')]
    const chart = fakeChart()
    const r = createIndicatorRenderer(() => items)
    r.attach(chart)
    const candles = bars(300)
    r.render(candles)
    await flush()
    const rsi = chart.series.find((s) => s.pane.i === 1)!
    const before = rsi.data
    items = [items[0], { ...items[1], params: { length: 7 } }]
    r.render(candles)
    // Pending: the RSI series is kept (not removed, not emptied) meanwhile.
    expect(chart.series.includes(rsi)).toBe(true)
    expect(rsi.data).toBe(before)
    await flush()
    expect(rsi.data).not.toEqual(before)
    r.dispose()
  })
})
