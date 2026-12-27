// gpu-scroll-sync faults — how faultRun.mjs judges the gate's deliberate fault.
//
// GPU_SCROLL_SYNC_FAULT=camera-over-canvas serves the library with its camera
// over the middle of the canvas (sourcePatches.mjs), where it stood until
// 2026-12-27. The canvas moves in jumps while a long page scrolls, so a raised
// card then jumps against the page. The run makes only the raised case.

export const RAISED_CASE = 'raised cards'

export const faultGate = {
  script: 'instruments/gpu-scroll-sync/run.mjs',
  faults: {
    'camera-over-canvas': {
      about: 'stands the camera over the canvas, which must make a raised card jump while the page scrolls',
      env: { GPU_SCROLL_SYNC_FAULT: 'camera-over-canvas' },
      cases: [RAISED_CASE],
      fails: /^a raised card moved [\d.]+ px against the page/,
    },
  },
}
