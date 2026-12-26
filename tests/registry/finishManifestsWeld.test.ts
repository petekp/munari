// Weld check keeping the runtime's internal WebGPU manifests byte-identical to
// the ones compiled beside their sources (with internal manifestRuntime import).

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
// SAFETY: checkFast.mjs is plain ESM without a .d.mts declaration file.
const { rewriteManifestImport } = require('../../packages/cli/src/checkFast.mjs') as {
  readonly rewriteManifestImport: (genText: string, srcText: string, nextImport: string) => string
}

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const GPU_DIR = join(ROOT, 'packages/react/src/gpu')
const WELDED = [
  { from: 'registry/materials', to: 'finishes', names: ['finishOpaque', 'finishLayered', 'finishTransmissive'] },
  { from: 'packages/cli/src/edgeLight', to: 'edgeLight', names: ['edgeLightFace', 'edgeLightGlow'] },
] as const

describe('compiled manifests weld', () => {
  for (const { from, to, names } of WELDED) {
    for (const name of names) {
      it(`${to}/${name}.gen.ts matches ${from}/${name}.material.gen.ts`, () => {
        const source = readFileSync(join(ROOT, from, `${name}.material.ts`), 'utf8')
        const compiled = readFileSync(join(ROOT, from, `${name}.material.gen.ts`), 'utf8')
        const expected = rewriteManifestImport(compiled, source, '../manifestRuntime')
        const actual = readFileSync(join(GPU_DIR, to, `${name}.gen.ts`), 'utf8')
        expect(actual).toBe(expected)
      })
    }
  }
})
