// Payload budget check — the gzip bytes each public import costs a consumer,
// judged against the base commit's sizes and against fixed ceilings.
//
// Run `npm run build` first; this script measures packages/react/dist, the
// package that is published (measure.ts). Each entry's loaded and deferred
// sizes are judged on their own (budget.ts): a size fails when it grew more
// than the allowance over the base, unless a growth line accepts that growth,
// and it fails over its ceiling in budgets.json whatever the lines say.
//
// Usage: npm run gate:payload [-- --base <commit>] [--base-sizes <source>] [--sizes-out <file>]
//   --base        the commit to compare with; the default is the merge base
//                 of HEAD and origin/main. CI passes the main commit a pull
//                 request's merge commit sits on, or the main commit a push
//                 replaced.
//   --base-sizes  where the base's sizes come from (baseSizes.ts): `built`,
//                 the default, builds the base on this machine; `saved` reads
//                 only sizes a CI run saved; `saved-or-built` builds when none
//                 serve. Gzip bytes of the same source differ between CI and
//                 a laptop by tens of bytes (README), so only CI reads saved
//                 sizes. CI also runs `saved` against HEAD after saving HEAD's
//                 sizes, so a broken lookup fails there and does not leave
//                 every run building its base unnoticed.
//   --sizes-out   writes the measured sizes there, for CI to save under
//                 payload-sizes-<HEAD sha>.
// Growth lines are read from the messages of the commits in <base>..HEAD.
//
// With FAULT_REPORT set it writes a fault report (faultReport.mjs) with one
// case per size, one for the growth lines and one for the base.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { writeFaultReport } from '../faultReport.mjs'
import { GROWTH_ALLOWANCE_BYTES, judgeSize, LOADS, parseCeilings, parseGrowthLines } from './budget.ts'
import { BASE_SOURCES, baseSizes, commitOf, mergeBase, messagesSince } from './baseSizes.ts'
import { entryNames, isStaged, measureEntries, measureGpuSurfaceReactExternal } from './measure.ts'
import { ciPayloadNodeMajor, nodeParityProblem } from './nodeParity.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const repo = join(here, '..', '..')
const { values: options } = parseArgs({ options: { base: { type: 'string' }, 'base-sizes': { type: 'string', default: 'built' }, 'sizes-out': { type: 'string' } } })
const baseSource = BASE_SOURCES.find((source) => source === options['base-sizes'])
if (baseSource === undefined) {
  console.error(`payload: --base-sizes must be one of ${BASE_SOURCES.join(', ')}`)
  process.exit(2)
}

const workflow = readFileSync(join(repo, '.github', 'workflows', 'checks-and-capture.yml'), 'utf8')
const parityProblem = nodeParityProblem(process.versions.node, process.versions.zlib, ciPayloadNodeMajor(workflow))
if (parityProblem) {
  console.error(parityProblem)
  process.exit(1)
}

if (!isStaged(repo)) {
  console.error('payload: packages/react/dist is not staged. Run npm run build first.')
  process.exit(1)
}

const ceilings = parseCeilings(readFileSync(join(here, 'budgets.json'), 'utf8'))
const names = entryNames(repo)
const unbudgeted = names.filter((name) => !(name in ceilings))
const unbuilt = Object.keys(ceilings).filter((name) => !names.includes(name))
if (unbudgeted.length > 0 || unbuilt.length > 0) {
  console.error(
    `payload: entries and budgets.json disagree. No ceiling for: ${unbudgeted.join(', ') || 'none'}. ` +
      `No entry for: ${unbuilt.join(', ') || 'none'}.`,
  )
  process.exit(1)
}

const baseRevision = options.base === undefined ? 'merge base of HEAD and origin/main' : `--base ${options.base}`
const baseCommit = options.base === undefined ? mergeBase(repo, 'HEAD', 'origin/main') : commitOf(repo, options.base)
const head = commitOf(repo, 'HEAD')
if (baseCommit === null || head === null) {
  console.error(`payload: ${baseRevision} names no commit here. Fetch it, or pass --base <commit>.`)
  process.exit(1)
}

const measured = await measureEntries(repo)
if (options['sizes-out']) {
  mkdirSync(dirname(options['sizes-out']), { recursive: true })
  const saved = { commit: head, platform: process.platform, node: process.versions.node, zlib: process.versions.zlib, sizes: measured }
  writeFileSync(options['sizes-out'], `${JSON.stringify(saved, null, 2)}\n`)
}

const base = await baseSizes(repo, baseCommit, process.versions.node, process.platform, baseSource)
const growth = parseGrowthLines(messagesSince(repo, baseCommit), names)

const cases = []
const results = names.flatMap((entry) =>
  LOADS.map((load) =>
    judgeSize({
      entry,
      load,
      measuredBytes: measured[entry][load],
      baseBytes: base.found ? (base.sizes[entry]?.[load] ?? null) : null,
      ceilingBytes: ceilings[entry][load],
      accepted: growth.accepted,
    }),
  ),
)

const pad = (text, width) => String(text).padEnd(width)
console.log(`node ${process.versions.node}, zlib ${process.versions.zlib}, ${process.platform}`)
console.log(`base: ${baseCommit.slice(0, 10)} (${baseRevision}), ${base.found ? base.description : `no sizes: ${base.problem}`}`)
console.log(`growth allowed over the base: ${GROWTH_ALLOWANCE_BYTES} B a size, or what a payload-growth line accepts`)
console.log(`${pad('size', 26)}${pad('measured', 10)}${pad('base', 10)}${pad('growth', 8)}${pad('allowed', 9)}${pad('ceiling', 9)}result  (gzip bytes)`)
for (const result of results) {
  const isNew = base.found && result.baseBytes === null
  console.log(
    pad(result.label, 26) +
      pad(result.measuredBytes, 10) +
      pad(result.baseBytes ?? '-', 10) +
      pad(result.growthBytes ?? '-', 8) +
      pad(result.allowanceBytes, 9) +
      pad(result.ceilingBytes, 9) +
      (result.failures.length > 0 ? 'FAIL' : isNew ? 'ok (new entry)' : 'ok'),
  )
  cases.push({ label: result.label, failure: result.failures.join('; ') || null })
}

const reactExternal = await measureGpuSurfaceReactExternal(repo)
console.log(`gpuSurface (react external): ${reactExternal.loaded} loaded / ${reactExternal.deferred} deferred (gzip bytes, info only)`)

cases.push({ label: 'growth lines', failure: growth.problems.join('; ') || null })
cases.push(base.found ? { label: base.source === 'built' ? 'base built in this run' : 'base saved by CI', failure: null } : { label: 'base', failure: base.problem })
writeFaultReport(process.env.PAYLOAD_FAULT, cases)

const failures = [
  ...(base.found ? [] : [`no base sizes for ${baseCommit}: ${base.problem}`]),
  ...growth.problems,
  ...results.flatMap((result) => result.failures),
]
for (const failure of failures) console.error(`payload: ${failure}`)
if (failures.length > 0) {
  console.error(
    'payload: a growth that is meant goes in a commit message line such as "payload-growth: gpuSurface loaded +900"; ' +
      'a size over its ceiling needs a hand edit of budgets.json (instruments/payload/README.md).',
  )
  process.exit(1)
}
