// Payload measurement — the gzip bytes each entry in a checkout costs a consumer.
//
// Each entry in instruments/payload/entries/ is a tiny app that imports the
// built package the way a consumer does, through the published specifiers.
// Vite builds it in production mode, and gzip -9 is summed over the chunks
// the browser must load before the entry runs: the entry chunk and everything
// it imports statically (loaded). The chunks reached only through a dynamic
// import() are summed apart (deferred), which is how /snapdom proves it leaves
// the input-region rasterizer out until it is used.
//
// The checkout is a parameter, so the gate measures the base commit's own
// package and entries the same way when no saved sizes exist for it.
// Bare imports such as `three` resolve from the entry's folder, so a base
// checkout's entries build against that base's own dependencies.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build, type Rolldown } from 'vite'
import type { Sizes } from './budget.ts'

const REACT_EXTERNAL = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime']

const entriesFolder = (checkout: string) => join(checkout, 'instruments', 'payload', 'entries')
const distFolder = (checkout: string) => join(checkout, 'packages', 'react', 'dist')

/** The entry names in a checkout, sorted. */
export function entryNames(checkout: string): string[] {
  return readdirSync(entriesFolder(checkout))
    .filter((file) => file.endsWith('.js'))
    .map((file) => file.slice(0, -'.js'.length))
    .sort()
}

/** Whether the checkout's package is built and staged. */
export const isStaged = (checkout: string) => existsSync(join(distFolder(checkout), 'package.json'))

const gzipBytes = (code: string) => gzipSync(code, { level: 9 }).length

async function measureEntry(checkout: string, name: string, external: readonly string[]) {
  const dist = distFolder(checkout)
  // The published specifiers resolve to the staged package, not to the
  // workspace source that the lab and the type-checker use.
  const alias = [
    { find: /^@petepetrash\/munari$/, replacement: join(dist, 'index.js') },
    { find: /^@petepetrash\/munari\/advanced$/, replacement: join(dist, 'advanced.js') },
    { find: /^@petepetrash\/munari\/gpu$/, replacement: join(dist, 'gpu.js') },
    { find: /^@petepetrash\/munari\/snapdom$/, replacement: join(dist, 'snapdom.js') },
  ]
  const result = await build({
    configFile: false,
    root: join(checkout, 'instruments', 'payload'),
    logLevel: 'silent',
    mode: 'production',
    resolve: { alias },
    build: {
      write: false,
      minify: true,
      reportCompressedSize: false,
      modulePreload: false,
      rollupOptions: { input: join(entriesFolder(checkout), `${name}.js`), external: [...external] },
    },
  })
  const outputs = Array.isArray(result) ? result : [result]
  const chunks = outputs.flatMap((output) => ('output' in output ? output.output : [])).filter((item): item is Rolldown.OutputChunk => item.type === 'chunk')
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
  const loaded = new Set<Rolldown.OutputChunk>()
  const visit = (chunk: Rolldown.OutputChunk) => {
    if (loaded.has(chunk)) return
    loaded.add(chunk)
    for (const file of chunk.imports) {
      const imported = byFile.get(file)
      if (imported) visit(imported)
    }
  }
  const entryChunk = chunks.find((chunk) => chunk.isEntry)
  if (!entryChunk) throw new Error(`payload: ${name} built no entry chunk`)
  visit(entryChunk)
  const sum = (list: readonly Rolldown.OutputChunk[]) => list.reduce((total, chunk) => total + gzipBytes(chunk.code), 0)
  return { loaded: sum([...loaded]), deferred: sum(chunks.filter((chunk) => !loaded.has(chunk))) }
}

/** The loaded and deferred gzip bytes of every entry in the checkout, which must be built first. */
export async function measureEntries(checkout: string): Promise<Sizes> {
  if (!isStaged(checkout)) throw new Error(`payload: ${distFolder(checkout)} is not staged. Run npm run build first.`)
  const sizes: Sizes = {}
  for (const name of entryNames(checkout)) sizes[name] = await measureEntry(checkout, name, [])
  return sizes
}

/** gpuSurface with React left external, which the gate prints for information. */
export const measureGpuSurfaceReactExternal = (checkout: string) => measureEntry(checkout, 'gpuSurface', REACT_EXTERNAL)
