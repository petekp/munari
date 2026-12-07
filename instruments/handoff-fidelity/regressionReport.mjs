// Regression report — prints the gate's regression list and keeps the
// checkout's baseline it compares with (regressions.ts holds the rules).

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findRegressions, mergeBaseline } from './regressions.ts'

// One baseline per checkout, so worktrees on other commits keep their own.
const baselineFor = (root) => path.join(os.tmpdir(), 'handoff-fidelity-baselines', `${root.replaceAll(/[^a-z0-9]+/gi, '-')}.json`)

/**
 * Reads a report the gate wrote, given its report.json or the directory
 * holding it. An empty file, such as /dev/null, is no report and reads as null.
 */
export function readReport(reportPath) {
  const file = statSync(reportPath).isDirectory() ? path.join(reportPath, 'report.json') : reportPath
  const text = readFileSync(file, 'utf8')
  return text.trim() === '' ? null : { path: file, report: JSON.parse(text) }
}

/**
 * Prints every handoff that went from pass to fail, updates the baseline, and
 * returns the count. `previous` is a readReport result, or undefined to
 * compare with this checkout's baseline.
 */
export function listRegressions(written, { root, previous }) {
  const baselinePath = baselineFor(root)
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null
  const earlier = previous !== undefined ? previous : baseline && { path: baselinePath, report: baseline }
  let count = 0
  if (earlier) {
    const { regressions, compared, unmatched } = findRegressions(earlier.report, written)
    console.log(`[handoff-fidelity] ${regressions.length} of ${compared} handoffs went from pass to fail since ${earlier.path}`)
    for (const { where, pixels, maxDelta } of regressions) console.log(`REGRESSION ${where}: ${pixels === null ? 'recording failed' : `${pixels} px differ (max channel delta ${maxDelta})`}`)
    if (unmatched.length > 0) console.log(`  not in the earlier report, so not compared: ${unmatched.join('; ')}`)
    count = regressions.length
  } else {
    console.log('[handoff-fidelity] no earlier report, so no regressions were listed')
  }
  mkdirSync(path.dirname(baselinePath), { recursive: true })
  writeFileSync(baselinePath, JSON.stringify(mergeBaseline(baseline, written)))
  return count
}
