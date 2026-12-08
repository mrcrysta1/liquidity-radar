// A component's refresh loop that stands down when nobody is looking.
//
// The Self Learning / Neural panels each ran `setInterval(load, ms)` for as
// long as they were mounted — and WhenTab keeps a tab mounted once it has
// been opened — so a dozen Supabase reads kept going on a hidden page and on
// tabs the user had left. This runs `load` now and then every `ms` through
// services/pollScheduler (which pauses while the page is hidden and catches
// up on return), skips ticks while none of `tabs` is the active tab, and runs
// `load` again as soon as one of them is opened if a tick was missed.
import { useEffect, useRef } from 'react'
import { poll } from '../../services/pollScheduler'
import { getActiveTab, subscribeActiveTab } from '../../features/actions/userActions'

export interface PolledOptions {
  /** Nothing runs while false (a panel without its data source, an overlay that is off). */
  enabled?: boolean
  /** The loop restarts — and `load` runs again at once — when this changes (a symbol, a timeframe…). */
  key?: string
}

/**
 * `load` receives `alive`, which turns false once this loop has been
 * stopped or restarted, so a late answer never lands on the wrong state.
 */
export function usePolled(
  load: (alive: () => boolean) => unknown,
  ms: number,
  tabs?: readonly string[] | null,
  opts?: PolledOptions,
): void {
  const enabled = opts?.enabled !== false
  const key = opts?.key ?? ''
  const tabsKey = tabs ? tabs.join(',') : ''
  // The newest `load`, read when a tick fires, so the loop never restarts
  // just because the component re-rendered.
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    if (!enabled) return
    let alive = true
    let last = 0
    const list = tabsKey ? tabsKey.split(',') : null
    const onTab = () => !list || list.includes(getActiveTab())
    const run = () => {
      last = Date.now()
      loadRef.current(() => alive)
    }
    run()
    const stop = poll(() => {
      if (onTab()) run()
    }, ms)
    const off = list
      ? subscribeActiveTab((t) => {
          if (list.includes(t) && Date.now() - last >= ms) run()
        })
      : null
    return () => {
      alive = false
      stop()
      off?.()
    }
  }, [ms, tabsKey, enabled, key])
}
