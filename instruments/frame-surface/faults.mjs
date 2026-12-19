// frame-surface faults — how faultRun.mjs judges the gate's deliberate fault.
//
// FRAME_SURFACE_FAULT=held-draw-receipts serves FrameSurface without its
// check for a held material (sourcePatches.mjs), so a draw the canvas holds
// back with the old source issues the new source's receipts. The run then
// makes only the held-draw case, on both backends, and each must fail on a
// receipt in a draw that shows the old source.

export const faultGate = {
  script: 'instruments/frame-surface/run.mjs',
  faults: {
    'held-draw-receipts': {
      about: 'receipts a draw the canvas holds back with the old source, which must fail the held-draw case on both backends',
      env: { FRAME_SURFACE_FAULT: 'held-draw-receipts' },
      cases: ['held draw webgpu', 'held draw webgl2'],
      fails: /^a held draw issued a receipt(\n|$)/,
    },
  },
}
