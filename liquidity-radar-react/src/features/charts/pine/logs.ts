// Pine Logs — what alert(), log.info/warning/error and runtime.error said,
// for the editor's log pane (TradingView's "Pine Logs").
//
// The runtime collects a run's entries on its result (PineResult.logs), since
// scripts run in a worker; ./indicator pushes them here on the page. A ring
// buffer of 500 entries, newest last; a re-run of a script replaces its own
// entries (clearPineLogs(script)) so history does not duplicate on each tick.

export type PineLog = {
  /** Bar time (ms). */
  t: number
  /** Bar index the entry was logged on. */
  bar: number
  level: 'info' | 'warn' | 'error' | 'alert'
  msg: string
  /** The script's title (indicator()/strategy()/library()). */
  script: string
}

const MAX = 500
let logs: PineLog[] = []
const listeners: Array<() => void> = []
const notify = () => listeners.slice().forEach((fn) => fn())

export function pushPineLog(l: PineLog): void {
  logs.push(l)
  if (logs.length > MAX) logs = logs.slice(-MAX)
  notify()
}

/** Several at once (one notification), as a run's result delivers them. */
export function pushPineLogs(ls: PineLog[]): void {
  if (!ls.length) return
  logs = logs.concat(ls)
  if (logs.length > MAX) logs = logs.slice(-MAX)
  notify()
}

export function getPineLogs(): PineLog[] {
  return logs
}

export function onPineLog(fn: () => void): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i >= 0) listeners.splice(i, 1)
  }
}

/** Drop every entry, or only those of one script. */
export function clearPineLogs(script?: string): void {
  logs = script === undefined ? [] : logs.filter((l) => l.script !== script)
  notify()
}
