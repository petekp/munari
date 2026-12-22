// Gate attempts — runs one CI gate command, runs it a second time when the
// first attempt fails, and records both attempts in the job's results file.
// A fault check runs once (`--once`): it passes only when its gate catches
// the fault, and a gate that catches it only on a second attempt is a gate
// that misses it (Pete, 2026-12-20).
//
// The law: a step's outcome is `passed` when its first attempt passed,
// `passed on retry` when only its second did, and `failed` when every
// attempt failed.
// A pass on retry exits 0 but is never recorded as `passed`: it writes a
// warning annotation and keeps both attempts' output and files. Each attempt
// runs with its own TMPDIR, so the traces, screenshots and reports a gate
// writes to os.tmpdir() stay apart; a failed attempt's are copied beside its
// record and uploaded with it. A passing first attempt keeps only its record
// line.
//
// The TMPDIR is a short folder outside the results folder: Chrome puts its
// singleton socket at $TMPDIR/org.chromium.Chromium.XXXXXX/SingletonSocket,
// and a Unix socket path over 107 bytes (103 on macOS) aborts the launch. A
// TMPDIR under $RUNNER_TEMP/gate-results/<step>/attempt-1/tmp made that path
// 118 bytes and failed every Chrome launch on the hosted runner
// (2026-12-20); /tmp/gate-XXXXXX makes it 61.
//
// The fault: until 2026-12-20 a red gate was diagnosed by rerunning its job.
// A rerun replaced the failed conclusion, and only handoff-fidelity uploaded
// any files, so nothing kept the first attempt. Since 12-10, 18 of 184
// commits green on their PR went red on their first main run (CI history,
// 2026-12-19).
//
// Usage: node instruments/ci/attempts.mjs [--once] [--name <label>] [--minutes <n>] -- <command> [args…]
//   --once runs the command once, for a fault check.
//   --minutes stops an attempt that runs longer, as a failed attempt.
//
// Ownership: each gate owns its verdict and the files it writes; this runner
// owns only the retry and the record; requiredJobs.mjs merges every job's
// record into the run's results file.

import { spawn } from 'node:child_process'
import { appendFileSync, cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** Attempts a gate step gets: a failed first attempt runs once more. */
export const GATE_ATTEMPTS = 2
/** Attempts a fault check gets. */
export const FAULT_ATTEMPTS = 1
const KILL_GRACE_MS = 10_000
const SHORT_TMP_ROOT = existsSync('/tmp') ? '/tmp' : tmpdir()

/** @param {string} label */
export function slug(label) {
  return label.replace(/^npm run /, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'step'
}

/**
 * The step's outcome from its attempts' passes, in order.
 * @param {readonly boolean[]} passes
 * @returns {'passed' | 'passed on retry' | 'failed'}
 */
export function outcomeOf(passes) {
  if (passes[0] === true) return 'passed'
  return passes.includes(true) ? 'passed on retry' : 'failed'
}

/** The directory every job's results file and attempt files go under. */
export function resultsRoot(env = process.env) {
  return env.GATE_RESULTS_DIR ?? path.join(env.RUNNER_TEMP ?? tmpdir(), 'gate-results')
}

function uniqueDir(root, name) {
  let dir = path.join(root, name)
  for (let n = 2; existsSync(dir); n++) dir = path.join(root, `${name}-${n}`)
  return dir
}

function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal)
  } catch {
    // The group already exited.
  }
}

/**
 * Runs one attempt in its own process group, copying its output to the
 * console and to `<dir>/output.log`.
 */
function runAttempt({ command, args, env, dir, limitMs, onChild }) {
  mkdirSync(dir, { recursive: true })
  const attemptTmp = mkdtempSync(path.join(SHORT_TMP_ROOT, 'gate-'))
  const log = createWriteStream(path.join(dir, 'output.log'))
  const started = Date.now()
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...env, TMPDIR: attemptTmp },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    onChild(child)
    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk)
      log.write(chunk)
    })
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk)
      log.write(chunk)
    })
    let timedOut = false
    const timer =
      limitMs > 0
        ? setTimeout(() => {
            timedOut = true
            killGroup(child, 'SIGTERM')
            setTimeout(() => killGroup(child, 'SIGKILL'), KILL_GRACE_MS).unref()
          }, limitMs)
        : null
    let settled = false
    const finish = (exit, signal, error) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      const passed = !timedOut && !error && exit === 0
      if (!passed) keepFiles(attemptTmp, path.join(dir, 'tmp'))
      rmSync(attemptTmp, { recursive: true, force: true })
      log.end(() =>
        resolve({
          passed,
          exit,
          signal,
          timedOut,
          error: error ? String(error.message ?? error) : null,
          startedAt: new Date(started).toISOString(),
          seconds: Math.round((Date.now() - started) / 100) / 10,
        }),
      )
    }
    child.on('error', (error) => finish(null, null, error))
    // A browser or server the command left running keeps the output pipes
    // open, so 'close' may never come: end the group once the command exits,
    // and stop waiting for its output a few seconds later.
    child.on('exit', (exit, signal) => {
      killGroup(child, 'SIGKILL')
      setTimeout(() => {
        child.stdout.destroy()
        child.stderr.destroy()
        finish(exit, signal, null)
      }, 5_000).unref()
      child.on('close', () => finish(exit, signal, null))
    })
  })
}

// Folders a failed attempt's files leave out: installed packages and build
// output, which say nothing about the failure and can be hundreds of MB.
// gate:consumer installs a packed consumer app under its TMPDIR
// (consumer-smoke/run.mjs), so an attempt ended there would otherwise upload
// its node_modules.
const BUILD_OUTPUT = new Set(['node_modules', 'dist', '.vite', '.npm'])

/** Copies an attempt's temporary files, leaving out build output, sockets and pipes, which cannot be copied. */
function keepFiles(from, to) {
  try {
    cpSync(from, to, {
      recursive: true,
      filter: (source) => {
        const stat = lstatSync(source)
        if (stat.isDirectory()) return !BUILD_OUTPUT.has(path.basename(source))
        return stat.isFile() || stat.isSymbolicLink()
      },
    })
  } catch (error) {
    console.log(`::warning title=Attempt files::could not keep ${from}: ${error.message}`)
  }
}

function describe(attempt) {
  if (attempt.timedOut) return `stopped after ${attempt.seconds} s, over its limit`
  if (attempt.error) return `could not start: ${attempt.error}`
  return attempt.signal ? `ended by ${attempt.signal}` : `exit ${attempt.exit}`
}

/**
 * Runs a command up to `attempts` times, stopping at the first pass, and
 * appends the step's record to `<root>/results.jsonl`. Resolves to the
 * step's outcome. `failureLevel` is the kind of GitHub annotation a failure
 * leaves, `error` or `warning`.
 */
export async function runAttempts({ label, command, args, attempts: allowed, env = {}, limitMs = 0, root = resultsRoot(), failureLevel = 'error' }) {
  if (allowed !== GATE_ATTEMPTS && allowed !== FAULT_ATTEMPTS) throw new Error(`attempts must be ${GATE_ATTEMPTS} for a gate or ${FAULT_ATTEMPTS} for a fault check, not ${allowed}`)
  mkdirSync(root, { recursive: true })
  const stepDir = uniqueDir(root, slug(label))
  const attempts = []
  let current = null
  const onSignal = (signal) => {
    if (current) killGroup(current, signal)
    appendFileSync(path.join(root, 'results.jsonl'), `${JSON.stringify({ step: label, outcome: 'cancelled', attempts, dir: path.relative(root, stepDir) })}\n`)
    process.exit(128 + (signal === 'SIGINT' ? 2 : 15))
  }
  process.once('SIGTERM', onSignal)
  process.once('SIGINT', onSignal)
  for (let n = 1; n <= allowed; n++) {
    const dir = path.join(stepDir, `attempt-${n}`)
    if (n > 1) console.log(`\n── ${label}: attempt ${n} of ${allowed}, after attempt ${n - 1} failed (${describe(attempts[n - 2])}) ─────`)
    const attempt = await runAttempt({ command, args, env, dir, limitMs, onChild: (child) => (current = child) })
    current = null
    attempts.push({ attempt: n, ...attempt, files: path.relative(root, dir) })
    if (attempt.passed) break
  }
  process.removeListener('SIGTERM', onSignal)
  process.removeListener('SIGINT', onSignal)
  const outcome = outcomeOf(attempts.map((attempt) => attempt.passed))
  if (outcome === 'passed') {
    rmSync(stepDir, { recursive: true, force: true })
    attempts[0].files = null
  }
  appendFileSync(path.join(root, 'results.jsonl'), `${JSON.stringify({ step: label, outcome, attempts })}\n`)
  if (outcome === 'passed on retry') {
    console.log(`::warning title=Passed on retry::${label} failed its first attempt (${describe(attempts[0])}) and passed its second. Both attempts are in this job's gate-results artifact.`)
  }
  if (outcome === 'failed' && attempts.length > 1) {
    console.log(`::${failureLevel} title=Failed twice::${label} failed both attempts (${attempts.map(describe).join('; ')}). Both attempts are in this job's gate-results artifact.`)
  }
  if (outcome === 'failed' && attempts.length === 1) {
    console.log(`::${failureLevel} title=Failed::${label} failed its one attempt (${describe(attempts[0])}). It is in this job's gate-results artifact.`)
  }
  return outcome
}

function parseArgs(argv) {
  const split = argv.indexOf('--')
  if (split < 0 || split === argv.length - 1) throw new Error('usage: attempts.mjs [--once] [--name <label>] [--minutes <n>] -- <command> [args…]')
  const options = argv.slice(0, split)
  const [command = '', ...args] = argv.slice(split + 1)
  let label = [command, ...args].join(' ')
  let limitMs = 0
  let attempts = GATE_ATTEMPTS
  for (let i = 0; i < options.length; i++) {
    const option = options[i]
    if (option === '--once') {
      attempts = FAULT_ATTEMPTS
      continue
    }
    const value = options[++i]
    if (value === undefined) throw new Error(`${option} needs a value`)
    if (option === '--name') label = value
    else if (option === '--minutes') limitMs = Number(value) * 60_000
    else throw new Error(`unknown option ${option}`)
  }
  if (!(limitMs >= 0)) throw new Error('--minutes must be a number of minutes')
  return { label, command, args, limitMs, attempts }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { label, command, args, limitMs, attempts } = parseArgs(process.argv.slice(2))
  const outcome = await runAttempts({ label, command, args, limitMs, attempts })
  process.exitCode = outcome === 'failed' ? 1 : 0
}
