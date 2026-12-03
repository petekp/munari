import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { transformWithOxc } from 'vite'
import { describe, expect, it } from 'vitest'
import { applySourcePatches, patchProblems, type SourcePatch } from './sourcePatches.mjs'

const REPO = join(import.meta.dirname, '..')
const INSTRUMENTS = import.meta.dirname

const probeFolders = readdirSync(INSTRUMENTS, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort()

async function declaredPatches() {
  const declared: { module: string; patches: SourcePatch[] }[] = []
  for (const folder of probeFolders) {
    const module = join(INSTRUMENTS, folder, 'sourcePatches.mjs')
    if (!existsSync(module)) continue
    const exported: { sourcePatches?: SourcePatch[] } = await import(pathToFileURL(module).href)
    if (!exported.sourcePatches) throw new Error(`${relative(REPO, module)} must export sourcePatches`)
    declared.push({ module: relative(REPO, module), patches: exported.sourcePatches })
  }
  return declared
}

async function currentText(patch: SourcePatch) {
  const path = join(REPO, patch.file)
  if (!existsSync(path)) return null
  const source = readFileSync(path, 'utf8')
  if (!patch.served) return source
  return (await transformWithOxc(source, path)).code
}

describe('probe source patches', () => {
  it('finds the probes that declare source patches', async () => {
    const declared = await declaredPatches()
    expect(declared.length).toBeGreaterThan(0)
    for (const { module, patches } of declared) {
      expect(patches.length, module).toBeGreaterThan(0)
      for (const patch of patches) expect(patch.edits.length, `${patch.probe} ${patch.file}`).toBeGreaterThan(0)
    }
  })

  it('matches every declared marker in the current text of the file it targets', async () => {
    const failures: string[] = []
    for (const { patches } of await declaredPatches()) {
      for (const patch of patches) {
        const text = await currentText(patch)
        if (text === null) {
          failures.push(`${patch.probe}: target file ${patch.file} does not exist`)
          continue
        }
        failures.push(...patchProblems(patch, text, {}, { ignoreWhen: true }).problems)
      }
    }
    expect(failures).toEqual([])
  })

  it('transforms only the files it declares and leaves every other file alone', () => {
    const patch: SourcePatch = { probe: 'fixture', file: 'src/a.ts', edits: [{ marker: 'one', replacement: 'two' }] }
    expect(applySourcePatches([patch], '/repo/src/a.ts?t=1', 'one', {})).toBe('two')
    expect(applySourcePatches([patch], '/repo/src/b.ts', 'one', {})).toBeNull()
  })
})

describe('probe marker faults', () => {
  const patch: SourcePatch = {
    probe: 'fixture-probe',
    file: 'src/target.ts',
    edits: [
      { marker: 'alpha();', replacement: 'beta();' },
      { marker: 'shared()', replacement: 'wrapped()', count: 2 },
    ],
  }

  it('applies markers that occur the expected number of times', () => {
    const result = patchProblems(patch, 'alpha(); shared(); shared()')
    expect(result.problems).toEqual([])
    expect(result.text).toBe('beta(); wrapped(); wrapped()')
  })

  it('names the probe, the file and the marker when the marker is gone', () => {
    const { problems } = patchProblems(patch, 'renamed(); shared(); shared()')
    expect(problems).toEqual(['fixture-probe: marker "alpha();" occurs 0 times in src/target.ts, expected 1'])
  })

  it('fails a marker that has become ambiguous', () => {
    const { problems } = patchProblems(patch, 'alpha(); alpha(); shared(); shared()')
    expect(problems).toEqual(['fixture-probe: marker "alpha();" occurs 2 times in src/target.ts, expected 1'])
  })

  it('refuses to serve a patch whose marker is gone', () => {
    expect(() => applySourcePatches([patch], '/repo/src/target.ts', 'renamed()', {})).toThrow(/Probe source patch no longer applies/)
  })

  it('skips an edit whose condition is off at run time but still checks it with ignoreWhen', () => {
    const conditional: SourcePatch = {
      probe: 'fixture-probe',
      file: 'src/target.ts',
      edits: [{ marker: 'absent()', replacement: 'x', when: () => false }],
    }
    expect(patchProblems(conditional, 'text').problems).toEqual([])
    expect(patchProblems(conditional, 'text', {}, { ignoreWhen: true }).problems).toHaveLength(1)
  })
})

describe('probe plugins that edit source', () => {
  const NOT_YET_ON_SOURCE_PATCHES = new Set<string>([
    'instruments/api-capture/main.tsx',
    'instruments/api-contracts/capture-cost.mjs',
    'instruments/api-contracts/sharpness.mjs',
    'instruments/dom-surface-demand/run.mjs',
    'instruments/genie-drain/pose-flash.mjs',
    'instruments/genie-first-flight/run.mjs',
    'instruments/gpu-video-import-cadence/run.mjs',
    'instruments/idle-render/idleModeTransform.mjs',
    'instruments/input-regions/run.mjs',
    'instruments/lab-interactions/detail-tuning.mjs',
    'instruments/light-headline/run.mjs',
    'instruments/light-lamp/observer.mjs',
    'instruments/light-opening/profile.mjs',
    'instruments/light/gpu.mjs',
    'instruments/light/run.mjs',
    'instruments/light/text-edges.mjs',
    'instruments/performance/capture-diagnostics.mjs',
    'instruments/performance/gpu-diagnostics.mjs',
    'instruments/performance/observer.mjs',
    'instruments/performance/raster-flush-diagnostic.mjs',
    'instruments/postcard-paper/edges.mjs',
    'instruments/postcard-paper/metrics.mjs',
    'instruments/postcard-paper/run.mjs',
    'instruments/shader-compile/ownNodes.mjs',
    'instruments/shader-compile/run.mjs',
  ])

  function walk(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) return walk(path)
      return /\.(mjs|ts|tsx)$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : []
    })
  }

  const editsSource = /enforce: ?'pre'|replaceSource\(|replaceOnce\(/

  it('declare their markers through sourcePatches.mjs', () => {
    const undeclared = walk(INSTRUMENTS)
      .filter(path => !path.endsWith('/sourcePatches.mjs') && !path.endsWith('/replaceSource.mjs'))
      .filter(path => editsSource.test(readFileSync(path, 'utf8')) && !readFileSync(path, 'utf8').includes('sourcePatches.mjs'))
      .map(path => relative(REPO, path))
    expect(undeclared.filter(path => !NOT_YET_ON_SOURCE_PATCHES.has(path))).toEqual([])
    expect([...NOT_YET_ON_SOURCE_PATCHES].filter(path => !undeclared.includes(path))).toEqual([])
  })
})
