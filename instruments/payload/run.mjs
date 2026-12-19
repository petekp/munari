// Payload budget check — gzip size of what each public import costs a consumer.
//
// Each entry in entries/ is a tiny app that imports the built package the way
// a consumer does, through the published specifiers. Vite builds it in
// production mode and the script sums gzip -9 over the chunks the browser must
// load before the entry runs: the entry chunk and everything it imports
// statically (loaded). The chunks reached only through a dynamic import() are
// summed apart (deferred), which is how /snapdom proves it leaves the
// input-region rasterizer out until it is used.
//
// Run `npm run build` first; this script measures packages/react/dist, the
// package that is published. Each entry's loaded and deferred sizes are judged
// on their own against budgets.json (budget.ts), so a failure names the import
// and the size that grew, or the saving still to record. With --record it
// writes each shrink into budgets.json and raises nothing.

import { build } from 'vite'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { judgeEntry, LOADS, parseBudgets, recordShrinks, SHRINK_SLACK_BYTES } from './budget.ts'
import { ciPayloadNodeMajor, nodeParityProblem } from './nodeParity.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const dist = join(here, '..', '..', 'packages', 'react', 'dist')

const workflow = readFileSync(join(here, '..', '..', '.github', 'workflows', 'checks-and-capture.yml'), 'utf8')
const parityProblem = nodeParityProblem(process.versions.node, process.versions.zlib, ciPayloadNodeMajor(workflow))
if (parityProblem) {
  console.error(parityProblem)
  process.exit(1)
}

if (!existsSync(join(dist, 'package.json'))) {
  console.error('payload: packages/react/dist is not staged. Run npm run build first.')
  process.exit(1)
}

const budgetsFile = join(here, 'budgets.json')
const budgets = parseBudgets(readFileSync(budgetsFile, 'utf8'))
const recording = process.argv.includes('--record')
const entryNames = readdirSync(join(here, 'entries'))
  .filter((file) => file.endsWith('.js'))
  .map((file) => file.slice(0, -'.js'.length))
  .sort()
const unrecorded = entryNames.filter((name) => !(name in budgets))
const unbuilt = Object.keys(budgets).filter((name) => !entryNames.includes(name))
if (unrecorded.length > 0 || unbuilt.length > 0) {
  console.error(
    `payload: entries and budgets.json disagree. No budget for: ${unrecorded.join(', ') || 'none'}. ` +
      `No entry for: ${unbuilt.join(', ') || 'none'}.`,
  )
  process.exit(1)
}

// The published specifiers resolve to the staged package, not to the
// workspace source that the lab and the type-checker use.
const alias = [
  { find: /^@petepetrash\/munari$/, replacement: join(dist, 'index.js') },
  { find: /^@petepetrash\/munari\/advanced$/, replacement: join(dist, 'advanced.js') },
  { find: /^@petepetrash\/munari\/gpu$/, replacement: join(dist, 'gpu.js') },
  { find: /^@petepetrash\/munari\/snapdom$/, replacement: join(dist, 'snapdom.js') },
]

const gzipBytes = (code) => gzipSync(code, { level: 9 }).length

async function measure(name, external = []) {
  const result = await build({
    configFile: false,
    root: here,
    logLevel: 'silent',
    mode: 'production',
    resolve: { alias },
    build: {
      write: false,
      minify: true,
      reportCompressedSize: false,
      modulePreload: false,
      rollupOptions: { input: join(here, 'entries', `${name}.js`), external },
    },
  })
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap((output) => output.output)
    .filter((item) => item.type === 'chunk')
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
  const loaded = new Set()
  const visit = (chunk) => {
    if (loaded.has(chunk)) return
    loaded.add(chunk)
    for (const file of chunk.imports) {
      const imported = byFile.get(file)
      if (imported) visit(imported)
    }
  }
  const entryChunk = chunks.find((chunk) => chunk.isEntry)
  if (!entryChunk) throw new Error(`payload: ${name} built no entry chunk`)
  visit(entryChunk)
  const sum = (list) => list.reduce((total, chunk) => total + gzipBytes(chunk.code), 0)
  return { loadedBytes: sum([...loaded]), deferredBytes: sum(chunks.filter((chunk) => !loaded.has(chunk))) }
}

const results = []
const measured = {}
for (const name of entryNames) {
  const { loadedBytes, deferredBytes } = await measure(name)
  measured[name] = { loaded: loadedBytes, deferred: deferredBytes }
  for (const load of LOADS) {
    const { recordedBytes, headroomBytes } = budgets[name][load]
    results.push({ ...judgeEntry({ name: `${name} ${load}`, measuredBytes: measured[name][load], recordedBytes, headroomBytes }), load })
  }
}

const pad = (text, width) => String(text).padEnd(width)
console.log(`node ${process.versions.node}, zlib ${process.versions.zlib}`)
const verdictText = { ok: 'ok', over: 'OVER BUDGET', shrunk: 'SHRUNK: record it' }
console.log(`${pad('entry', 24)}${pad('measured', 10)}${pad('recorded', 10)}${pad('headroom', 10)}${pad('limit', 9)}${pad('left', 8)}result  (gzip bytes)`)
for (const result of results) {
  console.log(
    pad(result.name, 24) +
      pad(result.measuredBytes, 10) +
      pad(result.recordedBytes, 10) +
      pad(result.headroomBytes, 10) +
      pad(result.limitBytes, 9) +
      pad(result.leftBytes, 8) +
      verdictText[result.verdict],
  )
}

const gpuExternal = await measure('gpuSurface', ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'])
console.log(
  `gpuSurface (react external): ${gpuExternal.loadedBytes} loaded / ${gpuExternal.deferredBytes} deferred (gzip bytes, info only)`,
)

const over = results.filter((result) => result.verdict === 'over')
if (recording && over.length === 0) {
  const next = recordShrinks(budgets, measured)
  writeFileSync(budgetsFile, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`payload: recorded each size that measured more than ${SHRINK_SLACK_BYTES} B under its recorded size in budgets.json`)
}

const shrunk = recording ? [] : results.filter((result) => result.verdict === 'shrunk')
if (over.length > 0) console.error(`payload: over budget: ${over.map((result) => result.name).join(', ')}`)
if (shrunk.length > 0) {
  console.error(
    `payload: more than ${SHRINK_SLACK_BYTES} B under the recorded size: ${shrunk.map((result) => result.name).join(', ')}. ` +
      'Run npm run gate:payload -- --record and commit budgets.json.',
  )
}
if (over.length > 0 || shrunk.length > 0) process.exit(1)
