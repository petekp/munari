// Drag-pacing source patches — the hooks that let one page load try several
// paces, and that say which slider value each capture holds.

export const sourcePatches = [{
  probe: 'drag-pacing',
  file: 'packages/core/src/paint/rasterizedSource.ts',
  edits: [{
    marker: 'handOwed ? handDueAt(lastStartedAt, lastFinishedAt)',
    replacement: 'handOwed ? (globalThis.__dragPacing?.dueAt(lastStartedAt, lastFinishedAt) ?? handDueAt(lastStartedAt, lastFinishedAt))',
  }, {
    marker: '    look.recordRaster()\n',
    replacement: '    look.recordRaster()\n    globalThis.__dragPacing?.read(element)\n',
  }, {
    marker: '      lastFinishedAt = clock.now()\n',
    replacement: '      lastFinishedAt = clock.now()\n      if (drawn) globalThis.__dragPacing?.landed(lastStartedAt, lastFinishedAt)\n',
  }],
}, {
  probe: 'drag-pacing',
  file: 'packages/core/src/paint/capturePacing.ts',
  edits: [{
    marker: 'Math.min(REST_PER_MS * over, Math.max(CAPTURE_GAP_MS, cost))',
    replacement: 'CAPTURE_GAP_MS',
    when: ({ fault }) => fault === 'old-gap',
  }],
}, {
  probe: 'drag-pacing',
  file: 'packages/react/src/primitives/capture.tsx',
  edits: [{
    marker: '  if (options.copyOf) stopHearing = source.source.hearInput(options.copyOf)\n',
    replacement: '',
    when: ({ fault }) => fault === 'element-unheard',
  }],
}]

/**
 * Each has to fail the run. `old-gap` puts the fixed 150 ms back.
 * `element-unheard` keeps a drag on a captured element from its source, which
 * only a run with `subject=element` shows.
 */
export const faults = { 'old-gap': {}, 'element-unheard': {} }
