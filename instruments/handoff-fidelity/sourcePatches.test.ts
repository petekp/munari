import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compiledCornerMask } from './sourcePatches.mjs'

const REPO = join(import.meta.dirname, '..', '..')

const compiledManifests = globSync(['apps/**/*.material.gen.ts', 'registry/**/*.material.gen.ts', 'instruments/**/*.material.gen.ts'], {
  cwd: REPO,
  exclude: (path) => path.includes('node_modules'),
})

describe('the shade faults on compiled materials', () => {
  it('find every compiled manifest that applies the corner mask', () => {
    const masked = compiledManifests.filter((file) => readFileSync(join(REPO, file), 'utf8').includes('fn applyCornerMask('))
    expect(masked.length).toBeGreaterThan(0)
    const missing = masked.filter((file) => readFileSync(join(REPO, file), 'utf8').split(compiledCornerMask).length !== 2)
    expect(missing).toEqual([])
  })
})
