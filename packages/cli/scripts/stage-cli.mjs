// Write the PUBLISHED manifest and CLI payload into packages/cli/dist/.
//
// The workspace manifest stays `private: true` pointing at raw TypeScript so
// monorepo runs need no rebuild between edits; publishing runs from `dist/`:
//
//   npm run build -w @petepetrash/munari-cli && npm publish packages/cli/dist

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getCompilerAbi } from '../src/checkFast.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = resolve(here, '..')
const repoRoot = resolve(pkgDir, '..', '..')
const dist = join(pkgDir, 'dist')

for (const entry of ['author.js', 'author.d.ts', 'finishAuthor.js', 'finishAuthor.d.ts']) {
  if (existsSync(join(dist, entry))) continue
  console.error(`stage-cli: dist/${entry} is missing — run tsdown first.`)
  process.exit(1)
}

// Verify TypeGPU transformed `author` and `finishAuthor` shaders before staging:
// embedded `__TYPEGPU_META__` AST registrations must be present on both modules.
for (const entry of ['author.js', 'finishAuthor.js']) {
  const emitted = readFileSync(join(dist, entry), 'utf8')
  if (!emitted.includes('__TYPEGPU_META__')) {
    console.error(`stage-cli: dist/${entry} is missing TypeGPU __TYPEGPU_META__ metadata.`)
    process.exit(1)
  }
  if (!emitted.includes('typegpu')) {
    console.error(`stage-cli: dist/${entry} is missing expected typegpu runtime imports.`)
    process.exit(1)
  }
}

const src = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))

function copyFile(from, to, mode) {
  if (!existsSync(from)) {
    console.error(`stage-cli: missing source file ${from}`)
    process.exit(1)
  }
  mkdirSync(dirname(to), { recursive: true })
  copyFileSync(from, to)
  if (mode !== undefined) chmodSync(to, mode)
}

// Stage CLI entry binary and runtime modules, plus frozen ABI hashes from `src/*.ts`.
copyFile(join(pkgDir, 'bin', 'munari.mjs'), join(dist, 'bin', 'munari.mjs'), 0o755)
for (const file of ['cli.mjs', 'compiler.mjs', 'checkFast.mjs', 'preload.mjs']) {
  copyFile(join(pkgDir, 'src', file), join(dist, 'src', file))
}
writeFileSync(
  join(dist, 'src', 'abi.json'),
  `${JSON.stringify({ base: getCompilerAbi(false), finish: getCompilerAbi(true) }, null, 2)}\n`,
)

// Stage cataloged materials and tools so `findRegistryRoot()` works outside the repo.
const registryRoot = join(repoRoot, 'registry')
const distRegistry = join(dist, 'registry')
const catalogPath = join(registryRoot, 'materials', 'catalog.json')
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
copyFile(catalogPath, join(distRegistry, 'materials', 'catalog.json'))
if (existsSync(join(registryRoot, 'materials', 'README.md'))) {
  copyFile(join(registryRoot, 'materials', 'README.md'), join(distRegistry, 'materials', 'README.md'))
}
for (const mat of catalog.materials ?? []) {
  for (const ext of ['.material.ts', '.material.gen.ts']) {
    copyFile(
      join(registryRoot, 'materials', `${mat.file}${ext}`),
      join(distRegistry, 'materials', `${mat.file}${ext}`),
    )
  }
}
for (const tool of catalog.tools ?? []) {
  for (const fileName of tool.files ?? []) {
    copyFile(
      join(registryRoot, tool.sourceDir, fileName),
      join(distRegistry, tool.sourceDir, fileName),
    )
  }
  const readme = join(registryRoot, tool.sourceDir, 'README.md')
  if (existsSync(readme)) {
    copyFile(readme, join(distRegistry, tool.sourceDir, 'README.md'))
  }
}

for (const [from, to] of [
  [join(pkgDir, 'README.md'), join(dist, 'README.md')],
  [join(pkgDir, 'SKILL.md'), join(dist, 'SKILL.md')],
  [join(repoRoot, 'LICENSE'), join(dist, 'LICENSE')],
]) {
  copyFile(from, to)
}

const staged = {
  name: src.name,
  version: src.version,
  description: src.description,
  license: src.license,
  author: src.author,
  homepage: src.homepage,
  repository: src.repository,
  bugs: src.bugs,
  keywords: src.keywords,
  type: 'module',
  bin: {
    munari: './bin/munari.mjs',
  },
  exports: {
    './author': { types: './author.d.ts', default: './author.js' },
    './finish-author': { types: './finishAuthor.d.ts', default: './finishAuthor.js' },
  },
  dependencies: src.dependencies,
  engines: src.engines,
  publishConfig: { access: 'public' },
}

writeFileSync(join(dist, 'package.json'), `${JSON.stringify(staged, null, 2)}\n`)
console.log(`stage-cli: staged ${staged.name}@${staged.version} in packages/cli/dist`)
