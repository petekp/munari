import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const REGISTRY_DIR = join(ROOT, 'registry/materials')
const LAB_SCENES_DIR = join(ROOT, 'apps/lab/src/scenes')

const WELDED_PRESETS = [
  ['veilBand', 'veil/veilBand'],
  ['selectionBead', 'selection/selectionBead'],
  ['suckCopy', 'candidates/suckCopy'],
] as const

describe('Wave P1 material presets weld', () => {
  for (const [regName, labRel] of WELDED_PRESETS) {
    it(`${regName}.material.{ts,gen.ts} matches apps/lab/src/scenes/${labRel}`, () => {
      for (const ext of ['.material.ts', '.material.gen.ts'] as const) {
        const expected = readFileSync(join(REGISTRY_DIR, `${regName}${ext}`), 'utf8')
        const actual = readFileSync(join(LAB_SCENES_DIR, `${labRel}${ext}`), 'utf8')
        expect(actual).toBe(expected)
      }
    })
  }
})
