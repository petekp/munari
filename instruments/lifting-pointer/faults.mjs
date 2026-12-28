// lifting-pointer faults — how faultRun.mjs judges the gate's deliberate faults.
//
// LIFT_PRESS_FAULT serves the library with one part of its press holds
// removed (sourcePatches.mjs). `press-moves-content` lets a lift move the live content
// while a press on it is down, as it did before surfaceContentPress.ts; the
// rest and gl-phase clicks are its controls. `press-ignores-landing` lets a
// landing hand the content to the page during a press, as both bindings did
// before 2026-12-21; the press across the lift's move is its control. The
// steady clicks are not judged under it: the fault lets a landing fall inside
// any press, so it may take one of them as well as the held one.
// `press-outlasts-click` ends a press on a timer after its release instead of on
// its click, so steady clicks keep the content in the scene.
// `canvas-outlives-landing` stops every look a three.js canvas takes under a still
// mouse (surfacePointerLook.ts), so it takes the mouse until the next pointer event;
// the same click on `/gpu` is its control.
// `children-are-ornaments` lets every press through a child of a Surface, as before
// surfaceControls.ts; the press on the HTML beside the control is its control case.

export const faultGate = {
  script: 'instruments/lifting-pointer/run.mjs',
  faults: {
    'press-moves-content': {
      about: 'moves the live content while a press on it is down, which must lose the press-across-the-move click',
      env: { LIFT_PRESS_FAULT: 'press-moves-content' },
      cases: ['press across the move'],
      fails: /^the live content moved while the press was down/,
      passes: ['rest', 'gl phase'],
    },
    'press-ignores-landing': {
      about: 'lands the content while a press on it is down, which must lose the click on both bindings',
      env: { LIFT_PRESS_FAULT: 'press-ignores-landing' },
      cases: ['press across the landing, three.js', 'press across the landing, /gpu'],
      fails: /^the content landed while the press was down/,
      passes: ['rest', 'gl phase', 'press across the move'],
    },
    'press-outlasts-click': {
      about: 'ends a press on a timer after its release, which must keep steadily clicked content in the scene',
      env: { LIFT_PRESS_FAULT: 'press-outlasts-click' },
      cases: ['steady clicks across the landing, three.js', 'steady clicks across the landing, /gpu'],
      fails: /^the content never landed/,
      passes: ['rest', 'gl phase', 'press across the move'],
    },
    'canvas-outlives-landing': {
      about: 'leaves the three.js canvas taking the mouse after the landing, which must lose a click sent before the next frame',
      env: { LIFT_PRESS_FAULT: 'canvas-outlives-landing' },
      cases: ['click before the next frame, three.js'],
      fails: /^the click after the landing counted 0 times/,
      passes: ['rest', 'gl phase', 'click before the next frame, /gpu'],
    },
    'children-are-ornaments': {
      about: 'lets every press through the 3D control on a card, which must give it to the HTML behind',
      env: { LIFT_PRESS_FAULT: 'children-are-ornaments' },
      cases: ['surfaces', 'scene'].flatMap((mode) => ['mouse on a control', 'finger on a control', 'finger drags a control'].map((press) => `${press}, ${mode}`)),
      fails: /^the HTML behind the control heard/,
      passes: ['rest', 'gl phase', 'HTML beside a control, surfaces', 'HTML beside a control, scene'],
    },
  },
}
