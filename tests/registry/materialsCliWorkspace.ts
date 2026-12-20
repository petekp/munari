import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach } from 'vitest'

export const ROOT = resolve(import.meta.dirname, '..', '..')
const CLI_BIN = join(ROOT, 'packages', 'cli', 'bin', 'munari.mjs')
export const REGISTRY_DIR = join(ROOT, 'registry')

const tempDirs: string[] = []

export function makeTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'munari-cli-test-'))
  tempDirs.push(dir)
  return dir
}

export function runCli(cwd: string, args: readonly string[]) {
  const res = spawnSync(process.execPath, [CLI_BIN, ...args], {
    cwd,
    encoding: 'utf8',
  })
  return { stdout: res.stdout, stderr: res.stderr, status: res.status ?? 1 }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})
