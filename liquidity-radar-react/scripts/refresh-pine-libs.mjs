// Captures real, open-source TradingView Pine libraries into
// scripts/fixtures/pine-libs/ so the engine tests (scripts/test-engines.mjs,
// "pine lib corpus") can parse, link and run them offline.
//
//   node scripts/refresh-pine-libs.mjs                  # the default corpus below
//   node scripts/refresh-pine-libs.mjs Author/Lib/3 …   # these paths (plus nested imports)
//
// Network: uses the proxy's own loadLibrary() (api/pine-lib.mjs) directly in
// Node, so what lands here is exactly what the app would receive. Nested
// `import` lines are followed. index.json records, per library: the path,
// TradingView's publication id, the resolved version, a sha256 of the source,
// the capture date and the file name. A library that cannot be fetched keeps
// its previous capture (and is listed at the end), so one bad day on
// TradingView's side never empties the corpus. See docs/PINE-LIBRARIES.md.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DIR = resolve(__dirname, 'fixtures', 'pine-libs')
const INDEX = resolve(DIR, 'index.json')
const { loadLibrary } = await import(pathToFileURL(resolve(__dirname, '..', 'api', 'pine-lib.mjs')).href)

/** The default corpus: well-known open-source libraries across several authors and styles. */
export const DEFAULT_PATHS = [
  'TradingView/ta/14',
  'TradingView/ZigZag/9',
  'TradingView/Strategy/5',
  'TradingView/Color/2',
  'TradingView/RelativeValue/4',
  'TradingView/RiskMetrics/3',
  'PineCoders/VisibleChart/5',
  'PineCoders/Time/5',
  'PineCoders/Strings/2',
  'PineCoders/ConditionalAverages/2',
  'Trendoscope/utils/6',
  'Trendoscope/ZigzagLite/4',
  'Trendoscope/ZigzagTypes/5',
  'Trendoscope/enhanced_ta/14',
  'Trendoscope/arrays/2',
  'Trendoscope/Zigzag/11',
  'jdehorty/MLExtensions/3',
  'jdehorty/KernelFunctions/2',
  'loxx/loxxexpandedsourcetypes/4',
  'RicardoSantos/MathOperator/2',
  'RicardoSantos/ArrayExtension/3',
  'ZenAndTheArtOfTrading/ZenLibrary/12',
]

/** `import Author/Library/N` lines of a source (same shape as pine/link.ts importsOf). */
function importsOf(src) {
  const out = []
  for (const m of src.matchAll(/^[ \t]*import[ \t]+(\w+)\/(\w+)\/(\d+)/gm)) {
    const p = m[1] + '/' + m[2] + '/' + m[3]
    if (!out.includes(p)) out.push(p)
  }
  return out
}

export const fixtureFile = (path) => path.replace(/\//g, '__') + '.pine'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

mkdirSync(DIR, { recursive: true })
const previous = existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : []
const byPath = new Map(previous.map((e) => [e.path, e]))
const queue = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_PATHS.slice()
const seen = new Set()
const failed = []
const today = new Date().toISOString().slice(0, 10)

while (queue.length) {
  const path = queue.shift()
  if (seen.has(path)) continue
  seen.add(path)
  const t0 = Date.now()
  const r = await loadLibrary(path)
  if (r.status !== 200) {
    failed.push(path + ' → HTTP ' + r.status + ': ' + r.body.error)
    const old = byPath.get(path)
    if (old) queue.push(...old.imports)
    console.log('  FAIL', path, r.status, r.body.error)
    continue
  }
  const { source, id, version } = r.body
  const imports = importsOf(source)
  const file = fixtureFile(path)
  writeFileSync(resolve(DIR, file), source)
  byPath.set(path, {
    path,
    id,
    version,
    sha256: createHash('sha256').update(source).digest('hex'),
    captured: today,
    file,
    imports,
  })
  console.log('  ok  ', path, (Date.now() - t0) + 'ms', source.length + ' chars', imports.length ? 'imports ' + imports.join(', ') : '')
  queue.push(...imports)
  await sleep(400) // polite to TradingView
}

const index = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path))
writeFileSync(INDEX, JSON.stringify(index, null, 2) + '\n')
console.log(`\n${index.length} libraries in ${DIR}`)
if (failed.length) {
  console.log('Not refreshed (previous capture kept where one existed):')
  failed.forEach((f) => console.log('  ' + f))
}
