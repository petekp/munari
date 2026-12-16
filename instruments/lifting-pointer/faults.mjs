// lifting-pointer faults — how faultRun.mjs judges the gate's deliberate fault.
//
// LIFT_PRESS_FAULT=1 serves Surface.HTML without its press hold
// (sourcePatches.mjs), so a lift moves the live content while a press on it is
// down, as it did before surfaceContentPress.ts. The press-across-the-move
// case must fail; the rest and gl-phase clicks are its controls.

export const faultGate = {
  script: 'instruments/lifting-pointer/run.mjs',
  faults: {
    'press-moves-content': {
      about: 'moves the live content while a press on it is down, which must lose the press-across-the-move click',
      env: { LIFT_PRESS_FAULT: '1' },
      cases: ['press across the move'],
      fails: /^the live content moved while the press was down/,
      passes: ['rest', 'gl phase'],
    },
  },
}
