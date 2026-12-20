import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FAULT_ATTEMPTS, GATE_ATTEMPTS, outcomeOf, runAttempts } from './attempts.mjs'

const failsOnceThenPasses = `
const fs = require('node:fs'), path = require('node:path')
const marker = path.join(process.env.MARKER_DIR, 'ran-once')
fs.writeFileSync(path.join(process.env.TMPDIR, 'trace.txt'), 'attempt trace')
fs.mkdirSync(path.join(process.env.TMPDIR, 'consumer', 'node_modules', 'react'), { recursive: true })
fs.writeFileSync(path.join(process.env.TMPDIR, 'consumer', 'node_modules', 'react', 'index.js'), 'installed package')
fs.writeFileSync(path.join(process.env.TMPDIR, 'consumer', 'build.log'), 'consumer build')
const socketDir = fs.mkdtempSync(path.join(process.env.TMPDIR, 'org.chromium.Chromium.'))
require('node:net').createServer().listen(path.join(socketDir, 'SingletonSocket')).on('listening', function () { this.close(finish) }).on('error', (error) => { console.log(error.message); process.exit(4) })
function finish() {
if (fs.existsSync(marker)) process.exit(0)
fs.writeFileSync(marker, '')
console.log('first attempt output')
process.exit(3)
}
`

function records(root: string) {
  return readFileSync(join(root, 'results.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
}

describe('a step outcome', () => {
  it('is passed only when the first attempt passed', () => {
    expect(outcomeOf([true])).toBe('passed')
    expect(outcomeOf([false, true])).toBe('passed on retry')
    expect(outcomeOf([false, false])).toBe('failed')
  })
})

describe('running a gate step', () => {
  it('records both attempts of a step that passed only on retry, and keeps the failed attempt files but not installed packages', async () => {
    const root = join(mkdtempSync(join(tmpdir(), 'attempts-')), 'a-results-folder-as-deep-as-the-hosted-runner-temp-folder-puts-it')
    try {
      const outcome = await runAttempts({ label: 'gate:example', command: process.execPath, args: ['-e', failsOnceThenPasses], env: { MARKER_DIR: root }, attempts: GATE_ATTEMPTS, root })
      expect(outcome).toBe('passed on retry')
      const [record] = records(root)
      expect(record.outcome).toBe('passed on retry')
      expect(record.attempts.map((attempt: { passed: boolean; exit: number }) => [attempt.passed, attempt.exit])).toEqual([[false, 3], [true, 0]])
      const first = join(root, record.attempts[0].files)
      expect(readFileSync(join(first, 'output.log'), 'utf8')).toContain('first attempt output')
      expect(readFileSync(join(first, 'tmp', 'trace.txt'), 'utf8')).toBe('attempt trace')
      expect(readFileSync(join(first, 'tmp', 'consumer', 'build.log'), 'utf8')).toBe('consumer build')
      expect(existsSync(join(first, 'tmp', 'consumer', 'node_modules'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('records a step that failed both attempts as failed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'attempts-'))
    try {
      expect(await runAttempts({ label: 'gate:broken', command: process.execPath, args: ['-e', 'process.exit(1)'], attempts: GATE_ATTEMPTS, root })).toBe('failed')
      expect(records(root)[0].attempts).toHaveLength(2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('runs a fault check once, so a first failure is its outcome, and keeps that attempt', async () => {
    const root = mkdtempSync(join(tmpdir(), 'attempts-'))
    try {
      expect(await runAttempts({ label: 'gate:fault -- example missed', command: process.execPath, args: ['-e', failsOnceThenPasses], env: { MARKER_DIR: root }, attempts: FAULT_ATTEMPTS, root })).toBe('failed')
      const [record] = records(root)
      expect(record.outcome).toBe('failed')
      expect(record.attempts).toHaveLength(1)
      expect(readFileSync(join(root, record.attempts[0].files, 'output.log'), 'utf8')).toContain('first attempt output')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('stops an attempt over its limit and counts it as failed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'attempts-'))
    try {
      expect(await runAttempts({ label: 'gate:slow', command: process.execPath, args: ['-e', 'setTimeout(() => {}, 60_000)'], limitMs: 300, attempts: GATE_ATTEMPTS, root })).toBe('failed')
      expect(records(root)[0].attempts.map((attempt: { timedOut: boolean }) => attempt.timedOut)).toEqual([true, true])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps only the record line of a step whose first attempt passed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'attempts-'))
    try {
      expect(await runAttempts({ label: 'gate:clean', command: process.execPath, args: ['-e', ''], attempts: GATE_ATTEMPTS, root })).toBe('passed')
      const [record] = records(root)
      expect(record.attempts).toHaveLength(1)
      expect(record.attempts[0].files).toBeNull()
      expect(existsSync(join(root, 'gate-clean'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
