import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sourceFiles } from './sourceFiles'

describe('sourceFiles', () => {
  it('skips instruments/<probe>/out/ while keeping non-instrument out/ folders', () => {
    const root = mkdtempSync(join(tmpdir(), 'munari-source-files-'))
    try {
      const instrumentsDir = join(root, 'instruments')
      mkdirSync(join(instrumentsDir, 'sample-probe', 'out'), { recursive: true })
      mkdirSync(join(root, 'packages', 'core', 'src', 'out'), { recursive: true })

      writeFileSync(join(instrumentsDir, 'sample-probe', 'run.mjs'), '')
      writeFileSync(join(instrumentsDir, 'sample-probe', 'out', 'shot.mjs'), '')
      writeFileSync(join(root, 'packages', 'core', 'src', 'out', 'real.ts'), '')

      const found = sourceFiles(root, /\.(mjs|tsx?)$/, instrumentsDir)
        .map((file) => relative(root, file))
        .sort()

      expect(found).toEqual([
        'instruments/sample-probe/run.mjs',
        'packages/core/src/out/real.ts',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
