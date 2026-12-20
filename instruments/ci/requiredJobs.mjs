// Required jobs — the verdict of a workflow's `required` job, the one check
// branch protection requires from that workflow, and the run's results file.
//
// The law: the verdict passes only when every job the required job waits on
// succeeded. A job that failed, was cancelled or was skipped fails it, because
// branch protection reads a skipped required check as passing. The required
// job runs with `if: always()`, so it reports even when a job it waits on
// failed or the run was cancelled. It merges every job's gate-results record
// (attempts.mjs) into one results.json for the run, and annotates each gate
// step that passed only on its second attempt.
//
// The fault: until 2026-12-20 branch protection listed 19 job names by hand,
// left out plume.yml's job, and kept requiring a job's old name after a
// rename (CI wiring report, 2026-12-19).
//
// Usage: NEEDS='${{ toJSON(needs) }}' node instruments/ci/requiredJobs.mjs <downloaded gate-results dir>
//
// Ownership: the workflow lists the jobs in `needs` (ci/wiring.test.ts checks
// it names all of them); attempts.mjs writes each job's record.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * The jobs in a `needs` context whose result is not `success`.
 * @param {Record<string, { result: string }>} needs
 * @returns {{ job: string, result: string }[]}
 */
export function jobsNotPassed(needs) {
  return Object.entries(needs)
    .filter(([, { result }]) => result !== 'success')
    .map(([job, { result }]) => ({ job, result }))
}

/**
 * Every step record under `dir`, one directory per uploaded artifact.
 * @param {string} dir
 */
export function readRecords(dir) {
  if (!existsSync(dir)) return []
  const records = []
  for (const artifact of readdirSync(dir).sort()) {
    const file = path.join(dir, artifact, 'results.jsonl')
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.trim()) records.push({ artifact, ...JSON.parse(line) })
    }
  }
  return records
}

/**
 * The run summary, in Markdown: the jobs that did not pass, then each gate
 * step whose first attempt failed.
 */
export function summaryMarkdown(failedJobs, records) {
  const lines = [failedJobs.length ? `### ${failedJobs.length} job(s) did not pass` : '### Every job passed', '']
  for (const { job, result } of failedJobs) lines.push(`- ${job}: ${result}`)
  const unclean = records.filter((record) => record.outcome !== 'passed')
  lines.push('', `### Gate steps: ${records.length} recorded, ${unclean.length} with a failed first attempt`, '')
  if (unclean.length) {
    lines.push('| Artifact | Step | Outcome | Attempts |', '| --- | --- | --- | --- |')
    for (const record of unclean) {
      const attempts = (record.attempts ?? []).map((a) => `${a.attempt}: ${a.passed ? 'passed' : a.timedOut ? 'over its limit' : `exit ${a.exit ?? a.signal}`} in ${a.seconds} s`).join('; ')
      lines.push(`| ${record.artifact} | ${record.step} | ${record.outcome} | ${attempts} |`)
    }
  }
  return `${lines.join('\n')}\n`
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = process.argv[2] ?? ''
  if (!process.env.NEEDS) throw new Error('NEEDS must hold the needs context as JSON')
  const needs = JSON.parse(process.env.NEEDS)
  const failedJobs = jobsNotPassed(needs)
  const records = readRecords(dir)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    path.join(dir, 'results.json'),
    `${JSON.stringify({ sha: process.env.GITHUB_SHA ?? null, run: process.env.GITHUB_RUN_ID ?? null, runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null, jobs: Object.fromEntries(Object.entries(needs).map(([job, { result }]) => [job, result])), steps: records }, null, 1)}\n`,
  )
  const summary = summaryMarkdown(failedJobs, records)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  for (const record of records.filter((r) => r.outcome === 'passed on retry')) {
    console.log(`::warning title=Passed on retry::${record.artifact}: ${record.step} failed its first attempt and passed its second.`)
  }
  for (const { job, result } of failedJobs) console.log(`::error title=Required job::${job} ${result}`)
  process.exitCode = failedJobs.length ? 1 : 0
}
