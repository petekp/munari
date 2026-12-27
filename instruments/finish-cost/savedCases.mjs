// Saved cases — the finished cases of one probe run, kept on disk so that a run
// another program cut short goes on where it stopped.
//
// The law: a case is found again only under the same conditions, which the
// caller names: the commits, the settings, the Mac and its Chrome. Each case
// compares its own copies in its own page loads, so cases from separate runs
// can stand beside each other. A run under a fault or with uncommitted changes
// has no conditions to name, so its caller keeps nothing.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** The cases saved below `root` under exactly these conditions. */
export function savedCases(root, conditions) {
  const folder = path.join(root, createHash('sha256').update(JSON.stringify(conditions)).digest('hex').slice(0, 16))
  const fileOf = (label) => path.join(folder, `${label.replace(/[^a-z0-9.-]+/gi, '-')}.json`)
  return {
    folder,
    read: (label) => (existsSync(fileOf(label)) ? JSON.parse(readFileSync(fileOf(label), 'utf8')) : null),
    save(label, measured) {
      mkdirSync(folder, { recursive: true })
      const partial = `${fileOf(label)}.partial`
      writeFileSync(partial, JSON.stringify(measured))
      renameSync(partial, fileOf(label))
    },
  }
}
