// input-regions faults — how faultRun.mjs judges the deliberate fault of
// gate:input-regions that CI runs.
//
// REGION_UNRECORDED_CASE=<case> empties the capture calls one case recorded,
// so a fallback case that must take only full captures took none (run.mjs);
// its report names the fault `unrecorded-<case>`. CI runs it on blur-typing
// under GPU storage. The fallback cases share one full-capture check
// (fullCaptureOnly), and blur-typing is one that runs under GPU storage,
// which the gate's first run uses. The run stops at the first failure, so
// blur-typing is the last case it reports.

export const faultGate = {
  script: 'instruments/input-regions/run.mjs',
  faults: {
    'unrecorded-blur-typing': {
      about: "empties blur-typing's recorded capture calls, which must fail its full-capture check",
      env: { REGION_STORAGE: 'gpu', REGION_UNRECORDED_CASE: 'blur-typing', REGION_OUTPUT: '/tmp/munari-input-regions-unrecorded-fault' },
      cases: ['blur-typing'],
      fails: /^blurred: must take only full captures$/,
      passes: ['page errors'],
    },
  },
}
