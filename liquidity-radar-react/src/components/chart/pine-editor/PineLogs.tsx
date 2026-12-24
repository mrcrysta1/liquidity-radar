// The Pine Logs tab: what scripts log (log.info / warning / error) and the
// alert() calls they fire, newest last, with a level filter. A row's bar is a
// link: the chart scrolls to it.
import { useEffect, useState } from 'react'
import { clearPineLogs, getPineLogs, onPineLog } from '../../../features/charts/pine/logs'
import type { PineLog } from '../../../features/charts/pine/logs'
import { scrollToTime } from '../../../features/charts/scaleNav'

type Level = PineLog['level'] | 'all'
const LEVELS: Array<[Level, string]> = [
  ['all', 'All'],
  ['info', 'Info'],
  ['warn', 'Warnings'],
  ['error', 'Errors'],
  ['alert', 'Alerts'],
]

const fmtTime = (t: number) => {
  const d = new Date(t > 1e11 ? t : t * 1000)
  return isNaN(d.getTime()) ? '—' : d.toISOString().slice(5, 19).replace('T', ' ')
}

export function PineLogs({ script }: { script?: string }) {
  const [, force] = useState(0)
  const [level, setLevel] = useState<Level>('all')
  const [mine, setMine] = useState(false)
  useEffect(() => onPineLog(() => force((n) => n + 1)), [])

  const all = getPineLogs()
  const rows = all.filter(
    (l) => (level === 'all' || l.level === level) && (!mine || !script || l.script === script),
  )

  return (
    <div className="pine-logs">
      <div className="pine-logs-bar">
        <select
          className="pine-examples"
          value={level}
          aria-label="Log level"
          onChange={(e) => setLevel(e.target.value as Level)}
        >
          {LEVELS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        {script ? (
          <label className="pine-logs-mine">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> This script
          </label>
        ) : null}
        <span className="pine-logs-n">{rows.length}</span>
        <button
          type="button"
          className="pine-btn sm"
          disabled={!all.length}
          onClick={() => clearPineLogs(mine && script ? script : undefined)}
        >
          Clear
        </button>
      </div>
      <div className="pine-logs-list" role="log">
        {!rows.length ? (
          <div className="ind-empty">
            No logs yet — log.info("…"), log.warning, log.error and alert() calls appear here as the script runs.
          </div>
        ) : (
          rows.map((l, i) => (
            <div key={i} className={'pine-log ' + l.level}>
              <span className="pine-log-t">{fmtTime(l.t)}</span>
              <button
                type="button"
                className="pine-log-bar"
                title="Scroll the chart to this bar"
                onClick={() => scrollToTime(l.t)}
              >
                #{l.bar}
              </button>
              <span className="pine-log-lvl">{l.level}</span>
              <span className="pine-log-msg" title={l.script}>
                {l.msg}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
