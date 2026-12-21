// payload fault run — gate:payload run on a temporary worktree of HEAD that
// carries one deliberate fault (faults.mjs), for faultRun.mjs to judge.
//
// It checks out HEAD in a temporary worktree, installs it, applies the
// fault's source patches and builds the package. It raises each ceiling the
// build passes, sets the fault's own ceiling under its size, commits the
// change with the fault's growth lines, and runs run.mjs there against the
// fault's base. The gate's exit status and fault report are this
// script's. The worktree is removed afterward, and nothing touches the
// checkout it was started from.
//
// Usage: PAYLOAD_FAULT=<fault> node instruments/payload/withFault.mjs, or
// npm run gate:fault -- payload <fault>.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { patchProblems } from '../sourcePatches.mjs'
import { faultSetups } from './faults.mjs'
import { npmEnvironment } from './baseSizes.ts'
import { measureEntries } from './measure.ts'
import { sourcePatches } from './sourcePatches.mjs'

const repo = join(import.meta.dirname, '..', '..')
const fault = process.env.PAYLOAD_FAULT ?? ''
const setup = faultSetups[fault]
if (!setup) {
  console.error(`payload fault: PAYLOAD_FAULT must be one of ${Object.keys(faultSetups).join(', ')}`)
  process.exit(2)
}

function run(command, args, cwd, { capture = false } = {}) {
  const env = command === 'npm' ? npmEnvironment() : process.env
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' })
  if (result.error || result.status !== 0) throw new Error(`payload fault: ${command} ${args.join(' ')} failed${result.error ? `: ${result.error.message}` : ` with ${result.status}`}`)
  return capture ? result.stdout.trim() : ''
}

const git = (args, cwd = repo, options) => run('git', args, cwd, options)
// CI runners have no git identity, and git refuses to make a commit without one.
const FAULT_AUTHOR = ['-c', 'user.name=payload fault', '-c', 'user.email=payload-fault@localhost', '-c', 'commit.gpgsign=false']
const head = git(['rev-parse', 'HEAD'], repo, { capture: true })
const folder = mkdtempSync(join(tmpdir(), 'munari-payload-fault-'))
let status = 2
try {
  git(['worktree', 'add', '--detach', folder, head])
  run('npm', ['ci', '--no-audit', '--no-fund'], folder)
  for (const patch of sourcePatches) {
    const file = join(folder, patch.file)
    const { text, problems } = patchProblems(patch, readFileSync(file, 'utf8'), { fault })
    if (problems.length > 0) throw new Error(problems.join('; '))
    writeFileSync(file, text)
  }
  run('npm', ['run', 'build', '-w', '@petepetrash/munari'], folder)

  // A fault build's sizes sit closer to main's ceilings each time main grows.
  // Each ceiling it passes is raised to its size, so a growth fault keeps
  // failing on growth alone, and only the fault's own ceiling is set under.
  const measured = await measureEntries(folder)
  const budgetsFile = join(folder, 'instruments', 'payload', 'budgets.json')
  const budgets = JSON.parse(readFileSync(budgetsFile, 'utf8'))
  for (const [entry, sizes] of Object.entries(measured)) {
    for (const load of ['loaded', 'deferred']) budgets[entry][load] = Math.max(budgets[entry][load], sizes[load])
  }
  if (setup.ceilingUnderMeasured) {
    const { entry, load } = setup.ceilingUnderMeasured
    budgets[entry][load] = measured[entry][load] - 1
  }
  writeFileSync(budgetsFile, `${JSON.stringify(budgets, null, 2)}\n`)

  const base = setup.freshBase ? git([...FAULT_AUTHOR, 'commit-tree', `${head}^{tree}`, '-p', head, '-m', 'payload fault: a base no CI run saved'], repo, { capture: true }) : head
  const message = [`payload fault ${fault}`, '', ...setup.growthLines].join('\n')
  git([...FAULT_AUTHOR, 'commit', '--no-verify', '--quiet', '-a', '-m', message], folder)

  // saved-or-built, as in CI's gate step: video-static's base has no saved
  // sizes, so it takes the fallback, and the others read what CI saved for
  // HEAD. Each fault's growth sits hundreds of bytes from every threshold,
  // past the gap between a laptop's bytes and CI's.
  const gate = spawnSync(process.execPath, [join(folder, 'instruments', 'payload', 'run.mjs'), '--base', base, '--base-sizes', 'saved-or-built'], { cwd: folder, stdio: 'inherit' })
  status = gate.status ?? 2
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  spawnSync('git', ['worktree', 'remove', '--force', folder], { cwd: repo, stdio: 'inherit' })
  rmSync(folder, { recursive: true, force: true })
}
process.exit(status)
