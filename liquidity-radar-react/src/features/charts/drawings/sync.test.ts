// "Sync drawings" between linked charts: who mirrors, which events a chart
// acts on (origin flag, no echo), how an anchor time lands on another
// timeframe's bars, and the stored link-state parser carrying the option.
import { describe, expect, it } from 'vitest'
import { acceptsEvent, logicalToX, mapAnchor, mirrorsDrawings } from './sync'
import { logicalToTime } from './timeMap'
import { DEFAULT_OPTS, parseLinkState } from '../linkGroupsMath'

const H = 3600
/** Hourly bars from 00:00 to 05:00 (seconds). */
const h1 = [0, 1, 2, 3, 4, 5].map((i) => i * H)
/** 15-minute bars over the same span. */
const m15 = Array.from({ length: 24 }, (_, i) => i * 900)

describe('mirrorsDrawings', () => {
  it('off: a cell never mirrors, whatever its group', () => {
    expect(mirrorsDrawings({ on: false, scope: 'layout', cellGroup: 'A', mainGroup: 'A' })).toBe(
      false,
    )
    expect(mirrorsDrawings({ on: false, scope: 'layout', cellGroup: null, mainGroup: null })).toBe(
      false,
    )
    expect(mirrorsDrawings({ on: false, scope: 'mc', cellGroup: null, mainGroup: null })).toBe(
      false,
    )
  })

  it('on: same group mirrors, a different group does not', () => {
    expect(mirrorsDrawings({ on: true, scope: 'layout', cellGroup: 'A', mainGroup: 'A' })).toBe(
      true,
    )
    expect(mirrorsDrawings({ on: true, scope: 'layout', cellGroup: 'B', mainGroup: 'A' })).toBe(
      false,
    )
  })

  it('on: an ungrouped cell or main chart is part of the shared workspace (as before groups existed)', () => {
    expect(mirrorsDrawings({ on: true, scope: 'layout', cellGroup: null, mainGroup: null })).toBe(
      true,
    )
    expect(mirrorsDrawings({ on: true, scope: 'layout', cellGroup: null, mainGroup: 'A' })).toBe(
      true,
    )
    expect(mirrorsDrawings({ on: true, scope: 'layout', cellGroup: 'C', mainGroup: null })).toBe(
      true,
    )
  })

  it('the comparison grid has no editing chart: the option alone decides', () => {
    expect(mirrorsDrawings({ on: true, scope: 'mc', cellGroup: 'B', mainGroup: 'A' })).toBe(true)
  })
})

describe('acceptsEvent (origin flag)', () => {
  it('a chart acts on another chart’s change to its symbol', () => {
    expect(acceptsEvent({ sym: 'BTCUSDT', origin: 'main' }, 'c1', 'BTCUSDT')).toBe(true)
    expect(acceptsEvent({ sym: 'BTCUSDT', origin: 'storage' }, 'c1', 'BTCUSDT')).toBe(true)
  })
  it('never on its own change (no echo), nor on another symbol', () => {
    expect(acceptsEvent({ sym: 'BTCUSDT', origin: 'c1' }, 'c1', 'BTCUSDT')).toBe(false)
    expect(acceptsEvent({ sym: 'ETHUSDT', origin: 'main' }, 'c1', 'BTCUSDT')).toBe(false)
  })
  it('a round trip main -> cell -> main stops at the first hop', () => {
    const fromMain = { sym: 'BTCUSDT', origin: 'main' }
    expect(acceptsEvent(fromMain, 'c1', 'BTCUSDT')).toBe(true)
    // Were the cell to republish, the main chart would ignore its own event and act on the cell's once.
    const fromCell = { sym: 'BTCUSDT', origin: 'c1' }
    expect(acceptsEvent(fromCell, 'main', 'BTCUSDT')).toBe(true)
    expect(acceptsEvent(fromCell, 'c1', 'BTCUSDT')).toBe(false)
    expect(acceptsEvent(fromMain, 'main', 'BTCUSDT')).toBe(false)
  })
})

describe('mapAnchor across timeframes', () => {
  it('a 15m anchor at 01:15 sits a quarter into the 01:00 bar on 1h', () => {
    expect(mapAnchor(h1, 1 * H + 900)).toBeCloseTo(1.25, 9)
    // The same instant is exactly bar 5 on the 15m chart.
    expect(mapAnchor(m15, 1 * H + 900)).toBe(5)
  })

  it('an anchor on a bar boundary is that bar on both charts', () => {
    expect(mapAnchor(h1, 3 * H)).toBe(3)
    expect(mapAnchor(m15, 3 * H)).toBe(12)
  })

  it('past the ends it extrapolates at the edge spacing', () => {
    expect(mapAnchor(h1, 7 * H)).toBe(7)
    expect(mapAnchor(h1, -2 * H)).toBe(-2)
    expect(mapAnchor(m15, 6 * H)).toBe(24)
  })

  it('a time taken from one chart maps back to the same instant on the other', () => {
    // Bar 9 on 15m (02:15) -> seconds -> 1h index -> seconds again.
    const t = logicalToTime(m15, 9)!
    expect(t).toBe(2 * H + 900)
    const onH1 = mapAnchor(h1, t)!
    expect(onH1).toBeCloseTo(2.25, 9)
    // Rounded to a bar on 1h it is the 02:00 bar: a 15m anchor never falls between 1h bars.
    expect(logicalToTime(h1, onH1)).toBe(2 * H)
  })

  it('nothing to measure against gives null', () => {
    expect(mapAnchor([], 10)).toBeNull()
    expect(mapAnchor(h1, NaN)).toBeNull()
  })
})

describe('link state carries the drawings option', () => {
  it('defaults on, so layouts keep mirroring as they did', () => {
    expect(DEFAULT_OPTS.drawings).toBe(true)
    expect(parseLinkState(null).opts.layout.drawings).toBe(true)
    expect(parseLinkState({ opts: { layout: { time: false } } }).opts.layout.drawings).toBe(true)
  })
  it('a stored false is kept, per scope', () => {
    const s = parseLinkState({ opts: { layout: { drawings: false }, mc: { drawings: 'no' } } })
    expect(s.opts.layout.drawings).toBe(false)
    expect(s.opts.mc.drawings).toBe(true)
  })
})

describe('logicalToX (fractional bar index to pixels)', () => {
  // A chart 10px per bar; the library answers 0 for a non-integer index.
  const lib = (i: number) => (Number.isInteger(i) ? 100 + i * 10 : 0)
  it('whole bars go straight to the chart', () => {
    expect(logicalToX(3, lib)).toBe(130)
  })
  it('a 15m anchor a quarter into a 1h bar lands a quarter of the way across it, not at x=0', () => {
    expect(lib(1.25)).toBe(0)
    expect(logicalToX(1.25, lib)).toBe(112.5)
    expect(logicalToX(499.25, lib)).toBe(100 + 4992.5)
  })
  it('null when either neighbour has no pixel', () => {
    const partial = (i: number) => (i >= 0 ? 100 + i * 10 : null)
    expect(logicalToX(-0.5, partial)).toBeNull()
    expect(logicalToX(NaN, lib)).toBeNull()
  })
})
