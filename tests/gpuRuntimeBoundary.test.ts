import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { sourceFiles } from './sourceFiles'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

it('gpu runtime and instruments read WebGPU flags only from gpuConstants.ts', () => {
  const gpuDir = join(ROOT, 'packages/react/src/gpu')
  const owner = join(gpuDir, 'gpuConstants.ts')
  const flagTable = /\bconst\s+GPU_[A-Z_]+\s*=|\b[A-Z_]*(USAGE|STAGE)[A-Z_]*\s*=\s*0x|\b(usage|writeMask|visibility)\s*:[^,;})]*?(?<![\w.])(0x[\da-f]+|[1-9]\d*)\b|\bmapAsync\([^,)]*,\s*(0x|[1-9])/i
  const offenders = [...sourceFiles(gpuDir), ...sourceFiles(join(ROOT, 'instruments'))]
    .filter((file) => file !== owner && !/\.test\.tsx?$/.test(file))
    .filter((file) => flagTable.test(readFileSync(file, 'utf8')))
    .map((file) => relative(ROOT, file))
  expect(offenders).toEqual([])
})

it('gpu runtime never uses flushSync outside tests', () => {
  const gpuDir = join(ROOT, 'packages/react/src/gpu')
  const offenders = sourceFiles(gpuDir)
    .filter((file) => !/\.test\.tsx?$/.test(file))
    .filter((file) => /\bflushSync\b/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(ROOT, file))
  expect(offenders).toEqual([])
})
