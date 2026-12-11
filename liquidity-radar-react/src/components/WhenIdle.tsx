// Mounts its children once the browser has had an idle moment after startup
// (or after `timeoutMs`, whichever comes first), then keeps them mounted.
//
// For floating helpers that are not part of the first screen — the AI
// assistant bubble, for one — whose lazy chunk otherwise started downloading
// and parsing (~88 KB) in the same half second as the chart's own code and
// the first kline request.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'

export function WhenIdle({ children, timeoutMs = 4000 }: { children: ReactNode; timeoutMs?: number }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    // Not before the first frames have gone by: an idle callback can fire
    // during the very first paint when the main thread happens to be waiting
    // on the network, which is exactly when the chart's code is arriving.
    let idle = 0
    const t = setTimeout(() => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(() => setReady(true), { timeout: timeoutMs })
      else setReady(true)
    }, 1500)
    return () => {
      clearTimeout(t)
      if (idle && w.cancelIdleCallback) w.cancelIdleCallback(idle)
    }
  }, [timeoutMs])
  return ready ? <>{children}</> : null
}
