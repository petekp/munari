// chrome-over-canvas faults — how faultRun.mjs judges the gate's deliberate faults.
//
// CHROME_OVER_CANVAS_FAULT serves one binding's pointer gate without its
// question about what the browser paints at the pressed point
// (sourcePatches.mjs), so the canvas counts itself topmost under page UI. Each
// fault must fail that binding's four presses on the overlapping button, and
// no other case.

const BINDING_NAMES = { three: 'three.js', gpu: '/gpu' }
const OVERLAP_CASES = ['mouse rested on the button', 'press with no earlier move', 'touch tap', 'press after a Surface click']
const CONTROL_CASES = ['button clear of the Surface', 'click in the Surface content']

const casesOn = (binding, cases) => cases.map((name) => `${name}, ${BINDING_NAMES[binding]}`)

function alwaysTopmost(binding, other) {
  return {
    about: `lets the ${BINDING_NAMES[binding]} canvas claim a press under page UI, which must lose the overlapping button's click`,
    env: { CHROME_OVER_CANVAS_FAULT: `${binding}-canvas-always-topmost` },
    cases: casesOn(binding, OVERLAP_CASES),
    fails: /^the Surface took the press/,
    passes: [...casesOn(binding, CONTROL_CASES), ...casesOn(other, [...OVERLAP_CASES, ...CONTROL_CASES])],
  }
}

export const faultGate = {
  script: 'instruments/chrome-over-canvas/run.mjs',
  faults: {
    'three-canvas-always-topmost': alwaysTopmost('three', 'gpu'),
    'gpu-canvas-always-topmost': alwaysTopmost('gpu', 'three'),
  },
}
