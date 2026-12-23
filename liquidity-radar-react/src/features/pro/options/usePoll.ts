// Polls an async loader politely: once on mount / key change, then every
// `everyMs`, paused while the tab is hidden and stopped on unmount. The last
// good value is kept when a refresh fails so the panel can show it as stale
// instead of blanking out.
import { useEffect, useState } from 'react'

export type PollState<T> = {
  data: T | null
  error: string | null // set when the latest attempt failed
  updatedAt: number | null // time of the last successful load
}

type Inner<T> = PollState<T> & { key: string }

export function usePoll<T>(key: string, load: () => Promise<T>, everyMs: number): PollState<T> {
  const [st, setSt] = useState<Inner<T>>({ key, data: null, error: null, updatedAt: null })

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let busy = false
    const run = async () => {
      timer = undefined
      if (document.hidden || busy) return // resumed by the visibility listener
      busy = true
      try {
        const data = await load()
        if (alive) setSt({ key, data, error: null, updatedAt: Date.now() })
      } catch (e) {
        if (alive)
          setSt((p) => (p.key === key ? { ...p, error: String((e as Error)?.message || e) } : { key, data: null, error: String((e as Error)?.message || e), updatedAt: null }))
      }
      busy = false
      if (alive && !document.hidden) timer = setTimeout(run, everyMs)
    }
    const onVis = () => {
      if (!document.hidden && timer === undefined && alive) void run()
    }
    void run()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVis)
    }
    // `load` is expected to change only with `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, everyMs])

  // A switch of key (e.g. BTC -> ETH) must not show the old coin's numbers.
  if (st.key !== key) return { data: null, error: null, updatedAt: null }
  return st
}

// A coarse clock for "updated 20s ago" labels and stale checks, so render
// stays pure (no Date.now() during render).
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(h)
  }, [everyMs])
  return now
}
