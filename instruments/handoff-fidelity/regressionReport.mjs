// Regression report — prints the gate's regression list and keeps the
// checkout's baseline it compares with (regressions.ts holds the rules).
//
// The law: a report is read only in the format this gate writes
// (report.ts REPORT_FORMAT). A report the caller names in another format is
// refused; the checkout's own baseline in another format is discarded and
// started again. The fault: the baseline outlives the code that wrote it, and
// a baseline whose handoffs lack a field the comparison reads made the merge
// throw a TypeError instead of listing regressions (2026-12-10).

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { REPORT_FORMAT } from './report.ts'
import { describeRegression, findRegressions, mergeBaseline } from './regressions.ts'

// One baseline per checkout and verdict, so worktrees on other commits keep
// their own, and a run on a software adapter never replaces pixel verdicts.
export const baselineFor = (root, verdict) => path.join(os.tmpdir(), 'handoff-fidelity-baselines', `${root.replaceAll(/[^a-z0-9]+/gi, '-')}-${verdict}.json`)

export class ReportFormatError extends Error {
  constructor(file, format) {
    super(`${file} is a report of format ${format ?? 'none'}, and this gate reads format ${REPORT_FORMAT}; record it again`)
    this.name = 'ReportFormatError'
  }
}

function parseReport(file) {
  const text = readFileSync(file, 'utf8')
  if (text.trim() === '') return null
  const report = JSON.parse(text)
  if (report.format !== REPORT_FORMAT) throw new ReportFormatError(file, report.format)
  return report
}

/**
 * Reads a report the gate wrote, given its report.json or the directory
 * holding it. An empty file, such as /dev/null, is no report and reads as null.
 * Throws a ReportFormatError for a report of another format.
 */
export function readReport(reportPath) {
  const file = statSync(reportPath).isDirectory() ? path.join(reportPath, 'report.json') : reportPath
  const report = parseReport(file)
  return report === null ? null : { path: file, report }
}

function readBaseline(baselinePath) {
  if (!existsSync(baselinePath)) return null
  try {
    return parseReport(baselinePath)
  } catch (error) {
    if (!(error instanceof ReportFormatError)) throw error
    console.log(`[handoff-fidelity] discarded the baseline: ${error.message}`)
    return null
  }
}

/**
 * Prints every handoff that went from pass to fail, updates the baseline, and
 * returns the count. `previous` is a readReport result, or undefined to
 * compare with this checkout's baseline.
 */
export function listRegressions(written, { root, previous }) {
  const baselinePath = baselineFor(root, written.verdict)
  const baseline = readBaseline(baselinePath)
  const earlier = previous !== undefined ? previous : baseline && { path: baselinePath, report: baseline }
  let count = 0
  if (earlier) {
    const { regressions, compared, unmatched } = findRegressions(earlier.report, written)
    console.log(`[handoff-fidelity] ${regressions.length} of ${compared} handoffs went from pass to fail since ${earlier.path}`)
    for (const regression of regressions) console.log(`REGRESSION ${describeRegression(regression)}`)
    if (unmatched.length > 0) console.log(`  not in the earlier report, so not compared: ${unmatched.join('; ')}`)
    count = regressions.length
  } else {
    console.log('[handoff-fidelity] no earlier report, so no regressions were listed')
  }
  mkdirSync(path.dirname(baselinePath), { recursive: true })
  writeFileSync(baselinePath, JSON.stringify(mergeBaseline(baseline, written)))
  return count
}
