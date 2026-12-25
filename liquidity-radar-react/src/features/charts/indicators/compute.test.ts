// The worker's indicator compute (./compute, ./indicatorsEngine) must give
// exactly what the chart computed on the main thread before: the catalogue's
// math over the same candles, value for value, through live-tick patches too.
import { describe, expect, it } from 'vitest'
import type { CandleFlat } from '../../../services/market'
import { computeAll } from './graph'
import { INDICATORS, defaultParams, indicatorDef, sourceSeries } from './registry'
import { bollinger, ema, macd, rsi } from './math'
import { alignIndex, mapAligned, mtfStepMs, resampleTo, withForming, barStepMs } from './mtf'
import { PINE, applyPatch, computeBuiltins, computeSigs, diffFrom, extNeeded, makeFramer, readsPine } from './compute'
import { alignExt } from './mathExtra'
import type { ComputeItem } from './compute'
import { createIndicatorsEngine } from './indicatorsEngine'
import type { IndResponse } from './indicatorsProtocol'
import { PINE_TYPE } from '../pine/indicator'
import type { Series } from './math'

/** A deterministic random walk: 1h bars, every field moving. */
function fixture(n: number, seed = 7, t0 = Date.UTC(2025, 0, 6)): CandleFlat[] {
  let x = seed
  const rnd = () => ((x = (x * 16807) % 2147483647) - 1) / 2147483646
  let p = 100
  return Array.from({ length: n }, (_, i) => {
    const o = p
    p = Math.max(1, p + (rnd() - 0.5) * 3)
    const c = p
    return { t: t0 + i * 3600000, o, h: Math.max(o, c) + rnd(), l: Math.min(o, c) - rnd(), c, v: 50 + rnd() * 100 }
  })
}
const item = (uid: string, type: string, extra: Partial<ComputeItem> = {}): ComputeItem => ({
  uid,
  type,
  params: defaultParams(indicatorDef(type)!),
  source: 'close',
  visible: true,
  ...extra,
})
/** What render.ts runs on the page for catalogue instances (no fetched bars). */
const pageCompute = (items: ComputeItem[], c: CandleFlat[]) =>
  computeAll(items, c, (i) => indicatorDef(i.type), sourceSeries, makeFramer(c, null))
const byUid = (rows: Array<{ inst: { uid: string }; outputs: Record<string, Series>; host: string | null }>) =>
  Object.fromEntries(rows.map((r) => [r.inst.uid, { outputs: r.outputs, host: r.host }]))

describe('compute: the same values as the catalogue math', () => {
  const candles = fixture(400)
  const close = candles.map((c) => c.c)

  it('EMA, RSI, MACD and Bollinger equal the math functions', () => {
    const out = byUid(
      computeBuiltins([item('a', 'ema'), item('b', 'rsi'), item('c', 'macd'), item('d', 'bb')], candles, null),
    )
    expect(out.a.outputs.v).toEqual(ema(close, 20))
    expect(out.b.outputs.v).toEqual(rsi(close, 14))
    const m = macd(close, 12, 26, 9)
    expect(out.c.outputs).toEqual({ h: m.hist, m: m.line, s: m.signal })
    const b = bollinger(close, 20, 2)
    expect(out.d.outputs).toEqual({ u: b.upper, m: b.mid, l: b.lower })
    expect(out.b.host).toBe('b')
    expect(out.a.host).toBeNull()
  })

  it('every catalogue indicator equals the page computation', () => {
    const items = INDICATORS.map((d, k) => item('x' + k, d.id))
    expect(byUid(computeBuiltins(items, candles, null))).toEqual(byUid(pageCompute(items, candles)))
  })

  it('indicator-on-indicator chains and volume sources resolve the same way', () => {
    const items = [
      item('o', 'obv'),
      item('s', 'sma', { source: 'o.v' }),
      item('r', 'rsi', { source: 's.v', visible: false }),
      item('z', 'zscore', { source: 'r.v' }),
      item('v', 'ema', { source: 'volume' }),
    ]
    expect(byUid(computeBuiltins(items, candles, null))).toEqual(byUid(pageCompute(items, candles)))
  })

  it('an external series (open interest) reaches the def, and a missing one leaves a note', () => {
    const c = fixture(50)
    const oi = { t: c.map((k) => k.t + 1800000), v: c.map((_, i) => 1000 + i) }
    const out = byUid(computeBuiltins([item('o', 'oi')], c, null, { oi }))
    expect(out.o.outputs.v).toEqual(alignExt(c, oi))
    expect(out.o.outputs.h[1]).toBe(1)
    expect(out.o.outputs.msg.every((v) => v == null)).toBe(true)
    const none = byUid(computeBuiltins([item('o', 'oi')], c, null, { oi: { t: [], v: [], none: true } }))
    expect(none.o.outputs.v.every((v) => v == null)).toBe(true)
    expect(none.o.outputs.msg[49]).toBe(0)
    expect(none.o.outputs.mcode[49]).toBe(0)
    // Without the feed yet: no values, no note.
    const pending = byUid(computeBuiltins([item('o', 'oi')], c, null))
    expect(pending.o.outputs.msg[49]).toBeNull()
    expect(extNeeded([item('o', 'oi'), item('a', 'ema')])).toEqual(['oi'])
    expect(extNeeded([item('a', 'ema')])).toEqual([])
  })

  it('a higher-timeframe input folds, forms and aligns like the chart did', () => {
    const c = fixture(300)
    const out = byUid(computeBuiltins([item('h', 'rsi', { tf: '4h' })], c, null))
    // The old render.ts framer, spelled out.
    const htf = withForming(resampleTo(c, '4h'), c, '4h')
    const idx = alignIndex(c.map((k) => k.t), barStepMs(c), htf.map((k) => k.t), mtfStepMs('4h'), false)
    expect(out.h.outputs.v).toEqual(mapAligned(rsi(htf.map((k) => k.c), 14), idx))
    // Fetched bars win over folding.
    const fetched = resampleTo(fixture(900, 3, c[0].t - 600 * 3600000), '4h')
    const got = byUid(computeBuiltins([item('h', 'rsi', { tf: '4h' })], c, () => fetched))
    const h2 = withForming(fetched, c, '4h')
    const i2 = alignIndex(c.map((k) => k.t), barStepMs(c), h2.map((k) => k.t), mtfStepMs('4h'), false)
    expect(got.h.outputs.v).toEqual(mapAligned(rsi(h2.map((k) => k.c), 14), i2))
  })
})

describe('compute helpers', () => {
  it('PINE is the Pine instance type', () => {
    expect(PINE).toBe(PINE_TYPE)
  })
  it('readsPine finds a catalogue instance fed by a script, through a chain', () => {
    const items = [item('a', 'ema'), { ...item('p', 'sma'), type: PINE }, item('b', 'sma', { source: 'p.x' }), item('c', 'rsi', { source: 'b.v' })]
    expect(readsPine(items)).toBe(true)
    expect(readsPine([item('a', 'ema'), { ...item('p', 'sma'), type: PINE }])).toBe(false)
  })
  it('signatures change with an upstream param, not with an unrelated one', () => {
    const a = [item('a', 'ema'), item('b', 'sma', { source: 'a.v' }), item('c', 'rsi')]
    const b = [{ ...a[0], params: { length: 50 } }, a[1], a[2]]
    const sa = computeSigs(a)
    const sb = computeSigs(b)
    expect(sb.get('b')).not.toBe(sa.get('b'))
    expect(sb.get('c')).toBe(sa.get('c'))
  })
  it('diffFrom / applyPatch rebuild the new series', () => {
    expect(diffFrom([1, 2, 3], [1, 2, 3])).toBe(3)
    expect(diffFrom([1, 2, 3], [1, 9, 3])).toBe(1)
    expect(diffFrom([1, 2], [1, 2, null])).toBe(2)
    expect(diffFrom([null, NaN], [null, NaN])).toBe(2)
    expect(diffFrom([null], [NaN])).toBe(0)
    expect(diffFrom(undefined, [1])).toBe(0)
    const arr: Series = [1, 2, 3, 4]
    applyPatch(arr, { from: 2, tail: [7] })
    expect(arr).toEqual([1, 2, 7])
  })
})

describe('indicatorsEngine: live patches stay identical to a fresh compute', () => {
  it('across forming-bar ticks, new bars, param edits and history paged in', () => {
    const engine = createIndicatorsEngine()
    const all = fixture(700)
    let candles = all.slice(200, 600)
    let items: ComputeItem[] = INDICATORS.map((d, k) => item('x' + k, d.id))
    items.push(item('chain', 'sma', { source: 'x0.v' }), item('mtf', 'rsi', { tf: '4h' }))
    const held = new Map<string, { host: string | null; outputs: Record<string, Series> }>()
    let id = 0
    let sent: CandleFlat[] = []
    const send = (withItems: boolean) => {
      let from = 0
      while (from < Math.min(sent.length, candles.length) && sent[from] === candles[from]) from++
      const res = engine.handle({
        op: 'compute',
        id: ++id,
        chart: 1,
        from,
        bars: candles.slice(from),
        ...(withItems ? { items } : {}),
      }) as Extract<IndResponse, { ok: true }>
      expect(res.ok).toBe(true)
      sent = candles.slice()
      const next = new Map<string, { host: string | null; outputs: Record<string, Series> }>()
      for (const r of res.results) {
        const had = held.get(r.uid)
        const outputs: Record<string, Series> = {}
        for (const k in r.outputs) outputs[k] = applyPatch(had?.outputs[k] ?? [], r.outputs[k])
        next.set(r.uid, { host: r.host, outputs })
      }
      held.clear()
      next.forEach((v, k) => held.set(k, v))
      return res
    }
    const check = () => {
      const want = byUid(pageCompute(items, candles))
      expect(Object.fromEntries(held)).toEqual(want)
    }
    send(true)
    check()
    // Forming-bar ticks: one bar crosses, and only the tail comes back.
    for (let k = 0; k < 4; k++) {
      const last = candles[candles.length - 1]
      const c = last.c * (1 + (k - 1.5) / 200)
      candles = candles.slice(0, -1).concat([{ ...last, c, h: Math.max(last.h, c), l: Math.min(last.l, c), v: last.v + 5 }])
      const res = send(false)
      check()
      const ema = res.results.find((r) => r.uid === 'x1')!.outputs.v
      expect(ema.from).toBe(candles.length - 1)
      expect(ema.tail).toHaveLength(1)
    }
    // New bars.
    for (let k = 0; k < 3; k++) {
      candles = candles.concat([all[600 + k]])
      send(false)
      check()
    }
    // A param edit: unchanged instances send nothing.
    items = items.map((i) => (i.uid === 'x0' ? { ...i, params: { length: 9 } } : i))
    const res = send(true)
    check()
    const rsi = res.results.find((r) => r.uid === items.find((i) => i.type === 'rsi')!.uid)!
    expect(rsi.outputs.v.tail).toHaveLength(0)
    // Older history paged in front: everything recomputed and aligned again.
    candles = all.slice(100, 603)
    send(false)
    check()
  })

  it('keeps the external series between requests and recomputes when it changes', () => {
    const engine = createIndicatorsEngine()
    const c = fixture(40)
    const items = [item('o', 'oi')]
    // Samples half an hour into each bar, so bar i takes sample i.
    const oi = { t: c.map((k) => k.t + 1800000), v: c.map((_, i) => 500 + i) }
    const first = engine.handle({ op: 'compute', id: 1, chart: 3, from: 0, bars: c, items, ext: { oi } }) as Extract<IndResponse, { ok: true }>
    expect(first.ok).toBe(true)
    expect(applyPatch([], first.results[0].outputs.v)).toEqual(alignExt(c, oi))
    // A tick with no `ext`: the kept series still applies (the tail is unchanged).
    const tick = engine.handle({ op: 'compute', id: 2, chart: 3, from: 39, bars: [{ ...c[39], c: c[39].c + 1 }] }) as Extract<IndResponse, { ok: true }>
    expect(tick.results[0].outputs.v.tail).toEqual([])
    // New samples: the changed bars come back.
    const oi2 = { t: oi.t, v: oi.v.map((v, i) => (i >= 38 ? v + 10 : v)) }
    const more = engine.handle({ op: 'compute', id: 3, chart: 3, from: 40, bars: [], ext: { oi: oi2 } }) as Extract<IndResponse, { ok: true }>
    expect(more.results[0].outputs.v.from).toBe(38)
    expect(more.results[0].outputs.v.tail).toEqual([548, 549])
  })

  it('drops a chart and refuses bars out of step', () => {
    const engine = createIndicatorsEngine()
    expect(() => engine.handle({ op: 'compute', id: 1, chart: 2, from: 5, bars: [] })).toThrow(/out of step/)
    expect(engine.handle({ op: 'drop', id: 2, chart: 2 })).toBeNull()
  })
})
