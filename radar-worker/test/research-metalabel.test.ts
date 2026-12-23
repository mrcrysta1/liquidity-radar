// F1 meta-labeling research helpers (src/research/metalabel.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atrRank, passChecks, recentHit, sizedReport, walkSize } from '../src/research/metalabel.ts'
import type { MetaRow } from '../src/research/metalabel.ts'
import { halfYears } from '../src/research/f1filter.ts'

const DAY = 86_400_000

test('atrRank: percentile against earlier bars only', () => {
  const a = [1, 2, 3, 4, 10]
  assert.equal(atrRank(a, 4, 4), 1)
  assert.equal(atrRank([5, 6, 7, 8, 1], 4, 4), 0)
  assert.equal(atrRank(a, 3, 4), null)
})

test('recentHit: only trades closed by the time, last n', () => {
  const tr = [
    { tExit: 1, r: 1 },
    { tExit: 2, r: -1 },
    { tExit: 3, r: 1 },
    { tExit: 10, r: 1 },
  ]
  assert.deepEqual(recentHit(tr, [0, 2, 3, 9, 10], 2), [null, 0.5, 0.5, 0.5, 1])
})

test('walkSize: purged + embargoed fits, tercile sizes', () => {
  const rows: MetaRow[] = Array.from({ length: 900 }, (_, k) => ({ t: Date.UTC(2020, 0, 1) + k * DAY, tExit: Date.UTC(2020, 0, 1) + (k + 5) * DAY, r: 1, x: [(k * 37) % 101] }))
  const starts = halfYears(rows[0].t, rows.at(-1)!.t)
  const seen: number[] = []
  const v = walkSize(rows, (tr) => (seen.push(Math.max(...tr.map((r) => r.tExit))), (x) => x[0] / 100), starts, 7 * DAY, 100)
  const judged = starts.slice(starts.length - seen.length)
  assert.ok(seen.length >= 2)
  seen.forEach((m, k) => assert.ok(m < judged[k] - 7 * DAY, 'a fit saw a trade closing inside the embargo'))
  // Sizes rise with the probability; all three are used, about a third each.
  const xs = [...v].sort((a, b) => a[0].x[0] - b[0].x[0])
  for (let k = 1; k < xs.length; k++) assert.ok(xs[k][1] >= xs[k - 1][1])
  for (const s of [0.5, 1, 1.5]) {
    const share = xs.filter((x) => x[1] === s).length / xs.length
    assert.ok(share > 0.25 && share < 0.42, `size ${s} share ${share}`)
  }
})

test('sizedReport + passChecks: paired difference', () => {
  const rows = Array.from({ length: 60 }, (_, k) => ({ t: k * DAY, r: k % 2 ? 2 : -1, size: k % 2 ? 1.5 : 0.5 }))
  const r = sizedReport(rows)
  assert.equal(r.avgSize, 1)
  assert.equal(r.plain.mean, 0.5)
  assert.equal(r.diff.mean, 0.75)
  assert.equal(r.sized.totalR - r.plain.totalR, r.diff.totalR)
  const c = passChecks({ designDiffMean: 0.1, unseen: r, ddFactor: 1.1 })
  assert.deepEqual(c.map((x) => x.ok), [true, true, true, true])
  assert.equal(passChecks({ designDiffMean: -0.1, unseen: r, ddFactor: 1.1 })[0].ok, false)
})
