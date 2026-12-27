import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lintSnippetAt, repoRoot } from './lintSnippet'

interface ListedFile {
  readonly count: number
  readonly reason: string
}

// SAFETY: baseline.json is committed beside the rule and maps a path to its count and reason.
const baseline = JSON.parse(readFileSync(join(repoRoot, 'tools/oxlint/lazy-import/baseline.json'), 'utf8')) as Record<string, ListedFile>

function bareImports(source: readonly string[], file = 'packages/core/src/paint/sample.ts'): string[] {
  return lintSnippetAt(file, source.join('\n'))
    .filter((diagnostic) => diagnostic.code === 'lazy-import(no-bare-import)')
    .map((diagnostic) => diagnostic.message)
}

describe('lazy-import plugin', () => {
  it.each([
    ['an awaited import', ["export const load = async () => (await import('./code')).draw"]],
    ['an import with a handler for its failure', ["import('./code').then(use, reportError)"]],
    ['an import a helper of its own retries', ["export const code = retried(() => import('./code'))"]],
    ['a loader called on the result of an import', ["import('./code').then((m) => lazyModule(m.load, 'x'))"]],
  ])('rejects %s, and names the function to use', (_name, source) => {
    expect(bareImports(source)).toEqual([expect.stringContaining('lazyModule')])
    expect(bareImports(source, 'packages/react/src/gpu/sample.ts')).toHaveLength(1)
  })

  it.each([
    ['an import given to the loader', ["export const code = lazyModule(() => import('./code'), 'the code could not load')"]],
    ['several imports in one load', ["export const code = lazyModule<Code>(() => Promise.all([import('./a'), import('./b')]).then(([a]) => a), 'x')"]],
    ['the type of a module', ["export type Draw = typeof import('./code').draw"]],
  ])('accepts %s', (_name, source) => {
    expect(bareImports(source)).toEqual([])
  })

  it('leaves the apps and the unit tests alone', () => {
    const source = ["void import('./code')"]
    expect(bareImports(source, 'apps/lab/src/scenes/sample/Sample.tsx')).toEqual([])
    expect(bareImports(source, 'packages/react/src/gpu/sample.test.ts')).toEqual([])
  })

  it('holds a listed file to exactly its count', () => {
    const [file, listed] = Object.entries(baseline).find(([, { count }]) => count > 1) ?? []
    if (file === undefined || listed === undefined) throw new Error('the list has no file with two uses')
    const uses = (count: number) => Array.from({ length: count }, () => "void import('./code')")
    expect(bareImports(uses(listed.count), file)).toEqual([])
    expect(bareImports(uses(listed.count + 1), file)).toHaveLength(listed.count + 1)
    expect(bareImports(uses(listed.count - 1), file)).toEqual([expect.stringContaining(`Lower its number to ${listed.count - 1}`)])
  })

  it('lists only files that exist', () => {
    expect(Object.keys(baseline).filter((file) => !existsSync(join(repoRoot, file)))).toEqual([])
  })
})
