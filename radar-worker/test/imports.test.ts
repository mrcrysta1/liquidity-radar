// The push evaluator runs on GitHub with only radar-worker's runtime
// dependencies installed, yet it imports modules from the React app. Any
// module reachable from src/push.ts that imports a bare package must therefore
// resolve inside radar-worker (or be a Node builtin): the app's node_modules
// is not there. (2026-12-24: pine/runtime.ts reached lightweight-charts via
// series/lineFamily.ts and every scheduled run crashed.)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtinModules } from 'node:module'

const here = path.dirname(fileURLToPath(import.meta.url))
const worker = path.resolve(here, '..')
const entry = path.join(worker, 'src', 'push.ts')

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g
const BUILTINS = new Set(builtinModules.flatMap((m) => [m, 'node:' + m]))

function resolveRelative(from: string, spec: string): string | null {
  const base = path.resolve(path.dirname(from), spec)
  for (const cand of [base, base + '.ts', base + '.tsx', base + '.mts', path.join(base, 'index.ts')]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand
  }
  return null
}

/** Every bare specifier reachable from `entry` through static imports, with one importer each. */
export function bareImports(entry: string): Map<string, string> {
  const seen = new Set<string>()
  const bare = new Map<string, string>()
  const stack = [entry]
  while (stack.length) {
    const file = stack.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const src = fs.readFileSync(file, 'utf8')
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1]
      // `import type` lines vanish at runtime; Node's type stripping drops them.
      if (/^\s*import\s+type\s/.test(m[0])) continue
      if (spec.startsWith('.') || spec.startsWith('/')) {
        const r = resolveRelative(file, spec)
        if (r) stack.push(r)
        continue
      }
      if (!bare.has(spec)) bare.set(spec, path.relative(worker, file))
    }
  }
  return bare
}

test('everything the push evaluator imports resolves without the app node_modules', () => {
  const bad: string[] = []
  for (const [spec, from] of bareImports(entry)) {
    if (BUILTINS.has(spec)) continue
    const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
    if (!fs.existsSync(path.join(worker, 'node_modules', pkg))) bad.push(spec + ' (from ' + from + ')')
  }
  assert.deepEqual(bad, [], 'bare imports the worker cannot resolve on GitHub: ' + bad.join('; '))
})
