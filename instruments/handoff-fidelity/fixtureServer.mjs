// The fixture server — the Vite dev server gate:handoff-fidelity loads every
// case from, serving the fixture page and any deliberate fault, and stopping
// the run when the source tree changes under it.
//
// HMR is off: a file synced into the checkout mid-run otherwise reloaded the
// page during a recording ("The page navigated during screencast recording",
// 2026-12), and the cases after it loaded the new files. sourceChanges.ts says
// why the reload is not the only harm.

import assert from 'node:assert/strict'
import path from 'node:path'
// oxlint-disable-next-line eslint/no-restricted-imports -- watchSourceChanges needs the file watcher
import { createServer } from 'vite'
import { assertSourcesUnchanged, watchSourceChanges } from '../sourceChanges.ts'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { handoffFixturePlugin } from './fixturePlugin.mjs'
import { sourcePatches } from './sourcePatches.mjs'

/** Serve the lab from `root` with `fault` patched in; `assertUnchanged` throws once any source under the lab or packages changed. */
export async function startFixtureServer({ root, fault, outDir }) {
  const server = await createServer({ root: path.join(root, 'apps', 'lab'), logLevel: 'warn', server: { port: 0, hmr: false }, plugins: [handoffFixturePlugin, sourcePatchPlugin('handoff-fidelity', sourcePatches, () => ({ fault }))] })
  await server.listen()
  const changedSources = watchSourceChanges(server, root, { watch: [path.join(root, 'packages')], ignored: [outDir] })
  const base = server.resolvedUrls?.local[0]
  assert(base, 'Vite did not start')
  return { server, base, assertUnchanged: () => assertSourcesUnchanged(changedSources()) }
}
