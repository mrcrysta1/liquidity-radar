// WhenTab: a tab's panel mounts the first time that tab is opened and stays
// mounted; a hidden panel's code is prefetched quietly once the page is idle.
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../features/actions/userActions', () => {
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

import { switchTab } from '../features/actions/userActions'
import { WhenTab } from './WhenTab'

describe('WhenTab', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    act(() => switchTab('home'))
  })
  afterEach(() => {
    act(() => switchTab('home'))
  })

  it('renders its children at once when its tab is already active', () => {
    render(
      <WhenTab tab="home">
        <div>home panel</div>
      </WhenTab>,
    )
    expect(screen.getByText('home panel')).toBeInTheDocument()
  })

  it('mounts nothing for a tab that is not open', () => {
    const { container } = render(
      <WhenTab tab="settings">
        <div>settings panel</div>
      </WhenTab>,
    )
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText('settings panel')).not.toBeInTheDocument()
  })

  it('mounts when its tab opens and stays mounted after leaving it', () => {
    render(
      <WhenTab tab="settings">
        <div>settings panel</div>
      </WhenTab>,
    )
    act(() => switchTab('radar'))
    expect(screen.queryByText('settings panel')).not.toBeInTheDocument()
    act(() => switchTab('settings'))
    expect(screen.getByText('settings panel')).toBeInTheDocument()
    act(() => switchTab('home'))
    expect(screen.getByText('settings panel')).toBeInTheDocument()
  })

  it('prefetches a hidden panel once the page is idle, not before', () => {
    const preload = vi.fn(() => Promise.resolve())
    render(
      <WhenTab tab="screener" preload={preload}>
        <div>screener</div>
      </WhenTab>,
    )
    expect(preload).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(5999)
    })
    expect(preload).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(preload).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('screener')).not.toBeInTheDocument()
  })

  it('hands the prefetch to requestIdleCallback when the browser has one', () => {
    const ric = vi.fn((cb: () => void, _o?: { timeout: number }) => {
      cb()
      return 1
    })
    vi.stubGlobal('requestIdleCallback', ric)
    const preload = vi.fn(() => Promise.resolve())
    render(
      <WhenTab tab="news" preload={preload}>
        <div>news</div>
      </WhenTab>,
    )
    act(() => {
      vi.advanceTimersByTime(6000)
    })
    expect(ric).toHaveBeenCalledTimes(1)
    expect(ric.mock.calls[0][1]).toEqual({ timeout: 4000 })
    expect(preload).toHaveBeenCalledTimes(1)
  })

  it('does not prefetch a panel that is already shown', () => {
    const preload = vi.fn(() => Promise.resolve())
    render(
      <WhenTab tab="home" preload={preload}>
        <div>home</div>
      </WhenTab>,
    )
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(preload).not.toHaveBeenCalled()
  })

  it('cancels a pending prefetch when the tab opens first or it unmounts', () => {
    const preload = vi.fn(() => Promise.resolve())
    const { unmount } = render(
      <>
        <WhenTab tab="bubbles" preload={preload}>
          <div>bubbles</div>
        </WhenTab>
        <WhenTab tab="market" preload={preload}>
          <div>market</div>
        </WhenTab>
      </>,
    )
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    act(() => switchTab('bubbles'))
    expect(screen.getByText('bubbles')).toBeInTheDocument()
    unmount()
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(preload).not.toHaveBeenCalled()
  })

  it('swallows a failed prefetch', async () => {
    const preload = vi.fn(() => Promise.reject(new Error('offline')))
    render(
      <WhenTab tab="analysis" preload={preload}>
        <div>analysis</div>
      </WhenTab>,
    )
    await act(async () => {
      vi.advanceTimersByTime(6000)
      await Promise.resolve()
    })
    expect(preload).toHaveBeenCalledTimes(1)
  })
})
