// Soft failures: a feed or optional step failed and the caller falls back to
// something else. Not worth an error in the console, but worth a trace when
// debugging (Chrome: enable "Verbose" levels) instead of vanishing silently.
let count = 0

export function softFail(scope: string, e: unknown): void {
  count++
  console.debug('[soft-fail]', scope, e instanceof Error ? e.message : e)
}

/** How many soft failures this session has seen (for diagnostics). */
export function softFailCount(): number {
  return count
}
