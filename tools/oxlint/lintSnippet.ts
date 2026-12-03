import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

export const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const oxlintBin = path.join(repoRoot, 'node_modules', '.bin', 'oxlint')
const oxlintConfig = path.join(repoRoot, '.oxlintrc.json')

export interface OxlintDiagnostic {
  readonly code: string
  readonly message: string
}

export function lintSnippet(filename: string, source: string): OxlintDiagnostic[] {
  const dir = mkdtempSync(path.join(tmpdir(), 'munari-oxlint-'))
  const file = path.join(dir, filename)
  writeFileSync(file, source)
  try {
    const result = spawnSync(oxlintBin, ['-c', oxlintConfig, '--format=json', file], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
    if (result.error) throw result.error
    // SAFETY: oxlint --format=json emits an object with a `diagnostics` array on stdout.
    const parsed = JSON.parse(result.stdout) as { diagnostics: OxlintDiagnostic[] }
    return parsed.diagnostics
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

interface OxlintJsPlugin {
  readonly name: string
  readonly specifier: string
}

export function lintSnippetAt(relativePath: string, source: string): OxlintDiagnostic[] {
  const dir = mkdtempSync(path.join(tmpdir(), 'munari-oxlint-scope-'))
  // SAFETY: .oxlintrc.json is the repo's own config; only jsPlugins is read here.
  const config = JSON.parse(readFileSync(oxlintConfig, 'utf8')) as { jsPlugins: OxlintJsPlugin[] }
  config.jsPlugins = config.jsPlugins.map((plugin) => ({ ...plugin, specifier: path.join(repoRoot, plugin.specifier) }))
  writeFileSync(path.join(dir, '.oxlintrc.json'), JSON.stringify(config))
  const file = path.join(dir, relativePath)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, source)
  try {
    const result = spawnSync(oxlintBin, ['-c', path.join(dir, '.oxlintrc.json'), '--format=json', file], {
      cwd: dir,
      encoding: 'utf8',
    })
    if (result.error) throw result.error
    // SAFETY: oxlint --format=json emits an object with a `diagnostics` array on stdout.
    const parsed = JSON.parse(result.stdout) as { diagnostics: OxlintDiagnostic[] }
    return parsed.diagnostics
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
