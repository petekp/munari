// Source changes during a run — the files a gate's Vite server saw added,
// changed or removed after it started, so a gate can refuse to report on two
// source trees at once.
//
// A gate's report describes the tree it loaded. Seen 2026-12 while files were
// synced into a worktree under a running gate:handoff-fidelity: Vite reloaded
// the page mid-recording ("The page navigated during screencast recording"),
// and every case after the sync loaded the new files. Turning HMR off stops
// the reload but not the mixing, since each case opens a fresh page and Vite
// serves it whatever is on disk by then.
//
// Ownership: this module records what changed; the gate decides when to stop.

import path from 'node:path'
import type { ViteDevServer } from 'vite'

const WATCHED_EVENTS = ['add', 'change', 'unlink'] as const

export interface SourceWatch {
  /** Directories to watch beyond Vite's own: it watches its root and the files it has served, so a library file only a later case imports goes unseen. */
  readonly watch?: readonly string[]
  /** Directories the gate writes into itself, such as its report folder. */
  readonly ignored?: readonly string[]
}

/** Record every file `server` sees change from now on, outside `ignored` directories; returns the changed paths relative to `root`, sorted. */
export function watchSourceChanges(server: ViteDevServer, root: string, { watch = [], ignored = [] }: SourceWatch = {}): () => readonly string[] {
  if (watch.length > 0) server.watcher.add([...watch])
  const changed = new Set<string>()
  const record = (file: string) => {
    if (ignored.some((directory) => file === directory || file.startsWith(directory + path.sep))) return
    changed.add(path.relative(root, file))
  }
  for (const event of WATCHED_EVENTS) server.watcher.on(event, record)
  return () => [...changed].sort()
}

/** Stop a gate whose source tree changed under it: every case after the change loads the new files, so its report would mix two trees. */
export function assertSourcesUnchanged(changed: readonly string[]): void {
  if (changed.length > 0) throw new Error(`Source files changed during the run (${changed.join(', ')}). Every case after the change loads the new files, so the report would mix two source trees; rerun on a tree that holds still.`)
}
