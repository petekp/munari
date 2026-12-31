// Check server — Vite's dev server for a browser check, with file watching off.
//
// A check judges the code it loaded. With watching on, a file saved in the
// checkout during a run made Vite reload the page in the middle of a gesture
// (probe:api-regressions, 2026-12-29). With it off, the page stays, and every
// file the server has already read keeps the version it read.
//
// A file the server has not read yet still comes from disk, so a run can mix
// two versions of the source. gate:handoff-fidelity watches for that itself
// and uses Vite's own createServer (sourceChanges.ts). So do the pages opened
// by hand, which should follow an edit.
// oxlint-disable-next-line eslint/no-restricted-imports -- this module turns the watcher off
import { createServer as createViteServer } from 'vite'

/** Vite's createServer with the same options, and file watching off. */
export function createServer(options) {
  return createViteServer({ ...options, server: { ...options.server, watch: null } })
}
