import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'tsdown'
import { isCSSRequest, preprocessCSS, resolveConfig, transformWithOxc } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applySourcePatches, patchProblems, type SourcePatch } from './sourcePatches.mjs'

const DEV_SERVER_TRANSFORM = { jsx: { development: true } } as const

const REPO = join(import.meta.dirname, '..')
const INSTRUMENTS = import.meta.dirname
const PACKAGE_DIST = 'packages/react/dist/'
const PACKAGE_BUILD_TIMEOUT_MS = 180_000
const importedModules = { completeDrawModule: '/@fs/completeDraw.ts', surfaceHandleModule: '/@fs/surfaceHandle.ts' }

const probeFolders = readdirSync(INSTRUMENTS, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort()

async function declaredPatches() {
  const declared: { module: string; patches: SourcePatch[]; faults: string[] }[] = []
  for (const folder of probeFolders) {
    const module = join(INSTRUMENTS, folder, 'sourcePatches.mjs')
    if (!existsSync(module)) continue
    const exported: { sourcePatches?: SourcePatch[]; faults?: object } = await import(pathToFileURL(module).href)
    if (!exported.sourcePatches) throw new Error(`${relative(REPO, module)} must export sourcePatches`)
    declared.push({ module: relative(REPO, module), patches: exported.sourcePatches, faults: Object.keys(exported.faults ?? {}) })
  }
  return declared
}

let freshBuild: string | null = null

async function buildPackageInto(outDir: string) {
  await build({ config: join(REPO, 'packages/react/tsdown.config.ts'), cwd: join(REPO, 'packages/react'), outDir, dts: false, logLevel: 'error' })
}

function patchPath(patch: SourcePatch): string {
  if (!patch.file.startsWith(PACKAGE_DIST)) return join(REPO, patch.file)
  if (freshBuild === null) throw new Error(`${patch.probe}: ${patch.file} needs the package build, which did not run`)
  return join(freshBuild, patch.file.slice(PACKAGE_DIST.length))
}

const cssConfig = resolveConfig({ configFile: false, logLevel: 'silent', root: REPO, css: { transformer: 'lightningcss' } }, 'serve')

async function parse(code: string, path: string) {
  if (isCSSRequest(path)) await preprocessCSS(code, path, await cssConfig)
  else await transformWithOxc(code, path)
}

async function currentText(patch: SourcePatch) {
  const path = patchPath(patch)
  if (!existsSync(path)) return null
  const source = readFileSync(path, 'utf8')
  if (!patch.served) return source
  return (await transformWithOxc(source, path, DEV_SERVER_TRANSFORM)).code
}

interface NamedSource { readonly label: string; readonly path: string; readonly code: string }

const UNKNOWN_NAME = /\b(source\d+)\.\w+\(\d+,\d+\): error TS(?:2304|2552|18004): .*?'([^']+)'/gm

async function unknownNames(sources: readonly NamedSource[]): Promise<Map<string, Set<string>>> {
  const dir = mkdtempSync(join(tmpdir(), 'munari-patched-names-'))
  try {
    await Promise.all(sources.map(async ({ path, code }, index) => {
      const { code: runtime } = await transformWithOxc(code, path)
      writeFileSync(join(dir, `source${index}.js`), `${runtime}\nexport {}\n`)
    }))
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { noEmit: true, noResolve: true, allowJs: true, checkJs: true, strict: false, target: 'esnext', module: 'esnext', moduleResolution: 'bundler', lib: ['esnext', 'dom', 'dom.iterable'], types: [] },
      include: ['source*'],
    }))
    const { stdout } = spawnSync(join(REPO, 'node_modules/.bin/tsc'), ['-p', dir, '--pretty', 'false'], { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    const names = new Map(sources.map(({ label }) => [label, new Set<string>()]))
    for (const [, file, name] of stdout.matchAll(UNKNOWN_NAME)) {
      const source = sources[Number((file ?? '').slice('source'.length))]
      if (source && name) names.get(source.label)?.add(name)
    }
    return names
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('probe source patches', () => {
  beforeAll(async () => {
    const declared = await declaredPatches()
    const patchesBuild = declared.some(({ patches }) => patches.some(patch => patch.file.startsWith(PACKAGE_DIST)))
    if (!patchesBuild) return
    const outDir = mkdtempSync(join(tmpdir(), 'munari-source-patches-'))
    freshBuild = outDir
    await buildPackageInto(outDir)
  }, PACKAGE_BUILD_TIMEOUT_MS)

  afterAll(() => {
    if (freshBuild) rmSync(freshBuild, { recursive: true, force: true })
  })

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

  it('patches every file into code that still parses, with each declared fault, with every edit and with none', async () => {
    const failures: string[] = []
    for (const { patches, faults } of await declaredPatches()) {
      for (const patch of patches) {
        const text = await currentText(patch)
        if (text === null) continue
        const unconditional = { ...patch, edits: patch.edits.filter(edit => !edit.when) }
        const runs = [
          { label: 'no conditional edit', patch: unconditional, context: {}, ignoreWhen: true, markersHold: false },
          { label: 'every edit on', patch, context: {}, ignoreWhen: true, markersHold: true },
          ...faults.map(fault => ({ label: `fault ${fault}`, patch, context: { fault }, ignoreWhen: false, markersHold: true })),
        ]
        const parsed = new Set<string>()
        for (const run of runs) {
          const context = { ...importedModules, ...run.context }
          const { text: patched, problems } = patchProblems(run.patch, text, context, { ignoreWhen: run.ignoreWhen })
          if (run.markersHold) failures.push(...problems.map(problem => `${run.label}: ${problem}`))
          if (parsed.has(patched)) continue
          parsed.add(patched)
          try {
            await parse(patched, patchPath(patch))
          } catch (error) {
            failures.push(`${patch.probe} ${patch.file}, ${run.label}: ${error instanceof Error ? error.message.split('\n').slice(0, 2).join(' ') : String(error)}`)
          }
        }
      }
    }
    expect(failures).toEqual([])
  })

  it('uses no name in a patched file that nothing there declares', async () => {
    const sources: NamedSource[] = []
    for (const { patches, faults } of await declaredPatches()) {
      for (const [index, patch] of patches.entries()) {
        const path = patchPath(patch)
        const text = await currentText(patch)
        if (text === null || isCSSRequest(path)) continue
        const label = `${patch.probe} ${patch.file} (patch ${index})`
        sources.push({ label: `${label} unpatched`, path, code: text })
        if (!patch.prefixFor) sources.push({ label: `${label} every edit on`, path, code: patchProblems(patch, text, importedModules, { ignoreWhen: true }).text })
        const seen = new Set<string>()
        for (const fault of faults) {
          const { text: code } = patchProblems(patch, text, { ...importedModules, fault }, { ignoreWhen: false })
          if (code === text || seen.has(code)) continue
          seen.add(code)
          sources.push({ label: `${label} fault ${fault}`, path, code })
        }
      }
    }
    const planted = 'planted'
    sources.push({ label: planted, path: 'planted.ts', code: 'export const read: MissingType = goneFromTheLibrary' })
    const names = await unknownNames(sources)
    expect([...(names.get(planted) ?? [])]).toEqual(['goneFromTheLibrary'])

    const failures: string[] = []
    for (const { label } of sources) {
      if (label === planted || label.endsWith(' unpatched')) continue
      const before = names.get(label.replace(/\) .*$/, ') unpatched'))
      for (const name of names.get(label) ?? []) if (!before?.has(name)) failures.push(`${label}: nothing declares ${name}`)
    }
    expect(failures).toEqual([])
  }, PACKAGE_BUILD_TIMEOUT_MS)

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
  function walk(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) return walk(path)
      return /\.(mjs|ts|tsx)$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : []
    })
  }

  const editsSource = (text: string) => /replaceSource\(|replaceOnce\(/.test(text) || (/enforce: ?'pre'/.test(text) && /\btransform\(/.test(text))

  it('declare their markers through sourcePatches.mjs', () => {
    const undeclared = walk(INSTRUMENTS)
      .filter(path => !path.endsWith('/sourcePatches.mjs'))
      .filter(path => {
        const text = readFileSync(path, 'utf8')
        return editsSource(text) && !text.includes('sourcePatches.mjs')
      })
      .map(path => relative(REPO, path))
    expect(undeclared).toEqual([])
  })
})
