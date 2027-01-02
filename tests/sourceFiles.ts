import { readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const DEFAULT_INSTRUMENTS_DIR = resolve(import.meta.dirname, '..', 'instruments')

export function sourceFiles(
  dir: string,
  pattern = /\.tsx?$/,
  instrumentsDir = DEFAULT_INSTRUMENTS_DIR,
): string[] {
  const out: string[] = []
  const resolvedDir = resolve(dir)
  const resolvedInstrumentsDir = resolve(instrumentsDir)
  const isProbeDir = dirname(resolvedDir) === resolvedInstrumentsDir
  const entries = readdirSync(dir)
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'dist') continue
    if (entry === 'out' && isProbeDir) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, pattern, resolvedInstrumentsDir))
    else if (pattern.test(entry)) out.push(full)
  }
  return out
}
