// Pine Logs: what scripts print with log.info / log.warning / log.error and
// what alert() fires, kept in a small ring buffer for the editor's Logs tab.
// The runtime pushes, the panel subscribes; nothing is persisted.
export type PineLog = {
  /** Bar time (ms). */
  t: number
  /** bar_index the message came from. */
  bar: number
  level: 'info' | 'warn' | 'error' | 'alert'
  msg: string
  /** Title of the script that logged it. */
  script: string
}

const MAX = 500
let logs: PineLog[] = []
const listeners: Array<() => void> = []

function emit(): void {
  listeners.slice().forEach((fn) => fn())
}

export function pushPineLog(l: PineLog): void {
  logs.push(l)
  if (logs.length > MAX) logs = logs.slice(logs.length - MAX)
  emit()
}

export function getPineLogs(): PineLog[] {
  return logs
}

export function onPineLog(fn: () => void): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

/** Drop every log, or only those of one script. */
export function clearPineLogs(script?: string): void {
  logs = script == null ? [] : logs.filter((l) => l.script !== script)
  emit()
}
