// environment-bake faults — the deliberate faults live-gpu must fail on,
// named by ENV_BAKE_FAULT, and how faultRun.mjs judges them.
//
// `whole-gpu` serves the library with LIVE_BAKE_GPU_SHARE = 1 (sourcePatches.mjs),
// the pacing live bakes would have if the share drifted to the whole GPU.
// `unpaced` keeps the timer but never waits on the budget, as a page without
// a timer runs. Both run live-gpu alone, on WebGPU and the WebGL 2 fallback.

const liveGpu = { ENV_BAKE_MODES: 'live-gpu,live-gpu:webgl' }
const overrun = /^bakes \d+ to \d+ spent at least [\d.]+ ms of GPU time in the [\d.]+ ms to bake \d+, over the [\d.]+ ms its share and one burst allow/

export const faultGate = {
  script: 'instruments/environment-bake/run.mjs',
  faults: {
    'whole-gpu': {
      about: 'serves the library with LIVE_BAKE_GPU_SHARE = 1, so live bakes may hold the whole GPU',
      env: { ...liveGpu, ENV_BAKE_FAULT: 'whole-gpu' },
      cases: ['live-gpu', 'live-gpu:webgl'],
      fails: overrun,
    },
    unpaced: {
      about: 'times each live bake but never waits on the GPU budget, so live bakes run at the asked rate whatever they cost',
      env: { ...liveGpu, ENV_BAKE_FAULT: 'unpaced' },
      cases: ['live-gpu', 'live-gpu:webgl'],
      fails: overrun,
    },
  },
}

/** The fault ENV_BAKE_FAULT asks this run to serve, or null. */
export function servedFault() {
  const name = process.env.ENV_BAKE_FAULT || null
  if (name !== null && !Object.hasOwn(faultGate.faults, name)) {
    throw new Error(`ENV_BAKE_FAULT=${name} is not one of ${Object.keys(faultGate.faults).join(', ')}`)
  }
  return name
}
