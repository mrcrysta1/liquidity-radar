// The History tab: the saved versions of the script being edited (newest
// first) with a note per version, Restore, and a line diff against what is
// in the editor now.
import { useEffect, useState } from 'react'
import {
  deleteVersion,
  lineDiff,
  setVersionNote,
  subscribeVersions,
  versionsOf,
} from '../../../features/charts/pine/editor/versions'
import type { PineVersion } from '../../../features/charts/pine/editor/versions'

type IntraDiff = typeof import('../../../features/charts/pine/editor/intraDiff')
let intraDiff: IntraDiff | null = null
/** Character-level highlighting arrives with the first diff shown, not with the panel. */
function useIntraDiff(): IntraDiff | null {
  const [m, setM] = useState<IntraDiff | null>(intraDiff)
  useEffect(() => {
    if (m) return
    let on = true
    void import('../../../features/charts/pine/editor/intraDiff').then((mod) => {
      intraDiff = mod
      if (on) setM(mod)
    })
    return () => {
      on = false
    }
  }, [m])
  return m
}

const fmt = (t: number) => {
  const d = new Date(t)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString()
}

interface Props {
  /** The saved script whose history this is (none: not saved yet). */
  savedId?: string
  /** The editor's current text (the right side of a diff). */
  current: string
  onRestore(script: string): void
}

export function VersionHistory({ savedId, current, onRestore }: Props) {
  const [, force] = useState(0)
  const [diffAt, setDiffAt] = useState<number | null>(null)
  useEffect(() => subscribeVersions(() => force((n) => n + 1)), [])
  const list = savedId ? versionsOf(savedId) : []
  const diffV = diffAt != null ? list.find((v) => v.t === diffAt) : undefined

  if (!savedId || !list.length)
    return (
      <div className="pine-hist">
        <div className="ind-empty">
          {savedId
            ? 'No versions yet — each Save keeps the previous text here (last 20).'
            : 'Save the script to My scripts to start its version history.'}
        </div>
      </div>
    )

  return (
    <div className="pine-hist">
      <div className="pine-hist-list">
        {list.map((v: PineVersion) => (
          <div key={v.t} className={'pine-ver' + (v.t === diffAt ? ' on' : '')}>
            <span className="pine-ver-t">{fmt(v.t)}</span>
            <input
              className="ind-search pine-ver-note"
              placeholder="note"
              aria-label="Version note"
              maxLength={120}
              defaultValue={v.note || ''}
              onBlur={(e) => {
                if (e.target.value !== (v.note || '')) setVersionNote(savedId, v.t, e.target.value)
              }}
            />
            <span className="pine-ver-n">{v.script.split('\n').length} lines</span>
            <button
              type="button"
              className={'pine-btn sm' + (v.t === diffAt ? ' primary' : '')}
              onClick={() => setDiffAt(v.t === diffAt ? null : v.t)}
            >
              Diff
            </button>
            <button type="button" className="pine-btn sm" onClick={() => onRestore(v.script)}>
              Restore
            </button>
            <button
              type="button"
              className="ind-icon danger"
              title="Delete version"
              aria-label="Delete version"
              onClick={() => deleteVersion(savedId, v.t)}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
                <path d="M6 6 18 18M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        ))}
      </div>
      {diffV ? <Diff a={diffV.script} b={current} /> : null}
    </div>
  )
}

function Diff({ a, b }: { a: string; b: string }) {
  // changed line pairs get their differing characters marked (once the helper has loaded)
  const intra = useIntraDiff()
  const base = lineDiff(a, b)
  const rows = intra ? intra.withIntraLine(base) : base
  const changed = rows.filter((r) => r.kind !== '=').length
  return (
    <div className="pine-diff">
      <div className="pine-diff-head">
        {changed ? changed + ' line' + (changed === 1 ? '' : 's') + ' differ' : 'Identical to the editor'} — version
        on the left (−), editor on the right (+)
      </div>
      <pre className="pine-diff-body">
        {rows.map((r, i) => (
          <div key={i} className={'pine-diff-' + (r.kind === '=' ? 'eq' : r.kind === '+' ? 'add' : 'del')}>
            <span className="pine-diff-ln">{r.a ?? ''}</span>
            <span className="pine-diff-ln">{r.b ?? ''}</span>
            <span className="pine-diff-sign">{r.kind === '=' ? ' ' : r.kind}</span>
            {r.parts
              ? r.parts.map((p, k) => (p.hl ? <mark key={k} className="pine-diff-hl">{p.text}</mark> : p.text))
              : r.text || ' '}
          </div>
        ))}
      </pre>
    </div>
  )
}
