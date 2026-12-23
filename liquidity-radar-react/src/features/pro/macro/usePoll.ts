// Pro Desk / Macro: polls one loader on a fixed clock. Polling pauses while the
// tab is hidden (nothing is fetched for a screen nobody sees) and stops on
// unmount; coming back to the tab refreshes at once if a poll was missed.
import { useEffect, useRef, useState } from 'react'

export type PollState<T> = {
  data: T | null
  /** Set when the latest attempt failed; `data` (if any) is then stale. */
  error: string | null
  /** When `data` was last loaded successfully (ms). */
  at: number | null
}

// After a failure, retry sooner than a slow clock would, but never hammer.
const RETRY_MS = 60_000

export function usePoll<T>(load: () => Promise<T>, everyMs: number): PollState<T> {
  const [state, setState] = useState<PollState<T>>({ data: null, error: null, at: null })
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  }, [load])

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let lastTry = 0
    let due = false
    let busy = false

    const schedule = (ms: number) => {
      clearTimeout(timer)
      timer = setTimeout(tick, ms)
    }
    async function tick() {
      if (!alive || busy) return
      if (document.hidden) {
        due = true // picked up by the visibility handler
        return
      }
      due = false
      lastTry = Date.now()
      busy = true
      try {
        const data = await loadRef.current()
        if (!alive) return
        setState({ data, error: null, at: Date.now() })
        schedule(everyMs)
      } catch (e) {
        if (!alive) return
        setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }))
        schedule(Math.min(everyMs, RETRY_MS))
      } finally {
        busy = false
      }
    }
    const onVis = () => {
      if (!document.hidden && (due || Date.now() - lastTry >= everyMs)) schedule(0)
    }
    document.addEventListener('visibilitychange', onVis)
    schedule(0)
    return () => {
      alive = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [everyMs])

  return state
}
