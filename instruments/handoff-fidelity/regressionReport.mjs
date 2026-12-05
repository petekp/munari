// Regression report — prints the gate's regression list and keeps the
// checkout's baseline it compares with (regressions.ts holds the rules).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findRegressions, mergeBaseline } from './regressions.ts'

// One baseline per checkout, so worktrees on other commits keep their own.
const baselineFor = (root) => path.join(os.tmpdir(), 'handoff-fidelity-baselines', `${root.replaceAll(/[^a-z0-9]+/gi, '-')}.json`)

/** Prints every handoff that went from pass to fail, updates the baseline, and returns the count. */
export function listRegressions(written, { root, previousPath }) {
  const baselinePath = baselineFor(root)
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null
  const earlierPath = previousPath ?? (baseline ? baselinePath : null)
  let count = 0
  if (earlierPath) {
    const { regressions, compared, unmatched } = findRegressions(JSON.parse(readFileSync(earlierPath, 'utf8')), written)
    console.log(`[handoff-fidelity] ${regressions.length} of ${compared} handoffs went from pass to fail since ${earlierPath}`)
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
