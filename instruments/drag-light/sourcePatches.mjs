// Drag-light source patches — the start and the end of a capture that a script
// draws, for its wall time.
//
// HTML-in-canvas needs none: the probe wraps drawElementImage itself.
export const sourcePatches = [{
  probe: 'drag-light',
  file: 'packages/core/src/paint/rasterizedSource.ts',
  edits: [{
    marker: '    look.recordRaster()\n',
    replacement: '    look.recordRaster()\n    const startedAt = performance.now()\n',
  }, {
    marker: 'if (drawn && !disposed) body.completePaint(box, changesDuringPaint, read, drawn)',
    replacement: 'if (drawn && !disposed) { body.completePaint(box, changesDuringPaint, read, drawn); (globalThis as { __dragCaptures?: number[] }).__dragCaptures?.push(performance.now() - startedAt) }',
  }],
}]
