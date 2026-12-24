// The run — Munari's install and browser checks on the newer releases the plan
// found, in this checkout. A check that fails runs once more on the lockfile's
// versions: only one that passes there is the release's doing. It exits 0 when
// every check gave an answer, failed or not, and 1 when it could not finish.
import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { largestInstallable } from './install.mjs'
import { CHECKS } from './report.mjs'

const root = path.resolve(import.meta.dirname, '..', '..')
const releases = JSON.parse(process.env.NEWEST_RELEASES || '[]')
if (!releases.length) throw new Error('NEWEST_RELEASES names no release')

// spawnSync keeps a check's output only to read it: a dependency of a
// dependency can be listed and not yet served, which only the install sees.
let notServed = false
function passes(check, env = {}) {
  const attempt = spawnSync('node', ['instruments/ci/attempts.mjs', '--minutes', '15', '--', 'npm', 'run', check], {
    cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...env },
  })
  process.stdout.write(attempt.stdout + attempt.stderr)
  if (attempt.status === 0) return true
  notServed = /npm error code (E404|ETARGET)/.test(attempt.stdout + attempt.stderr)
  return false
}

const must = (command, args) => {
  if (spawnSync(command, args, { cwd: root, stdio: 'inherit' }).status !== 0) throw new Error(`${command} ${args.join(' ')} failed`)
}

// --no-save forgets earlier --no-save installs, so each try names every release
// it wants. A refused try leaves node_modules as it was.
function install(wanted) {
  const specs = wanted.map((r) => `${r.name}@${r.to}`)
  const npm = spawnSync('npm', ['install', '--no-save', '--no-audit', '--no-fund', ...specs], { cwd: root, encoding: 'utf8' })
  process.stdout.write(npm.stdout + npm.stderr)
  if (npm.status === 0) return 'installed'
  if (/ERESOLVE/.test(npm.stderr)) return 'refused'
  if (/E404|ETARGET/.test(npm.stderr)) return 'not served'
  throw new Error('npm install could not finish')
}

function installNewest() {
  const { accepted, refused } = largestInstallable(releases, install)
  for (const { name, to } of accepted) {
    const installed = JSON.parse(readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version
    if (installed !== to) throw new Error(`npm installed ${name}@${installed} instead of ${to}`)
  }
  return { accepted, refused }
}

function finish(failures) {
  const failed = failures.map((f) => f.check).join(', ')
  console.log(failed ? `failed on the newer releases: ${failed}` : 'no check failed on the newer releases')
  const result = failures.length ? JSON.stringify(failures) : ''
  if (result) console.log(`result=${result}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `result=${result}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const versions = releases.map((r) => `- ${r.name} ${r.from} -> ${r.to}`).join('\n')
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Newer releases:\n\n${versions}\n\nFailed: ${failed || 'none'}\n`)
  }
}

const { accepted, refused } = installNewest()
const failures = refused.length ? [{ check: 'npm install', releases: refused }] : []
if (accepted.length) {
  must('npm', ['run', 'build'])
  let failed = CHECKS.filter((check) => {
    if (passes(check, check === 'gate:consumer' ? { CONSUMER_SMOKE_VERSIONS: 'newest' } : {})) return false
    return !notServed
  })
  if (failed.length) {
    must('npm', ['ci', '--no-audit', '--no-fund'])
    must('npm', ['run', 'build'])
    const broken = failed.filter((check) => !passes(check))
    if (broken.length) throw new Error(`${broken.join(', ')} also fails on the lockfile's versions`)
    failures.push(...failed.map((check) => ({ check, releases: accepted })))
  }
}
finish(failures)
