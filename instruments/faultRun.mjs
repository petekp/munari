// Fault run — runs a gate under one of its declared faults, and passes only
// when the gate caught that fault in the cases the fault names.
//
// The law: under its fault the gate fails as it always does, exiting 1; it
// never inverts its own verdict. This runner reads the gate's fault report
// and passes only when faultReport.mjs judges that the gate caught the fault.
//
// The fault: until 2026-12-15 CI ran none of the faults that PR #295 added to
// five gates, each of which had passed some deliberate fault before #295, so
// a later change could leave a gate passing without observing what it claims.
//
// Usage: npm run gate:fault -- <gate> <fault>
//
// Ownership: each gate declares its faults, with their scope, named cases and
// declared failure, beside the fault's definition; a CI workflow names the gate and
// the fault only.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { faultRunProblems } from './faultReport.mjs'

const GATES = {
  'frame-pacing': () => import('./gpu-runtime/framePacingFaults.mjs'),
  'finish-body': () => import('./finish-body/faults.mjs'),
  consumer: () => import('./consumer-smoke/faults.mjs'),
  'demo-controls': () => import('./demo-controls/faults.mjs'),
  'environment-bake': () => import('./environment-bake/faults.mjs'),
  'input-regions': () => import('./input-regions/faults.mjs'),
  'gpu-pad-transitions': () => import('./gpu-pad/transitionFaults.mjs'),
  'lab-interactions': () => import('./lab-interactions/faults.mjs'),
  'lifting-pointer': () => import('./lifting-pointer/faults.mjs'),
  'no-gpu': () => import('./no-gpu/faults.mjs'),
  'stress-page': () => import('./stress-page/faults.mjs'),
}

const repoRoot = path.resolve(import.meta.dirname, '..')
const [gateName, faultName] = process.argv.slice(2)

class FaultRunFailure extends Error {}
function fail(message) {
  throw new FaultRunFailure(message)
}

const reportDir = mkdtempSync(path.join(tmpdir(), 'munari-fault-run-'))
const reportPath = path.join(reportDir, 'report.json')
try {
  if (!Object.hasOwn(GATES, gateName ?? '')) fail(`the gate must be one of ${Object.keys(GATES).join(', ')}`)
  const { faultGate } = await GATES[gateName]()
  const runnable = Object.keys(faultGate.faults).filter((name) => Array.isArray(faultGate.faults[name].cases))
  const undeclared = Object.keys(faultGate.faults).filter((name) => !runnable.includes(name))
  if (!runnable.includes(faultName ?? '')) fail(`the fault must be one of ${runnable.join(', ')}${undeclared.length ? `; ${undeclared.join(', ')} declare no cases to judge a run by` : ''}`)
  const fault = faultGate.faults[faultName]
  console.log(`fault run ${gateName} ${faultName}: ${fault.about}`)
  const run = spawnSync(process.execPath, [faultGate.script], {
    cwd: repoRoot,
    env: { ...process.env, ...fault.env, FAULT_REPORT: reportPath },
    stdio: 'inherit',
  })
  if (run.error) fail(`${faultGate.script} failed to start: ${run.error.message}`)
  const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null
  const problems = faultRunProblems({ faultName, fault, exit: { status: run.status, signal: run.signal }, report })
  if (problems.length) fail(problems.join('\n  '))
  console.log(`\nfault run ${gateName} ${faultName}: caught in ${fault.cases.join(', ')}`)
} catch (error) {
  if (!(error instanceof FaultRunFailure)) throw error
  console.error(`\nfault run ${gateName} ${faultName}: FAIL\n  ${error.message}`)
  process.exitCode = 1
} finally {
  rmSync(reportDir, { recursive: true, force: true })
}
