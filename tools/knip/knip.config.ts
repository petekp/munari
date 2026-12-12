// knip configuration — the entry points of every workspace, so `npm run knip`
// reports each file nothing reaches.
//
// The law: knip follows imports from entries. An instrument's browser page
// loads its module by a path in a string, which knip does not follow: an HTML
// `src`, a Vite plugin's page map, or `/@fs/${here}/fixture.tsx` in a runner.
// So a module whose file name a page or runner in its own folder quotes, or
// ends a path with, is an entry, and a fixture no page names any more is
// reported. A name in backticks is prose in a comment, not a path.
//
// Ownership: knip reads package.json scripts, workspace `exports` and its
// Vite and Vitest plugins for the rest; this file names only what those miss.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { KnipConfig } from 'knip'

const MODULE = /\.(ts|tsx|js)$/
const PAGE_OR_RUNNER = /\.(html|mjs)$/

const escapeForPattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function pageModules(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true })
  const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
  const pageText = names.filter((name) => PAGE_OR_RUNNER.test(name)).map((name) => readFileSync(join(directory, name), 'utf8')).join('\n')
  const quoted = names.filter((name) => MODULE.test(name) && !name.includes('.test.'))
    .filter((name) => new RegExp(`[/'"]${escapeForPattern(name)}['"\`]`).test(pageText))
    .map((name) => join(directory, name))
  const nested = entries.filter((entry) => entry.isDirectory()).flatMap((entry) => pageModules(join(directory, entry.name)))
  return [...quoted, ...nested]
}

const config: KnipConfig = {
  include: ['files'],
  workspaces: {
    '.': {
      entry: [
        // Node scripts run by path, as each instrument's README says, and helpers a page imports by URL.
        'instruments/**/*.mjs',
        'instruments/**/*.html',
        ...pageModules('instruments'),
        // Built by name: `${name}.js` in payload/run.mjs and `${name}.tsx` in measurePayload.mjs.
        'instruments/payload/entries/**/*.js',
        'instruments/webgpu-micro-probe/payload-entries/*.tsx',
        // Sources `munari compile` reads to write the .material.gen.ts modules the pages import.
        'instruments/**/*.material.ts',
        // Copied into an app by hand, so their importers live outside this repository (registry/README.md).
        'registry/**/*.{ts,tsx}',
        // The compile-only API check, which the root tsconfig includes and no runner imports.
        'tests/surfaceTypes.tsx',
      ],
    },
    'apps/lab': {
      // Material sources `munari compile` reads, and asset scripts run by hand.
      entry: ['src/**/*.material.ts', 'tools/**/*.mjs'],
    },
    'packages/react': {
      // Generators run by hand; their output is committed.
      entry: ['scripts/**/*.mjs'],
    },
    'packages/cli': {
      // bin/munari.mjs passes it to `node --import` by path.
      entry: ['src/preload.mjs'],
    },
  },
  // TypeScript pairs the declaration with tautological-absence.mjs by file name; nothing imports it.
  ignore: ['tools/oxlint/no-tautological-absence/tautological-absence.d.mts'],
}

export default config
