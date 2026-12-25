// Version history of saved Pine scripts: every Save keeps the previous text
// (last 20 per script, with a timestamp and an optional note) so a broken
// edit can be restored and two versions compared. Stored under its own key
// so "My scripts" (../scripts, synced to the account) keeps its format.
import { storageGet, storageSet } from '../../../../services/storage'

export interface PineVersion {
  /** When it was saved, ms. */
  t: number
  script: string
  note?: string
}

export const PINE_VERSIONS_KEY = 'lr-pineVersions'
export const MAX_VERSIONS = 20
/** Keep the whole history under ~1 MB of localStorage: the oldest go first. */
const MAX_TOTAL_CHARS = 900_000

type Store = Record<string, PineVersion[]>

function sanitize(raw: unknown): Store {
  const out: Store = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue
    const vs: PineVersion[] = []
    for (const v of list as Array<Record<string, unknown>>) {
      if (!v || typeof v.script !== 'string' || !Number.isFinite(Number(v.t))) continue
      vs.push({
        t: Number(v.t),
        script: v.script,
        ...(typeof v.note === 'string' && v.note ? { note: v.note.slice(0, 120) } : {}),
      })
    }
    if (vs.length) out[id] = vs.slice(0, MAX_VERSIONS)
  }
  return out
}

let store: Store = sanitize(storageGet<unknown>(PINE_VERSIONS_KEY, {}))
const listeners: Array<() => void> = []

export function subscribeVersions(fn: () => void): () => void {
  listeners.push(fn)
  return () => {
    const i = listeners.indexOf(fn)
    if (i !== -1) listeners.splice(i, 1)
  }
}

function commit(): void {
  trim()
  storageSet(PINE_VERSIONS_KEY, store)
  listeners.slice().forEach((fn) => fn())
}

/** Drop the oldest versions (across scripts) until the history fits. */
function trim(): void {
  let total = 0
  for (const list of Object.values(store)) for (const v of list) total += v.script.length
  while (total > MAX_TOTAL_CHARS) {
    let oldest: { id: string; i: number; t: number } | null = null
    for (const [id, list] of Object.entries(store)) {
      const i = list.length - 1
      if (i >= 0 && (!oldest || list[i].t < oldest.t)) oldest = { id, i, t: list[i].t }
    }
    if (!oldest) break
    const list = store[oldest.id]
    total -= list[oldest.i].script.length
    list.pop()
    if (!list.length) delete store[oldest.id]
  }
}

/** Newest first. */
export function versionsOf(id: string): PineVersion[] {
  return store[id] || []
}

/**
 * Record `script` as a version of `id` (skipped when identical to the newest).
 * Returns the version, or null when skipped.
 */
export function pushVersion(id: string, script: string, note?: string, now = Date.now()): PineVersion | null {
  const list = store[id] || []
  if (list[0]?.script === script) {
    // same text: a note on a re-save still lands
    if (note && !list[0].note) {
      list[0] = { ...list[0], note: note.slice(0, 120) }
      store[id] = list
      commit()
    }
    return null
  }
  const v: PineVersion = { t: now, script, ...(note ? { note: note.slice(0, 120) } : {}) }
  store = { ...store, [id]: [v, ...list].slice(0, MAX_VERSIONS) }
  commit()
  return v
}

export function setVersionNote(id: string, t: number, note: string): void {
  const list = store[id]
  if (!list) return
  store = {
    ...store,
    [id]: list.map((v) => (v.t === t ? { ...v, ...(note ? { note: note.slice(0, 120) } : { note: undefined }) } : v)),
  }
  commit()
}

export function deleteVersion(id: string, t: number): void {
  const list = store[id]
  if (!list) return
  const next = list.filter((v) => v.t !== t)
  if (next.length) store = { ...store, [id]: next }
  else {
    const { [id]: _gone, ...rest } = store
    store = rest
  }
  commit()
}

/** Forget a script's whole history (its "My scripts" entry was deleted). */
export function deleteVersions(id: string): void {
  if (!store[id]) return
  const { [id]: _gone, ...rest } = store
  store = rest
  commit()
}

// ---- diff ----
export interface DiffPart {
  text: string
  /** This run differs from the paired line. */
  hl: boolean
}
export interface DiffLine {
  kind: '=' | '+' | '-'
  text: string
  /** 1-based line numbers in the old / new text (where the line exists). */
  a?: number
  b?: number
  /** Set by ./intraDiff withIntraLine: the text split into same / changed runs against its paired line. */
  parts?: DiffPart[]
}

/**
 * A plain line diff (LCS). Over 2500 lines a side it falls back to marking
 * the differing span as removed + added, which is still quadratic-free.
 */
export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const A = oldText.split('\n')
  const B = newText.split('\n')
  // common prefix / suffix shrink the LCS table a lot for small edits
  let p = 0
  while (p < A.length && p < B.length && A[p] === B[p]) p++
  let s = 0
  while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++
  const a = A.slice(p, A.length - s)
  const b = B.slice(p, B.length - s)
  const out: DiffLine[] = []
  for (let i = 0; i < p; i++) out.push({ kind: '=', text: A[i], a: i + 1, b: i + 1 })
  if (a.length * b.length > 2500 * 2500) {
    a.forEach((t, i) => out.push({ kind: '-', text: t, a: p + i + 1 }))
    b.forEach((t, i) => out.push({ kind: '+', text: t, b: p + i + 1 }))
  } else {
    const n = a.length
    const m = b.length
    // L[i][j] = LCS length of a[i:], b[j:]
    const L: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ kind: '=', text: a[i], a: p + i + 1, b: p + j + 1 })
        i++
        j++
      } else if (L[i + 1][j] >= L[i][j + 1]) {
        out.push({ kind: '-', text: a[i], a: p + i + 1 })
        i++
      } else {
        out.push({ kind: '+', text: b[j], b: p + j + 1 })
        j++
      }
    }
    for (; i < n; i++) out.push({ kind: '-', text: a[i], a: p + i + 1 })
    for (; j < m; j++) out.push({ kind: '+', text: b[j], b: p + j + 1 })
  }
  for (let k = 0; k < s; k++)
    out.push({ kind: '=', text: A[A.length - s + k], a: A.length - s + k + 1, b: B.length - s + k + 1 })
  return out
}
