// WhenIdle: children mount after the startup grace period and an idle moment,
// not during the first render.
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WhenIdle } from './WhenIdle'

const deadline: IdleDeadline = { didTimeout: false, timeRemaining: () => 50 }

describe('WhenIdle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('renders nothing at first, then the children once the browser is idle', () => {
    const idle: IdleRequestCallback[] = []
    vi.stubGlobal('requestIdleCallback', (cb: IdleRequestCallback) => {
      idle.push(cb)
      return idle.length
    })
    vi.stubGlobal('cancelIdleCallback', () => {})
    render(
      <WhenIdle>
        <div>assistant</div>
      </WhenIdle>,
    )
    expect(screen.queryByText('assistant')).toBeNull()
    // The grace period alone is not enough: the idle callback decides.
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    expect(screen.queryByText('assistant')).toBeNull()
    expect(idle).toHaveLength(1)
    act(() => idle[0](deadline))
    expect(screen.getByText('assistant')).toBeTruthy()
  })

  it('falls back to the grace timer where requestIdleCallback is missing', () => {
    vi.stubGlobal('requestIdleCallback', undefined)
    vi.stubGlobal('cancelIdleCallback', undefined)
    render(
      <WhenIdle>
        <div>assistant</div>
      </WhenIdle>,
    )
    expect(screen.queryByText('assistant')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1499)
    })
    expect(screen.queryByText('assistant')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByText('assistant')).toBeTruthy()
  })

  it('cancels a pending idle callback when unmounted first', () => {
    const cancelled: number[] = []
    vi.stubGlobal('requestIdleCallback', () => 7)
    vi.stubGlobal('cancelIdleCallback', (id: number) => {
      cancelled.push(id)
    })
    const { unmount } = render(
      <WhenIdle>
        <div>assistant</div>
      </WhenIdle>,
    )
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    unmount()
    expect(cancelled).toEqual([7])
  })
})
