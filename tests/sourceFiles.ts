import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export function sourceFiles(dir: string, pattern = /\.tsx?$/): string[] {
  const out: string[] = []
  const entries = readdirSync(dir)
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'dist') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, pattern))
    else if (pattern.test(entry)) out.push(full)
  }
  return out
}
