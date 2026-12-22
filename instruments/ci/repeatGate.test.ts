import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_COUNT, MAX_JOBS, RUN_LIMIT_MINUTES, jobsFor, parseCount, parseGate, runLabel, runsOfJob } from './repeatGate.mjs'
import { faultsRun, gateScriptsRun, runCommands, workflowJobs } from './wiring.ts'

const root = join(import.meta.dirname, '..', '..')
const workflowDir = join(root, '.github', 'workflows')
const workflow = readFileSync(join(workflowDir, 'repeat-gate.yml'), 'utf8')
const otherWorkflows = readdirSync(workflowDir)
  .filter((name) => name.endsWith('.yml') && name !== 'repeat-gate.yml')
  .map((name) => readFileSync(join(workflowDir, name), 'utf8'))
const listed = [...workflow.matchAll(/^ {10}- ((?:gate|probe):.+)$/gm)].map((match) => match[1] ?? '')
const measuresFileSizes = ['gate:payload', 'gate:consumer:pack']
const runsManyFaults = ['gate:fault', 'gate:gpu-faults']

describe('the inputs', () => {
  it('accepts a whole number of runs up to the limit and nothing else', () => {
    expect([parseCount('1'), parseCount('30'), parseCount(String(MAX_COUNT))]).toEqual([1, 30, MAX_COUNT])
    for (const text of ['', '0', '-3', '1.5', '1e2', '030', '30; id', String(MAX_COUNT + 1)]) expect(() => parseCount(text)).toThrow(/whole number/)
  })

  it('reads a gate with settings and a fault check, and refuses other commands', () => {
    expect(parseGate('probe:lift-cover MODE=fixture DPRS=1,2')).toEqual({ args: ['run', 'probe:lift-cover'], env: { MODE: 'fixture', DPRS: '1,2' } })
    expect(parseGate('gate:fault -- stress-page finish-version-bump')).toEqual({ args: ['run', 'gate:fault', '--', 'stress-page', 'finish-version-bump'], env: {} })
    for (const gate of ['build', 'gate:fault', 'gate:fault -- stress-page', 'gate:gpu; id', 'gate:gpu -- --quick']) expect(() => parseGate(gate)).toThrow(/is neither/)
  })
})

describe('the split over jobs', () => {
  it.each([1, 10, MAX_JOBS, 30, 31, MAX_COUNT])('gives each of %i runs to exactly one job', (count) => {
    const runs = jobsFor(count).flatMap((job) => runsOfJob(job, count))
    expect(runs.sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, index) => index + 1))
    expect(jobsFor(count)).toHaveLength(Math.min(count, MAX_JOBS))
  })
})

describe('repeat-gate.yml', () => {
  it('lists every gate and fault check the other workflows run, except file size checks', () => {
    const scripts = new Set([...gateScriptsRun(otherWorkflows), ...otherWorkflows.flatMap(runCommands).flatMap((command) => command.match(/(?<=npm run )probe:[a-z0-9:-]+/g) ?? [])])
    const expected = [...scripts].filter((script) => ![...measuresFileSizes, ...runsManyFaults].includes(script))
    expect(expected.filter((script) => !listed.some((gate) => gate.split(' ')[0] === script))).toEqual([])
    const faults = [...faultsRun(otherWorkflows)].filter((fault) => !fault.startsWith('payload '))
    expect(faults.filter((fault) => !listed.includes(`gate:fault -- ${fault}`))).toEqual([])
    expect(expected.length).toBeGreaterThan(0)
    expect(faults.length).toBeGreaterThan(0)
  })

  it('lists only commands the helper accepts', () => {
    for (const gate of listed) expect(() => parseGate(gate)).not.toThrow()
  })

  it('starts only by hand, reads the repository only, and puts no expression in a shell command', () => {
    expect(workflow.match(/^on:\n((?: {2}.*\n)+)/m)?.[1]?.match(/^ {2}\S.*$/gm)).toEqual(['  workflow_dispatch:'])
    expect(workflow.match(/^ *permissions:.*\n(?: +.*\n)*/gm)).toEqual(['permissions:\n  contents: read\n'])
    expect(runCommands(workflow).filter((command) => command.includes('${{'))).toEqual([])
  })

  it('pins the Chrome the gates run on in CI', () => {
    const pin = /^ {2}PINNED_CHROME_VERSION: .+$/m
    for (const other of otherWorkflows.filter((text) => pin.test(text))) expect(workflow.match(pin)?.[0]).toBe(other.match(pin)?.[0])
  })

  it('gives a job time for its longest share of runs', () => {
    const minutes = Number(workflowJobs(workflow).get('repeat')?.match(/^ {4}timeout-minutes: (\d+)$/m)?.[1])
    expect(minutes).toBeGreaterThan(runsOfJob(1, MAX_COUNT).length * RUN_LIMIT_MINUTES)
  })
})

describe('a whole repeat', () => {
  const gate = 'gate:planted'
  const helper = join(import.meta.dirname, 'repeatGate.mjs')
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'repeat-gate-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function helperRun(command: string[], env: Record<string, string>, cwd = dir) {
    return spawnSync(process.execPath, [helper, ...command], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '', GITHUB_RUN_ATTEMPT: '1', REPEAT_GATE: gate, REPEAT_BRANCH: 'main', REPEAT_COMMIT: 'abc', ...env } })
  }

  function record(run: number, outcome: string, attempt: Record<string, string | number | boolean | null>) {
    return JSON.stringify({ step: runLabel(run, gate), outcome, attempts: outcome === 'cancelled' ? [] : [{ attempt: 1, exit: null, signal: null, timedOut: false, seconds: 1, files: null, ...attempt }] })
  }

  function results() {
    return JSON.parse(readFileSync(join(dir, 'results', 'results.json'), 'utf8'))
  }

  it('counts a run that failed, crashed or ran over its limit as failed, and one with no result as missing', () => {
    const job = join(dir, 'results', 'repeat-gate-job-1')
    mkdirSync(job, { recursive: true })
    writeFileSync(join(job, 'runner.json'), JSON.stringify({ processor: 'EPYC 7763', cores: 4 }))
    writeFileSync(join(job, 'results.jsonl'), [
      record(1, 'passed', { passed: true, exit: 0 }),
      record(2, 'failed', { passed: false, exit: 1, files: 'run-2/attempt-1' }),
      record(3, 'failed', { passed: false, signal: 'SIGSEGV' }),
      record(4, 'failed', { passed: false, signal: 'SIGTERM', timedOut: true }),
      record(5, 'cancelled', {}),
      record(7, 'passed', { passed: true, exit: 0 }),
      record(7, 'failed', { passed: false, exit: 1 }),
    ].join('\n'))
    const run = helperRun(['report', join(dir, 'results')], { REPEAT_COUNT: '7' })
    expect(run.status).toBe(1)
    expect(run.stdout.split('\n')[0]).toBe('### 4 of 7 runs failed, 2 left no result')
    expect(run.stdout).toContain('| 4 | failed | over its time limit |')
    expect(results().runs.map((entry: { result: string }) => entry.result)).toEqual(['passed', 'failed', 'failed', 'failed', 'missing', 'missing', 'failed'])
    expect(results().runs[1]).toMatchObject({ run: 2, processor: 'EPYC 7763', files: 'repeat-gate-job-1/run-2/attempt-1' })
  })

  it('fails when no job left any result', () => {
    const run = helperRun(['report', join(dir, 'results')], { REPEAT_COUNT: '3' })
    expect(run.status).toBe(1)
    expect(results()).toMatchObject({ passed: 0, failed: 0, missing: 3 })
  })

  it('runs a planted gate once per run number, and ends green with a warning when a run failed', () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { [gate]: 'node planted.mjs' } }))
    writeFileSync(join(dir, 'planted.mjs'), "import { writeFileSync } from 'node:fs'\nwriteFileSync(`${process.env.TMPDIR}/trace.txt`, 'trace')\nprocess.exit(process.env.REPEAT_JOB === process.env.FAILS_ON ? 3 : 0)\n")
    const repeat = (failsOn: string) => {
      rmSync(join(dir, 'results'), { recursive: true, force: true })
      const jobs = ['1', '2'].map((job) => helperRun(['run'], { REPEAT_COUNT: '2', REPEAT_JOB: job, FAILS_ON: failsOn, GATE_RESULTS_DIR: join(dir, 'results', `repeat-gate-job-${job}`) }))
      return [...jobs, helperRun(['report', join(dir, 'results')], { REPEAT_COUNT: '2' })]
    }
    const clean = repeat('none')
    expect(clean.map((run) => run.status)).toEqual([0, 0, 0])
    expect(clean.map((run) => run.stdout).join('')).not.toContain('::warning')
    expect(clean[2]?.stdout.split('\n')[0]).toBe('### 0 of 2 runs failed')
    expect(results()).toMatchObject({ passed: 2, failed: 0, missing: 0 })
    const [, failedJob, counted] = repeat('2')
    expect([failedJob?.status, counted?.status]).toEqual([0, 0])
    expect(failedJob?.stdout).toMatch(/^::warning title=Failed::run 2: gate:planted failed/m)
    expect(failedJob?.stdout).not.toContain('::error')
    expect(counted?.stdout).toMatch(/^### 1 of 2 runs failed\n/)
    expect(counted?.stdout).toMatch(/^::warning title=Runs failed::1 of 2 runs/m)
    expect(results()).toMatchObject({ passed: 1, failed: 1, missing: 0 })
    expect(results().runs[1]).toMatchObject({ result: 'failed', exit: 3 })
    expect(readFileSync(join(dir, 'results', results().runs[1].files, 'tmp', 'trace.txt'), 'utf8')).toBe('trace')
  })

  it('refuses a rerun of a job, which would replace its first results', () => {
    const run = helperRun(['run'], { REPEAT_COUNT: '1', REPEAT_JOB: '1', GITHUB_RUN_ATTEMPT: '2', GATE_RESULTS_DIR: join(dir, 'results') })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('start repeat-gate again instead')
    expect(existsSync(join(dir, 'results'))).toBe(false)
  })

  it('plans the commit of the named branch only, and refuses a branch that does not exist', () => {
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' }).stdout.trim()
    git('init', '--initial-branch=main')
    git('commit', '--allow-empty', '-m', 'one')
    git('remote', 'add', 'origin', dir)
    const output = join(dir, 'output')
    const planFor = (branch: string) => helperRun(['plan'], { REPEAT_COUNT: '2', REPEAT_BRANCH: branch, GITHUB_OUTPUT: output })
    expect(planFor('main').status).toBe(0)
    expect(readFileSync(output, 'utf8')).toBe(`commit=${git('rev-parse', 'main')}\njobs=[1,2]\n`)
    for (const branch of ['gone', 'ma*', '--upload-pack=id']) expect(planFor(branch).stderr).toContain('origin has no branch')
  })
})
