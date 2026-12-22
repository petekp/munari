// Gate repeats — runs one gate or fault check many times across the parallel
// jobs of repeat-gate.yml, with no retry, and counts how the runs ended.
//
// The law: every run from 1 to the count is `passed`, `failed` or `missing`,
// and the workflow fails only when one is missing or a job did not finish. A
// failed run is a measurement, so the workflow stays green. Each one leaves a
// warning annotation, and the summary opens with how many runs failed. A run
// is looked up by its number, so a job that died, lost its upload or never
// started leaves its runs `missing`. A run that crashed or ran past its limit
// is `failed`. Each run goes through attempts.mjs with one attempt, and a
// rerun of the workflow's jobs is refused, because it would replace a failed
// run's result.
//
// The fault: until 2026-12-21 a new gate became required after three clean CI
// runs. gate:stress-page failed 7 of its first 51 first attempts in CI
// (13.7%), and a check that fails that often passes three runs 64% of the time.
//
// Usage, from repeat-gate.yml, with REPEAT_GATE and REPEAT_COUNT set:
//   repeatGate.mjs plan          checks the inputs and finds REPEAT_BRANCH's commit
//   repeatGate.mjs run           runs job REPEAT_JOB's share of the runs
//   repeatGate.mjs report <dir>  counts the downloaded results into <dir>/results.json
//
// Ownership: repeat-gate.yml owns the list of gates; attempts.mjs owns one
// run, its time limit and its record; this module owns which job makes which
// run, and the count.

import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { FAULT_ATTEMPTS, resultsRoot, runAttempts } from './attempts.mjs'
import { readRecords } from './requiredJobs.mjs'

/** GitHub's smallest plan runs 20 jobs at once, so 15 leaves some for the other workflows. */
export const MAX_JOBS = 15
/** 10 runs a job. With RUN_LIMIT_MINUTES this sets the repeat job's timeout-minutes. */
export const MAX_COUNT = 150
/** The longest --minutes any gate step has in the other workflows (gate:demo-controls, gate:handoff-fidelity). */
export const RUN_LIMIT_MINUTES = 20

const RUNNER_FILE = 'runner.json'

/** @param {string} text */
export function parseCount(text) {
  const count = /^[1-9]\d*$/.test(text) ? Number(text) : 0
  if (count < 1 || count > MAX_COUNT) throw new Error(`the count must be a whole number from 1 to ${MAX_COUNT}, not "${text}"`)
  return count
}

/**
 * The npm arguments and environment of a gate as the workflow lists it:
 * `<gate or probe script> [KEY=value…]` or `gate:fault -- <gate> <fault>`.
 * @param {string} gate
 */
export function parseGate(gate) {
  if (/^gate:fault -- [a-z0-9-]+ [a-z0-9-]+$/.test(gate)) return { args: ['run', ...gate.split(' ')], env: {} }
  const [script = '', ...settings] = gate.split(' ')
  const isScript = /^(gate|probe):[a-z0-9:-]+$/.test(script) && script !== 'gate:fault'
  const areSettings = settings.every((setting) => /^[A-Z][A-Z0-9_]*=\S+$/.test(setting))
  if (!isScript || !areSettings) throw new Error(`"${gate}" is neither "<gate or probe script> [KEY=value…]" nor "gate:fault -- <gate> <fault>"`)
  const env = Object.fromEntries(settings.map((setting) => [setting.slice(0, setting.indexOf('=')), setting.slice(setting.indexOf('=') + 1)]))
  return { args: ['run', script], env }
}

/** The job numbers a count is spread over: one run a job until MAX_JOBS. */
export function jobsFor(count) {
  return Array.from({ length: Math.min(count, MAX_JOBS) }, (_, index) => index + 1)
}

/** The run numbers job `job` makes, in order. */
export function runsOfJob(job, count) {
  const jobs = jobsFor(count).length
  if (!Number.isInteger(job) || job < 1 || job > jobs) throw new Error(`the job must be a whole number from 1 to ${jobs}, not ${job}`)
  return Array.from({ length: count }, (_, index) => index + 1).filter((run) => (run - 1) % jobs === job - 1)
}

/** A run's step name in its record. The number comes first because attempts.mjs shortens the name for its folder. */
export function runLabel(run, gate) {
  return `run ${run}: ${gate}`
}

function resultOf(records) {
  if (records.some((record) => record.outcome !== 'passed' && record.outcome !== 'cancelled')) return 'failed'
  return records.length > 0 && records.every((record) => record.outcome === 'passed') ? 'passed' : 'missing'
}

/**
 * How each run from 1 to `count` ended, and how many ended each way.
 * @param {{ gate: string, count: number, records: readonly object[], runners: Readonly<Record<string, { processor: string }>> }} input
 */
export function countRuns({ gate, count, records, runners }) {
  const runs = Array.from({ length: count }, (_, index) => {
    const run = index + 1
    const own = records.filter((record) => record.step === runLabel(run, gate))
    const result = resultOf(own)
    const record = own.find((candidate) => candidate.outcome !== 'passed') ?? own[0]
    const attempt = record?.attempts[0]
    return {
      run,
      result,
      processor: runners[record?.artifact]?.processor ?? null,
      startedAt: attempt?.startedAt ?? null,
      seconds: attempt?.seconds ?? null,
      exit: attempt?.exit ?? null,
      signal: attempt?.signal ?? null,
      timedOut: attempt?.timedOut ?? false,
      files: attempt?.files ? `${record.artifact}/${attempt.files}` : null,
    }
  })
  const ended = (result) => runs.filter((run) => run.result === result).length
  return { passed: ended('passed'), failed: ended('failed'), missing: ended('missing'), runs }
}

function ending(run) {
  if (run.result === 'missing') return 'left no result'
  if (run.timedOut) return 'over its time limit'
  if (run.signal) return `ended by ${run.signal}`
  return run.exit === null ? 'could not start' : `exit ${run.exit}`
}

/** The workflow summary, in Markdown: how many runs failed, then each run that did not pass. */
export function countMarkdown({ gate, branch, commit, count, passed, failed, missing, runs }) {
  const lines = [`### ${failed} of ${count} runs failed${missing > 0 ? `, ${missing} left no result` : ''}`, '', `${gate}: ${passed} passed, ${failed} failed, ${missing} missing. Branch ${branch} at ${commit}.`]
  const unclean = runs.filter((run) => run.result !== 'passed')
  if (unclean.length) lines.push('', '| Run | Result | How it ended | Seconds | Processor | Files |', '| --- | --- | --- | --- | --- | --- |')
  for (const run of unclean) lines.push(`| ${run.run} | ${run.result} | ${ending(run)} | ${run.seconds ?? ''} | ${run.processor ?? ''} | ${run.files ?? ''} |`)
  return `${lines.join('\n')}\n`
}

function required(name) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

/** The commit a branch of this repository points at. Only a branch: the ref of a pull request from a fork does not resolve. */
function branchCommit(branch) {
  const ref = `refs/heads/${branch}`
  const lines = execFileSync('git', ['ls-remote', 'origin', ref], { encoding: 'utf8' }).split('\n')
  const commit = lines.map((line) => line.split('\t')).find(([, name]) => name === ref)?.[0]
  if (!commit) throw new Error(`origin has no branch "${branch}"`)
  return commit
}

function plan(gate, count) {
  parseGate(gate)
  const commit = branchCommit(required('REPEAT_BRANCH'))
  const jobs = jobsFor(count)
  appendFileSync(required('GITHUB_OUTPUT'), `commit=${commit}\njobs=${JSON.stringify(jobs)}\n`)
  console.log(`${count} runs of ${gate} at ${commit}, in ${jobs.length} jobs`)
}

async function run(gate, count) {
  if (Number(process.env.GITHUB_RUN_ATTEMPT ?? 1) > 1) throw new Error('a rerun would replace the results of the first attempt: start repeat-gate again instead')
  const { args, env } = parseGate(gate)
  const root = resultsRoot()
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, RUNNER_FILE), `${JSON.stringify({ processor: os.cpus()[0]?.model.trim() ?? 'unknown', cores: os.cpus().length })}\n`)
  for (const number of runsOfJob(Number(required('REPEAT_JOB')), count)) {
    await runAttempts({ label: runLabel(number, gate), command: 'npm', args, env, attempts: FAULT_ATTEMPTS, limitMs: RUN_LIMIT_MINUTES * 60_000, root, failureLevel: 'warning' })
  }
}

function report(gate, count, dir) {
  const records = readRecords(dir)
  const runners = {}
  for (const { artifact } of records) {
    const file = path.join(dir, artifact, RUNNER_FILE)
    if (existsSync(file)) runners[artifact] = JSON.parse(readFileSync(file, 'utf8'))
  }
  const results = { gate, branch: required('REPEAT_BRANCH'), commit: required('REPEAT_COMMIT'), workflowRun: process.env.GITHUB_RUN_ID ?? null, count, ...countRuns({ gate, count, records, runners }) }
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'results.json'), `${JSON.stringify(results, null, 1)}\n`)
  const summary = countMarkdown(results)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  if (results.failed > 0) console.log(`::warning title=Runs failed::${results.failed} of ${count} runs of ${gate} failed. The summary lists each one.`)
  if (results.missing > 0) console.log(`::error title=Runs missing::${results.missing} of ${count} runs of ${gate} left no result.`)
  return results.missing === 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, dir] = process.argv.slice(2)
  const gate = required('REPEAT_GATE')
  const count = parseCount(required('REPEAT_COUNT'))
  let isComplete = true
  if (command === 'plan') plan(gate, count)
  else if (command === 'run') await run(gate, count)
  else if (command === 'report' && dir) isComplete = report(gate, count, dir)
  else throw new Error('usage: repeatGate.mjs plan | run | report <dir>')
  process.exitCode = isComplete ? 0 : 1
}
