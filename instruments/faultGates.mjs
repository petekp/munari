// Fault gates — the gates `npm run gate:fault -- <gate> <fault>` can run, each
// loading the module that declares its faults.
//
// The law: a gate joins this map once it declares faults, each with the cases
// it must fail. faultRun.mjs runs one of them; the CI wiring test
// (ci/wiring.test.ts) reads every fault declared here and fails when one is in
// no workflow step and in no local-only entry (ci/localOnly.ts).
//
// Ownership: each gate's faults module owns its faults; this map only names
// where each one lives.

export const faultGates = {
  'api-regressions': () => import('./api-regressions/faults.mjs'),
  'frame-pacing': () => import('./gpu-runtime/framePacingFaults.mjs'),
  'finish-body': () => import('./finish-body/faults.mjs'),
  'finish-corners': () => import('./finish-corners/faults.mjs'),
  'finish-cost': () => import('./finish-cost/faults.mjs'),
  'frame-surface': () => import('./frame-surface/faults.mjs'),
  'chrome-over-canvas': () => import('./chrome-over-canvas/faults.mjs'),
  consumer: () => import('./consumer-smoke/faults.mjs'),
  'demo-controls': () => import('./demo-controls/faults.mjs'),
  'environment-bake': () => import('./environment-bake/faults.mjs'),
  'input-regions': () => import('./input-regions/faults.mjs'),
  'gpu-direct-media': () => import('./gpu-direct-media/faults.mjs'),
  'gpu-scroll-sync': () => import('./gpu-scroll-sync/faults.mjs'),
  'gpu-pad-transitions': () => import('./gpu-pad/transitionFaults.mjs'),
  'lab-interactions': () => import('./lab-interactions/faults.mjs'),
  'lifting-pointer': () => import('./lifting-pointer/faults.mjs'),
  'no-gpu': () => import('./no-gpu/faults.mjs'),
  'other-browsers': () => import('./other-browsers/faults.mjs'),
  payload: () => import('./payload/faults.mjs'),
  'stress-page': () => import('./stress-page/faults.mjs'),
}
