// Polls an async loader while the component is mounted and the page is
// visible. Changing `key` (the selected coin) starts over; old answers that
// land after a key change are ignored. On failure the last good data is kept
// and flagged stale, so a blip never blanks a card.
import { useEffect, useState } from 'react'

export type PollState<T> = {
  data: T | null
  /** Last attempt failed (with or without older data to show). */
  error: boolean
  /** When `data` was fetched (ms epoch), 0 if never. */
  at: number
  loading: boolean
}

type Inner<T> = { key: string; data: T | null; error: boolean; at: number }

export function usePoll<T>(load: () => Promise<T>, everyMs: number, key: string): PollState<T> {
  const [st, setSt] = useState<Inner<T>>({ key, data: null, error: false, at: 0 })

  useEffect(() => {
    let alive = true
    let busy = false
    let lastTry = 0
    const run = () => {
      if (busy || document.hidden) return
      busy = true
      lastTry = Date.now()
      load()
        .then((data) => {
          if (alive) setSt({ key, data, error: false, at: Date.now() })
        })
        .catch(() => {
          if (alive) setSt((s) => (s.key === key ? { ...s, error: true } : { key, data: null, error: true, at: 0 }))
        })
        .finally(() => {
          busy = false
        })
    }
    run()
    const id = setInterval(run, everyMs)
    // Back from a hidden tab: refresh at once if a poll was skipped meanwhile.
    const onVis = () => {
      if (!document.hidden && Date.now() - lastTry >= everyMs) run()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      alive = false
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
    // `load` is rebuilt every render; `key` captures what it depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, everyMs])

  // A different key than the stored answer means the new coin is still loading.
  if (st.key !== key) return { data: null, error: false, at: 0, loading: true }
  return { data: st.data, error: st.error, at: st.at, loading: st.data == null && !st.error }
}
