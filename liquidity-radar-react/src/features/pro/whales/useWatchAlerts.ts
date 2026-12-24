// Watch-list alerts: while the whale panel is open, every watched wallet's
// clearinghouseState is re-read every 60 s (one call at a time, like the
// sweep) and compared with the previous read. Opens, closes, flips and
// positions newly within 5% of liquidation become an in-app toast (plus the
// alert chime on the website / a system notification in the Android app,
// via the same helpers the price alerts use) and a line in the panel's log.
//
// The first read of an address is only a baseline: nothing is announced for
// positions that were already open when watching began.
import { useEffect, useRef, useState } from 'react'
import { isNativeApp } from '../../../nativeDetect'
import { showToast } from '../../../utils/dom'
import { nativeNotify, playAlertChime } from '../../alerts/nativeNotify'
import { fetchAccount } from './api'
import type { Account } from './math'
import { describeEvent, diffAccounts } from './watchDiff'
import type { WatchEvent } from './watchDiff'

export const WATCH_POLL_MS = 60_000
const GAP_MS = 250
const LOG_MAX = 40

export type WatchAlerts = {
  events: WatchEvent[]
  /** Last completed pass over the list (ms epoch), 0 before the first. */
  checkedAt: number
  /** Addresses whose last read failed (shown so a silent wallet is not mistaken for a quiet one). */
  failed: string[]
  checking: boolean
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

function announce(events: WatchEvent[], nameOf: (a: string) => string | null | undefined): void {
  if (!events.length) return
  const first = describeEvent(events[0], nameOf(events[0].address))
  const text = events.length === 1 ? first.title + ' — ' + first.body : `${events.length} whale alerts · ${first.title}`
  showToast(text)
  if (isNativeApp) void nativeNotify(first.title, events.length === 1 ? first.body : `${events.length} changes on your watch list`)
  else playAlertChime()
}

/**
 * Poll `addresses` and report changes. `nameOf` gives a display name for an
 * address when one is known (leaderboard display names), for the toast text.
 */
export function useWatchAlerts(addresses: string[], nameOf: (a: string) => string | null | undefined): WatchAlerts {
  const [st, setSt] = useState<WatchAlerts>({ events: [], checkedAt: 0, failed: [], checking: false })
  const prev = useRef(new Map<string, Account>())
  const nameRef = useRef(nameOf)
  useEffect(() => {
    nameRef.current = nameOf
  })
  const key = addresses.join(',')

  useEffect(() => {
    const list = key ? key.split(',') : []
    // Forget wallets no longer watched so re-adding one starts from a fresh baseline.
    for (const a of [...prev.current.keys()]) if (!list.includes(a)) prev.current.delete(a)
    // Empty list: nothing to poll (the panel hides the log then, so a stale
    // `checking` flag is never shown).
    if (!list.length) return
    let alive = true
    let busy = false
    let last = 0
    const run = async () => {
      if (busy || document.hidden) return
      busy = true
      last = Date.now()
      setSt((s) => ({ ...s, checking: true }))
      const found: WatchEvent[] = []
      const failed: string[] = []
      for (let i = 0; i < list.length && alive; i++) {
        if (i) await wait(GAP_MS)
        const a = list[i]
        try {
          const next = await fetchAccount(a)
          if (!alive) break
          found.push(...diffAccounts(a, prev.current.get(a) ?? null, next))
          prev.current.set(a, next)
        } catch {
          failed.push(a)
        }
      }
      busy = false
      if (!alive) return
      announce(found, nameRef.current)
      setSt((s) => ({
        events: found.length ? [...found.reverse(), ...s.events].slice(0, LOG_MAX) : s.events,
        checkedAt: Date.now(),
        failed,
        checking: false,
      }))
    }
    void run()
    const id = setInterval(() => void run(), WATCH_POLL_MS)
    const onVis = () => {
      if (!document.hidden && Date.now() - last >= WATCH_POLL_MS) void run()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      alive = false
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [key])

  return st
}
