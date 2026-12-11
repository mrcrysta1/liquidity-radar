// canvasDpr: the overlay canvases' pixel ratio — full on desktop, capped on
// phones and for backing stores past the pixel budget.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PHONE_DPR_CAP, PIXEL_BUDGET, effectiveDpr } from './canvasDpr'

const desktop = (dpr: number) => ({ dpr, touch: false })
const phone = (dpr: number) => ({ dpr, touch: true })

describe('effectiveDpr', () => {
  it('leaves desktop ratios 1 and 2 untouched on ordinary screens', () => {
    expect(effectiveDpr(1440, 900, desktop(1))).toBe(1)
    expect(effectiveDpr(1440, 900, desktop(2))).toBe(2)
    expect(effectiveDpr(1920, 1080, desktop(2))).toBe(2)
    expect(effectiveDpr(1440, 900, desktop(1.25))).toBe(1.25)
  })

  it('caps a touch phone at 2', () => {
    expect(PHONE_DPR_CAP).toBe(2)
    expect(effectiveDpr(390, 700, phone(3))).toBe(2)
    expect(effectiveDpr(412, 600, phone(3.5))).toBe(2)
    expect(effectiveDpr(360, 640, phone(4))).toBe(2)
    // Below the cap a phone keeps its own ratio.
    expect(effectiveDpr(390, 700, phone(1.5))).toBe(1.5)
    expect(effectiveDpr(390, 700, phone(2))).toBe(2)
  })

  it('a desktop at ratio 3 is not capped while within the budget', () => {
    expect(effectiveDpr(800, 600, desktop(3))).toBe(3)
  })

  it('lowers the ratio until the backing store fits the pixel budget', () => {
    // An ultra-wide monitor at 2x: 5120×1440 CSS px would be 29.5 Mpx.
    const r = effectiveDpr(5120, 1440, desktop(2))
    expect(r).toBeLessThan(2)
    expect(5120 * 1440 * r * r).toBeLessThanOrEqual(PIXEL_BUDGET + 1)
    expect(5120 * 1440 * r * r).toBeGreaterThan(PIXEL_BUDGET * 0.99)
    // Exactly a 4K frame's worth stays as it is.
    expect(effectiveDpr(1920, 1080, desktop(2))).toBe(2)
  })

  it('the budget never takes a canvas below 1x', () => {
    expect(effectiveDpr(8000, 4000, desktop(2))).toBe(1)
    expect(effectiveDpr(8000, 4000, desktop(1))).toBe(1)
    // A zoomed-out page (ratio < 1) is never raised.
    expect(effectiveDpr(8000, 4000, desktop(0.5))).toBe(0.5)
  })

  it('treats a missing or bogus ratio as 1, and an empty canvas as in budget', () => {
    expect(effectiveDpr(390, 700, desktop(0))).toBe(1)
    expect(effectiveDpr(390, 700, desktop(NaN))).toBe(1)
    expect(effectiveDpr(0, 0, phone(3))).toBe(2)
  })
})

describe('fitCanvas / canvasRatio', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  const stubDevice = (dpr: number, coarse: boolean) => {
    vi.stubGlobal('devicePixelRatio', dpr)
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: coarse && q === '(pointer: coarse)',
      media: q,
    }))
  }

  it('sizes a phone overlay at 2x and remembers the ratio', async () => {
    stubDevice(3, true)
    const { fitCanvas, canvasRatio } = await import('./canvasDpr')
    const cv = document.createElement('canvas')
    expect(canvasRatio(cv)).toBe(1)
    expect(fitCanvas(cv, 390, 700)).toBe(2)
    expect([cv.width, cv.height]).toEqual([780, 1400])
    expect(canvasRatio(cv)).toBe(2)
  })

  it('sizes a desktop overlay at the full ratio, rounded, without reallocating an unchanged store', async () => {
    stubDevice(1.25, false)
    const { fitCanvas } = await import('./canvasDpr')
    const cv = document.createElement('canvas')
    expect(fitCanvas(cv, 333, 201)).toBe(1.25)
    expect([cv.width, cv.height]).toEqual([416, 251])
    // Assigning width clears the canvas even to the same value: not done again.
    const set = vi.fn()
    Object.defineProperty(cv, 'width', { get: () => 416, set, configurable: true })
    fitCanvas(cv, 333, 201)
    expect(set).not.toHaveBeenCalled()
  })

  it('a touch screen on a desktop-sized canvas still caps at 2', async () => {
    stubDevice(3, true)
    const { canvasDpr } = await import('./canvasDpr')
    expect(canvasDpr(1280, 800)).toBe(2)
  })

  it('works without matchMedia (treated as not touch)', async () => {
    vi.stubGlobal('devicePixelRatio', 3)
    vi.stubGlobal('matchMedia', undefined)
    const { canvasDpr } = await import('./canvasDpr')
    expect(canvasDpr(390, 700)).toBe(3)
  })
})
