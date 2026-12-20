// `munari` with no file arguments: which `*.material.ts` files its search finds.

import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeTempWorkspace, REGISTRY_DIR, runCli } from './materialsCliWorkspace'

describe('munari CLI material search', { timeout: 15_000 }, () => {
  it('searches for materials by the Git ignore rules in a work tree, and every folder outside one', () => {
    const repo = makeTempWorkspace()
    const write = (file: string) => {
      mkdirSync(dirname(join(repo, file)), { recursive: true })
      writeFileSync(join(repo, file), 'export default {}\n', 'utf8')
    }
    const git = (...args: string[]) => expect(spawnSync('git', args, { cwd: repo }).status).toBe(0)
    const found = (cwd: string) => {
      const res = runCli(cwd, ['info', '--json', '--registry', REGISTRY_DIR])
      expect(res.stderr).toBe('')
      // SAFETY: `munari info --json` lists `localMaterials` with their source paths.
      const info = JSON.parse(res.stdout) as { localMaterials: { srcPath: string }[] }
      return info.localMaterials.map((m) => m.srcPath)
    }

    write('app/tracked.material.ts')
    write('app/untracked.material.ts')
    write('app/deleted.material.ts')
    write('app/old/stale.material.ts')
    write('.scratch/stale.material.ts')
    write('vendor/inner.material.ts')
    write('app/node_modules/pkg/installed.material.ts')
    write('app/node_modules/untracked/installed.material.ts')
    writeFileSync(join(repo, '.gitignore'), '.scratch/\n', 'utf8')
    writeFileSync(join(repo, 'app', '.gitignore'), 'old/\n', 'utf8')
    expect(found(repo)).toContain('.scratch/stale.material.ts')

    git('init', '--quiet')
    git('init', '--quiet', 'vendor')
    git('add', 'app/tracked.material.ts', 'app/deleted.material.ts', 'app/node_modules/pkg/installed.material.ts')
    rmSync(join(repo, 'app', 'deleted.material.ts'))
    // A submodule that was never initialized: a commit in the index and an empty folder.
    git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},empty-submodule`)
    mkdirSync(join(repo, 'empty-submodule'))

    expect(found(repo)).toEqual(['app/tracked.material.ts', 'app/untracked.material.ts', 'vendor/inner.material.ts'])
    expect(found(join(repo, 'app'))).toEqual(['tracked.material.ts', 'untracked.material.ts'])
  })
})
