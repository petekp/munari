// Idle-mode transform — the Vite plugin that sets each SurfaceCanvas's frame
// loop from `__idleRenderMode` at serve time and turns on timestamp queries,
// and the dev server that applies it. The package source is not edited.

import path from 'node:path'
import { build, preview } from 'vite'
import { createServer } from '../checkServer.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { repoRoot, labRoot, OUT } from './probeConfig.mjs'
import { sourcePatches } from './sourcePatches.mjs'

export let transformed = 0
const patches = sourcePatchPlugin('idle-render-mode', sourcePatches)
export const idleModeTransform = {
  ...patches,
  transform(source, id) {
    const patched = patches.transform(source, id)
    if (patched !== null) transformed++
    return patched
  },
}

export async function startServer(root, extra = {}) {
  const server = await createServer({
    root,
    configFile: root === labRoot ? path.join(labRoot, 'vite.config.ts') : false,
    cacheDir: path.resolve(OUT, '.vite-' + path.basename(root)),
    plugins: [idleModeTransform],
    logLevel: 'warn',
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
    ...extra,
  })
  await server.listen()
  return { server, url: 'http://127.0.0.1:' + server.httpServer.address().port }
}

/** The lab built for production with the same patches, served by Vite's preview server. */
export async function startBuiltServer() {
  const outDir = path.resolve(OUT, '.lab-build')
  const configFile = path.join(labRoot, 'vite.config.ts')
  await build({ root: labRoot, configFile, plugins: [idleModeTransform], logLevel: 'warn', build: { outDir, emptyOutDir: true } })
  const server = await preview({ root: labRoot, configFile, logLevel: 'warn', build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
  return { server: { close: () => server.close() }, url: 'http://127.0.0.1:' + server.httpServer.address().port }
}