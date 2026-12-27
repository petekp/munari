// finish-cost faults — the deliberate fault probe:finish-cost must fail on,
// named by FINISH_COST_FAULT, and how faultRun.mjs judges it.

export const faultGate = {
  script: 'instruments/finish-cost/run.mjs',
  faults: {
    'no-planted-cost': {
      about: 'draws the larger card at the size of the others, so the cost the run plants is not there',
      env: { FINISH_COST_FAULT: 'no-planted-cost', FINISH_COST_CASES: 'flat' },
      cases: ['/gpu flat', 'three.js flat'],
      fails: /^the cost of a 10 % larger card does not show/,
    },
  },
}
