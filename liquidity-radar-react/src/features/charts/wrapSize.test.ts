// wrapSize: the overlays read an observed size instead of forcing layout.
import { afterEach, describe, expect, it, vi } from 'vitest'

type RO = { observe: (el: Element) => void }
type ROCtor = new (cb: () => void) => RO

describe('wrapSize', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('reports 0×0 until a wrap is watched, then the wrap size, then follows the observer', async () => {
    let fire: (() => void) | null = null
    const observed: Element[] = []
    const FakeRO: ROCtor = class {
      constructor(cb: () => void) {
        fire = cb
      }
      observe(el: Element) {
        observed.push(el)
      }
    }
    vi.stubGlobal('ResizeObserver', FakeRO)
    const { watchWrapSize, wrapSize } = await import('./wrapSize')
    expect(wrapSize()).toEqual({ w: 0, h: 0 })

    const wrap = document.createElement('div')
    let w = 640
    let h = 400
    Object.defineProperty(wrap, 'clientWidth', { get: () => w })
    Object.defineProperty(wrap, 'clientHeight', { get: () => h })
    watchWrapSize(wrap)
    expect(observed).toEqual([wrap])
    expect(wrapSize()).toEqual({ w: 640, h: 400 })

    // A resize is picked up only when the observer says so — not by polling
    // layout on every read.
    w = 900
    h = 500
    expect(wrapSize()).toEqual({ w: 640, h: 400 })
    fire!()
    expect(wrapSize()).toEqual({ w: 900, h: 500 })

    // Watching the same element again is a no-op (no second observer).
    watchWrapSize(wrap)
    expect(observed).toHaveLength(1)
  })

  it('still answers from a one-off read where ResizeObserver is missing', async () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { watchWrapSize, wrapSize } = await import('./wrapSize')
    const wrap = document.createElement('div')
    Object.defineProperty(wrap, 'clientWidth', { get: () => 320 })
    Object.defineProperty(wrap, 'clientHeight', { get: () => 240 })
    watchWrapSize(wrap)
    expect(wrapSize()).toEqual({ w: 320, h: 240 })
  })
})
