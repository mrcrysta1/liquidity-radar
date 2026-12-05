// TSC — the owner's outside-bar signal (ported from their MT5 scanner).
//
// A bar "B" that takes out both the high and the low of the bar before it
// ("N", the normal bar) and closes away from its open is a signal in the
// direction of its body, graded by how far the close travelled:
//   100% — closed beyond N's whole range (above N's high / below N's low);
//    50% — closed beyond N's body;
//     1  — "weak": an outside bar that closed inside N's body.
// The entry line is N's high for a buy (N's low for a sell); the opposite
// end of N is the "normal low/high". Only closed bars are judged.
//
// Pure: no DOM, no data loading — the chart indicator, alert rules and the
// scanner all call this, and the unit tests import it directly.

export type TscSide = 'BUY' | 'SELL'
export type TscGrade = 100 | 50 | 1

export interface Bar {
  o: number
  h: number
  l: number
  c: number
  t?: number
}

export interface TscHit {
  side: TscSide
  grade: TscGrade
  /** Index of the signal bar (B). */
  i: number
  /** N's high for a buy, N's low for a sell. */
  entry: number
  /** The other end of N: its low for a buy, its high for a sell. */
  opp: number
}

/** The grade of `b` against the bar before it, or null when it is no signal. */
export function tscGrade(n: Bar, b: Bar): { side: TscSide; grade: TscGrade } | null {
  if (!(b.h > n.h && b.l < n.l) || b.c === b.o) return null
  const bull = b.c > b.o
  const bodyTop = Math.max(n.o, n.c)
  const bodyBot = Math.min(n.o, n.c)
  const grade: TscGrade = bull
    ? b.c > n.h ? 100 : b.c > bodyTop ? 50 : 1
    : b.c < n.l ? 100 : b.c < bodyBot ? 50 : 1
  return { side: bull ? 'BUY' : 'SELL', grade }
}

/** The signal at bar `i` (needs bar i-1), or null. */
export function tscAt(bars: Bar[], i: number): TscHit | null {
  if (i < 1 || i >= bars.length) return null
  const n = bars[i - 1]
  const g = tscGrade(n, bars[i])
  if (!g) return null
  return g.side === 'BUY'
    ? { ...g, i, entry: n.h, opp: n.l }
    : { ...g, i, entry: n.l, opp: n.h }
}

/** Every signal in the series with at least `minGrade`, oldest first. */
export function tscSignals(bars: Bar[], minGrade: number = 1): TscHit[] {
  const out: TscHit[] = []
  for (let i = 1; i < bars.length; i++) {
    const h = tscAt(bars, i)
    if (h && h.grade >= minGrade) out.push(h)
  }
  return out
}

/**
 * The newest signal among the last `lookback` closed bars with at least
 * `minGrade`, and its age in bars (0 = the last closed bar). `closed` must not
 * include the bar still forming.
 */
export function tscLatest(
  closed: Bar[],
  minGrade: number = 1,
  lookback = 100,
): (TscHit & { age: number }) | null {
  const last = closed.length - 1
  for (let i = last; i >= Math.max(last - lookback, 1); i--) {
    const h = tscAt(closed, i)
    if (h && h.grade >= minGrade) return { ...h, age: last - i }
  }
  return null
}

export const tscGradeText = (g: TscGrade): string => (g === 1 ? 'WEAK' : g + '%')

/** "TSC 100% BUY" — the alert / scoreboard title. */
export const tscTitle = (h: Pick<TscHit, 'side' | 'grade'>): string =>
  'TSC ' + tscGradeText(h.grade) + ' ' + h.side
