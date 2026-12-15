// Frame pacing faults — the deliberate faults gate:gpu's frame pacing check
// must fail on, named by FRAME_PACING_FAULT, and how faultRun.mjs judges them.
//
// `three-in-flight` runs in CI: it serves the library with
// MAX_FRAMES_IN_FLIGHT = 3 (sourcePatches.mjs), the pacing a canvas would
// have if the limit drifted by one. On 2026-12-15 it failed 2 of 2 runs on
// m2's SwiftShader and Metal with 3 frames queued on `gpu` and `three`
// (PR #299). WebGL is not named: the page's slow GL starts each fence's hold
// only once the fence before it is read signalled, so fences release one per
// SLOW_GPU_MS whatever the limit, and the WebGL bound on frames drawn cannot
// see a limit of 3. `unobserved` holds back no completion, so only the check
// that the page's slow GPU was seen at all catches it. Both run frame pacing alone
// (GPU_RUNTIME_ONLY in run.mjs).

const only = { GPU_RUNTIME_ONLY: '^framePacing$' }

export const faultGate = {
  script: 'instruments/gpu-runtime/run.mjs',
  faults: {
    unobserved: {
      about: 'leaves the completions the canvas waits on unslowed: no WebGPU work-done promise or WebGL fence read is held back',
      env: { ...only, FRAME_PACING_FAULT: 'unobserved' },
      cases: ['framePacing gpu', 'framePacing three', 'framePacing three on WebGL'],
      fails: /^the canvas waited on no completion held back by \d+ ms, so it never saw the GPU as slow$/,
    },
    'three-in-flight': {
      about: 'serves the library with MAX_FRAMES_IN_FLIGHT = 3, so a canvas queues a third frame of GPU work',
      env: { ...only, FRAME_PACING_FAULT: 'three-in-flight' },
      cases: ['framePacing gpu', 'framePacing three'],
      fails: /^the canvas queued 3 frames of GPU work on a GPU that finishes each \d+ ms late: /,
      passes: ['framePacing three on WebGL'],
    },
  },
}

/** The frame pacing fault FRAME_PACING_FAULT asks this run to serve, or null. */
export function servedFramePacingFault() {
  const name = process.env.FRAME_PACING_FAULT || null
  if (name !== null && !Object.hasOwn(faultGate.faults, name)) {
    throw new Error(`FRAME_PACING_FAULT=${name} is not one of ${Object.keys(faultGate.faults).join(', ')}`)
  }
  return name
}
