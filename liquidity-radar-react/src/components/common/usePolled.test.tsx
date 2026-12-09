// usePolled: runs `load` now and every `ms` through pollScheduler, skips ticks
// while none of its tabs is open, reloads on return when a tick was missed,
// restarts on `key`, and stands down while disabled or after unmount.
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A tiny in-memory stand-in for the engine's tab pub/sub, so this hook test
// does not pull the market/stream modules that userActions wires together.
vi.mock('../../features/actions/userActions', () => {
  let tab = 'home'
  const subs: Array<(t: string) => void> = []
  return {
    getActiveTab: () => tab,
    subscribeActiveTab: (fn: (t: string) => void) => {
      subs.push(fn)
      return () => {
        const i = subs.indexOf(fn)
        if (i !== -1) subs.splice(i, 1)
      }
    },
    switchTab: (t: string) => {
      tab = t
      subs.slice().forEach((fn) => fn(t))
    },
  }
})

import { switchTab } from '../../features/actions/userActions'
import { pollStats } from '../../services/pollScheduler'
import { usePolled } from './usePolled'
import type { PolledOptions } from './usePolled'

function Panel({
  load,
  ms = 1000,
  tabs,
  opts,
}: {
  load: (alive: () => boolean) => unknown
  ms?: number
  tabs?: readonly string[] | null
  opts?: PolledOptions
}) {
  usePolled(load, ms, tabs, opts)
  return null
}

describe('usePolled', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    act(() => switchTab('home'))
  })
  afterEach(() => {
    act(() => switchTab('home'))
  })

  it('loads on mount and then on every interval', () => {
    const load = vi.fn()
    render(<Panel load={load} ms={1000} />)
    expect(load).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(load).toHaveBeenCalledTimes(2)
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(load).toHaveBeenCalledTimes(4)
  })

  it('gives load an alive() that turns false after unmount', () => {
    let alive: (() => boolean) | null = null
    const load = vi.fn((a: () => boolean) => {
      alive = a
    })
    const { unmount } = render(<Panel load={load} />)
    expect(alive!()).toBe(true)
    const before = pollStats().total
    unmount()
    expect(alive!()).toBe(false)
    expect(pollStats().total).toBe(before - 1)
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('skips ticks while none of its tabs is open, reloads on return', () => {
    const load = vi.fn()
    act(() => switchTab('neuralnet'))
    render(<Panel load={load} ms={1000} tabs={['neuralnet']} />)
    expect(load).toHaveBeenCalledTimes(1)
    act(() => switchTab('home'))
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(load).toHaveBeenCalledTimes(1)
    // Returning after a missed tick loads straight away.
    act(() => switchTab('neuralnet'))
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not reload on return when no tick was missed', () => {
    const load = vi.fn()
    act(() => switchTab('neuralnet'))
    render(<Panel load={load} ms={5000} tabs={['neuralnet']} />)
    act(() => switchTab('home'))
    act(() => {
      vi.advanceTimersByTime(100)
    })
    act(() => switchTab('neuralnet'))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('does nothing while disabled, starts when enabled', () => {
    const load = vi.fn()
    const { rerender } = render(<Panel load={load} opts={{ enabled: false }} />)
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(load).not.toHaveBeenCalled()
    rerender(<Panel load={load} opts={{ enabled: true }} />)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('restarts and reloads at once when key changes', () => {
    const load = vi.fn()
    const { rerender } = render(<Panel load={load} opts={{ key: 'BTCUSDT' }} />)
    expect(load).toHaveBeenCalledTimes(1)
    rerender(<Panel load={load} opts={{ key: 'ETHUSDT' }} />)
    expect(load).toHaveBeenCalledTimes(2)
    // Same key again: no restart.
    rerender(<Panel load={load} opts={{ key: 'ETHUSDT' }} />)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('calls the newest load without restarting the loop on re-render', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<Panel load={first} ms={1000} />)
    rerender(<Panel load={second} ms={1000} />)
    expect(second).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })
})
